// Card helpers + Riftbound deck rules (pure functions, no network). Works in the browser and in Node.
(function (root) {
  const REGIONS = new Set(["demacia", "noxus", "freljord", "ionia", "piltover", "zaun", "shadow isles", "bilgewater", "targon",
    "shurima", "ixtal", "void", "bandle city", "the void"]);
  const SET_ORDER = ["OGN", "OGS", "SFD", "UNL", "VEN", "RAD", "LGC"];
  const norm = s => (s || "").trim().toLowerCase();
  // "the same card", whatever the printing: "Jinx - Rebel", "Jinx, Rebel (Alternate Art)" and "Jinx, Rebel (Metal)" share one key
  const bareName = s => String(s || "").replace(/\s*\([^()]*\)\s*$/, "").trim();
  const keys = new Map();
  const nameKey = s => {
    let k = keys.get(s);
    if (k === undefined) { const b = bareName(s); k = b.normalize("NFD").toLowerCase().replace(/[^a-z0-9]/g, "") || norm(b); keys.set(s, k); }
    return k;
  };
  const sum = o => Object.values(o).reduce((a, b) => a + b, 0);

  const key = c => nameKey(c.name);

  function kindOf(type, supertype) {
    const t = (type || "").toLowerCase(), st = (supertype || "").toLowerCase();
    if (st.includes("token")) return "token";
    for (const k of ["legend", "battlefield", "rune", "unit", "spell", "gear"]) if (t.includes(k)) return k;
    return "other";
  }
  // [promo?, order, set_id] compared lexicographically
  function setSortKey(setId, label) {
    const promo = /promo/i.test(label || "") ? 1 : 0, i = SET_ORDER.indexOf(setId);
    return [promo, i < 0 ? 99 : i, setId];
  }
  // promo sets (GRFT, KDA, OPP...) share one box on the collection page
  const groupOf = (setId, label) => /promo/i.test(label || "") ? "PROMO" : "";
  function cmpKeys(a, b) {
    for (let i = 0; i < a.length; i++) { if (a[i] < b[i]) return -1; if (a[i] > b[i]) return 1; }
    return 0;
  }

  // The number printed on the card. Riftcodex only sends digits ("1" for SP1, "19" for 019a), but the card id has the full
  // number: ven-sp1-006 -> SP1, ven-r01 -> R01, ven-019a-166 -> 19a, ogn-299*-298 -> 299*. Same rule in scanner/app/sync.py.
  function printedNumber(id, text) {
    text = String(text || "");
    const m = /^[a-z]+-((?:sp|r)?\d+[a-z]*\*?)(?:-\d+)?$/i.exec(id || "");
    if (!m) return text;
    const bare = s => s.toLowerCase().replace(/^0+(?=\d)/, "");
    if (/^\d/.test(m[1])) return bare(m[1]) === bare(text) ? text : bare(m[1]);
    return m[1].replace(/^(sp|r)/i, p => p.toUpperCase());
  }

  // Champion units: some sets (RAD) do not say so in the data, but the name of a champion unit always starts with one of its tags
  // ("Mordekaiser, Dominating" is tagged mordekaiser), and no other unit does.
  function isChampion(r) {
    if (((r.supertype || "") + " " + (r.type || "")).toLowerCase().includes("champion")) return true;
    const m = /^(.+?)(?:,| -) /.exec(bareName(r.name));
    return !!m && (r.tags || []).some(t => t.toLowerCase() === m[1].toLowerCase());
  }

  // catalogue row (+ the user's collection row, optional) -> the card object the pages use
  function cardFrom(r, own, imageBase) {
    own = own || {};
    const normal = own.normal || 0, foil = own.foil || 0, max = own.max_override || r.max_copies || 6, total = normal + foil;
    const kind = kindOf(r.type, r.supertype), number_text = printedNumber(r.id, r.number_text);
    return {
      id: r.id, name: r.name, set_id: r.set_id, set_label: r.set_label, number: /^\d/.test(number_text) ? parseInt(number_text, 10) : r.number, number_text,
      type: r.type, rarity: r.rarity, orientation: r.orientation, kind, supertype: r.supertype || "",
      is_champion: kind === "unit" && isChampion(r),
      energy: r.energy, might: r.might, power: r.power, domains: (r.domains || []).map(d => d.charAt(0).toUpperCase() + d.slice(1)), tags: r.tags || [],
      alt_art: !!r.alt_art, overnumbered: !!r.overnumbered, signature: /signature/i.test(r.supertype || ""),      // Signature cards (max 3 per deck), not autographed printings
      max, normal, foil, total, state: total >= max ? "full" : "need",
      image: r.image_path && imageBase ? imageBase + r.image_path : null,
    };
  }

  function bestPrinting(printings) {
    const key = c => {
      const promo = /promo/i.test(c.set_label || "");
      const base = (c.alt_art ? 1 : 0) + (c.overnumbered ? 2 : 0) + (promo ? 4 : 0);
      return [c.total > 0 ? 0 : 1, base, setSortKey(c.set_id, c.set_label), c.number || 0];
    };
    const cmp = (a, b) => {
      const ka = key(a), kb = key(b);
      return ka[0] - kb[0] || ka[1] - kb[1] || cmpKeys(ka[2], kb[2]) || ka[3] - kb[3];
    };
    return [...printings].sort(cmp)[0];
  }

  const championTags = legend => {
    const s = new Set();
    if (legend) for (const t of legend.tags) if (!REGIONS.has(t.toLowerCase()) && t.toLowerCase() !== "yordle") s.add(t.toLowerCase());
    return s;
  };
  const hasAny = (list, set) => list.some(t => set.has(t.toLowerCase()));

  // can this unit be the Chosen Champion of this Legend? (same champion; any champion unit while there is no Legend)
  const canBeChosen = (c, legend) => { const t = championTags(legend); return c.is_champion && (!t.size || hasAny(c.tags, t)); };

  // byId: id -> card; owned: nameKey -> copies owned (all printings)
  function validate(deck, byId, owned) {
    const checks = [];
    const add = (ok, text, level = "error") => checks.push({ ok: !!ok, level, text });
    const legend = byId[deck.legend], champ = byId[deck.champion];
    const identity = new Set(legend ? legend.domains.map(d => d.toLowerCase()) : []);
    const allowed = new Set([...identity, "colorless"]);
    const pick = m => Object.fromEntries(Object.entries(m || {}).filter(([cid]) => byId[cid]));
    const main = pick(deck.main), side = pick(deck.side), runes = pick(deck.runes);
    const bfs = (deck.battlefields || []).filter(b => byId[b]);
    const nMain = sum(main) + (champ ? 1 : 0), nSide = sum(side), nRunes = sum(runes);

    add(legend, "Legend : " + (legend ? legend.name : "choisis une Champion Legend"));
    const ctags = championTags(legend);
    if (!champ) add(false, "Chosen Champion : choisis-en un (une champion unit qui va avec ta Legend)");
    else if (legend && ctags.size && !hasAny(champ.tags, ctags)) add(false, `Le Chosen Champion ${champ.name} ne va pas avec ta Legend`);
    else if (!champ.is_champion) add(false, `${champ.name} n'est pas une champion unit`);
    else add(true, "Chosen Champion : " + champ.name);

    if (nMain <= 40) add(nMain === 40, `Main deck : ${nMain}/40 cartes (Chosen Champion compris)`);
    else add(false, `Main deck : ${nMain} cartes (il en faut exactement 40 en tournoi)`, "warn");

    const names = new Map();
    const entries = [...Object.entries(main), ...Object.entries(side), ...(champ ? [[champ.id, 1]] : [])];
    for (const [cid, q] of entries) {
      const n = key(byId[cid]), cur = names.get(n) || [bareName(byId[cid].name), 0];
      names.set(n, [cur[0], cur[1] + q]);
    }
    const over = [...names.values()].filter(([, q]) => q > 3).map(([n, q]) => `${q}× ${n}`);
    add(!over.length, !over.length ? "3 exemplaires maximum par nom de carte" : "Plus de 3 exemplaires : " + over.slice(0, 6).join(", "));

    if (legend) {
      const ids = [...Object.keys(main), ...Object.keys(side), ...(champ ? [champ.id] : [])];
      const off = ids.filter(c => byId[c].domains.some(d => !allowed.has(d.toLowerCase()))).map(c => byId[c].name);
      const u = [...new Set(off)].sort().slice(0, 6);
      add(!off.length, !off.length ? "Toutes les cartes respectent les domaines de ta Legend" : "Hors des domaines de ta Legend : " + u.join(", "));
    }

    add(nRunes === 12, `Runes : ${nRunes}/12`);
    if (legend) {
      const off = Object.keys(runes).filter(c => byId[c].domains.some(d => !allowed.has(d.toLowerCase()))).map(c => byId[c].name);
      add(!off.length, !off.length ? "Les runes respectent les domaines de ta Legend" : "Runes hors des domaines de ta Legend : " + [...new Set(off)].sort().join(", "));
    }

    const bfNames = bfs.map(b => key(byId[b]));
    add(bfs.length === 3 && new Set(bfNames).size === 3,
      `Battlefields : ${bfs.length}/3` + (new Set(bfNames).size === bfNames.length ? "" : " (les noms doivent être différents)"));

    const sigs = Object.entries(main).filter(([c]) => byId[c].signature);
    const nSig = sigs.reduce((a, [, q]) => a + q, 0);
    const badSig = sigs.map(([c]) => byId[c]).filter(c => ctags.size && !hasAny(c.tags, ctags)).map(c => c.name);
    if (nSig) add(nSig <= 3 && !badSig.length,
      `Cartes Signature : ${nSig}/3` + (badSig.length ? " (ne vont pas avec ton champion : " + badSig.join(", ") + ")" : ""));

    if (nSide) add(nSide === 10, `Sideboard : ${nSide}/10 (exactement 10 cartes, ou aucune)`, "warn");

    // banned cards (web/js/bans.js; not loaded in the scanner)
    const B = root.RB_BANS, ban = B && B.checks("riftbound", [...Object.keys(main), ...Object.keys(side), ...Object.keys(runes), ...bfs].map(c => byId[c]).concat(champ || [], legend || []));
    if (ban) ban.lines.forEach(([ok, text]) => add(ok, text));

    const need = new Map();
    const bump = (card, q) => { const n = key(card); need.set(n, [bareName(card.name), (need.has(n) ? need.get(n)[1] : 0) + q]); };
    for (const [cid, q] of [...Object.entries(main), ...Object.entries(side)]) bump(byId[cid], q);
    for (const card of [...(champ ? [champ] : []), ...(legend ? [legend] : []), ...bfs.map(b => byId[b])]) bump(card, 1);
    const missing = [];
    for (const [n, [nm, q]] of need) { const have = owned[n] || 0; if (have < q) missing.push({ name: nm, need: q, have }); }
    add(!missing.length, !missing.length ? "Tu possèdes toutes les cartes de ce deck (runes non vérifiées)"
      : `Il manque ${missing.reduce((a, m) => a + m.need - m.have, 0)} carte(s) dans ta collection`, "warn");

    return { checks, missing, legal: checks.filter(c => c.level === "error").every(c => c.ok), ...(ban && { banned: ban.count, bannedPairs: ban.pairs }),
      counts: { main: nMain, side: nSide, runes: nRunes, battlefields: bfs.length } };
  }

  function summary(deck, byId, owned) {
    const rep = validate(deck, byId, owned), legend = byId[deck.legend];
    return { id: deck.id, name: deck.name, updated: deck.updated, counts: rep.counts, legal: rep.legal,
      issues: rep.checks.filter(c => !c.ok && c.level === "error").length,
      missing: rep.missing.reduce((a, m) => a + m.need - m.have, 0),
      legend: legend ? { name: legend.name, image: legend.image } : null, domains: legend ? legend.domains : [], ...(rep.banned !== undefined && { banned: rep.banned, bannedPairs: rep.bannedPairs }) };
  }

  function exportText(deck, byId) {
    const lines = m => {
      const agg = new Map();
      for (const [cid, q] of Object.entries(m || {})) if (byId[cid]) { const k = key(byId[cid]), a = agg.get(k) || [bareName(byId[cid].name), 0]; a[1] += q; agg.set(k, a); }
      return [...agg.values()].map(([n, q]) => `${q} ${n}`);
    };
    let out = [];
    if (byId[deck.legend]) out.push("Legend:", "1 " + bareName(byId[deck.legend].name), "");
    if (byId[deck.champion]) out.push("Champion:", "1 " + bareName(byId[deck.champion].name), "");
    out.push("MainDeck:", ...lines(deck.main), "");
    out.push("Battlefields:", ...(deck.battlefields || []).filter(b => byId[b]).map(b => `1 ${bareName(byId[b].name)}`), "");
    out.push("Runes:", ...lines(deck.runes), "");
    if (Object.keys(deck.side || {}).length) out.push("Sideboard:", ...lines(deck.side));
    return out.join("\n").trim() + "\n";
  }

  function importText(text, byId) {
    const groups = new Map(), exact = new Map();        // exact: "Jinx - Rebel (Alternate Art)" written in full asks for that art
    const put = (m, k, c) => { if (!m.has(k)) m.set(k, []); m.get(k).push(c); };
    for (const c of Object.values(byId)) if (c.kind !== "token") { put(groups, key(c), c); if (bareName(c.name) !== c.name) put(exact, norm(c.name), c); }
    const deck = { name: "Imported deck", notes: "", legend: null, champion: null, battlefields: [], runes: {}, main: {}, side: {} };
    const unknown = [];
    let zone = null;
    const heads = { legend: "legend", champion: "champion", "chosen champion": "champion", maindeck: "main", "main deck": "main", main: "main",
      battlefields: "bf", battlefield: "bf", runes: "runes", rune: "runes", sideboard: "side", side: "side" };
    for (const raw of text.split(/\r?\n/)) {
      const line = raw.trim();
      if (!line) continue;
      if (line.endsWith(":") && heads[norm(line.slice(0, -1))]) { zone = heads[norm(line.slice(0, -1))]; continue; }
      const m = line.match(/^(\d+)\s*x?\s+(.+?)\s*$/i);
      if (!m) { unknown.push(line); continue; }
      const qty = parseInt(m[1], 10), printings = exact.get(norm(m[2])) || groups.get(nameKey(m[2]));
      if (!printings) { unknown.push(line); continue; }
      const c = bestPrinting(printings);
      let z = zone;
      if (z === null) z = { legend: "legend", battlefield: "bf", rune: "runes" }[c.kind] || "main";
      if (z === "legend") deck.legend = c.id;
      else if (z === "champion") deck.champion = c.id;
      else if (z === "bf") deck.battlefields.push(c.id);
      else { const key = { runes: "runes", side: "side", main: "main" }[z]; deck[key][c.id] = (deck[key][c.id] || 0) + qty; }
    }
    deck.battlefields = deck.battlefields.slice(0, 3);
    return { deck, unknown };
  }

  // what is saved in the database (same cleaning as the old backend)
  function cleanDeck(d) {
    const qmap = m => { const o = {}; for (const [k, v] of Object.entries(m || {})) { const n = Math.max(0, Math.min(99, parseInt(v, 10) || 0)); if (n > 0) o[String(k)] = n; } return o; };
    return {
      name: ((d.name || "Deck sans nom").trim().slice(0, 80)) || "Deck sans nom",
      notes: (d.notes || "").slice(0, 5000),
      content: { legend: d.legend || null, champion: d.champion || null,
        battlefields: [...new Set((d.battlefields || []).map(String))].slice(0, 3),
        runes: qmap(d.runes), main: qmap(d.main), side: qmap(d.side), ...(d.active === false && { active: false }) },
    };
  }

  // how a stored deck row becomes the deck object the editor works on, and which cards count as "used in a deck"
  const deckFromRow = r => {
    const c = r.content || {};
    return { id: r.id, name: r.name, notes: r.notes || "", updated: r.updated_at, legend: c.legend || null, champion: c.champion || null,
      battlefields: c.battlefields || [], runes: c.runes || {}, main: c.main || {}, side: c.side || {},
      active: c.active !== false };      // only active decks count on the collection cards; decks saved before this option are active
  };
  const deckCards = d => {            // [card id, copies] — runes are not counted
    const out = [];
    if (d.legend) out.push([d.legend, 1]);
    if (d.champion) out.push([d.champion, 1]);
    (d.battlefields || []).forEach(b => out.push([b, 1]));
    for (const m of [d.main, d.side]) for (const [cid, q] of Object.entries(m || {})) out.push([cid, q]);
    return out;
  };

  const api = { deckFromRow, deckCards, key, nameKey, bareName, canBeChosen, REGIONS, SET_ORDER, norm, kindOf, groupOf, setSortKey, cmpKeys, cardFrom, bestPrinting, validate, summary, exportText, importText, cleanDeck };
  root.RULES = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);