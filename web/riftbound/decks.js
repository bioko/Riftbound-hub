const $ = s => document.querySelector(s);
const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

async function load() {
  const decks = await RB.listDecks();
  $("#decks").innerHTML = decks.length ? (RB.readOnly ? "" : `<p class="hint dhint">Seuls les decks <b>actifs</b> comptent dans la collection (« 3 dans 1 deck » sur les cartes). Appuie sur « Actif / Inactif » pour changer.</p>`) + decks.map(d => `
    <div class="deckcard" data-id="${d.id}">
      <div class="dimg">${d.legend && d.legend.image ? `<img src="${d.legend.image}" loading="lazy">` : `<div class="noleg">${RB.game === "onepiece" ? "Pas encore de Leader" : "Pas encore de Legend"}</div>`}</div>
      <div class="dinfo">
        <div class="dhead"><div class="dname">${esc(d.name)}</div>${RB.readOnly ? (d.active ? `<span class="dact on">● Actif</span>` : "") : `<button data-act="active" class="dact${d.active ? " on" : ""}" aria-pressed="${d.active}" title="${d.active ? "Ce deck compte dans la collection. Appuie pour le désactiver." : "Ce deck ne compte pas dans la collection. Appuie pour l'activer."}">${d.active ? "● Actif" : "○ Inactif"}</button>`}</div>
        <div class="dmeta">${d.legend ? esc(d.legend.name) : "—"}</div>
        <div class="dmeta">${d.domains.map(x => `<span class="dom">${RB.icon(x)}${esc(x)}</span>`).join("")}</div>
        <div class="dmeta">${RB.game === "onepiece" ? `Main ${d.counts.main}/50` : `Main ${d.counts.main}/40 · Runes ${d.counts.runes}/12 · BF ${d.counts.battlefields}/3${d.counts.side ? ` · Side ${d.counts.side}` : ""}`}</div>
        <div class="dmeta">${d.legal ? `<span class="ok">✓ Légal</span>` : `<span class="bad">✕ ${d.issues} problème${d.issues > 1 ? "s" : ""}</span>`}
          ${d.missing ? `<span class="warn"> · il manque ${d.missing} carte${d.missing > 1 ? "s" : ""}</span>` : ""}</div>
        ${d.banned || d.bannedPairs ? `<div class="dmeta"><span class="banbadge">⛔ ${d.banned ? `${d.banned} carte${d.banned > 1 ? "s" : ""} bannie${d.banned > 1 ? "s" : ""}` : "Paire bannie"}</span></div>` : ""}
        <div class="dmeta">Modifié le ${esc(new Date(d.updated).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" }))}</div>
        <div class="dbtns"><button data-act="open" class="primary">${RB.readOnly ? "Voir la liste" : "Ouvrir"}</button><button data-act="dup">Dupliquer</button><button data-act="del">Supprimer</button></div>
      </div></div>`).join("") : `<p class="hint" style="padding:0 18px">${RB.readOnly ? "Aucun deck pour le moment." : "Aucun deck pour le moment : donne un nom ci-dessus et appuie sur « Créer le deck »."}</p>`;
}

$("#createBtn").onclick = async () => {
  const name = $("#newName").value.trim() || "Nouveau deck";
  location.href = "editor.html?id=" + await RB.createDeck(name);
};
$("#newName").onkeydown = e => { if (e.key === "Enter") $("#createBtn").click(); };

$("#decks").addEventListener("click", async e => {
  const card = e.target.closest(".deckcard"); if (!card) return;
  const id = card.dataset.id, act = e.target.dataset.act;
  try {
    if (RB.readOnly) return deckView(id);          // shared view: the deck as pictures
    if (act === "active") { e.target.disabled = true; try { await RB.setDeckActive(id, e.target.getAttribute("aria-pressed") !== "true"); } finally { e.target.disabled = false; } await load(); }
    else if (act === "dup") { await RB.duplicateDeck(id); load(); }
    else if (act === "del") { if (confirm("Supprimer ce deck ? C'est définitif.")) { await RB.deleteDeck(id); load(); } }
    else location.href = "editor.html?id=" + id;
  } catch (err) { alert("Erreur : " + RB.errText(err)); }
});

async function deckView(id) {
  const [g, all] = await Promise.all([RB.getDeck(id), RB.allCards()]), byId = Object.fromEntries(all.map(c => [c.id, c])), dk = g.deck, op = RB.game === "onepiece";
  const sortE = (a, b) => ((a[0].energy ?? 99) - (b[0].energy ?? 99)) || a[0].name.localeCompare(b[0].name);
  const secs = [];
  const one = (label, id) => byId[id] && secs.push([label, [[byId[id], 1]]]);
  if (op) one("Leader", dk.leader); else { one("Legend", dk.legend); one("Champion", dk.champion); }
  if (!op && dk.battlefields && dk.battlefields.length) secs.push(["Battlefields", dk.battlefields.filter(i => byId[i]).map(i => [byId[i], 1])]);
  if (!op && dk.runes) secs.push(["Runes", Object.entries(dk.runes).filter(([i]) => byId[i]).map(([i, q]) => [byId[i], q])]);
  const groups = op ? { character: "Characters", event: "Events", stage: "Stages", other: "Autres" } : { unit: "Units", spell: "Spells", gear: "Gear", other: "Autres" };
  const buck = {}; Object.entries(dk.main || {}).forEach(([i, q]) => { const c = byId[i]; if (c) (buck[groups[c.kind] ? c.kind : "other"] ||= []).push([c, q]); });
  Object.keys(groups).forEach(k => buck[k] && secs.push([groups[k], buck[k].sort(sortE)]));
  if (!op && dk.side) secs.push(["Sideboard", Object.entries(dk.side).filter(([i]) => byId[i]).map(([i, q]) => [byId[i], q])]);
  const shown = secs.filter(([, l]) => l.length), flat = shown.flatMap(([, l]) => l.map(([c]) => c));
  const n = l => l.reduce((a, [, q]) => a + q, 0);
  const ov = document.createElement("div"); ov.className = "zoomov dvov";
  ov.innerHTML = `<div class="zoombox dvbox"><button class="zx">✕</button>
    <h2 style="margin:0">${esc(dk.name)}</h2>
    <div class="zsub">${g.report.legal ? "✓ Deck légal" : "Deck non légal"} · ${op ? `Main ${g.report.counts.main}/50` : `Main ${g.report.counts.main}/40 · Runes ${g.report.counts.runes}/12`}${dk.notes ? "" : ""}</div>
    ${dk.notes ? `<p class="zflavor" style="white-space:pre-wrap">${esc(dk.notes)}</p>` : ""}
    <div class="dvbtns"><button id="dvCopy" class="primary">Copier la decklist</button></div>
    ${shown.length ? shown.map(([label, l]) => `<h3 class="dvh">${RB.icon(label.replace(/s$/, ""))}${esc(label)} <span>${n(l)}</span></h3><div class="dvgrid">${l.map(([c, q]) => `<div class="dvtile" data-id="${esc(c.id)}">
      <div class="imgwrap">${RB_BANS.badge(RB.game, c)}${c.image ? `<img loading="lazy" src="${c.image}">` : `<div class="noimg">${esc(c.name)}</div>`}${q > 1 || label === "Runes" ? `<span class="qty">${q}</span>` : ""}</div><div class="tname">${esc(c.name)}</div></div>`).join("")}</div>`).join("") : `<p class="hint">Ce deck est vide.</p>`}</div>`;
  ov.addEventListener("click", async e => {
    if (e.target === ov || e.target.classList.contains("zx")) return ov.remove();
    if (e.target.id === "dvCopy") { const t = await RB.exportDeck(id); try { await navigator.clipboard.writeText(t); e.target.textContent = "Copié ✓"; } catch (x) { prompt("Copie la decklist :", t); } return; }
    const t = e.target.closest(".dvtile"); if (t) RB.zoom(byId[t.dataset.id], flat);
  });
  document.body.appendChild(ov);
}

$("#importBtn").onclick = () => {
  $("#mTitle").textContent = "Importer une decklist"; $("#mInfo").textContent = RB.game === "onepiece" ? "Une carte par ligne, par exemple « 1xOP01-001 » (le Leader en premier), « 4xOP01-016 » ou « 4 Nami »." : "Une carte par ligne avec son nom anglais, par exemple « 3 Gust ». Les titres de section (Legend:, MainDeck:, Battlefields:, Runes:, Sideboard:) sont facultatifs.";
  $("#modal").classList.remove("hidden");
};
$("#mCancel").onclick = () => $("#modal").classList.add("hidden");
$("#mOk").onclick = async () => {
  const r = await RB.importDeck($("#mText").value, $("#mName").value.trim() || "Deck importé");
  if (r.unknown && r.unknown.length) {
    $("#mInfo").textContent = "Importé, mais ces lignes n'ont pas été reconnues : " + r.unknown.join(" | ");
    setTimeout(() => location.href = "editor.html?id=" + r.id, 2500);
  } else location.href = "editor.html?id=" + r.id;
};
RB.ready.then(load).catch(e => { $("#decks").innerHTML = `<p class="hint" style="padding:0 18px">Erreur : ${esc(RB.errText(e))}</p>`; });