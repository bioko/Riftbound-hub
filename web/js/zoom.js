// Click a card -> big centred view with the card's details (RB.zoom(card, listOfCards)).
(function () {
  const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const COL = { fury: "#e5533d", calm: "#3fae7a", mind: "#3a8dde", body: "#e8933a", chaos: "#9b59d0", order: "#e6c84a", colorless: "#8a93a8",
    red: "#d9453a", green: "#2fa36b", blue: "#3a8dde", purple: "#9b59d0", black: "#5b6275", yellow: "#e6c84a" };
  let list = [], idx = 0, ov = null;

  // ---------- card text: Riftbound texts contain codes such as :rb_energy_1: or :rb_rune_fury: -> small icons ----------
  // pictures: web/img/icons/  (artist.svg is there too, not used yet)
  const FILES = { fury: "webp", calm: "webp", mind: "webp", body: "webp", chaos: "webp", order: "webp", rainbow: "svg", might: "svg", exhaust: "svg",
    unit: "webp", spell: "webp", gear: "webp", legend: "webp", battlefield: "webp", rune: "webp", champion: "webp", common: "webp", uncommon: "webp", rare: "webp", epic: "webp", showcase: "webp" };
  const cap = s => s[0].toUpperCase() + s.slice(1);
  // RB.icon("fury") -> <img>, or "" when there is no picture for it (One Piece, promo...).  With a label it has a meaning of its own; without, it only decorates the text next to it.
  RB.icon = function (name, label = "", cls = "") {
    name = String(name || "").toLowerCase();
    if (RB.game === "onepiece" || !Object.hasOwn(FILES, name)) return "";
    return `<img class="ric i-${name} ${cls}" src="${(document.body && document.body.dataset.root) || ""}img/icons/${name}.${FILES[name]}" alt="${esc(label)}"${label ? ` title="${esc(label)}"` : ""}>`;
  };
  function icon(code) {
    let m = /^energy_(\d+)$/.exec(code); if (m) return `<span class="ric r-energy" role="img" aria-label="${m[1]} energy" title="${m[1]} energy">${m[1]}</span>`;
    m = /^rune_([a-z]+)$/.exec(code);
    const name = m ? m[1] : code, label = !m ? cap(code) : name === "rainbow" ? "Power of any domain" : cap(name) + " power";
    return RB.icon(name, label) || `<span class="zchip dim">${cap(code.replace(/_/g, " "))}</span>`;       // a new code we have no icon for yet: at least readable
  }
  const unhtml = s => String(s ?? "").replace(/&gt;/g, ">").replace(/&lt;/g, "<").replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'").replace(/&amp;/g, "&");
  function text(s) { return esc(s).replace(/\n+/g, "<br>"); }
  // keyword badges, coloured like on the printed cards (a new keyword we don't know yet is grey)
  const KW = {};
  Object.entries({ green: "accelerate action ambush deploy flow hidden legion quick-draw reaction repeat show_off", pink: "assault backline disarm shield tank",
    lime: "deathknell deflect empowered ganking hunt level temporary" }).forEach(([c, l]) => l.split(" ").forEach(k => { KW[k.replace("_", " ")] = c; }));
  const icons = s => s.replace(/:rb_([a-z0-9_]+?):/g, (_, c) => icon(c));
  const line = s => icons(esc(s)
    .replace(/\[([A-Za-z][A-Za-z -]*?)( \d+)?\](\s*▸)?/g, (_, k, n, arrow) => `<b class="kw k-${KW[k.toLowerCase()] || "grey"}${arrow ? " arrow" : ""}">${k}${n || ""}</b>`)
    .replace(/(>(?:repeat|equip|flow|empower))<\/b>\s*((?::rb_(?:energy|rune)_[a-z0-9]+:)+)/gi, "$1 $2</b>")       // the cost is printed inside the badge
    .replace(/\([^()]*\)/g, "<em>$&</em>"));                                                                    // reminder text
  function rbText(s) {
    s = unhtml(s).replace(/\[NO TEXT\]/gi, "")
      .replace(/([.)]"?|\])(?=[A-Z])|([.)]"?)(?=\[(?!>)|:rb_)/g, "$1$2\n")                      // the line breaks between abilities are missing in the data
      .replace(/\s*\[>>\]\s*/g, " ").replace(/\s*\[>\]\s*/g, " ▸ ");
    return s.split(/\n+/).map(l => l.trim()).filter(Boolean).map(l => `<p>${line(l)}</p>`).join("");
  }
  RB.cardText = rbText;
  function stat(label, v) { return v === null || v === undefined || v === "" ? "" : `<div class="zst"><b>${esc(v)}</b><span>${label}</span></div>`; }

  // ---------- Cardmarket prices ----------
  const euro = v => Number(v).toLocaleString("fr-FR", { style: "currency", currency: "EUR" });
  function priceRow(label, p, s) {
    const x = RB.priceOf(p, s); if (!x) return "";
    return `<div class="zprow"><span class="zpl">${label}</span><b>${euro(x.value)}</b>${x.shaky ? `<span class="zpwarn" title="Les chiffres de Cardmarket ne sont pas d'accord entre eux : peu de ventes, ou un prix qui bouge vite">prix instable</span>` : ""}
      <small>${[x.label, ...x.rest.map(r => `${r.label} ${euro(r.v)}`), x.low ? `dès ${euro(x.low)}` : ""].filter(Boolean).join(" · ")}</small></div>`;
  }
  function priceBox(p) {
    if (!p) return "";
    const foil = priceRow("Foil", p, "_foil");
    // printed in foil only: the "normal" prices are the same foil card, sold without the foil label
    const op = RB.game === "onepiece", rows = op ? priceRow("Prix", p, "") : p.foil_only ? (foil ? foil + priceRow("Foil, vendue sans la mention foil", p, "") : priceRow("Foil", p, "")) : priceRow("Normale", p, "") + foil;
    if (!rows) return "";
    const day = new Date(p.price_date + "T12:00:00").toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric" });
    return `<div class="zprices"><div class="zph">Prix Cardmarket <a href="https://www.cardmarket.com/fr/${op ? "OnePiece" : "Riftbound"}/Products?idProduct=${Number(p.product_id)}" target="_blank" rel="noopener">Voir les offres ↗</a></div>
      ${rows}<div class="zpnote">Toutes langues et tous états confondus · ${esc(day)}</div></div>`;
  }

  async function info(c) {
    const x = c.extra || {}, op = RB.game === "onepiece";
    let fresh = c; try { fresh = (await RB.card(c.id)) || c; } catch (e) {}
    const chips = (window.RB_BANS ? RB_BANS.badge(RB.game, c) : "") + [c.type, c.supertype && c.supertype !== c.type ? c.supertype : ""].filter(Boolean).map(t => `<span class="zchip">${RB.icon(t)}${esc(t)}</span>`).join("")
      + (c.domains || []).map(d => `<span class="zchip" style="border-color:${COL[String(d).toLowerCase()] || "#667"};color:${COL[String(d).toLowerCase()] || "inherit"}">${RB.icon(d)}${esc(d)}</span>`).join("")
      + (c.tags || []).map(t => `<span class="zchip dim">${esc(t)}</span>`).join("");
    const stats = op ? stat("Cost", c.energy) + stat("Life", x.life) + stat("Power", c.power) + stat("Counter", x.counter) + stat("Attribute", x.attribute)
      : stat("Energy", c.energy) + stat(RB.icon("might") + "Might", c.might) + stat("Power", c.power);
    const body = op ? [x.effect && `<p>${text(x.effect)}</p>`, x.trigger && `<p><b>[Trigger]</b> ${text(x.trigger.replace(/^\s*\[Trigger\]\s*/i, ""))}</p>`]
      : [x.text && rbText(x.text), x.flavor && `<p class="zflavor">${text(unhtml(x.flavor))}</p>`];
    const own = op ? `Possédées : <b>${fresh.total}</b> / ${fresh.max}` : `Possédées : <b>${fresh.normal}</b> normales · <b>${fresh.foil}</b> foil (limite ${fresh.max})`;
    return `<h2>${esc(c.name)}</h2>
      <div class="zsub">${esc(c.set_label || c.set_id)} · ${esc(c.set_id)} ${esc(c.number_text || "")}${c.rarity ? " · " + RB.icon(c.rarity) + esc(c.rarity) : ""}${c.alt_art ? " · art alternatif" : ""}</div>
      <div class="zchips">${chips}</div><div class="zstats">${stats}</div>${body.filter(Boolean).join("")}
      <div class="zpslot"></div><div class="zown">${own}</div>`;
  }

  async function draw() {
    const c = list[idx]; if (!c) return;
    ov.querySelector(".zimg").innerHTML = c.image ? `<img src="${esc(c.image)}" alt="${esc(c.name)}" class="${c.orientation === "landscape" ? "land" : ""}">` : `<div class="znoimg">${esc(c.name)}</div>`;
    const box = ov, html = await info(c);
    if (ov !== box || list[idx] !== c) return;            // closed, or another card meanwhile
    ov.querySelector(".zinfo").innerHTML = html;
    RB.price(c.id).then(p => { if (ov === box && list[idx] === c) ov.querySelector(".zpslot").innerHTML = priceBox(p); }).catch(() => {});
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
    ov.innerHTML = `<div class="zoombox"><button class="zx" title="Fermer (Échap)">✕</button><button class="zprev" title="Précédente (←)">‹</button><button class="znext" title="Suivante (→)">›</button>
      <div class="zimg"></div><div class="zinfo"></div></div>`;
    ov.addEventListener("click", e => { if (e.target === ov || e.target.classList.contains("zx")) close(); else if (e.target.classList.contains("zprev")) step(-1); else if (e.target.classList.contains("znext")) step(1); });
    document.body.appendChild(ov); document.addEventListener("keydown", onKey); draw();
  };
})();