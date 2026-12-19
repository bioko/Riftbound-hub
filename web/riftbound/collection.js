const $ = s => document.querySelector(s);
let setId = "", sets = [];

const sum = list => list.reduce((a, s) => ({ cards: a.cards + s.cards, owned: a.owned + s.owned, copies: a.copies + s.copies, target: a.target + s.target }), { cards: 0, owned: 0, copies: 0, target: 0 });
const nice = s => String(s.label || "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").replace(/^(BOOSTER PACK|EXTRA BOOSTER|PREMIUM BOOSTER|STARTER DECK EX|STARTER DECK|ULTRA DECK)\s*/i, "").replace(/\s*[\(\[][^)\]]*[\)\]]\s*$/, "").replace(/^-+|-+$/g, "").trim();
const bar = (id, label, s) => `<div class="setbar ${setId === id ? "on" : ""}" data-id="${id}"><b>${label}</b>
    <div class="bar"><i style="width:${s.target ? (100 * s.copies / s.target) : 0}%"></i></div>
    <small>${s.owned}/${s.cards} unique · ${s.copies}/${s.target} copies</small></div>`;

async function loadSets() {
  sets = await RB.sets();
  const all = sum(sets);
  if (sets.length <= 8) {                      // few sets (Riftbound): one box per set
    $("#setbars").innerHTML = bar("", "All sets", all) + sets.map(s => bar(s.set_id, `${s.label} (${s.set_id})`, s)).join("");
    document.querySelectorAll(".setbar").forEach(el => el.onclick = () => { setId = el.dataset.id; loadSets(); loadCards(); });
    return;
  }
  // many sets (One Piece): a grouped drop-down + one progress box for what is selected
  const OP = window.RULES_OP, groups = {};
  sets.forEach(s => (groups[OP.groupOf(s.set_id)] ||= []).push(s));
  const sel = setId.startsWith("grp:") ? sum(groups[setId.slice(4)] || []) : setId ? sum(sets.filter(s => s.set_id === setId)) : all;
  const title = !setId ? "All sets" : setId.startsWith("grp:") ? OP.GROUP_LABELS[setId.slice(4)] : (s => `${s.set_id} · ${nice(s)}`)(sets.find(s => s.set_id === setId) || { set_id: setId });
  const opt = (v, t) => `<option value="${v}" ${v === setId ? "selected" : ""}>${t}</option>`;
  $("#setbars").innerHTML = `<div class="setpick"><select id="setSel" title="Choose a set">${opt("", `All sets (${all.owned}/${all.cards})`)}
    ${Object.keys(OP.GROUP_LABELS).filter(g => groups[g]).map(g => { const t = sum(groups[g]);
      return `<optgroup label="${OP.GROUP_LABELS[g]}">${opt("grp:" + g, `All ${OP.GROUP_LABELS[g]} — ${t.owned}/${t.cards}`)}${groups[g].map(s => opt(s.set_id, `${s.set_id} · ${esc(nice(s))} — ${s.owned}/${s.cards}`)).join("")}</optgroup>`; }).join("")}</select>
    <div class="setbar on" style="min-width:260px"><b>${esc(title)}</b><div class="bar"><i style="width:${sel.target ? 100 * sel.copies / sel.target : 0}%"></i></div>
    <small>${sel.owned}/${sel.cards} unique · ${sel.copies}/${sel.target} copies</small></div></div>`;
  $("#setSel").onchange = e => { setId = e.target.value; loadSets(); loadCards(); };
}
const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

let setsTimer; const loadSetsSoon = () => { clearTimeout(setsTimer); setsTimer = setTimeout(loadSets, 250); };   // progress bars: refresh once the clicking pauses

function usedBadge(c) {
  if (!c.used) return "";
  const short = c.used > c.total, tip = (c.used_in || []).map(d => `${d.name} ×${d.qty}`).join("\n");
  return `<span class="usedbadge${short ? " short" : ""}" title="${tip.replace(/"/g, "&quot;")}${short ? `\nYou own ${c.total} but decks need ${c.used}` : ""}">▤ ${c.used} in ${c.used_in.length} deck${c.used_in.length > 1 ? "s" : ""}${short ? " ⚠" : ""}</span>`;
}

function cardHtml(c) {
  const cls = c.total === 0 ? "none" : c.foil >= c.max ? "gold" : c.total >= c.max ? "full" : "";
  return `<div class="ccard ${cls}" data-id="${c.id}">
    ${c.image ? `<img loading="lazy" src="${c.image}" class="${c.orientation === "landscape" ? "land" : ""}">` : `<div style="aspect-ratio:5/7"></div>`}
    ${usedBadge(c)}
    <div class="cname" title="${c.name}">${c.name}</div>
    <div class="cmeta"><span>${c.set_id} #${c.number_text}</span><span class="maxbtn" style="cursor:pointer" title="Change copy limit">${c.total}/${c.max} ✎</span></div>
    <div class="counter"><button data-d="n-">−</button><span>${c.normal}</span><button data-d="n+">+</button><small>normal</small></div>
    <div class="counter foilrow"><button data-d="f-">−</button><span>${c.foil}</span><button data-d="f+">+</button><small>foil</small></div></div>`;
}

async function loadCards() {
  const cards = await RB.cards({ set_id: setId, status: $("#status").value, q: $("#q").value });
  $("#summary").textContent = `${cards.length} cards shown`;
  $("#grid").innerHTML = cards.map(cardHtml).join("");
}

$("#grid").addEventListener("click", async e => {
  const el = e.target.closest(".ccard"); if (!el || RB.readOnly) return;
  const id = el.dataset.id, d = e.target.dataset.d;
  let c;
  try {
    if (d) {
      const dn = d === "n+" ? 1 : d === "n-" ? -1 : 0, df = d === "f+" ? 1 : d === "f-" ? -1 : 0;
      c = RB.adjustFast(id, dn, df) || await RB.adjust(id, dn, df);       // instant; saved online a few seconds after you stop clicking
    } else if (e.target.classList.contains("maxbtn")) {
      const v = prompt("Max copies to keep for this card (empty = default):"); if (v === null) return;
      c = await RB.setMax(id, v);
    } else return;
  } catch (err) { alert("Could not save: " + err.message); return; }
  el.outerHTML = cardHtml(c);
  loadSetsSoon();
});
$("#status").onchange = loadCards;
let t; $("#q").oninput = () => { clearTimeout(t); t = setTimeout(loadCards, 200); };
RB.onSync = (st, n, err) => {
  let b = $("#syncState");
  if (!b) { b = document.createElement("span"); b.id = "syncState"; b.className = "hint"; b.style.alignSelf = "center"; $("#summary").after(b); }
  b.textContent = st === "pending" ? `● ${n} card${n > 1 ? "s" : ""} to save…` : st === "saving" ? "Saving…" : st === "error" ? "⚠ Not saved (" + err + ") — retrying" : "✓ Saved";
  b.style.color = st === "error" ? "#e5533d" : "";
};
RB.ready.then(() => loadSets().then(loadCards)).catch(e => { $("#summary").textContent = "Error: " + e.message; });