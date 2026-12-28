// One Piece deck editor: 1 Leader + 50 cards, max 4 per card number, colours must match the Leader.
const $ = s => document.querySelector(s);
const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const DID = new URLSearchParams(location.search).get("id");
const OP = window.RULES_OP;
let deck, report, cards = [], byId = {}, groups = {}, owned = {};
let poolLimit = 100, saveTimer = null, saveSeq = 0, dirty = false;

const key = c => OP.key(c);
function initData(list) {
  cards = list; byId = {}; groups = {}; owned = {};
  list.forEach(c => { byId[c.id] = c; (groups[key(c)] ||= []).push(c); owned[key(c)] = (owned[key(c)] || 0) + c.total; });
  Object.values(groups).forEach(g => g.sort((a, b) => OP.cmpKeys(OP.setSortKey(a.set_id), OP.setSortKey(b.set_id)) || (a.id < b.id ? -1 : 1)));
}
const isLeader = c => c.kind === "leader";
const leaderColours = () => { const l = byId[deck.leader]; return l ? new Set(l.domains.map(d => d.toLowerCase())) : null; };
const fits = c => { const s = leaderColours(); return !s || c.domains.some(d => s.has(d.toLowerCase())); };
const copiesOf = k => Object.entries(deck.main).reduce((a, [id, q]) => a + (byId[id] && key(byId[id]) === k ? q : 0), 0);
const total = () => Object.values(deck.main).reduce((a, b) => a + b, 0);
const printings = c => groups[key(c)] || [c];
function toast(msg) { const t = $("#toast"); t.textContent = msg; t.classList.remove("hidden"); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.add("hidden"), 2200); }

function changed() { render(); renderPool(); scheduleSave(); }
function addCard(c) {
  if (isLeader(c)) { deck.leader = c.id; return changed(); }
  if (!deck.leader) return toast("Choisis d'abord un Leader");
  if (copiesOf(key(c)) >= 4) return toast("4 exemplaires maximum par numéro de carte");
  if (total() >= 50) return toast("Le main deck a déjà 50 cartes");
  deck.main[c.id] = (deck.main[c.id] || 0) + 1; changed();
}
function removeOne(zone, id) {
  if (zone === "leader") deck.leader = null;
  else { deck.main[id] = (deck.main[id] || 0) - 1; if (deck.main[id] <= 0) delete deck.main[id]; }
  changed();
}
function cycleVersion(zone, id) {
  const list = printings(byId[id]); if (list.length < 2) return;
  const next = list[(list.findIndex(c => c.id === id) + 1) % list.length].id;
  if (zone === "leader") deck.leader = next;
  else { deck.main[next] = (deck.main[next] || 0) + deck.main[id]; delete deck.main[id]; }
  changed();
}

function tile(c, { qty = 0, zone } = {}) {
  const bad = qty && zone === "main" && (owned[key(c)] || 0) < copiesOf(key(c)) ? " bad" : "";
  const side = [];
  if (zone === "main") side.push(`<button data-act="add" title="En ajouter un">+</button>`);
  if (printings(c).length > 1) side.push(`<button data-act="ver" title="Changer d'art / de version">⟳</button>`);
  return `<div class="tile" data-id="${esc(c.id)}" data-zone="${zone}">
    <div class="imgwrap">${RB_BANS.badge(RB.game, c)}<button class="zoombtn" data-zoom title="Agrandir">🔍</button>${c.image ? `<img loading="lazy" src="${c.image}">` : `<div class="noimg">${esc(c.name)}</div>`}
      ${c.energy != null && !isLeader(c) ? `<span class="cost">${c.energy}</span>` : ""}${qty ? `<span class="qty${bad}" title="${bad ? "Tu en as " + (owned[key(c)] || 0) : ""}">${qty}</span>` : ""}
      <div class="tbtns"><button data-act="rm" title="En retirer un">×</button></div><div class="abtns">${side.join("")}</div></div>
    <div class="tname" title="${esc(c.name)}">${esc(c.name)}</div><div class="tcode">${esc(c.id)}</div></div>`;
}

function render() {
  const l = byId[deck.leader];
  $("#top").innerHTML = `<div class="zone"><div class="zlabel">LEADER</div>${l ? tile(l, { qty: 1, zone: "leader" }) : `<div class="tile empty" data-act="pick-leader"><div class="imgwrap"><div class="noimg">+ Choisir un Leader</div></div></div>`}</div>
    <div class="zone"><div class="zlabel">DECK <span>${total()}/50</span></div><div class="hint" style="max-width:260px">${l ? `${esc(l.name)} · ${esc(l.domains.join(" / "))}${l.life != null ? ` · Life ${esc(l.life)}` : ""}` : "Choisis un Leader, puis ajoute 50 cartes."}</div></div>`;
  const secs = { character: [], event: [], stage: [], other: [] };
  Object.entries(deck.main).forEach(([id, q]) => { const c = byId[id]; if (c) secs[secs[c.kind] ? c.kind : "other"].push([c, q]); });
  const sortE = (a, b) => ((a[0].energy ?? 99) - (b[0].energy ?? 99)) || a[0].name.localeCompare(b[0].name);
  $("#sections").innerHTML = [["character", "CHARACTERS"], ["event", "EVENTS"], ["stage", "STAGES"], ["other", "AUTRES"]].map(([k, label]) => {
    const list = secs[k].sort(sortE), n = list.reduce((a, [, q]) => a + q, 0); if (!n) return "";
    return `<details class="sec" open><summary>${label} <b>${n}</b></summary><div class="row wrap">${list.map(([c, q]) => tile(c, { qty: q, zone: "main" })).join("")}</div></details>`;
  }).join("");
  renderValidation();
}

function renderValidation() {
  if (!report) return;
  const bad = report.checks.filter(c => !c.ok && c.level === "error").length;
  const curve = Array(11).fill(0);
  Object.entries(deck.main).forEach(([id, q]) => { const c = byId[id]; if (c && c.energy != null) curve[Math.min(10, c.energy)] += q; });
  const mx = Math.max(1, ...curve);
  $("#validation").innerHTML = `<div class="vhead ${report.legal ? "ok" : "bad"}">${report.legal ? "✓ Deck légal" : `✕ ${bad} problème${bad > 1 ? "s" : ""} à corriger`}<span class="hint"> Main ${report.counts.main}/50</span></div>
    <div class="vwrap"><ul class="vlist">${report.checks.map(c => `<li class="${c.ok ? "ok" : c.level === "warn" ? "warn" : "bad"}">${c.ok ? "✓" : c.level === "warn" ? "⚠" : "✕"} ${esc(c.text)}</li>`).join("")}</ul>
    <div class="curve" title="Courbe de coût du main deck">${curve.map((n, i) => `<div class="cbar"><i style="height:${70 * n / mx}px"></i><b>${n || ""}</b><span>${i === 10 ? "10" : i}</span></div>`).join("")}</div></div>
    ${report.missing.length ? `<details class="missing"><summary>Manquantes dans ta collection (${report.missing.reduce((a, m) => a + m.need - m.have, 0)})</summary>
      ${report.missing.map(m => `<div>${m.need - m.have}× ${esc(m.name)} <span class="hint">(tu en as ${m.have} sur ${m.need})</span></div>`).join("")}</details>` : ""}`;
}

function renderPool() {
  const q = $("#q").value.trim().toLowerCase(), type = $("#ptype").value, col = $("#pdom").value, set = $("#pset").value;
  const fit = $("#fit").checked, ownedOnly = $("#ownedOnly").checked;
  let list = Object.values(groups).map(g => { const p = set ? g.filter(c => c.set_id === set) : g; return p.length ? OP.bestPrinting(p) : null; })
    .filter(Boolean).filter(c => {
      if (q && !c.name.toLowerCase().includes(q) && !c.id.toLowerCase().includes(q)) return false;
      if (type && c.kind !== type) return false;
      if (col && !c.domains.includes(col)) return false;
      if (fit && !isLeader(c) && !fits(c)) return false;
      if (ownedOnly && !(owned[key(c)] > 0)) return false;
      return true;
    });
  list.sort((a, b) => (isLeader(b) - isLeader(a)) * (type === "leader" ? 0 : 0) || ((a.energy ?? 99) - (b.energy ?? 99)) || a.name.localeCompare(b.name));
  $("#pool").innerHTML = list.slice(0, poolLimit).map(c => {
    const inDeck = isLeader(c) ? (deck.leader && key(byId[deck.leader]) === key(c) ? 1 : 0) : copiesOf(key(c)), own = owned[key(c)] || 0;
    return `<div class="tile ${inDeck >= 4 ? "maxed" : ""}" data-id="${esc(c.id)}" data-zone="pool" title="${esc(c.name)}">
      <div class="imgwrap">${RB_BANS.badge(RB.game, c)}<button class="zoombtn" data-zoom title="Agrandir">🔍</button>${c.image ? `<img loading="lazy" src="${c.image}">` : `<div class="noimg">${esc(c.name)}</div>`}
      ${c.energy != null && !isLeader(c) ? `<span class="cost">${c.energy}</span>` : ""}${inDeck ? `<span class="qty">${inDeck}</span>` : ""}<span class="own${own ? "" : " none"}">j'ai ${own}</span></div>
      <div class="tname">${esc(c.name)}</div><div class="tcode">${esc(key(c))}</div></div>`;
  }).join("") || `<div class="hint" style="padding:12px"><b>Aucune carte ne correspond</b> <button id="clearFilters" style="margin-left:8px">Effacer tous les filtres</button></div>`;
  $("#moreBtn").classList.toggle("hidden", list.length <= poolLimit);
}

document.addEventListener("click", e => {
  const zb = e.target.closest("[data-zoom]");
  if (zb) { const zt = zb.closest("[data-id]"), zc = byId[zt.dataset.id]; return RB.zoom(zc, [...document.querySelectorAll(".tile[data-id]")].map(n => byId[n.dataset.id]).filter(Boolean)); }
    if (e.target.id === "clearFilters") { $("#q").value = ""; $("#ptype").value = ""; $("#pdom").value = ""; $("#pset").value = ""; $("#fit").checked = false; $("#ownedOnly").checked = false; poolLimit = 100; return renderPool(); }
  const pick = e.target.closest("[data-act=pick-leader]");
  if (pick) { $("#ptype").value = "leader"; $("#fit").checked = false; poolLimit = 100; renderPool(); return $("#pool").scrollIntoView({ block: "nearest" }); }
  const t = e.target.closest(".tile"); if (!t || !t.dataset.id) return;
  const id = t.dataset.id, zone = t.dataset.zone, act = e.target.dataset.act;
  if (zone === "pool") return addCard(byId[id]);
  if (act === "rm") removeOne(zone, id); else if (act === "add") addCard(byId[id]); else if (act === "ver") cycleVersion(zone, id);
});
["q", "ptype", "pdom", "pset", "fit", "ownedOnly"].forEach(i => $("#" + i).addEventListener("input", () => { poolLimit = 100; renderPool(); }));
$("#moreBtn").onclick = () => { poolLimit += 100; renderPool(); };
$("#deckName").oninput = e => { deck.name = e.target.value; scheduleSave(); };
$("#notes").oninput = e => { deck.notes = e.target.value; scheduleSave(); };
$("#saveBtn").onclick = () => save();
$("#exportBtn").onclick = async () => { await save(); $("#exportText").value = await RB.exportDeck(DID); $("#modal").classList.remove("hidden"); };
$("#closeModal").onclick = () => $("#modal").classList.add("hidden");
$("#copyBtn").onclick = async () => { try { await navigator.clipboard.writeText($("#exportText").value); toast("Copié"); } catch (e) { $("#exportText").select(); } };

const setState = t => $("#saveState").textContent = t;
function scheduleSave() { dirty = true; setState("Pas encore enregistré…"); clearTimeout(saveTimer); saveTimer = setTimeout(save, 600); }
async function save() {
  clearTimeout(saveTimer); dirty = false; const seq = ++saveSeq; setState("Enregistrement…");
  try { const d = await RB.saveDeck(DID, deck); if (seq === saveSeq) { report = d.report; renderValidation(); setState("Enregistré ✓ " + new Date().toLocaleTimeString("fr-FR")); } }
  catch (e) { dirty = true; setState("Échec ✕ " + RB.errText(e)); }
}
window.addEventListener("pagehide", () => { if (dirty) save(); });
window.addEventListener("beforeunload", e => { if (dirty) { e.preventDefault(); e.returnValue = ""; } });

(async function () {
  if (!DID) { location.href = "decks.html"; return; }
  await RB.ready;
  const [list, d] = await Promise.all([RB.allCards(), RB.getDeck(DID)]);
  if (!d) { location.href = "decks.html"; return; }
  initData(list); deck = d.deck; report = d.report;
  if (!cards.length) { $("#banner").innerHTML = "⚠ Pas encore de cartes One Piece dans le catalogue. Lance <code>./run.sh onepiece</code> dans le dossier du scanner, puis recharge la page."; $("#banner").classList.remove("hidden"); }
  $("#deckName").value = deck.name; $("#notes").value = deck.notes || "";
  $("#pdom").innerHTML += [...new Set(cards.flatMap(c => c.domains))].sort().map(x => `<option>${esc(x)}</option>`).join("");
  $("#pset").innerHTML += [...new Set(cards.map(c => c.set_id))].sort((a, b) => OP.cmpKeys(OP.setSortKey(a), OP.setSortKey(b))).map(x => `<option>${esc(x)}</option>`).join("");
  setState("Enregistré ✓"); render(); renderPool();
})();