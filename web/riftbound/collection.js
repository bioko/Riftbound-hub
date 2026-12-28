const $ = s => document.querySelector(s);
let setId = "", sets = [], shownById = {};

const sum = list => list.reduce((a, s) => ({ cards: a.cards + s.cards, owned: a.owned + s.owned, copies: a.copies + s.copies, target: a.target + s.target }), { cards: 0, owned: 0, copies: 0, target: 0 });
const nice = s => String(s.label || "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").replace(/^(BOOSTER PACK|EXTRA BOOSTER|PREMIUM BOOSTER|STARTER DECK EX|STARTER DECK|ULTRA DECK)\s*/i, "").replace(/\s*[\(\[][^)\]]*[\)\]]\s*$/, "").replace(/^-+|-+$/g, "").trim();
const ignBar = () => (sets.ignored || setId === "ignored") ? `<div class="setbar ${setId === "ignored" ? "on" : ""}" data-id="ignored"><b>🚫 Ignored</b><small>${sets.ignored} card${sets.ignored === 1 ? "" : "s"} · not counted above</small></div>` : "";
const LISTS = { trading: { title: "⇄ Trading", verb: "to trade" }, wants: { title: "♥ Wants", verb: "wanted" } };      // extra sets: cards + copies
const listText = k => { const n = sets[k], q = sets[k + "Copies"]; return `${n} card${n === 1 ? "" : "s"} · ${q} cop${q === 1 ? "y" : "ies"} ${LISTS[k].verb}`; };
const listBars = () => Object.keys(LISTS).map(k => `<div class="setbar ${setId === k ? "on" : ""}" data-id="${k}"><b>${LISTS[k].title}</b><small>${listText(k)}</small></div>`).join("");
const bar = (id, label, s) => `<div class="setbar ${setId === id ? "on" : ""}" data-id="${id}"><b>${label}</b>
    <div class="bar"><i style="width:${s.target ? (100 * s.copies / s.target) : 0}%"></i></div>
    <small>${s.owned}/${s.cards} unique · ${s.copies}/${s.target} copies</small></div>`;

async function loadSets() {
  sets = await RB.sets();
  const all = sum(sets);
  if (RB.game !== "onepiece" || !window.RULES_OP) {   // Riftbound: one box per set (whatever the number of sets)
    $("#setbars").innerHTML = bar("", "All sets", all) + sets.map(s => bar(s.set_id, `${s.label} (${s.set_id})`, s)).join("") + listBars() + ignBar();
    document.querySelectorAll(".setbar").forEach(el => el.onclick = () => { setId = el.dataset.id; modeById = {}; loadSets(); loadCards(); });
    return;
  }
  // many sets (One Piece): a grouped drop-down + one progress box for what is selected
  const OP = window.RULES_OP, groups = {};
  sets.forEach(s => (groups[OP.groupOf(s.set_id)] ||= []).push(s));
  const sel = LISTS[setId] ? { cards: sets[setId], owned: 0, copies: 0, target: 0 } : setId === "ignored" ? { cards: sets.ignored, owned: 0, copies: 0, target: 0 } : setId.startsWith("grp:") ? sum(groups[setId.slice(4)] || []) : setId ? sum(sets.filter(s => s.set_id === setId)) : all;
  const title = !setId ? "All sets" : LISTS[setId] ? LISTS[setId].title : setId === "ignored" ? "🚫 Ignored cards" : setId.startsWith("grp:") ? OP.GROUP_LABELS[setId.slice(4)] : (s => `${s.set_id} · ${nice(s)}`)(sets.find(s => s.set_id === setId) || { set_id: setId });
  const opt = (v, t) => `<option value="${v}" ${v === setId ? "selected" : ""}>${t}</option>`;
  $("#setbars").innerHTML = `<div class="setpick"><select id="setSel" title="Choose a set">${opt("", `All sets (${all.owned}/${all.cards})`)}${Object.keys(LISTS).map(k => opt(k, `${LISTS[k].title} (${sets[k]})`)).join("")}${sets.ignored || setId === "ignored" ? opt("ignored", `🚫 Ignored cards (${sets.ignored})`) : ""}
    ${Object.keys(OP.GROUP_LABELS).filter(g => groups[g]).map(g => { const t = sum(groups[g]);
      return `<optgroup label="${OP.GROUP_LABELS[g]}">${opt("grp:" + g, `All ${OP.GROUP_LABELS[g]} — ${t.owned}/${t.cards}`)}${groups[g].map(s => opt(s.set_id, `${s.set_id} · ${esc(nice(s))} — ${s.owned}/${s.cards}`)).join("")}</optgroup>`; }).join("")}</select>
    <div class="setbar on" style="min-width:260px"><b>${esc(title)}</b><div class="bar"><i style="width:${sel.target ? 100 * sel.copies / sel.target : 0}%"></i></div>
    <small>${LISTS[setId] ? listText(setId) : setId === "ignored" ? `${sel.cards} ignored card${sel.cards === 1 ? "" : "s"} · not counted in the completion %` : `${sel.owned}/${sel.cards} unique · ${sel.copies}/${sel.target} copies`}</small></div></div>`;
  $("#setSel").onchange = e => { setId = e.target.value; modeById = {}; loadSets(); loadCards(); };
}
const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

let setsTimer; const loadSetsSoon = () => { clearTimeout(setsTimer); setsTimer = setTimeout(loadSets, 250); };   // progress bars: refresh once the clicking pauses

function usedBadge(c) {
  if (!c.used) return "";
  const short = c.used > c.total, tip = (c.used_in || []).map(d => `${d.name} ×${d.qty}`).join("\n");
  return `<span class="usedbadge${short ? " short" : ""}" title="${tip.replace(/"/g, "&quot;")}${short ? `\nYou own ${c.total} but decks need ${c.used}` : ""}">▤ ${c.used} in ${c.used_in.length} deck${c.used_in.length > 1 ? "s" : ""}${short ? " ⚠" : ""}</span>`;
}

// ---------- controls under the card picture: one − n + counter; the icons choose what it counts ----------
const svg = d => `<svg viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
const ICON = {
  normal: svg('<path d="M12 3 21 8 12 13 3 8Z"/><path d="M3.5 12.2 12 17l8.500-4.800"/><path d="M3.500 16.200 12 21l8.500-4.800"/>'),
  foil: svg('<path class="fill" d="M12 2.500C12.900 8.600 15.400 11.100 21.500 12 15.400 12.900 12.900 15.400 12 21.500 11.100 15.400 8.600 12.900 2.500 12 8.600 11.100 11.100 8.600 12 2.500Z"/>'),
  trade: svg('<path d="M4 8h15M15 4l4 4-4 4M20 16H5M9 12l-4 4 4 4"/>'),
  want: svg('<path d="M12 20.500C5 15.500 3 12 3 8.800A4.800 4.800 0 0 1 12 6.500 4.800 4.800 0 0 1 21 8.800C21 12 19 15.500 12 20.500Z"/>'),
  ignore: svg('<path d="M6 6 18 18M18 6 6 18"/>'),
  restore: svg('<path d="M4 5v5h5"/><path d="M4.500 10a8 8 0 1 1-.300 4.500"/>'),
};
const MODES = {
  normal: { label: "Normal copies", get: c => RB.game === "onepiece" ? c.total : c.normal },
  foil: { label: "Foil copies", get: c => c.foil },
  trade: { label: "Copies to trade", get: c => c.trading },
  want: { label: "Copies wanted", get: c => c.wanted },
};
const modes = () => RB.game === "onepiece" ? ["normal", "trade", "want"] : ["normal", "foil", "trade", "want"];     // One Piece cards are printed either foil or not: one counter
const modeLabel = m => m === "normal" && RB.game === "onepiece" ? "Copies owned" : MODES[m].label;
let modeById = {};                                    // the icon picked on each card (forgotten when you change set)
const modeOf = c => modeById[c.id] || { trading: "trade", wants: "want" }[setId] || "normal";

function controls(c) {
  const m = modeOf(c), n = MODES[m].get(c), over = m === "trade" && n > c.total;
  const noMore = m === "trade" && n >= c.total;       // never trade more than you own
  return `<div class="ctl m-${m}">
    <div class="ctlnum"><button data-step="-1" ${n ? "" : "disabled"} title="${modeLabel(m)}: one less" aria-label="${modeLabel(m)}: one less">−</button><b title="${over ? `You only own ${c.total}` : modeLabel(m)}">${n}${over ? " ⚠" : ""}</b><button data-step="1" ${noMore ? "disabled" : ""} title="${noMore ? `You own ${c.total}` : `${modeLabel(m)}: one more`}" aria-label="${modeLabel(m)}: one more">+</button></div>
    <div class="ctltabs">${modes().map(k => { const q = MODES[k].get(c);
      return `<button class="t-${k}${k === m ? " on" : ""}${q ? " has" : ""}" data-mode="${k}" aria-pressed="${k === m}" title="${modeLabel(k)}: ${q}" aria-label="${modeLabel(k)}: ${q}">${ICON[k]}${q ? `<i>${q}</i>` : ""}</button>`; }).join("")}
      ${RB.readOnly ? "" : c.ignored ? `<button class="t-ign" data-ign="0" title="Stop ignoring this card" aria-label="Stop ignoring this card">${ICON.restore}</button>`
        : `<button class="t-ign" data-ign="1" title="Ignore this card (reprint: not counted in the completion %)" aria-label="Ignore this card">${ICON.ignore}</button>`}</div></div>`;
}

function cardHtml(c) {
  const op = RB.game === "onepiece";
  const cls = c.total === 0 ? "none" : !op && c.foil >= c.max ? "gold" : c.total >= c.max ? "full" : "";
  return `<div class="ccard ${cls}" data-id="${c.id}">
    <div class="cimg"><div class="cpic">${c.image ? `<img loading="lazy" src="${c.image}" class="${c.orientation === "landscape" ? "land" : ""}">` : ""}</div>${controls(c)}</div>
    ${usedBadge(c)}
    <div class="cname" title="${c.name}">${c.name}</div>
    <div class="cmeta"><span>${c.set_id} #${c.number_text} ${RB.icon(c.rarity, c.rarity, "rar")}</span><span class="maxbtn" style="cursor:pointer" title="Change copy limit">${c.total}/${c.max} ✎</span></div></div>`;
}

// redraw one card without touching its picture (no flicker), keeping the keyboard focus on the same button
function refresh(el, c) {
  shownById[c.id] = c;
  const t = document.createElement("template"); t.innerHTML = cardHtml(c);
  const now = t.content.firstElementChild, a = document.activeElement, had = el.contains(a) && a.closest(".ctl") ? a.dataset : null;
  const sel = had && (had.step ? `[data-step="${had.step}"]` : had.mode ? `[data-mode="${had.mode}"]` : null);
  el.className = now.className;
  [".ctl", ".cmeta", ".usedbadge"].forEach(s => { const x = el.querySelector(s), y = now.querySelector(s); if (x && y) x.replaceWith(y); });
  if (sel) { const b = el.querySelector(sel); if (b) b.focus(); }
}
function dropCard(el) { el.remove(); $("#summary").textContent = `${document.querySelectorAll("#grid .ccard").length} cards shown`; }

// ---------- filters: tick several values in one = any of them; several filters = all of them ----------
const OPG = RB.game === "onepiece";
const word = s => String(s).trim().replace(/(^|[\s-])([a-z])/g, (_, a, b) => a + b.toUpperCase()).replace(/\bIv\b/, "IV");     // the data mixes "Fury" and "fury"
const cost = c => c.energy == null ? [] : [c.energy >= 10 ? "10+" : String(c.energy)];
const OP_RARITY = { C: "Common", UC: "Uncommon", R: "Rare", SR: "Super Rare", SEC: "Secret Rare", L: "Leader", "SP CARD": "Special (SP)", TR: "Treasure Rare", P: "Promo" };
const DOT = { Red: "#d9453a", Green: "#2fa36b", Blue: "#3a8dde", Purple: "#9b59d0", Black: "#5b6275", Yellow: "#e6c84a" };
const FACETS = OPG ? [
  { id: "colour", label: "Colour", get: c => c.domains.map(word), order: ["Red", "Green", "Blue", "Purple", "Black", "Yellow"], mark: v => `<span class="dot" style="background:${DOT[v] || "#888"}"></span>` },
  { id: "rarity", label: "Rarity", get: c => c.rarity ? [c.rarity] : [], order: Object.keys(OP_RARITY), name: v => OP_RARITY[v] || v },
  { id: "tags", label: "Type", get: c => c.tags.filter(t => t !== "?").map(word), search: "Search a crew or group…" },
  { id: "kind", label: "Card", get: c => c.type ? [word(c.type)] : [], order: ["Leader", "Character", "Event", "Stage"] },
  { id: "cost", label: "Cost", get: cost },
] : [
  { id: "colour", label: "Colour", get: c => c.domains.map(word), order: ["Fury", "Calm", "Mind", "Body", "Chaos", "Order", "Colorless"], mark: v => RB.icon(v) },
  { id: "rarity", label: "Rarity", get: c => c.rarity ? [word(c.rarity)] : [], order: ["Common", "Uncommon", "Rare", "Epic", "Showcase", "Promo", "Rune"], mark: v => RB.icon(v) },
  { id: "kind", label: "Type", get: c => [...(c.type ? [word(c.type)] : []), ...(c.is_champion ? ["Champion"] : [])], order: ["Unit", "Champion", "Spell", "Gear", "Legend", "Battlefield", "Rune"], name: v => v === "Champion" ? "Champion unit" : v, mark: v => RB.icon(v) },
  { id: "cost", label: "Energy", get: cost },
  { id: "tags", label: "Tags", get: c => c.tags.map(word), search: "Search a region, champion…" },
];
const picked = Object.fromEntries(FACETS.map(f => [f.id, new Set()]));
const passes = c => FACETS.every(f => !picked[f.id].size || f.get(c).some(v => picked[f.id].has(v)));
const nameOf = (f, v) => f.name ? f.name(v) : v;

function facetLabels() {
  for (const f of FACETS) {
    const b = $(`#f-${f.id} .fbtn`), s = [...picked[f.id]];
    b.classList.toggle("on", s.length > 0);
    b.querySelector("span").textContent = !s.length ? f.label : s.length === 1 ? `${f.label}: ${nameOf(f, s[0])}` : `${f.label} (${s.length})`;
  }
  $("#fclear").hidden = !FACETS.some(f => picked[f.id].size);
}
async function drawFacets() {
  const all = await RB.allCards();
  $("#facets").innerHTML = FACETS.map(f => {
    const rank = v => { const i = (f.order || []).indexOf(v); return i < 0 ? 99 : i; };
    const vals = [...new Set(all.flatMap(f.get))].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b, "en", { numeric: true }));
    return `<div class="fdrop" id="f-${f.id}"><button class="fbtn" aria-haspopup="true" aria-expanded="false"><span>${f.label}</span><i class="caret">▾</i></button>
      <div class="fpanel" hidden>${f.search ? `<input type="search" class="fsearch" placeholder="${f.search}">` : ""}<div class="flist">${vals.map(v =>
        `<label><input type="checkbox" value="${esc(v)}">${f.mark ? f.mark(v) : ""}<span>${esc(nameOf(f, v))}</span></label>`).join("")}</div></div></div>`;
  }).join("") + `<button id="fclear" hidden>✕ Clear filters</button>`;
}
const openFacet = d => document.querySelectorAll(".fdrop").forEach(x => { const on = x === d; x.querySelector(".fpanel").hidden = !on; x.querySelector(".fbtn").setAttribute("aria-expanded", on); });
let facetTimer;
$("#facets").addEventListener("change", e => {
  if (e.target.type !== "checkbox") return;
  const s = picked[e.target.closest(".fdrop").id.slice(2)];
  if (e.target.checked) s.add(e.target.value); else s.delete(e.target.value);
  facetLabels(); clearTimeout(facetTimer); facetTimer = setTimeout(loadCards, 120);
});
$("#facets").addEventListener("input", e => {          // search inside a long list
  if (!e.target.classList.contains("fsearch")) return;
  const q = e.target.value.trim().toLowerCase();
  e.target.closest(".fpanel").querySelectorAll("label").forEach(l => { l.hidden = !l.textContent.toLowerCase().includes(q); });
});
const phone = () => !!window.matchMedia && window.matchMedia("(max-width:600px)").matches;
document.addEventListener("click", e => {              // phones: the list covers the page, so a tap outside only closes it (never presses a card button behind)
  if (phone() && document.querySelector(".fpanel:not([hidden])") && !e.target.closest(".fdrop")) { e.preventDefault(); e.stopPropagation(); openFacet(null); }
}, true);
document.addEventListener("click", e => {
  if (e.target.id === "fclear") {
    FACETS.forEach(f => picked[f.id].clear()); document.querySelectorAll("#facets input[type=checkbox]").forEach(i => { i.checked = false; });
    openFacet(null); facetLabels(); return loadCards();
  }
  const b = e.target.closest(".fbtn"), d = e.target.closest(".fdrop");
  if (b) return openFacet(b.getAttribute("aria-expanded") === "true" ? null : d);
  if (!d) openFacet(null);
});
document.addEventListener("keydown", e => {
  const d = e.key === "Escape" && [...document.querySelectorAll(".fdrop")].find(x => !x.querySelector(".fpanel").hidden);
  if (d) { openFacet(null); d.querySelector(".fbtn").focus(); }
});

async function loadCards() {
  const cards = (await RB.cards({ set_id: setId, status: $("#status").value, q: $("#q").value })).filter(passes);
  shownById = Object.fromEntries(cards.map(x => [x.id, x]));
  $("#summary").textContent = `${cards.length} cards shown`;
  $("#grid").innerHTML = cards.map(cardHtml).join("") || `<div class="hint nocard">No card matches your search and filters${setId ? " in this set" : ""}.</div>`;
}

$("#grid").addEventListener("click", async e => {
  const el = e.target.closest(".ccard"); if (!el) return;
  const id = el.dataset.id, btn = e.target.closest("button"), d = btn ? btn.dataset : {};
  if (d.mode) { modeById[id] = d.mode; return refresh(el, shownById[id]); }      // choose what the counter counts
  if (e.target.tagName === "IMG") {                   // click on the picture: zoom
    const all = [...document.querySelectorAll("#grid .ccard")].map(n => shownById[n.dataset.id]).filter(Boolean);
    return RB.zoom(shownById[id], all);
  }
  if (RB.readOnly) return;
  let c;
  try {
    if (d.ign !== undefined) {                        // add to / remove from the Ignore list
      c = await RB.setIgnored(id, d.ign === "1");
      if (setId === "trading" || setId === "wants") refresh(el, c || shownById[id]); else dropCard(el);
      return loadSetsSoon();
    }
    if (d.step) {                                     // − / + : instant, saved online a few seconds after you stop clicking
      const was = shownById[id], m = modeOf(was), n = +d.step;
      if (m === "trade" || m === "want") c = RB.setQtyFast(m, id, MODES[m].get(was) + n);
      else {
        const dn = m === "normal" ? n : 0, df = m === "foil" ? n : 0, shown = was.total;
        c = RB.adjustFast(id, dn, df) || await RB.adjust(id, dn, df);
        if (RB.game === "onepiece" && dn < 0 && c.total === shown && c.foil > 0) c = RB.adjustFast(id, 0, -1) || c;   // old foil copies counted before One Piece had one counter
      }
      if (!c) return;
      if ((setId === "trading" && !c.trading) || (setId === "wants" && !c.wanted)) { dropCard(el); return loadSetsSoon(); }
    } else if (e.target.classList.contains("maxbtn")) {
      const v = prompt("Max copies to keep for this card (empty = default):"); if (v === null) return;
      c = await RB.setMax(id, v);
    } else return;
  } catch (err) { alert("Could not save: " + err.message); return; }
  refresh(el, c);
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
RB.ready.then(() => loadSets().then(drawFacets).then(loadCards)).catch(e => { $("#summary").textContent = "Error: " + e.message; });