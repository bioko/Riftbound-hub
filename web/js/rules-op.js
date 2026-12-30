// One Piece Card Game: card mapping, sorting and deck rules (pure functions, work in the browser and in Node).
//   Deck = 1 Leader + exactly 50 main-deck cards, max 4 copies per card NUMBER (all printings together),
//   every card must share a colour with the Leader.  DON!! cards are ignored.
(function (root) {
  const norm = s => (s || "").trim().toLowerCase();
  const sum = o => Object.values(o).reduce((a, b) => a + b, 0);
  const baseOf = id => String(id).replace(/_[a-z]+\d*$/i, "");          // OP01-001_p1 -> OP01-001
  const GROUPS = ["OP", "EB", "PRB", "ST", "P"];                        // booster packs, extra boosters, premium boosters, starter decks, promos

  // OP01 < OP02 < ... < EB01 < ... < PRB01 < ST01 < ... < promos
  function setSortKey(setId) {
    const m = String(setId).match(/^([A-Z]+?)(\d*)$/), g = m ? GROUPS.indexOf(m[1]) : -1;
    return [g < 0 ? 99 : g, m && m[2] ? parseInt(m[2], 10) : 0, String(setId)];
  }
  // groups for the set picker
  const GROUP_LABELS = { OP: "Booster packs (OP)", EB: "Extra boosters (EB)", PRB: "Premium boosters (PRB)", ST: "Starter decks (ST)", P: "Promos & other" };
  const groupOf = setId => { const m = String(setId).match(/^([A-Z]+?)\d*$/), g = m ? m[1] : "P"; return GROUP_LABELS[g] ? g : "P"; };
  const cmpKeys = (a, b) => { for (let i = 0; i < a.length; i++) { if (a[i] < b[i]) return -1; if (a[i] > b[i]) return 1; } return 0; };

  function cardFrom(r, own, imageBase) {
    own = own || {}; const x = r.extra || {};
    const normal = own.normal || 0, foil = own.foil || 0, max = own.max_override || r.max_copies || 4, total = normal + foil;
    return {
      id: r.id, name: r.name, set_id: r.set_id, set_label: String(r.set_label || "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim(), number: r.number, number_text: r.number_text || "",
      type: r.type, rarity: r.rarity, orientation: r.orientation || "portrait", kind: (r.type || "").toLowerCase(), supertype: "",
      is_champion: false, energy: r.energy, might: null, power: r.power, domains: r.domains || [], tags: r.tags || [],
      alt_art: !!r.alt_art, overnumbered: false, signature: false,
      base: baseOf(r.id), counter: x.counter, life: x.life, attribute: x.attribute, variant: x.variant,
      max, normal, foil, total, state: total >= max ? "full" : "need",
      image: r.image_path && imageBase ? imageBase + r.image_path : null,
    };
  }
  const key = c => c.base || baseOf(c.id);                              // "the same card": same card number, any art

  function bestPrinting(list) {
    return [...list].sort((a, b) => (b.total > 0) - (a.total > 0) || (a.alt_art ? 1 : 0) - (b.alt_art ? 1 : 0)
      || cmpKeys(setSortKey(a.set_id), setSortKey(b.set_id)) || (a.number || 0) - (b.number || 0) || (a.id < b.id ? -1 : 1))[0];
  }

  const deckFromRow = r => { const c = r.content || {};
    return { id: r.id, name: r.name, notes: r.notes || "", updated: r.updated_at, leader: c.leader || null, main: c.main || {}, active: c.active !== false }; };
  const deckCards = d => { const o = []; if (d.leader) o.push([d.leader, 1]); for (const [cid, q] of Object.entries(d.main || {})) o.push([cid, q]); return o; };

  function validate(deck, byId, owned) {
    const checks = [], add = (ok, text, level = "error") => checks.push({ ok: !!ok, level, text });
    const leader = byId[deck.leader];
    const main = Object.fromEntries(Object.entries(deck.main || {}).filter(([cid]) => byId[cid]));
    const n = sum(main);
    add(leader, "Leader : " + (leader ? leader.name : "choisis un Leader"));
    if (n <= 50) add(n === 50, `Main deck : ${n}/50 cartes`); else add(false, `Main deck : ${n} cartes (il en faut exactement 50)`);
    const leadersIn = Object.keys(main).filter(c => byId[c].kind === "leader").map(c => byId[c].name);
    add(!leadersIn.length, !leadersIn.length ? "Aucun Leader dans le main deck" : "Un Leader ne va pas dans le main deck : " + [...new Set(leadersIn)].join(", "));
    const per = new Map();
    for (const [cid, q] of Object.entries(main)) { const k = key(byId[cid]), cur = per.get(k) || [byId[cid].name, 0]; per.set(k, [cur[0], cur[1] + q]); }
    const over = [...per].filter(([, [, q]]) => q > 4).map(([k, [nm, q]]) => `${q}× ${nm} (${k})`);
    add(!over.length, !over.length ? "4 exemplaires maximum par numéro de carte (tous arts confondus)" : "Plus de 4 exemplaires : " + over.slice(0, 6).join(", "));
    if (leader) {
      const lc = new Set(leader.domains.map(norm));
      const off = Object.keys(main).filter(c => !byId[c].domains.some(d => lc.has(norm(d)))).map(c => byId[c].name);
      add(!off.length, !off.length ? `Toutes les cartes ont une couleur du Leader (${leader.domains.join(" / ")})` : "Mauvaise couleur pour ce Leader : " + [...new Set(off)].sort().slice(0, 6).join(", "));
    }
    // banned cards (web/js/bans.js; not loaded in the scanner)
    const B = root.RB_BANS, ban = B && B.checks("onepiece", Object.keys(main).map(c => byId[c]).concat(leader || []));
    if (ban) ban.lines.forEach(([ok, text]) => add(ok, text));

    const need = new Map();
    for (const [cid, q] of Object.entries(main)) { const c = byId[cid], k = key(c); need.set(k, [c.name, (need.has(k) ? need.get(k)[1] : 0) + q]); }
    if (leader) { const k = key(leader); need.set(k, [leader.name, (need.has(k) ? need.get(k)[1] : 0) + 1]); }
    const missing = [];
    for (const [k, [nm, q]] of need) { const have = owned[k] || 0; if (have < q) missing.push({ name: `${nm} (${k})`, need: q, have }); }
    add(!missing.length, !missing.length ? "Tu possèdes toutes les cartes de ce deck" : `Il manque ${missing.reduce((a, m) => a + m.need - m.have, 0)} carte(s) dans ta collection`, "warn");
    return { checks, missing, legal: checks.filter(c => c.level === "error").every(c => c.ok), ...(ban && { banned: ban.count, bannedPairs: ban.pairs }), counts: { main: n, leader: leader ? 1 : 0 } };
  }

  function summary(deck, byId, owned) {
    const rep = validate(deck, byId, owned), leader = byId[deck.leader];
    return { id: deck.id, name: deck.name, updated: deck.updated, counts: rep.counts, legal: rep.legal,
      issues: rep.checks.filter(c => !c.ok && c.level === "error").length, missing: rep.missing.reduce((a, m) => a + m.need - m.have, 0),
      legend: leader ? { name: leader.name, image: leader.image } : null, domains: leader ? leader.domains : [], ...(rep.banned !== undefined && { banned: rep.banned, bannedPairs: rep.bannedPairs }) };
  }

  // "1xOP01-001" for the leader, then "4xOP01-016" ... (the format deck simulators use). One line per card number.
  function exportText(deck, byId) {
    const lines = [], agg = new Map();
    if (byId[deck.leader]) lines.push("1x" + key(byId[deck.leader]));
    for (const [cid, q] of Object.entries(deck.main || {})) if (byId[cid]) agg.set(key(byId[cid]), (agg.get(key(byId[cid])) || 0) + q);
    for (const [k, q] of agg) lines.push(`${q}x${k}`);
    return lines.join("\n") + "\n";
  }

  // accepts "4xOP01-016", "4 OP01-016", "4 Monkey.D.Luffy"; the first Leader line becomes the leader
  function importText(text, byId) {
    const byBase = new Map(), byName = new Map();
    for (const c of Object.values(byId)) {
      const k = key(c); if (!byBase.has(k)) byBase.set(k, []); byBase.get(k).push(c);
      const n = norm(c.name); if (!byName.has(n)) byName.set(n, []); byName.get(n).push(c);
    }
    const deck = { name: "Imported deck", notes: "", leader: null, main: {} }, unknown = [];
    for (const raw of text.split(/\r?\n/)) {
      const line = raw.trim(); if (!line || /^(leader|main|deck|don)[a-z ]*:?$/i.test(line)) continue;
      const m = line.match(/^(\d+)\s*[xX]?\s*(.+?)\s*$/);
      if (!m) { unknown.push(line); continue; }
      const q = parseInt(m[1], 10), tok = m[2].toUpperCase().replace(/\s+/g, "");
      const list = byBase.get(tok) || byName.get(norm(m[2]));
      if (!list) { unknown.push(line); continue; }
      const c = bestPrinting(list);
      if (c.kind === "leader") { if (!deck.leader) deck.leader = c.id; }
      else deck.main[c.id] = (deck.main[c.id] || 0) + q;
    }
    return { deck, unknown };
  }

  function cleanDeck(d) {
    const main = {};
    for (const [k, v] of Object.entries(d.main || {})) { const n = Math.max(0, Math.min(99, parseInt(v, 10) || 0)); if (n > 0) main[String(k)] = n; }
    return { name: ((d.name || "Deck sans nom").trim().slice(0, 80)) || "Deck sans nom", notes: (d.notes || "").slice(0, 5000),
      content: { leader: d.leader || null, main, ...(d.active === false && { active: false }) } };
  }

  const api = { GROUP_LABELS, groupOf, baseOf, key, setSortKey, cmpKeys, cardFrom, bestPrinting, deckFromRow, deckCards, validate, summary, exportText, importText, cleanDeck };
  root.RULES_OP = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);