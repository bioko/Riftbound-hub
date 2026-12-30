const $ = s => document.querySelector(s);
const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const DID = new URLSearchParams(location.search).get("id");
const DOMCOL = { fury: "#e5533d", calm: "#3fae7a", mind: "#3a8dde", body: "#e8933a", chaos: "#9b59d0", order: "#e6c84a", colorless: "#8a93a8" };
let deck, report, cards = [], byId = {}, groups = {}, owned = {};
let addTo = "main", poolLimit = 100, saveTimer = null, saveSeq = 0, dirty = false;
const openSec = { unit: true, spell: true, gear: true, other: true, side: true };
const nm = c => RULES.key(c);             // "the same card", any art or promo version

// ---------- data helpers ----------
const promo = c => /promo/i.test(c.set_label || "");
const printingsOf = c => (groups[nm(c)] || [c]);
const bestPrinting = RULES.bestPrinting;
function initData(list) {
  cards = list.filter(c => c.kind !== "token"); byId = {}; groups = {}; owned = {};
  list.forEach(c => byId[c.id] = c);
  cards.forEach(c => { (groups[nm(c)] ||= []).push(c); owned[nm(c)] = (owned[nm(c)] || 0) + c.total; });
  Object.values(groups).forEach(g => g.sort((a, b) => (a.set_id > b.set_id ? 1 : -1) || (a.number || 0) - (b.number || 0)));
}
const identity = () => { const l = byId[deck.legend]; return l ? new Set(l.domains.map(d => d.toLowerCase())) : null; };
const fits = c => { const id = identity(); return !id || c.domains.every(d => id.has(d.toLowerCase()) || d.toLowerCase() === "colorless"); };
function copiesOf(name) {
  const n = RULES.nameKey(name); let t = 0;
  const ch = byId[deck.champion]; if (ch && nm(ch) === n) t++;
  for (const z of ["main", "side"]) for (const [id, q] of Object.entries(deck[z])) if (byId[id] && nm(byId[id]) === n) t += q;
  return t;
}
const runeTotal = () => Object.values(deck.runes).reduce((a, b) => a + b, 0);
const code = c => { const p = c.id.split("-"); return p.length >= 3 ? `${p[0].toUpperCase()}-${p[1]}/${p.slice(2).join("-")}` : c.id.toUpperCase(); };
const costOf = c => ["unit", "spell", "gear"].includes(c.kind) && c.energy != null ? c.energy : null;

function toast(msg) { const t = $("#toast"); t.textContent = msg; t.classList.remove("hidden"); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.add("hidden"), 2200); }

// ---------- mutations ----------
function changed() { render(); renderPool(); scheduleSave(); }
function addCard(c, zone) {
  if (c.kind === "legend") deck.legend = c.id;
  else if (c.kind === "battlefield") {
    if (deck.battlefields.some(id => byId[id] && nm(byId[id]) === nm(c))) return toast("Ce Battlefield est déjà dans le deck");
    if (deck.battlefields.length >= 3) return toast("3 Battlefields maximum");
    deck.battlefields.push(c.id);
  } else if (c.kind === "rune") {
    if (runeTotal() >= 12) return toast("12 runes maximum");
    deck.runes[c.id] = (deck.runes[c.id] || 0) + 1;
  } else {
    if (copiesOf(c.name) >= 3) return toast("3 exemplaires maximum par nom de carte (sideboard compris)");
    deck[zone || addTo][c.id] = (deck[zone || addTo][c.id] || 0) + 1;
  }
  changed();
}
function removeOne(zone, id) {
  if (zone === "legend" || zone === "champion") deck[zone] = null;
  else if (zone === "battlefield") deck.battlefields = deck.battlefields.filter(x => x !== id);
  else { deck[zone][id] = (deck[zone][id] || 0) - 1; if (deck[zone][id] <= 0) delete deck[zone][id]; }
  changed();
}
function cycleVersion(zone, id) {
  const list = printingsOf(byId[id]); if (list.length < 2) return;
  const next = list[(list.findIndex(c => c.id === id) + 1) % list.length].id;
  if (zone === "legend" || zone === "champion") deck[zone] = next;
  else if (zone === "battlefield") deck.battlefields = deck.battlefields.map(x => x === id ? next : x);
  else { deck[zone][next] = (deck[zone][next] || 0) + deck[zone][id]; delete deck[zone][id]; }
  changed();
}
function makeChampion(id) {
  const c = byId[id], l = byId[deck.legend];
  if (!l) return toast("Choisis d'abord une Legend");
  if (!RULES.canBeChosen(c, l)) return toast(`${c.name} ne va pas avec ta Legend : il faut le même champion`);
  if (copiesOf(c.name) >= 3 && !(byId[deck.champion] && nm(byId[deck.champion]) === nm(c))) return toast("3 exemplaires maximum par nom de carte");
  deck.champion = id;
  if ($("#ptype").value === "chosen") $("#ptype").value = "";      // chosen: back to the normal list
  changed();
}
function moveOne(zone, id) {
  const to = zone === "main" ? "side" : "main", c = byId[id];
  deck[zone][id]--; if (deck[zone][id] <= 0) delete deck[zone][id];
  deck[to][id] = (deck[to][id] || 0) + 1; changed();
}
function runeStep(id, d) {
  if (!byId[id]) return;
  if (d > 0) {
    if (runeTotal() >= 12) return toast("12 runes maximum");
    deck.runes[id] = (deck.runes[id] || 0) + 1;
  } else {
    if (!deck.runes[id]) return;
    deck.runes[id]--; if (deck.runes[id] <= 0) delete deck.runes[id];
  }
  changed();
}

// ---------- rendering the deck ----------
function tile(c, { qty = 0, zone, extra = "" } = {}) {
  const cost = costOf(c), bad = qty && zone !== "runes" && (owned[nm(c)] || 0) < copiesOf(c.name) && zone !== "legend" && zone !== "battlefield" ? " bad" : "";
  const btns = [`<button data-act="rm" title="En retirer un">×</button>`];
  const side = [];
  if (["main", "side", "rune"].includes(zone)) side.push(`<button data-act="add" title="En ajouter un">+</button>`);
  if (zone === "main" || zone === "side") side.push(`<button data-act="mv" title="En déplacer un vers le ${zone === "main" ? "sideboard" : "main deck"}">⇄</button>`);
  if (zone === "main" && RULES.canBeChosen(c, byId[deck.legend])) side.push(`<button data-act="champ" title="Choisir comme Chosen Champion">★</button>`);
  if (printingsOf(c).length > 1) side.push(`<button data-act="ver" title="Changer de version / d'art">⟳</button>`);
  return `<div class="tile ${c.orientation === "landscape" ? "land" : ""}" data-id="${esc(c.id)}" data-zone="${zone}">
    <div class="imgwrap">${RB_BANS.badge(RB.game, c)}<button class="zoombtn" data-zoom title="Agrandir">🔍</button>${c.image ? `<img loading="lazy" src="${c.image}">` : `<div class="noimg">${esc(c.name)}</div>`}
      ${cost != null ? `<span class="cost">${cost}</span>` : ""}${qty ? `<span class="qty${bad}" title="${bad ? "Tu en as " + (owned[nm(c)] || 0) : ""}">${qty}</span>` : ""}
      <div class="tbtns">${btns.join("")}</div><div class="abtns">${side.join("")}</div></div>
    <div class="tname" title="${esc(c.name)}">${esc(c.name)}</div><div class="tcode">${esc(code(c))}</div>${extra}</div>`;
}
const empty = (label, act) => `<div class="tile empty" data-act="${act}"><div class="imgwrap"><div class="noimg">+ ${label}</div></div></div>`;

// Runes: one tile per colour showing the art you picked, with a counter under it.
const runePick = {};                       // UI-only: art chosen for a colour while none of it is in the deck yet
const rdom = c => (c.domains[0] || "").toLowerCase();
function runePrintings() {
  const idn = identity();
  return cards.filter(c => c.kind === "rune" && (c.domains.some(d => idn.has(d.toLowerCase())) || deck.runes[c.id]));
}
const bestOwned = list => [...list].sort((a, b) => b.total - a.total || (promo(a) ? 1 : 0) - (promo(b) ? 1 : 0)
  || (a.alt_art ? 1 : 0) - (b.alt_art ? 1 : 0) || a.set_id.localeCompare(b.set_id) || (a.number || 0) - (b.number || 0))[0];

function runeTile(c, nArts) {
  const n = deck.runes[c.id] || 0;
  return `<div class="runetile ${n ? "on" : ""} ${c.orientation === "landscape" ? "land" : ""}" data-rid="${esc(c.id)}">
    <div class="imgwrap" title="Clique pour en ajouter une">${c.image ? `<img loading="lazy" src="${c.image}">` : `<div class="noimg">${esc(c.name)}</div>`}
      ${n ? `<span class="qty">${n}</span>` : ""}<span class="own${c.total ? "" : " none"}">j'ai ${c.total}</span></div>
    <div class="rctl"><button data-rid="${esc(c.id)}" data-d="-1" ${n ? "" : "disabled"}>−</button><b>${n}</b><button data-rid="${esc(c.id)}" data-d="1">+</button></div>
    <div class="tname" title="${esc(c.name)}">${esc(c.name)}</div><div class="tcode">${esc(c.set_id)} ${esc(c.number_text)}</div>
    ${nArts > 1 ? `<button class="chart" data-rchange="${esc(c.id)}">Changer l'art</button>` : ""}</div>`;
}

function runesPanel() {
  if (!byId[deck.legend]) return `<div class="hint">Choisis une Legend pour voir ses runes.</div>`;
  const all = runePrintings(), idn = [...identity()], byDom = {};
  all.forEach(c => (byDom[rdom(c)] ||= []).push(c));
  const doms = [...idn.filter(d => byDom[d]), ...Object.keys(byDom).filter(d => !idn.includes(d))];
  if (!doms.length) return `<div class="hint">Aucune rune trouvée pour cette Legend.</div>`;
  return doms.map(d => {
    const list = byDom[d]; let tiles = list.filter(c => deck.runes[c.id]);
    if (!tiles.length) tiles = [list.includes(byId[runePick[d]]) ? byId[runePick[d]] : bestOwned(list)];
    const inDeck = tiles.some(c => deck.runes[c.id]);
    return `<div class="rgroup" style="--col:${DOMCOL[d] || "#888"}"><div class="rglabel">${RB.icon(d)}${esc(list[0].domains[0])}</div>
      <div class="rgtiles">${tiles.map(c => runeTile(c, list.length)).join("")}
      ${inDeck && list.length > tiles.length ? `<button class="addart" data-radd="${esc(d)}" title="Utiliser un deuxième art pour cette couleur">＋ un autre art</button>` : ""}</div></div>`;
  }).join("");
}

function openRunePicker(dom, currentId) {
  let el = $("#runePicker");
  if (!el) {
    el = document.createElement("div"); el.id = "runePicker"; el.className = "popup hidden"; document.body.appendChild(el);
    el.addEventListener("click", ev => {
      const t = ev.target.closest("[data-pick]");
      if (t) return choosePrinting(el.dataset.dom, el.dataset.cur, t.dataset.pick);
      if (ev.target === el || ev.target.id === "pickClose") el.classList.add("hidden");
    });
  }
  el.dataset.dom = dom; el.dataset.cur = currentId || "";
  const list = runePrintings().filter(c => rdom(c) === dom)
    .sort((a, b) => b.total - a.total || (a.alt_art ? 1 : 0) - (b.alt_art ? 1 : 0) || a.set_id.localeCompare(b.set_id) || (a.number || 0) - (b.number || 0));
  el.innerHTML = `<div class="modalbox wide"><h3 style="margin-top:0">${currentId ? "Changer l'art" : "Ajouter un autre art"} : rune ${esc(dom)}</h3>
    <div class="pickgrid">${list.map(c => `<div class="ptile ${c.id === currentId ? "cur" : ""}" data-pick="${esc(c.id)}">
      <div class="imgwrap">${c.image ? `<img loading="lazy" src="${c.image}">` : `<div class="noimg">${esc(c.name)}</div>`}<span class="own${c.total ? "" : " none"}">j'ai ${c.total}</span></div>
      <div class="tname" title="${esc(c.name)}">${esc(c.name)}</div><div class="tcode">${esc(c.set_id)} ${esc(c.number_text)}</div></div>`).join("")}</div>
    <div class="pbtns"><button id="pickClose">Fermer</button></div></div>`;
  el.classList.remove("hidden");
}
function choosePrinting(dom, cur, id) {
  $("#runePicker").classList.add("hidden");
  if (cur) {
    if (cur === id) return;
    const q = deck.runes[cur] || 0;
    if (q) { delete deck.runes[cur]; deck.runes[id] = (deck.runes[id] || 0) + q; } else runePick[dom] = id;
  } else {
    if (runeTotal() >= 12) return toast("12 runes maximum");
    deck.runes[id] = (deck.runes[id] || 0) + 1;
  }
  changed();
}

function render() {
  const l = byId[deck.legend], ch = byId[deck.champion];
  const bfs = deck.battlefields.map(i => byId[i]).filter(Boolean);
  $("#top").innerHTML = `
    <div class="zone"><div class="zlabel"><i>${RB.icon("legend")}LEGEND</i></div>${l ? tile(l, { qty: 1, zone: "legend" }) : empty("Choisir une Legend", "pick-legend")}</div>
    <div class="zone"><div class="zlabel"><i>${RB.icon("champion")}CHAMPION</i></div>${ch ? tile(ch, { qty: 1, zone: "champion" }) : empty("Chosen Champion", "pick-champ")}</div>
    <div class="zone"><div class="zlabel"><i>${RB.icon("battlefield")}BATTLEFIELD</i> <span>${bfs.length}/3</span></div><div class="row">
      ${bfs.map(c => tile(c, { qty: 1, zone: "battlefield" })).join("")}${bfs.length < 3 ? empty("Battlefield", "pick-bf") : ""}</div></div>
    <div class="zone runezone"><div class="zlabel"><i>${RB.icon("rune")}RUNE</i> <span>${runeTotal()}/12</span></div><div class="runes">${runesPanel()}</div></div>`;

  const secs = { unit: [], spell: [], gear: [], other: [] };
  Object.entries(deck.main).forEach(([id, q]) => { const c = byId[id]; if (c) (secs[secs[c.kind] ? c.kind : "other"]).push([c, q]); });
  const sortE = (a, b) => ((a[0].energy ?? 99) - (b[0].energy ?? 99)) || a[0].name.localeCompare(b[0].name);
  const sec = (key, label, list, zone) => {
    list.sort(sortE); const n = list.reduce((a, [, q]) => a + q, 0);
    if (!n && key !== "side") return "";
    return `<details class="sec" data-sec="${key}" ${openSec[key] ? "open" : ""}><summary>${RB.icon(key)}${label} <b>${n}${key === "side" ? "/10" : ""}</b></summary>
      <div class="row wrap">${list.map(([c, q]) => tile(c, { qty: q, zone })).join("") || `<span class="hint">Vide : règle « Ajouter au » sur Sideboard pour le remplir.</span>`}</div></details>`;
  };
  const side = Object.entries(deck.side).map(([id, q]) => [byId[id], q]).filter(([c]) => c);
  $("#sections").innerHTML = sec("unit", "UNIT", secs.unit, "main") + sec("spell", "SPELL", secs.spell, "main") + sec("gear", "GEAR", secs.gear, "main")
    + sec("other", "AUTRES", secs.other, "main") + sec("side", "SIDEBOARD", side, "side");
  renderValidation();
}

function renderValidation() {
  if (!report) return;
  const bad = report.checks.filter(c => !c.ok && c.level === "error").length;
  const curve = Array(8).fill(0);
  const add = (c, q) => { if (c && costOf(c) != null) curve[Math.min(7, costOf(c))] += q; };
  Object.entries(deck.main).forEach(([id, q]) => add(byId[id], q)); add(byId[deck.champion], 1);
  const mx = Math.max(1, ...curve);
  $("#validation").innerHTML = `<div class="vhead ${report.legal ? "ok" : "bad"}">${report.legal ? "✓ Deck légal" : `✕ ${bad} problème${bad > 1 ? "s" : ""} à corriger`}
      <span class="hint"> Main ${report.counts.main}/40 · Runes ${report.counts.runes}/12 · Battlefields ${report.counts.battlefields}/3</span></div>
    <div class="vwrap"><ul class="vlist">${report.checks.map(c => `<li class="${c.ok ? "ok" : c.level === "warn" ? "warn" : "bad"}">${c.ok ? "✓" : c.level === "warn" ? "⚠" : "✕"} ${esc(c.text)}</li>`).join("")}</ul>
    <div class="curve" title="Courbe de coût en Energy du main deck">${curve.map((n, i) => `<div class="cbar"><i style="height:${(70 * n / mx)}px"></i><b>${n || ""}</b><span>${i === 7 ? "7+" : i}</span></div>`).join("")}</div></div>
    ${report.missing.length ? `<details class="missing"><summary>Manquantes dans ta collection (${report.missing.reduce((a, m) => a + m.need - m.have, 0)})</summary>
      ${report.missing.map(m => `<div>${m.need - m.have}× ${esc(m.name)} <span class="hint">(tu en as ${m.have} sur ${m.need})</span></div>`).join("")}</details>` : ""}`;
}

// ---------- pool ----------
function emptyPool(f) {
  const active = [];
  if (f.q) active.push(`recherche « ${esc(f.q)} »`);
  if (f.type) active.push("type : " + esc($("#ptype").selectedOptions[0].textContent));
  if (f.dom) active.push("domaine : " + esc(f.dom));
  if (f.set) active.push("set : " + esc(f.set));
  if (f.fit) active.push("compatible avec ta Legend" + (deck.legend ? ` (${esc(byId[deck.legend].name)}: ${esc(byId[deck.legend].domains.join(" + ") || "aucun domaine dans les données")})` : ""));
  if (f.ownedOnly) active.push("seulement tes cartes");
  let why = "";
  if (f.type === "champion" && !cards.some(c => c.is_champion)) why = `<p class="warn">Les données ne contiennent aucune champion unit : elles viennent sûrement d'une ancienne version. Lance <code>./run.sh sync</code>, puis recharge la page.</p>`;
  else if (f.q && !cards.some(c => c.name.toLowerCase().includes(f.q))) why = `<p class="warn">Aucune carte n'a « ${esc(f.q)} » dans son nom.</p>`;
  else if (f.fit && deck.legend) why = `<p class="hint">Astuce : décoche « Compatible avec ma Legend » pour voir les cartes des autres domaines.</p>`;
  return `<div class="hint" style="padding:12px"><b>Aucune carte ne correspond</b> ${active.length ? "(" + active.join(" + ") + ")" : ""}${why}
    <button id="clearFilters" style="margin-top:8px">Effacer tous les filtres</button></div>`;
}
function renderPool() {
  const q = $("#q").value.trim().toLowerCase(), type = $("#ptype").value, dom = $("#pdom").value, set = $("#pset").value;
  const fit = $("#fit").checked, ownedOnly = $("#ownedOnly").checked;
  let list = Object.values(groups).map(g => {
    const pool = set ? g.filter(c => c.set_id === set) : g;
    return pool.length ? bestPrinting(pool) : null;
  }).filter(Boolean).filter(c => {
    if (q && !c.name.toLowerCase().includes(q)) return false;
    if (type === "chosen" ? !RULES.canBeChosen(c, byId[deck.legend]) : type === "champion" ? !c.is_champion : type && c.kind !== type) return false;
    if (dom && !c.domains.includes(dom)) return false;
    if (fit && !fits(c)) return false;
    if (ownedOnly && !(owned[nm(c)] > 0)) return false;
    return true;
  });
  list.sort((a, b) => ((a.energy ?? 99) - (b.energy ?? 99)) || a.name.localeCompare(b.name));
  const shown = list.slice(0, poolLimit);
  $("#pool").innerHTML = shown.map(c => {
    const inDeck = c.kind === "legend" ? (deck.legend && nm(byId[deck.legend]) === nm(c) ? 1 : 0) : c.kind === "rune" ? Object.entries(deck.runes).reduce((a, [id, n]) => a + (byId[id] && nm(byId[id]) === nm(c) ? n : 0), 0)
      : c.kind === "battlefield" ? deck.battlefields.filter(id => byId[id] && nm(byId[id]) === nm(c)).length : copiesOf(c.name);
    const own = owned[nm(c)] || 0, cost = costOf(c);
    return `<div class="tile ${c.orientation === "landscape" ? "land" : ""} ${inDeck >= 3 && c.kind !== "rune" ? "maxed" : ""}" data-id="${esc(c.id)}" data-zone="pool" title="${esc(c.name)}">
      <div class="imgwrap">${RB_BANS.badge(RB.game, c)}<button class="zoombtn" data-zoom title="Agrandir">🔍</button>${c.image ? `<img loading="lazy" src="${c.image}">` : `<div class="noimg">${esc(c.name)}</div>`}
      ${cost != null ? `<span class="cost">${cost}</span>` : ""}${inDeck ? `<span class="qty">${inDeck}</span>` : ""}<span class="own${own ? "" : " none"}">j'ai ${own}</span>
      ${RULES.canBeChosen(c, byId[deck.legend]) ? `<div class="abtns" style="opacity:1"><button data-act="champ" title="Choisir comme Chosen Champion">★</button></div>` : ""}</div>
      <div class="tname">${esc(c.name)}</div><div class="tcode">${esc(code(c))}</div></div>`;
  }).join("") || emptyPool({ q, type, dom, set, fit, ownedOnly });
  $("#moreBtn").classList.toggle("hidden", list.length <= poolLimit);
}

// ---------- events ----------
document.addEventListener("click", e => {
  if (e.target.id === "clearFilters") {
    $("#q").value = ""; $("#ptype").value = ""; $("#pdom").value = ""; $("#pset").value = "";
    $("#fit").checked = false; $("#ownedOnly").checked = false; poolLimit = 100; return renderPool();
  }
  const zb = e.target.closest("[data-zoom]");       // magnifier: zoom, without adding/removing the card
  if (zb) {
    const zt = zb.closest(".tile[data-id]"), box = zt.closest("#pool") || document.querySelector(".ed-main");   // arrows browse the same area (pool or deck)
    return RB.zoom(byId[zt.dataset.id], [...box.querySelectorAll(".tile[data-id]")].map(n => byId[n.dataset.id]).filter(Boolean));
  }
  const rb = e.target.closest("button[data-rid]");
  if (rb) return runeStep(rb.dataset.rid, +rb.dataset.d);
  const rt = e.target.closest(".runetile .imgwrap");
  if (rt) return runeStep(rt.closest(".runetile").dataset.rid, 1);
  const rc = e.target.closest("button[data-rchange]");
  if (rc) return openRunePicker(rdom(byId[rc.dataset.rchange]), rc.dataset.rchange);
  const ra = e.target.closest("button[data-radd]");
  if (ra) return openRunePicker(ra.dataset.radd, null);
  const pick = e.target.closest("[data-act^=pick]");
  if (pick) {
    let act = pick.dataset.act;
    if (act === "pick-champ" && !byId[deck.legend]) { act = "pick-legend"; toast("Choisis d'abord ta Legend : elle décide du champion"); }
    $("#ptype").value = { "pick-legend": "legend", "pick-champ": "chosen", "pick-bf": "battlefield" }[act];
    if (act === "pick-champ") { $("#q").value = ""; $("#pdom").value = ""; $("#pset").value = ""; $("#ownedOnly").checked = false; }     // show all of them
    $("#fit").checked = act !== "pick-legend"; poolLimit = 100; renderPool();
    return $("#pool").scrollIntoView({ block: "nearest" });
  }
  const t = e.target.closest(".tile"); if (!t || !t.dataset.id) return;
  const id = t.dataset.id, zone = t.dataset.zone, act = e.target.dataset.act;
  if (zone === "pool") return act === "champ" || $("#ptype").value === "chosen" ? makeChampion(id) : addCard(byId[id]);
  if (act === "rm") removeOne(zone, id);
  else if (act === "add") addCard(byId[id], zone === "side" ? "side" : "main");
  else if (act === "mv") moveOne(zone, id);
  else if (act === "champ") makeChampion(id);
  else if (act === "ver") cycleVersion(zone, id);
});
$("#sections").addEventListener("toggle", e => { const d = e.target; if (d.dataset && d.dataset.sec) openSec[d.dataset.sec] = d.open; }, true);
["q", "ptype", "pdom", "pset", "fit", "ownedOnly"].forEach(i => $("#" + i).addEventListener("input", () => { poolLimit = 100; renderPool(); }));
document.querySelectorAll("[name=addTo]").forEach(r => r.onchange = () => addTo = r.value);
$("#moreBtn").onclick = () => { poolLimit += 100; renderPool(); };

$("#deckName").oninput = e => { deck.name = e.target.value; scheduleSave(); };
$("#notes").oninput = e => { deck.notes = e.target.value; scheduleSave(); };
$("#saveBtn").onclick = () => save();
$("#exportBtn").onclick = async () => {
  await save();
  $("#exportText").value = await RB.exportDeck(DID);
  $("#modal").classList.remove("hidden");
};
$("#closeModal").onclick = () => $("#modal").classList.add("hidden");
$("#copyBtn").onclick = async () => { try { await navigator.clipboard.writeText($("#exportText").value); toast("Copié"); } catch (e) { $("#exportText").select(); } };

// ---------- saving ----------
const setState = t => $("#saveState").textContent = t;
function scheduleSave() { dirty = true; setState("Pas encore enregistré…"); clearTimeout(saveTimer); saveTimer = setTimeout(save, 600); }
async function save() {
  clearTimeout(saveTimer); dirty = false; const seq = ++saveSeq; setState("Enregistrement…");
  try {
    const d = await RB.saveDeck(DID, deck);
    if (seq === saveSeq) { report = d.report; renderValidation(); setState("Enregistré ✓ " + new Date().toLocaleTimeString("fr-FR")); }
  } catch (e) { dirty = true; setState("Échec ✕ " + RB.errText(e) + " (nouvel essai au prochain changement)"); }
}
window.addEventListener("pagehide", () => { if (dirty) save(); });
window.addEventListener("beforeunload", e => { if (dirty) { e.preventDefault(); e.returnValue = ""; } });

// ---------- boot ----------
(async function () {
  if (!DID) { location.href = "decks.html"; return; }
  await RB.ready;
  const [list, d] = await Promise.all([RB.allCards(), RB.getDeck(DID)]);
  if (!d) { location.href = "decks.html"; return; }
  initData(list); deck = d.deck; report = d.report;
  if (!cards.some(c => c.supertype || c.domains.length)) {
    $("#banner").innerHTML = `⚠ Il manque des informations sur les cartes (champion units, domaines, coûts) : elles viennent d'un ancien catalogue. Lance <code>./run.sh sync</code> puis <code>./run.sh publish</code> dans le dossier du scanner, puis recharge cette page.`;
    $("#banner").classList.remove("hidden");
  }
  $("#deckName").value = deck.name; $("#notes").value = deck.notes || "";
  const doms = [...new Set(cards.flatMap(c => c.domains))].sort();
  $("#pdom").innerHTML += doms.map(x => `<option>${esc(x)}</option>`).join("");
  const sets = [...new Set(cards.map(c => c.set_id))].sort();
  $("#pset").innerHTML += sets.map(x => `<option>${esc(x)}</option>`).join("");
  setState("Enregistré ✓"); render(); renderPool();
})();
