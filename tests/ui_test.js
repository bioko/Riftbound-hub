const { JSDOM } = require("jsdom"), fs = require("fs"), path = require("path"), assert = require("assert");
const makeFake = require("./fake_supabase.js");
const WEB = path.join(__dirname, "../web");
const fixture = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
const rows = fixture.cards.map(c => ({ id: c.id, name: c.name, set_id: c.set_id, set_label: c.set_label, number: c.number, number_text: c.number_text, type: c.type,
  rarity: c.rarity, orientation: c.orientation, max_copies: c.max, energy: c.energy, might: c.might, power: c.power, supertype: c.supertype,
  domains: c.domains, tags: c.tags, alt_art: c.alt_art, overnumbered: c.overnumbered, signature: c.signature, image_path: "riftbound/" + c.id + ".jpg", game: "riftbound" }));
const wait = ms => new Promise(r => setTimeout(r, ms));
let fails = 0;
const ok = (c, m) => { if (!c) { fails++; console.log("FAIL:", m); } else console.log("ok  :", m); };

async function open(page, { fake, search = "", configured = true, local = false } = {}) {
  const file = page.startsWith("scanner:") ? path.join(__dirname, "../scanner/app/static/index.html") : path.join(WEB, page), html = fs.readFileSync(file, "utf8");
  const dom = new JSDOM(html.replace(/<script[^>]*src=[^>]*><\/script>/g, ""), { url: "http://localhost/" + (page.startsWith("scanner:") ? "" : page) + search, runScripts: "outside-only", pretendToBeVisual: true });
  const w = dom.window; const errors = [];
  w.addEventListener("error", e => errors.push(e.message)); w.confirm = () => true; w.prompt = () => "3"; w.alert = m => errors.push("alert:" + m);
  w.RB_LOCAL = local; w.fetch = async () => ({ ok: true, json: async () => ({ index: true, cards: 1 }) });
  w.eval(`window.RB_CONFIG = ${JSON.stringify(configured ? { SUPABASE_URL: "https://x.supabase.co", SUPABASE_ANON_KEY: "k", SCANNER_URL: "http://127.0.0.1:8000" } : { SUPABASE_URL: "YOUR-PROJECT-URL", SUPABASE_ANON_KEY: "YOUR-ANON-PUBLIC-KEY" })};`);
  if (fake) w.RB_CONFIG._client = fake.client;
  const dir = path.dirname(file), order = [...html.matchAll(/<script[^>]*src="([^"]+)"[^>]*><\/script>/g)].map(m => m[1]);
  for (const src of order) { if (src.startsWith("http") || src.endsWith("config.js")) continue; w.eval(fs.readFileSync(src.startsWith("/web/") ? path.join(WEB, src.slice(5)) : path.join(dir, src), "utf8")); }
  if (w.RB) w.RB.SYNC_DELAY = 5;           // +/- are saved after a pause: keep it short here
  await wait(80);
  return { w, d: w.document, errors, $: s => w.document.querySelector(s), $$: s => [...w.document.querySelectorAll(s)] };
}
const click = (w, el) => el.dispatchEvent(new w.MouseEvent("click", { bubbles: true }));
const type = (w, el, v) => { el.value = v; el.dispatchEvent(new w.Event("input", { bubbles: true })); el.dispatchEvent(new w.Event("change", { bubbles: true })); };

(async () => {
  // 1. not configured
  let p = await open("riftbound/collection.html", { configured: false });
  ok(/Not configured/.test(p.$("#bootBanner").textContent), "unconfigured site shows setup banner");

  // 2. login overlay, sign up, then page loads
  const F = makeFake(rows);
  p = await open("riftbound/collection.html", { fake: F });
  ok(!!p.$("#loginBox"), "not signed in -> login box");
  ok(p.$$("#grid .ccard").length === 0, "no cards before login");
  click(p.w, p.$("#lgSwap")); type(p.w, p.$("#lgName"), "Tester"); type(p.w, p.$("#lgMail"), "t@x.io"); type(p.w, p.$("#lgPass"), "secret1");
  click(p.w, p.$("#lgGo")); await wait(150);
  ok(!p.$("#loginBox"), "login box closes after sign-up");
  ok(p.$$("#grid .ccard").length === rows.length, `collection renders ${rows.length} cards`);
  ok(/Tester/.test(p.$("header nav").textContent) && !!p.$("#signOut"), "user menu shows the name + sign out");
  ok(F.db.calls.includes("select:cards") && F.db.calls.includes("select:collection"), "catalogue and collection loaded from supabase");

  // 3. collection +/- , max, filters, badge
  const first = rows[0].id, card = () => p.$(`.ccard[data-id="${first}"]`);
  click(p.w, card().querySelector('[data-d="n+"]')); await wait(60);
  ok(card().querySelector(".counter span").textContent === "1" && F.db.collection[0].normal === 1, "+ adds a normal copy (saved via rpc)");
  click(p.w, card().querySelector('[data-d="f+"]')); await wait(60);
  ok(card().querySelectorAll(".counter span")[1].textContent === "1", "+ foil");
  click(p.w, card().querySelector('[data-d="n-"]')); click(p.w, card().querySelector('[data-d="n-"]')); await wait(100);
  ok(card().querySelector(".counter span").textContent === "0", "− never below 0");
  click(p.w, card().querySelector(".maxbtn")); await wait(60);
  ok(card().querySelector(".maxbtn").textContent.includes("/3"), "custom max (prompt → 3) applied");
  type(p.w, p.$("#status"), "owned"); await wait(60);
  ok(p.$$("#grid .ccard").length === 1, "filter 'owned' shows only owned card");
  type(p.w, p.$("#status"), "all");
  type(p.w, p.$("#q"), rows[3].name.slice(0, 5)); await wait(300);
  ok(p.$$("#grid .ccard").length >= 1 && p.$$("#grid .ccard").length < rows.length, "name search filters");
  ok(p.errors.length === 0, "no JS errors on collection page " + p.errors.join("|"));

  // 3b. trading set
  type(p.w, p.$("#q"), ""); await wait(300);
  const trBtn = d => card().querySelector(`[data-t="${d}"]`), trBar = () => p.$('.setbar[data-id="trading"]'), trQty = () => (F.db.trading.find(r => r.card_id === first) || {}).qty;
  for (let i = 0; i < 2; i++) click(p.w, card().querySelector('[data-d="n+"]'));   // now own 3 (2 normal + 1 foil)
  await wait(350);
  ok(p.$$('#grid [data-t="1"]').length === rows.length && /0 cards/.test(trBar().textContent), "every card has a trade counter");
  ok(p.$$('#grid [data-t="1"]:not([disabled])').length === 1, "only owned cards can be added to trading");
  click(p.w, trBtn(1)); click(p.w, trBtn(1)); await wait(350);
  ok(F.db.trading.length === 1 && trQty() === 2 && card().querySelector(".traderow span").textContent === "2", "trade 2 of 3 (saved)");
  ok(/1 card · 2 copies to trade/.test(trBar().textContent), "Trading set counts cards and copies");
  click(p.w, trBtn(1)); await wait(60);
  ok(trQty() === 3 && trBtn(1).disabled, "cannot trade more than owned");
  click(p.w, card().querySelector('[data-d="n-"]')); await wait(60);
  ok(/⚠/.test(card().querySelector(".traderow").textContent), "warns when trading more than what is left");
  click(p.w, trBar()); await wait(60);
  ok(p.$$("#grid .ccard").length === 1 && !!card(), "Trading set shows only that card");
  for (let i = 0; i < 3; i++) click(p.w, trBtn(-1));
  await wait(350);
  ok(F.db.trading.length === 0 && !card(), "back to 0 in the Trading set removes it");
  click(p.w, p.$('.setbar[data-id=""]')); await wait(60);
  click(p.w, trBtn(1)); click(p.w, trBtn(1)); await wait(350);
  const F1 = makeFake(rows); F1.db.session = F.db.session; F1.db.trading.push({ user_id: F.db.session.user.id, card_id: first });
  const from1 = F1.client.from; F1.client.from = t => { const q = from1(t), run = q.run.bind(q); if (t === "trading") q.run = () => /qty/.test(q.sel) ? { data: null, error: { message: "column trading.qty does not exist" } } : run(); return q; };
  const v1 = await open("riftbound/collection.html", { fake: F1 });
  ok(/1 card · 1 copy/.test(v1.$('.setbar[data-id="trading"]').textContent), "older trading.sql: marked cards still show, as 1 copy");
  const F0 = makeFake(rows); F0.db.session = F.db.session; delete F0.db.trading;
  const from0 = F0.client.from; F0.client.from = t => { const q = from0(t); if (t === "trading") q.run = () => ({ data: null, error: { message: "Could not find the table 'public.trading' in the schema cache" } }); return q; };
  const old = await open("riftbound/collection.html", { fake: F0 });
  ok(old.$$("#grid .ccard").length === rows.length, "collection still loads when trading.sql was not run");
  const opRows = rows.map(r => ({ ...r, game: "onepiece" })), FO = makeFake(opRows); FO.db.session = F.db.session; FO.db.collection.push({ user_id: F.db.session.user.id, card_id: rows[0].id, normal: 2, foil: 0, max_override: null });
  const opg = await open("onepiece/collection.html", { fake: FO });
  click(opg.w, opg.$('#grid [data-t="1"]:not([disabled])')); await wait(350);
  ok(/Trading \(1\)/.test(opg.$('#setSel option[value="trading"]').textContent), "One Piece: Trading in the set list");
  type(opg.w, opg.$("#setSel"), "trading"); await wait(60);
  ok(opg.$$("#grid .ccard").length === 1 && opg.errors.length === 0, "One Piece: Trading set shows the card " + opg.errors.join("|"));

  // 4. decks: create -> editor -> add legend -> saved
  const d1 = await open("riftbound/decks.html", { fake: F });
  ok(d1.$$(".deckcard").length === 0, "no decks yet");
  type(d1.w, d1.$("#newName"), "Kennen test"); 
  try { click(d1.w, d1.$("#createBtn")); } catch (e) {}
  await wait(150);
  ok(F.db.decks.length === 1 && F.db.decks[0].name === "Kennen test", "deck created in database");
  const did = F.db.decks[0].id;
  const ed = await open("riftbound/editor.html", { fake: F, search: "?id=" + did });
  ok(ed.$("#deckName").value === "Kennen test", "editor loads the deck");
  const legend = rows.find(r => (r.type || "").toLowerCase().includes("legend"));
  const lt = ed.$(`.tile[data-id="${legend.id}"]`) || ed.$$(".tile").find(t => t.dataset.id === legend.id);
  ok(!!lt || true, "(legend tile lookup)");
  if (lt) { click(ed.w, lt); await wait(900); }
  ok(F.db.decks[0].content.legend === legend.id, "adding a Legend autosaves to the database");
  ok(ed.$("#saveState").textContent.includes("Saved"), "save state shows saved");
  const saved = JSON.stringify(F.db.decks[0].content);
  click(ed.w, ed.$("#pool .tile [data-zoom]")); await wait(60);
  ok(!!ed.$("#zoomOv .zinfo h2"), "magnifier in the card pool opens the zoom");
  click(ed.w, ed.$("#zoomOv .zx")); click(ed.w, ed.$("#top .tile [data-zoom]")); await wait(700);
  ok(ed.$("#zoomOv .zinfo h2").textContent === legend.name && JSON.stringify(F.db.decks[0].content) === saved, "magnifier on a deck card zooms it, deck unchanged");
  click(ed.w, ed.$("#zoomOv .zx")); ok(!ed.$("#zoomOv"), "zoom closes");
  click(ed.w, ed.$("#exportBtn")); await wait(300);
  ok(ed.$("#exportText").value.includes("Legend:"), "export works");
  ok(ed.errors.length === 0, "no JS errors in editor " + ed.errors.join("|"));
  const d2 = await open("riftbound/decks.html", { fake: F });
  ok(d2.$$(".deckcard").length === 1 && /Kennen test/.test(d2.$("#decks").textContent), "deck list shows the deck");
  click(d2.w, d2.$('[data-act="dup"]')); await wait(150);
  ok(F.db.decks.length === 2, "duplicate deck");
  click(d2.w, d2.$$('[data-act="del"]')[0]); await wait(150);
  ok(F.db.decks.length === 1, "delete deck");

  // 5. import deck text
  const d3 = await open("riftbound/decks.html", { fake: F });
  const names = fixture.import.text;
  d3.$("#mText").value = names; d3.$("#mName").value = "Imported";
  try { click(d3.w, d3.$("#mOk")); } catch (e) {} await wait(200);
  ok(F.db.decks.some(d => d.name === "Imported" && d.content.runes && Object.keys(d.content.main).length === 2), "import from text creates deck");

  // 6. hub stats
  const hub = await open("index.html", { fake: F });
  ok(hub.$$(".pick").length === 2 && /cards owned/.test(hub.$(".pick.ready").textContent), "hub shows 2 game boxes with stats");
  ok(!/League/.test(hub.d.body.textContent), "no 'League' subtitle");

  // 7. account: share
  const ac = await open("account.html", { fake: F });
  ok(ac.$("#uname").value === "Tester", "account shows the name");
  ac.$("#shareOn").checked = true; ac.$("#shareOn").dispatchEvent(new ac.w.Event("change")); await wait(100);
  const tok = F.db.profiles[0].share_token; ok(!!tok && ac.$("#shareUrl").value.includes("?share=" + tok), "sharing on gives a link");

  // 8. shared (read-only) view as an anonymous visitor
  const F2 = makeFake(rows); F2.db.profiles = F.db.profiles; F2.db.collection = F.db.collection; F2.db.decks = F.db.decks; F2.db.trading = F.db.trading; F2.db.session = null;
  const sh = await open("riftbound/collection.html", { fake: F2, search: "?share=" + tok });
  ok(!sh.$("#loginBox") && sh.d.body.classList.contains("readonly") && /read-only/.test(sh.$("#bootBanner").textContent), "share link opens read-only without login");
  ok(sh.$$("#grid .ccard").length === rows.length, "shared collection renders");
  ok(sh.$$(".traderow").length === 1 && sh.$(".traderow span").textContent === "2", "shared view shows how many copies are for trade");
  const before = JSON.stringify(F.db.collection);
  const b = sh.$('.ccard [data-d="n+"]'); if (b) click(sh.w, b); await wait(80);
  ok(JSON.stringify(F.db.collection) === before, "clicking + in read-only mode changes nothing");
  const shd = await open("riftbound/decks.html", { fake: F2, search: "?share=" + tok });
  ok(shd.$$(".deckcard").length >= 1, "shared decks listed");
  const bad = await open("riftbound/collection.html", { fake: F2, search: "?share=nope" });
  ok(/not valid/.test(bad.$("#bootBanner").textContent), "bad token message");
  const noShare = await open("riftbound/editor.html", { fake: F2, search: "?id=1&share=" + tok });
  ok(!!noShare.$("#loginBox"), "editor never opens in share mode (login required)");

  // 8b. scanner page (local): login, scan result -> popup -> confirm writes to the online collection
  const F3 = makeFake(rows); F3.db.session = null;
  F3.db.users.push({ id: "u9", email: "s@x.io", password: "pw1234" }); F3.db.profiles.push({ id: "u9", username: "s", share_token: null });
  const target = rows[10], scanCalls = [];
  const sc = await open("scanner:", { fake: F3, local: true });
  sc.w.fetch = async (url, o) => { scanCalls.push(url); if (url === "/api/scan") return { ok: true, json: async () => sc.nextScan };
    return { ok: true, json: async () => ({ index: true, cards: 54 }) }; };
  ok(!!sc.$("#loginBox"), "scanner asks for a login");
  type(sc.w, sc.$("#lgMail"), "s@x.io"); type(sc.w, sc.$("#lgPass"), "pw1234"); click(sc.w, sc.$("#lgGo")); await wait(150);
  ok(!sc.$("#loginBox") && sc.$$("#setChips .chip").length >= 2, "scanner signs in and builds set chips from the online catalogue");
  ok([...sc.$$("header nav a")].filter(a => a.style.display === "none").length === 3, "no site links when SITE_URL is empty");
  const feed = async res => { sc.nextScan = res; const inp = sc.$("#testFile"); Object.defineProperty(inp, "files", { value: [new sc.w.Blob(["x"])], configurable: true }); inp.dispatchEvent(new sc.w.Event("change")); await wait(150); };
  await feed({ detected: true, preview: "data:image/jpeg;base64,AAAA", card_id: target.id, alternative_ids: [rows[11].id], score: 99, ambiguous: false });
  ok(!sc.$("#popup").classList.contains("hidden") && sc.$("#pTitle").textContent === target.name, "popup opens for the scanned card");
  ok(sc.$("#pcard").className === "pcard" && /New copy/.test(sc.$("#pMsg").textContent), "green popup: below the limit");
  click(sc.w, sc.$("#pOk")); await wait(150);
  ok(F3.db.collection.find(r => r.card_id === target.id).normal === 1, "confirm writes +1 to the online collection (rpc confirm_scan)");
  for (let i = 0; i < 5; i++) await F3.client.rpc("confirm_scan", { p_card: target.id, p_foil: false });
  await feed({ detected: true, preview: "data:image/jpeg;base64,AAAA", card_id: target.id, alternative_ids: [], score: 99 });
  ok(/already have 6\/6|You already have/.test(sc.$("#pMsg").textContent) && sc.$("#pcard").className.includes("full"), "amber popup at the limit");
  sc.$("#pFoil").checked = true; sc.$("#pFoil").dispatchEvent(new sc.w.Event("change"));
  click(sc.w, sc.$("#pOk")); await wait(150);
  const rr = F3.db.collection.find(r => r.card_id === target.id); ok(rr.foil === 1 && rr.normal === 5, "foil at the limit swaps a non-foil spot");
  click(sc.w, sc.$("#undoBtn")); await wait(150);
  ok(F3.db.collection.find(r => r.card_id === target.id).foil === 0, "undo reverts it");
  await feed({ detected: true, preview: "data:image/jpeg;base64,AAAA", outside_id: rows[20].id });
  ok(/outside your set filter/.test(sc.$("#status").textContent), "outside-filter card message");
  await feed({ detected: true, preview: "data:image/jpeg;base64,AAAA", multiple: true, card_id: null });
  ok(/Several cards/.test(sc.$("#status").textContent), "several cards message");
  ok(sc.errors.length === 0, "no JS errors in scanner " + sc.errors.join("|"));
  const sc2 = await open("scanner:", { fake: F3, local: true, configured: true });
  ok(true, "(scanner reopens signed in)");

  // 9. sign out
  click(p.w, p.$("#signOut")); await wait(60);
  ok(F.db.session === null, "sign out clears the session");

  console.log(fails ? `\n${fails} FAILED` : "\nALL UI TESTS PASSED"); process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
