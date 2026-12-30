// Runs on every page: checks the configuration, signs the user in (or opens the read-only share view),
// then resolves RB.ready so the page script can start.
(function () {
  const $ = (s, r = document) => r.querySelector(s);
  const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const CFG = window.RB_CONFIG || {}, LOCAL = !!window.RB_LOCAL;
  const ROOT = document.body.dataset.root || "";
  if (!LOCAL && !document.querySelector('link[rel~="icon"]')) {            // tab icon: put favicon.png in the web folder
    const l = document.createElement("link"); l.rel = "icon"; l.type = "image/png"; l.href = ROOT + "favicon.png"; document.head.appendChild(l);
    const a = document.createElement("link"); a.rel = "apple-touch-icon"; a.href = ROOT + "favicon.png"; document.head.appendChild(a);
  }
  if (document.body.dataset.game && window.RB) RB.setGame(document.body.dataset.game);
  const site = p => (LOCAL ? (CFG.SITE_URL || "").replace(/\/$/, "") + "/" : ROOT) + p;
  const params = new URLSearchParams(location.search), shareTok = params.get("share");

  function banner(html, cls = "") {
    let b = $("#bootBanner");
    if (!b) { b = document.createElement("div"); b.id = "bootBanner"; document.body.insertBefore(b, $("header").nextSibling); }
    b.className = "banner " + cls; b.innerHTML = html;
  }

  // ---------- what the website is: short version (ⓘ next to the title on the home page), longer version (login box) ----------
  const aboutShort = `<b>C'est quoi ce site&nbsp;?</b><p>Un site de collection entre copains, pour partager les cartes qu'on a et celles qu'on recherche, sur Riftbound et One Piece.</p>
    <p>Compte tes cartes, note ce que tu veux échanger, construis tes decks, puis envoie ton lien de partage aux copains.</p>`;
  const aboutLong = `<div class="about"><h3>Le coin des Copains</h3>
    <p>Un site de collection entre copains, pour partager les cartes qu'on a et celles qu'on recherche, sur <b>Riftbound</b> et <b>One Piece</b>.</p>
    <ul><li><b>Ta collection</b> Compte tes cartes et suis ta progression set par set.</li>
      <li><b>Tes échanges</b> Indique ce que tu veux échanger et ce que tu recherches.</li>
      <li><b>Tes decks</b> Construis-les et vois tout de suite les cartes qui te manquent.</li>
      <li><b>Le partage</b> Envoie un lien aux copains pour leur montrer ta collection.</li></ul>
    <p class="hint">Le compte sert à enregistrer tes cartes. Les autres joueurs ne voient rien tant que tu n'actives pas le partage.</p></div>`;

  // ---------- top bar (website pages have an empty <header class="top" data-page="...">; the scanner page has its own) ----------
  const GAMES = { riftbound: "Riftbound", onepiece: "One Piece" };
  const top = $("header.top");
  const share = shareTok && !LOCAL ? "?share=" + encodeURIComponent(shareTok) : "";
  const gameUrl = (g, page) => esc(site(`${g}/${page}.html${share}`));
  const menu = (id, label, items, title) => `<div class="menu" id="${id}"><button class="menubtn" aria-haspopup="true" aria-expanded="false" title="${title}">${label}<span class="caret">▾</span></button><div class="menulist" hidden>${items}</div></div>`;
  function topBar() {
    const page = top.dataset.page, game = document.body.dataset.game;
    const link = (href, text, on) => `<a href="${href}"${on ? ' class="on" aria-current="page"' : ""}>${text}</a>`;
    let mid = "";
    if (game) mid = menu("gameMenu", esc(GAMES[game]), Object.keys(GAMES).map(g => link(gameUrl(g, page), esc(GAMES[g]), g === game)).join(""), "Changer de jeu")
      + `<nav>${link(gameUrl(game, "collection"), "Collection", page === "collection")}${link(gameUrl(game, "decks"), "Decks", page === "decks")}</nav>`;
    else if (page !== "home") mid = `<nav>${Object.keys(GAMES).map(g => link(gameUrl(g, "collection"), esc(GAMES[g]))).join("")}</nav>`;
    top.innerHTML = `<a class="brand" href="${esc(site("index.html"))}" title="Accueil"><img class="logo" src="${esc(site("favicon.png"))}" alt="">Le coin des Copains</a>${page === "home" ? `<div class="menu" id="aboutMenu"><button class="menubtn" aria-haspopup="true" aria-expanded="false" title="C'est quoi ce site ?" aria-label="C'est quoi ce site ?"><span class="infoi" aria-hidden="true">i</span></button><div class="menulist aboutbox" hidden>${aboutShort}</div></div>` : ""}
      ${mid ? `<div class="mid">${mid}</div>` : ""}<div class="user"></div>`;
    const setOpen = (m, on) => { m.querySelector(".menulist").hidden = !on; m.querySelector(".menubtn").setAttribute("aria-expanded", on); };
    document.addEventListener("click", e => {
      if (e.target.closest(".aboutbox")) return;       // reading or selecting the text keeps it open
      // open / close the menus; a click anywhere else closes them
      const b = e.target.closest(".menubtn"), mine = b && b.closest(".menu");
      top.querySelectorAll(".menu").forEach(m => setOpen(m, m === mine && m.querySelector(".menulist").hidden));
    });
    document.addEventListener("keydown", e => {
      if (e.key !== "Escape") return;
      top.querySelectorAll(".menu").forEach(m => { if (!m.querySelector(".menulist").hidden) { setOpen(m, false); m.querySelector(".menubtn").focus(); } });
    });
  }
  const signOut = async e => { e.preventDefault(); try { await RB.flush(); } catch (x) {} await RB.signOut(); location.reload(); };

  function fixNav() {
    if (top) return topBar();
    const nav = $("header nav"); if (!nav) return;
    nav.querySelectorAll("a[data-site]").forEach(a => {
      if (LOCAL && !CFG.SITE_URL) { a.style.display = "none"; return; }   // scanner without SITE_URL: no links to the website
      const href = a.dataset.site + (shareTok && !LOCAL ? "?share=" + encodeURIComponent(shareTok) : "");
      a.href = site(href);
    });
    nav.querySelectorAll("a[data-scanner]").forEach(a => { a.href = CFG.SCANNER_URL || "http://127.0.0.1:8000"; if (!LOCAL) { a.target = "_blank"; a.title = "Ouvre le scanner qui tourne sur ton ordinateur"; } });
  }

  async function userMenu() {
    const nav = $("header nav"); if (!top && !nav) return;
    let name = (RB.user && RB.user.email) || "";
    try { const p = await RB.profile(); if (p && p.username) name = p.username; } catch (e) {}
    if (top) {
      const acc = esc(site("account.html"));
      top.querySelector(".user").innerHTML = menu("userMenu", `<span class="avatar">${esc([...name][0] || "?").toUpperCase()}</span><span class="uname">${esc(name)}</span>`,
        `<a href="${acc}">Mon compte</a><a href="${acc}#share">Liens de partage</a><button id="signOut">Se déconnecter</button>`, "Ton compte");
      $("#signOut").onclick = signOut;
      return;
    }
    const acct = LOCAL && !CFG.SITE_URL ? `<a href="#" style="pointer-events:none">👤 ${esc(name)}</a>` : `<a href="${site("account.html")}" title="Compte et partage">👤 ${esc(name)}</a>`;
    nav.insertAdjacentHTML("beforeend", acct + `<a href="#" id="signOut">Se déconnecter</a>`);
    $("#signOut").onclick = signOut;
  }

  function showLogin(done) {
    const d = document.createElement("div"); d.className = "popup"; d.id = "loginBox";
    d.innerHTML = `<div class="modalbox loginbox">${LOCAL ? "" : aboutLong}<div class="lgform">
      <h3 style="margin-top:0" id="lgTitle">Se connecter</h3>
      <input type="text" id="lgName" placeholder="Pseudo" maxlength="30" style="width:100%;margin-bottom:8px;display:none" autocomplete="nickname">
      <input type="email" id="lgMail" placeholder="Email" style="width:100%;margin-bottom:8px" autocomplete="email">
      <input type="password" id="lgPass" placeholder="Mot de passe (6 caractères min.)" style="width:100%;margin-bottom:8px" autocomplete="current-password">
      <div class="pbtns"><button id="lgGo" class="primary">Se connecter</button><button id="lgSwap">Créer un compte</button></div>
      <div id="lgMsg" class="hint" style="margin-top:8px"></div></div></div>`;
    document.body.appendChild(d);
    let signup = false;
    const msg = (t, bad) => { $("#lgMsg", d).textContent = t; $("#lgMsg", d).style.color = bad ? "#e5533d" : ""; };
    $("#lgSwap", d).onclick = () => {
      signup = !signup;
      $("#lgTitle", d).textContent = signup ? "Créer un compte" : "Se connecter";
      $("#lgGo", d).textContent = signup ? "Créer mon compte" : "Se connecter";
      $("#lgSwap", d).textContent = signup ? "J'ai déjà un compte" : "Créer un compte";
      $("#lgName", d).style.display = signup ? "" : "none"; msg("");
    };
    const go = async () => {
      const email = $("#lgMail", d).value.trim(), pw = $("#lgPass", d).value;
      if (!email || pw.length < 6) return msg("Entre ton email et un mot de passe d'au moins 6 caractères.", true);
      $("#lgGo", d).disabled = true; msg("…");
      try {
        if (signup) {
          const r = await RB.signUp(email, pw, $("#lgName", d).value.trim() || email.split("@")[0]);
          if (r.needsConfirm) { $("#lgGo", d).disabled = false; $("#lgSwap", d).click();      // back to "sign in" (this clears the message, so show it after)
            return msg("Compte créé. Ouvre l'email que tu viens de recevoir, clique sur le lien de confirmation, puis connecte-toi ici."); }
        } else await RB.signIn(email, pw);
        d.remove(); done();
      } catch (e) { msg(RB.errText(e), true); $("#lgGo", d).disabled = false; }
    };
    $("#lgGo", d).onclick = go;
    d.addEventListener("keydown", e => { if (e.key === "Enter") go(); });
    $("#lgMail", d).focus();
  }

  // a ✕ in the search box (collection and deck editor) to erase everything at once; hidden by the CSS while the box is empty
  function clearable(input) {
    const box = document.createElement("span"), x = document.createElement("button");
    box.className = "qwrap"; x.type = "button"; x.className = "qx"; x.textContent = "✕"; x.title = "Effacer la recherche"; x.setAttribute("aria-label", x.title);
    input.replaceWith(box); box.append(input, x);
    x.onclick = () => { input.value = ""; input.dispatchEvent(new Event("input", { bubbles: true })); input.focus(); };
  }

  (async function () {
    fixNav();
    document.querySelectorAll("input#q[type=search]").forEach(clearable);
    if (!RB.configured()) {
      banner(`⚠ Site pas encore configuré : ouvre <code>web/js/config.js</code> et colle l'adresse et la clé publique de ton projet Supabase (voir le README, étape 2).`, "");
      return;
    }
    try {
      if (!window.supabase && !CFG._client) throw new Error("la bibliothèque de connexion (js/vendor/supabase.js) ne s'est pas chargée");
      RB.connect();
      if (shareTok && document.body.dataset.shareable !== undefined) {
        const d = await RB.loadShared(shareTok);
        if (!d) { banner("Ce lien de partage n'est pas valide, ou son propriétaire a coupé le partage."); return; }
        banner(`👀 Tu regardes la collection de <b>${esc(d.username)}</b> (lecture seule).`, "info");
        document.body.classList.add("readonly");
        return RB._ok();
      }
      const s = await RB.session();
      if (s) { userMenu(); return RB._ok(); }
      showLogin(() => { userMenu(); RB._ok(); });
    } catch (e) { banner("⚠ Le site n'a pas pu démarrer : " + esc(RB.errText(e)) + " (détails : F12 → Console)"); }
  })();
})();