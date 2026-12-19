const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
// To add a game later: add an entry here (status "ready") and give it its own pages in web/<id>/ and its own tables.
const GAMES = [
  { id: "riftbound", name: "Riftbound", emblem: "R", status: "ready", accent: "#3a8dde", url: "riftbound/collection.html", features: ["Webcam scanner", "Collection", "Deck editor"] },
  { id: "onepiece", name: "One Piece", emblem: "OP", status: "ready", accent: "#e0463a", url: "onepiece/collection.html", features: ["Collection", "Deck editor"] },
];
function draw(stats) {
  document.querySelector("#games").innerHTML = GAMES.map(g => {
    const ready = g.status === "ready", st = ready && stats && stats[g.id], tag = ready ? "a" : "div";
    return `<${tag} ${ready ? `href="${esc(g.url)}"` : ""} class="pick ${ready ? "ready" : "soon"}" style="--accent:${esc(g.accent)}">
      ${ready ? "" : `<span class="pbadge">Coming soon</span>`}
      <div>
        <div class="emblem">${esc(g.emblem || g.name[0])}</div>
        <div class="pname">${esc(g.name)}</div>
        <div class="pfeat">${g.features.map(esc).join(" · ")}</div>
        ${st ? `<div class="pstats"><div><b>${st.owned}<small style="font-size:14px;color:var(--dim)"> / ${st.cards}</small></b>cards owned</div><div><b>${st.copies}</b>copies</div><div><b>${st.decks}</b>deck${st.decks === 1 ? "" : "s"}</div></div>` : ""}
      </div>
      <span class="pbtn">${ready ? "Open" : "Coming soon"}</span>
    </${tag}>`;
  }).join("");
}
draw(null);
RB.ready.then(() => Promise.all([RB.stats("riftbound"), RB.stats("onepiece").catch(() => null)]).then(([a, b]) => draw({ riftbound: a, onepiece: b })).catch(() => {}));