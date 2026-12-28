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
    if (game) mid = menu("gameMenu", esc(GAMES[game]), Object.keys(GAMES).map(g => link(gameUrl(g, page), esc(GAMES[g]), g === game)).join(""), "Change game")
      + `<nav>${link(gameUrl(game, "collection"), "Collection", page === "collection")}${link(gameUrl(game, "decks"), "Decks", page === "decks")}</nav>`;
    else if (page !== "home") mid = `<nav>${Object.keys(GAMES).map(g => link(gameUrl(g, "collection"), esc(GAMES[g]))).join("")}</nav>`;
    top.innerHTML = `<a class="brand" href="${esc(site("index.html"))}" title="Home"><img class="logo" src="${esc(site("favicon.png"))}" alt="">Le coin des Copains</a>
      ${mid ? `<div class="mid">${mid}</div>` : ""}<div class="user"></div>`;
    const setOpen = (m, on) => { m.querySelector(".menulist").hidden = !on; m.querySelector(".menubtn").setAttribute("aria-expanded", on); };
    document.addEventListener("click", e => {          // open / close the menus; a click anywhere else closes them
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
    nav.querySelectorAll("a[data-scanner]").forEach(a => { a.href = CFG.SCANNER_URL || "http://127.0.0.1:8000"; if (!LOCAL) { a.target = "_blank"; a.title = "Opens the scanner running on your computer"; } });
  }

  async function userMenu() {
    const nav = $("header nav"); if (!top && !nav) return;
    let name = (RB.user && RB.user.email) || "";
    try { const p = await RB.profile(); if (p && p.username) name = p.username; } catch (e) {}
    if (top) {
      const acc = esc(site("account.html"));
      top.querySelector(".user").innerHTML = menu("userMenu", `<span class="avatar">${esc([...name][0] || "?").toUpperCase()}</span><span class="uname">${esc(name)}</span>`,
        `<a href="${acc}">My account</a><a href="${acc}#share">Share links</a><button id="signOut">Sign out</button>`, "Your account");
      $("#signOut").onclick = signOut;
      return;
    }
    const acct = LOCAL && !CFG.SITE_URL ? `<a href="#" style="pointer-events:none">👤 ${esc(name)}</a>` : `<a href="${site("account.html")}" title="Account and sharing">👤 ${esc(name)}</a>`;
    nav.insertAdjacentHTML("beforeend", acct + `<a href="#" id="signOut">Sign out</a>`);
    $("#signOut").onclick = signOut;
  }

  function showLogin(done) {
    const d = document.createElement("div"); d.className = "popup"; d.id = "loginBox";
    d.innerHTML = `<div class="modalbox" style="max-width:380px">
      <h3 style="margin-top:0" id="lgTitle">Sign in</h3>
      <input type="text" id="lgName" placeholder="Display name" maxlength="30" style="width:100%;margin-bottom:8px;display:none" autocomplete="nickname">
      <input type="email" id="lgMail" placeholder="Email" style="width:100%;margin-bottom:8px" autocomplete="email">
      <input type="password" id="lgPass" placeholder="Password (6+ characters)" style="width:100%;margin-bottom:8px" autocomplete="current-password">
      <div class="pbtns"><button id="lgGo" class="primary">Sign in</button><button id="lgSwap">Create an account</button></div>
      <div id="lgMsg" class="hint" style="margin-top:8px"></div></div>`;
    document.body.appendChild(d);
    let signup = false;
    const msg = (t, bad) => { $("#lgMsg", d).textContent = t; $("#lgMsg", d).style.color = bad ? "#e5533d" : ""; };
    $("#lgSwap", d).onclick = () => {
      signup = !signup;
      $("#lgTitle", d).textContent = signup ? "Create an account" : "Sign in";
      $("#lgGo", d).textContent = signup ? "Create account" : "Sign in";
      $("#lgSwap", d).textContent = signup ? "I already have an account" : "Create an account";
      $("#lgName", d).style.display = signup ? "" : "none"; msg("");
    };
    const go = async () => {
      const email = $("#lgMail", d).value.trim(), pw = $("#lgPass", d).value;
      if (!email || pw.length < 6) return msg("Enter your email and a password of at least 6 characters.", true);
      $("#lgGo", d).disabled = true; msg("…");
      try {
        if (signup) {
          const r = await RB.signUp(email, pw, $("#lgName", d).value.trim() || email.split("@")[0]);
          if (r.needsConfirm) { msg("Account created. Check your email and click the confirmation link, then sign in here.");
            $("#lgGo", d).disabled = false; return $("#lgSwap", d).click(); }
        } else await RB.signIn(email, pw);
        d.remove(); done();
      } catch (e) { msg(e.message || "Something went wrong", true); $("#lgGo", d).disabled = false; }
    };
    $("#lgGo", d).onclick = go;
    d.addEventListener("keydown", e => { if (e.key === "Enter") go(); });
    $("#lgMail", d).focus();
  }

  (async function () {
    fixNav();
    if (!RB.configured()) {
      banner(`⚠ Not configured yet: open <code>web/js/config.js</code> and paste your Supabase project URL and anon key (see the README, step 2).`, "");
      return;
    }
    try {
      if (!window.supabase && !CFG._client) throw new Error("the sign-in library (js/vendor/supabase.js) did not load");
      RB.connect();
      if (shareTok && document.body.dataset.shareable !== undefined) {
        const d = await RB.loadShared(shareTok);
        if (!d) { banner("This share link is not valid, or the owner switched sharing off."); return; }
        banner(`👀 You are viewing <b>${esc(d.username)}</b>'s collection — read-only.`, "info");
        document.body.classList.add("readonly");
        return RB._ok();
      }
      const s = await RB.session();
      if (s) { userMenu(); return RB._ok(); }
      showLogin(() => { userMenu(); RB._ok(); });
    } catch (e) { banner("⚠ Could not start: " + esc(e.message) + ". Press F12 → Console for details."); }
  })();
})();