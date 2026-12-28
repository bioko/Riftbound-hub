const $ = s => document.querySelector(s);
let setId = "", sets = [], shownById = {};

const sum = list => list.reduce((a, s) => ({ cards: a.cards + s.cards, owned: a.owned + s.owned, copies: a.copies + s.copies, target: a.target + s.target }), { cards: 0, owned: 0, copies: 0, target: 0 });
const nice = s => String(s.label || "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").replace(/^(BOOSTER PACK|EXTRA BOOSTER|PREMIUM BOOSTER|STARTER DECK EX|STARTER DECK|ULTRA DECK)\s*/i, "").replace(/\s*[\(\[][^)\]]*[\)\]]\s*$/, "").replace(/^-+|-+$/g, "").trim();
const ignBar = () => (sets.ignored || setId === "ignored") ? `<div class="setbar ${setId === "ignored" ? "on" : ""}" data-id="ignored"><b>🚫 Ignored</b><small>${sets.ignored} card${sets.ignored === 1 ? "" : "s"} · not counted above</small></div>` : "";
const tradeBar = () => `<div class="setbar ${setId === "trading" ? "on" : ""}" data-id="trading"><b>⇄ Trading</b><small>${sets.trading} card${sets.trading === 1 ? "" : "s"} to trade</small></div>`;
const bar = (id, label, s) => `<div class="setbar ${setId === id ? "on" : ""}" data-id="${id}"><b>${label}</b>
    <div class="bar"><i style="width:${s.target ? (100 * s.copies / s.target) : 0}%"></i></div>
    <small>${s.owned}/${s.cards} unique · ${s.copies}/${s.target} copies</small></div>`;

async function loadSets() {
  sets = await RB.sets();
  const all = sum(sets);
  if (RB.game !== "onepiece" || !window.RULES_OP) {   // Riftbound: one box per set (whatever the number of sets)
    $("#setbars").innerHTML = bar("", "All sets", all) + sets.map(s => bar(s.set_id, `${s.label} (${s.set_id})`, s)).join("") + tradeBar() + ignBar();
    document.querySelectorAll(".setbar").forEach(el => el.onclick = () => { setId = el.dataset.id; loadSets(); loadCards(); });
    return;
  }
  // many sets (One Piece): a grouped drop-down + one progress box for what is selected
  const OP = window.RULES_OP, groups = {};
  sets.forEach(s => (groups[OP.groupOf(s.set_id)] ||= []).push(s));
  const sel = setId === "trading" ? { cards: sets.trading, owned: 0, copies: 0, target: 0 } : setId === "ignored" ? { cards: sets.ignored, owned: 0, copies: 0, target: 0 } : setId.startsWith("grp:") ? sum(groups[setId.slice(4)] || []) : setId ? sum(sets.filter(s => s.set_id === setId)) : all;
  const title = !setId ? "All sets" : setId === "trading" ? "⇄ Trading" : setId === "ignored" ? "🚫 Ignored cards" : setId.startsWith("grp:") ? OP.GROUP_LABELS[setId.slice(4)] : (s => `${s.set_id} · ${nice(s)}`)(sets.find(s => s.set_id === setId) || { set_id: setId });
  const opt = (v, t) => `<option value="${v}" ${v === setId ? "selected" : ""}>${t}</option>`;
  $("#setbars").innerHTML = `<div class="setpick"><select id="setSel" title="Choose a set">${opt("", `All sets (${all.owned}/${all.cards})`)}${opt("trading", `⇄ Trading (${sets.trading})`)}${sets.ignored || setId === "ignored" ? opt("ignored", `🚫 Ignored cards (${sets.ignored})`) : ""}
    ${Object.keys(OP.GROUP_LABELS).filter(g => groups[g]).map(g => { const t = sum(groups[g]);
      return `<optgroup label="${OP.GROUP_LABELS[g]}">${opt("grp:" + g, `All ${OP.GROUP_LABELS[g]} — ${t.owned}/${t.cards}`)}${groups[g].map(s => opt(s.set_id, `${s.set_id} · ${esc(nice(s))} — ${s.owned}/${s.cards}`)).join("")}</optgroup>`; }).join("")}</select>
    <div class="setbar on" style="min-width:260px"><b>${esc(title)}</b><div class="bar"><i style="width:${sel.target ? 100 * sel.copies / sel.target : 0}%"></i></div>
    <small>${setId === "trading" ? `${sel.cards} card${sel.cards === 1 ? "" : "s"} to trade` : setId === "ignored" ? `${sel.cards} ignored card${sel.cards === 1 ? "" : "s"} · not counted in the completion %` : `${sel.owned}/${sel.cards} unique · ${sel.copies}/${sel.target} copies`}</small></div></div>`;
  $("#setSel").onchange = e => { setId = e.target.value; loadSets(); loadCards(); };
}
const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

let setsTimer; const loadSetsSoon = () => { clearTimeout(setsTimer); setsTimer = setTimeout(loadSets, 250); };   // progress bars: refresh once the clicking pauses

function usedBadge(c) {
  if (!c.used) return "";
  const short = c.used > c.total, tip = (c.used_in || []).map(d => `${d.name} ×${d.qty}`).join("\n");
  return `<span class="usedbadge${short ? " short" : ""}" title="${tip.replace(/"/g, "&quot;")}${short ? `\nYou own ${c.total} but decks need ${c.used}` : ""}">▤ ${c.used} in ${c.used_in.length} deck${c.used_in.length > 1 ? "s" : ""}${short ? " ⚠" : ""}</span>`;
}

function tradeBtn(c) {
  if (RB.readOnly) return c.trading ? `<div class="tradebtn on">⇄ Trading</div>` : "";
  return `<button class="tradebtn${c.trading ? " on" : ""}" data-trade="${c.trading ? 0 : 1}" aria-pressed="${!!c.trading}" title="${c.trading ? "Remove from" : "Add to"} the Trading set">⇄ Trading${c.trading ? " ✓" : ""}</button>`;
}

function cardHtml(c) {
  const op = RB.game === "onepiece";                                  // One Piece cards are printed either foil or not: one counter
  const cls = c.total === 0 ? "none" : !op && c.foil >= c.max ? "gold" : c.total >= c.max ? "full" : "";
  return `<div class="ccard ${cls}" data-id="${c.id}">
    ${c.image ? `<img loading="lazy" src="${c.image}" class="${c.orientation === "landscape" ? "land" : ""}">` : `<div style="aspect-ratio:5/7"></div>`}
    ${RB.readOnly ? "" : c.ignored ? `<button class="ignbtn" data-ign="0" title="Stop ignoring this card">↺</button>` : `<button class="ignbtn" data-ign="1" title="Ignore this card (reprint: not counted in the completion %)">✕</button>`}
    ${usedBadge(c)}
    <div class="cname" title="${c.name}">${c.name}</div>
    <div class="cmeta"><span>${c.set_id} #${c.number_text}</span><span class="maxbtn" style="cursor:pointer" title="Change copy limit">${c.total}/${c.max} ✎</span></div>
    ${op ? `<div class="counter"><button data-d="n-">−</button><span>${c.total}</span><button data-d="n+">+</button><small>owned</small></div>`
      : `<div class="counter"><button data-d="n-">−</button><span>${c.normal}</span><button data-d="n+">+</button><small>normal</small></div>
    <div class="counter foilrow"><button data-d="f-">−</button><span>${c.foil}</span><button data-d="f+">+</button><small>foil</small></div>`}
    ${tradeBtn(c)}</div>`;
}

async function loadCards() {
  const cards = await RB.cards({ set_id: setId, status: $("#status").value, q: $("#q").value });
  shownById = Object.fromEntries(cards.map(x => [x.id, x]));
  $("#summary").textContent = `${cards.length} cards shown`;
  $("#grid").innerHTML = cards.map(cardHtml).join("");
}

$("#grid").addEventListener("click", async e => {
  const el = e.target.closest(".ccard"); if (!el) return;
  const id = el.dataset.id, d = e.target.dataset.d;
  let c;
  if (e.target.dataset.ign !== undefined) {          // add to / remove from the Ignore list
    try { await RB.setIgnored(id, e.target.dataset.ign === "1"); } catch (err) { alert("Could not save: " + err.message); return; }
    el.remove(); loadSetsSoon();
    const n = document.querySelectorAll("#grid .ccard").length; $("#summary").textContent = `${n} cards shown`;
    return;
  }
  if (e.target.dataset.trade !== undefined) {        // add to / remove from the Trading set
    const btn = e.target; btn.disabled = true;
    try { c = await RB.setTrading(id, btn.dataset.trade === "1"); } catch (err) { btn.disabled = false; alert("Could not save: " + err.message); return; }
    const now = [...document.querySelectorAll("#grid .ccard")].find(n => n.dataset.id === id);   // the grid may have changed while saving
    if (now && setId === "trading" && !c.trading) { now.remove(); $("#summary").textContent = `${document.querySelectorAll("#grid .ccard").length} cards shown`; }
    else if (now) now.outerHTML = cardHtml(c);
    loadSetsSoon();
    return;
  }
  if (e.target.tagName === "IMG") {                   // click on the picture: zoom
    const all = [...document.querySelectorAll("#grid .ccard")].map(n => shownById[n.dataset.id]).filter(Boolean);
    return RB.zoom(shownById[id], all);
  }
  if (RB.readOnly) return;
  try {
    if (d) {
      const dn = d === "n+" ? 1 : d === "n-" ? -1 : 0, df = d === "f+" ? 1 : d === "f-" ? -1 : 0;
      const shown = +el.querySelector(".counter span").textContent;
      c = RB.adjustFast(id, dn, df) || await RB.adjust(id, dn, df);
      if (RB.game === "onepiece" && dn < 0 && c.total === shown && c.foil > 0) c = RB.adjustFast(id, 0, -1) || c;   // old foil copies counted before this change       // instant; saved online a few seconds after you stop clicking
    } else if (e.target.classList.contains("maxbtn")) {
      const v = prompt("Max copies to keep for this card (empty = default):"); if (v === null) return;
      c = await RB.setMax(id, v);
    } else return;
  } catch (err) { alert("Could not save: " + err.message); return; }
  el.outerHTML = cardHtml(c);
  loadSetsSoon();
});
if (RB.game === "onepiece") [...document.querySelectorAll("#status option")].forEach(o => { if (/^foil/.test(o.value)) o.remove(); });
$("#status").onchange = loadCards;
let t; $("#q").oninput = () => { clearTimeout(t); t = setTimeout(loadCards, 200); };
RB.onSync = (st, n, err) => {
  let b = $("#syncState");
  if (!b) { b = document.createElement("span"); b.id = "syncState"; b.className = "hint"; b.style.alignSelf = "center"; $("#summary").after(b); }
  b.textContent = st === "pending" ? `● ${n} card${n > 1 ? "s" : ""} to save…` : st === "saving" ? "Saving…" : st === "error" ? "⚠ Not saved (" + err + ") — retrying" : "✓ Saved";
  b.style.color = st === "error" ? "#e5533d" : "";
};
RB.ready.then(() => loadSets().then(loadCards)).catch(e => { $("#summary").textContent = "Error: " + e.message; });