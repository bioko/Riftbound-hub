// Click a card -> big centred view with the card's details (RB.zoom(card, listOfCards)).
(function () {
  const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const COL = { fury: "#e5533d", calm: "#3fae7a", mind: "#3a8dde", body: "#e8933a", chaos: "#9b59d0", order: "#e6c84a", colorless: "#8a93a8",
    red: "#d9453a", green: "#2fa36b", blue: "#3a8dde", purple: "#9b59d0", black: "#5b6275", yellow: "#e6c84a" };
  let list = [], idx = 0, ov = null;

  function text(s) { return esc(s).replace(/\n+/g, "<br>"); }
  function stat(label, v) { return v === null || v === undefined || v === "" ? "" : `<div class="zst"><b>${esc(v)}</b><span>${label}</span></div>`; }

  async function info(c) {
    const x = c.extra || {}, op = RB.game === "onepiece";
    let fresh = c; try { fresh = (await RB.card(c.id)) || c; } catch (e) {}
    const chips = [c.type, c.supertype && c.supertype !== c.type ? c.supertype : ""].filter(Boolean).map(t => `<span class="zchip">${esc(t)}</span>`).join("")
      + (c.domains || []).map(d => `<span class="zchip" style="border-color:${COL[String(d).toLowerCase()] || "#667"};color:${COL[String(d).toLowerCase()] || "inherit"}">${esc(d)}</span>`).join("")
      + (c.tags || []).map(t => `<span class="zchip dim">${esc(t)}</span>`).join("");
    const stats = op ? stat("Cost", c.energy) + stat("Life", x.life) + stat("Power", c.power) + stat("Counter", x.counter) + stat("Attribute", x.attribute)
      : stat("Energy", c.energy) + stat("Might", c.might) + stat("Power", c.power);
    const body = op ? [x.effect && `<p>${text(x.effect)}</p>`, x.trigger && `<p><b>[Trigger]</b> ${text(x.trigger)}</p>`]
      : [x.text && `<p>${text(x.text)}</p>`, x.flavor && `<p class="zflavor">${text(x.flavor)}</p>`];
    const own = op ? `Owned: <b>${fresh.total}</b> / ${fresh.max}` : `Owned: <b>${fresh.normal}</b> normal · <b>${fresh.foil}</b> foil (limit ${fresh.max})`;
    return `<h2>${esc(c.name)}</h2>
      <div class="zsub">${esc(c.set_label || c.set_id)} · ${esc(c.set_id)} ${esc(c.number_text || "")}${c.rarity ? " · " + esc(c.rarity) : ""}${c.alt_art ? " · alternate art" : ""}</div>
      <div class="zchips">${chips}</div><div class="zstats">${stats}</div>${body.filter(Boolean).join("")}
      <div class="zown">${own}</div>`;
  }

  async function draw() {
    const c = list[idx]; if (!c) return;
    ov.querySelector(".zimg").innerHTML = c.image ? `<img src="${esc(c.image)}" alt="${esc(c.name)}" class="${c.orientation === "landscape" ? "land" : ""}">` : `<div class="znoimg">${esc(c.name)}</div>`;
    ov.querySelector(".zinfo").innerHTML = await info(c);
    ov.querySelector(".zprev").style.visibility = ov.querySelector(".znext").style.visibility = list.length > 1 ? "visible" : "hidden";
  }
  const close = () => { if (ov) { ov.remove(); ov = null; document.removeEventListener("keydown", onKey); } };
  const step = d => { idx = (idx + d + list.length) % list.length; draw(); };
  const onKey = e => { if (e.key === "Escape") close(); else if (e.key === "ArrowLeft") step(-1); else if (e.key === "ArrowRight") step(1); };

  RB.zoom = function (card, cards) {
    if (!card) return;
    list = cards && cards.length ? cards : [card]; idx = Math.max(0, list.findIndex(c => c.id === card.id)); if (!list[idx] || list[idx].id !== card.id) { list = [card]; idx = 0; }
    close();
    ov = document.createElement("div"); ov.className = "zoomov"; ov.id = "zoomOv";
    ov.innerHTML = `<div class="zoombox"><button class="zx" title="Close (Esc)">✕</button><button class="zprev" title="Previous (←)">‹</button><button class="znext" title="Next (→)">›</button>
      <div class="zimg"></div><div class="zinfo"></div></div>`;
    ov.addEventListener("click", e => { if (e.target === ov || e.target.classList.contains("zx")) close(); else if (e.target.classList.contains("zprev")) step(-1); else if (e.target.classList.contains("znext")) step(1); });
    document.body.appendChild(ov); document.addEventListener("keydown", onKey); draw();
  };
})();