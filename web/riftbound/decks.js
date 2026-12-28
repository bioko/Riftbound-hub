const $ = s => document.querySelector(s);
const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

async function load() {
  const decks = await RB.listDecks();
  $("#decks").innerHTML = decks.length ? decks.map(d => `
    <div class="deckcard" data-id="${d.id}">
      <div class="dimg">${d.legend && d.legend.image ? `<img src="${d.legend.image}" loading="lazy">` : `<div class="noleg">${RB.game === "onepiece" ? "No leader yet" : "No legend yet"}</div>`}</div>
      <div class="dinfo">
        <div class="dname">${esc(d.name)}</div>
        <div class="dmeta">${d.legend ? esc(d.legend.name) : "—"}</div>
        <div class="dmeta">${d.domains.map(x => `<span class="dom">${RB.icon(x)}${esc(x)}</span>`).join("")}</div>
        <div class="dmeta">${RB.game === "onepiece" ? `Main ${d.counts.main}/50` : `Main ${d.counts.main}/40 · Runes ${d.counts.runes}/12 · BF ${d.counts.battlefields}/3${d.counts.side ? ` · Side ${d.counts.side}` : ""}`}</div>
        <div class="dmeta">${d.legal ? `<span class="ok">✓ Legal</span>` : `<span class="bad">✕ ${d.issues} issue${d.issues > 1 ? "s" : ""}</span>`}
          ${d.missing ? `<span class="warn"> · missing ${d.missing} card${d.missing > 1 ? "s" : ""}</span>` : ""}</div>
        <div class="dmeta">Edited ${esc(new Date(d.updated).toLocaleString())}</div>
        <div class="dbtns"><button data-act="open" class="primary">${RB.readOnly ? "View list" : "Open"}</button><button data-act="dup">Duplicate</button><button data-act="del">Delete</button></div>
      </div></div>`).join("") : `<p class="hint" style="padding:0 18px">No decks yet — give one a name above and press “Create deck”.</p>`;
}

$("#createBtn").onclick = async () => {
  const name = $("#newName").value.trim() || "New deck";
  location.href = "editor.html?id=" + await RB.createDeck(name);
};
$("#newName").onkeydown = e => { if (e.key === "Enter") $("#createBtn").click(); };

$("#decks").addEventListener("click", async e => {
  const card = e.target.closest(".deckcard"); if (!card) return;
  const id = card.dataset.id, act = e.target.dataset.act;
  try {
    if (RB.readOnly) return deckView(id);          // shared view: the deck as pictures
    if (act === "dup") { await RB.duplicateDeck(id); load(); }
    else if (act === "del") { if (confirm("Delete this deck? This cannot be undone.")) { await RB.deleteDeck(id); load(); } }
    else location.href = "editor.html?id=" + id;
  } catch (err) { alert("Error: " + err.message); }
});

async function deckView(id) {
  const [g, all] = await Promise.all([RB.getDeck(id), RB.allCards()]), byId = Object.fromEntries(all.map(c => [c.id, c])), dk = g.deck, op = RB.game === "onepiece";
  const sortE = (a, b) => ((a[0].energy ?? 99) - (b[0].energy ?? 99)) || a[0].name.localeCompare(b[0].name);
  const secs = [];
  const one = (label, id) => byId[id] && secs.push([label, [[byId[id], 1]]]);
  if (op) one("Leader", dk.leader); else { one("Legend", dk.legend); one("Champion", dk.champion); }
  if (!op && dk.battlefields && dk.battlefields.length) secs.push(["Battlefields", dk.battlefields.filter(i => byId[i]).map(i => [byId[i], 1])]);
  if (!op && dk.runes) secs.push(["Runes", Object.entries(dk.runes).filter(([i]) => byId[i]).map(([i, q]) => [byId[i], q])]);
  const groups = op ? { character: "Characters", event: "Events", stage: "Stages", other: "Other" } : { unit: "Units", spell: "Spells", gear: "Gear", other: "Other" };
  const buck = {}; Object.entries(dk.main || {}).forEach(([i, q]) => { const c = byId[i]; if (c) (buck[groups[c.kind] ? c.kind : "other"] ||= []).push([c, q]); });
  Object.keys(groups).forEach(k => buck[k] && secs.push([groups[k], buck[k].sort(sortE)]));
  if (!op && dk.side) secs.push(["Sideboard", Object.entries(dk.side).filter(([i]) => byId[i]).map(([i, q]) => [byId[i], q])]);
  const shown = secs.filter(([, l]) => l.length), flat = shown.flatMap(([, l]) => l.map(([c]) => c));
  const n = l => l.reduce((a, [, q]) => a + q, 0);
  const ov = document.createElement("div"); ov.className = "zoomov dvov";
  ov.innerHTML = `<div class="zoombox dvbox"><button class="zx">✕</button>
    <h2 style="margin:0">${esc(dk.name)}</h2>
    <div class="zsub">${g.report.legal ? "✓ Legal deck" : "Not a legal deck"} · ${op ? `Main ${g.report.counts.main}/50` : `Main ${g.report.counts.main}/40 · Runes ${g.report.counts.runes}/12`}${dk.notes ? "" : ""}</div>
    ${dk.notes ? `<p class="zflavor" style="white-space:pre-wrap">${esc(dk.notes)}</p>` : ""}
    <div class="dvbtns"><button id="dvCopy" class="primary">Copy decklist</button></div>
    ${shown.length ? shown.map(([label, l]) => `<h3 class="dvh">${esc(label)} <span>${n(l)}</span></h3><div class="dvgrid">${l.map(([c, q]) => `<div class="dvtile" data-id="${esc(c.id)}">
      <div class="imgwrap">${c.image ? `<img loading="lazy" src="${c.image}">` : `<div class="noimg">${esc(c.name)}</div>`}${q > 1 || label === "Runes" ? `<span class="qty">${q}</span>` : ""}</div><div class="tname">${esc(c.name)}</div></div>`).join("")}</div>`).join("") : `<p class="hint">This deck is empty.</p>`}</div>`;
  ov.addEventListener("click", async e => {
    if (e.target === ov || e.target.classList.contains("zx")) return ov.remove();
    if (e.target.id === "dvCopy") { const t = await RB.exportDeck(id); try { await navigator.clipboard.writeText(t); e.target.textContent = "Copied ✓"; } catch (x) { prompt("Copy the decklist:", t); } return; }
    const t = e.target.closest(".dvtile"); if (t) RB.zoom(byId[t.dataset.id], flat);
  });
  document.body.appendChild(ov);
}

$("#importBtn").onclick = () => {
  $("#mTitle").textContent = "Import a decklist"; $("#mInfo").textContent = RB.game === "onepiece" ? "One card per line, e.g. “1xOP01-001” (the Leader first), “4xOP01-016” or “4 Nami”." : "One card per line, e.g. “3 Gust”. Section headers (Legend:, MainDeck:, Battlefields:, Runes:, Sideboard:) are optional.";
  $("#modal").classList.remove("hidden");
};
$("#mCancel").onclick = () => $("#modal").classList.add("hidden");
$("#mOk").onclick = async () => {
  const r = await RB.importDeck($("#mText").value, $("#mName").value.trim() || "Imported deck");
  if (r.unknown && r.unknown.length) {
    $("#mInfo").textContent = "Imported, but these lines were not recognised: " + r.unknown.join(" | ");
    setTimeout(() => location.href = "editor.html?id=" + r.id, 2500);
  } else location.href = "editor.html?id=" + r.id;
};
RB.ready.then(load).catch(e => { $("#decks").innerHTML = `<p class="hint" style="padding:0 18px">Error: ${esc(e.message)}</p>`; });