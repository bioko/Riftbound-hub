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
        <div class="dmeta">${d.domains.map(x => `<span class="dom">${esc(x)}</span>`).join("")}</div>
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
    if (RB.readOnly) {                       // shared view: show the decklist as text
      $("#mTitle").textContent = card.querySelector(".dname").textContent; $("#mName").style.display = "none"; $("#mOk").style.display = "none";
      $("#mText").value = await RB.exportDeck(id); $("#mText").readOnly = true; $("#mInfo").textContent = "";
      return $("#modal").classList.remove("hidden");
    }
    if (act === "dup") { await RB.duplicateDeck(id); load(); }
    else if (act === "del") { if (confirm("Delete this deck? This cannot be undone.")) { await RB.deleteDeck(id); load(); } }
    else location.href = "editor.html?id=" + id;
  } catch (err) { alert("Error: " + err.message); }
});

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