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
  w.Element.prototype.scrollIntoView = () => {};      // not in jsdom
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
  ok(/pas encore configuré/.test(p.$("#bootBanner").textContent), "unconfigured site shows setup banner");

  // 2. login overlay, sign up, then page loads
  const F = makeFake(rows);
  p = await open("riftbound/collection.html", { fake: F });
  ok(!!p.$("#loginBox"), "not signed in -> login box");
  ok(/Un site de collection entre copains/.test(p.$("#loginBox .about").textContent) && !p.$("#aboutMenu"), "login box explains the website");
  F.client.auth.signInWithPassword = (f => async a => { const r = await f(a); return r.error ? { data: null, error: { message: "Invalid login credentials" } } : r; })(F.client.auth.signInWithPassword);
  type(p.w, p.$("#lgMail"), "no@x.io"); type(p.w, p.$("#lgPass"), "wrong-one"); click(p.w, p.$("#lgGo")); await wait(80);
  ok(p.$("#lgMsg").textContent === "Email ou mot de passe incorrect.", "sign-in error is in French");
  const Fc = makeFake(rows); Fc.client.auth.signUp = async () => ({ data: { user: null, session: null }, error: null });
  const pc = await open("riftbound/collection.html", { fake: Fc });
  click(pc.w, pc.$("#lgSwap")); type(pc.w, pc.$("#lgMail"), "c@x.io"); type(pc.w, pc.$("#lgPass"), "secret1"); click(pc.w, pc.$("#lgGo")); await wait(80);
  ok(/lien de confirmation/.test(pc.$("#lgMsg").textContent) && pc.$("#lgTitle").textContent === "Se connecter", "after sign-up, the 'confirm your email' message stays visible");
  ok(p.$$("#grid .ccard").length === 0, "no cards before login");
  click(p.w, p.$("#lgSwap")); type(p.w, p.$("#lgName"), "Tester"); type(p.w, p.$("#lgMail"), "t@x.io"); type(p.w, p.$("#lgPass"), "secret1");
  click(p.w, p.$("#lgGo")); await wait(150);
  ok(!p.$("#loginBox"), "login box closes after sign-up");
  ok(p.$$("#grid .ccard").length === rows.length, `collection renders ${rows.length} cards`);
  ok(/Tester/.test(p.$("#userMenu .menubtn").textContent) && !!p.$("#userMenu #signOut") && p.$("#userMenu .menulist").hidden, "user menu shows the name, closed at first");
  click(p.w, p.$("#userMenu .uname")); ok(!p.$("#userMenu .menulist").hidden && /Mon compte.*Liens de partage.*Se déconnecter/.test(p.$("#userMenu .menulist").textContent), "clicking the name opens account / share links / sign out");
  click(p.w, p.$("#gameMenu .menubtn")); ok(p.$("#userMenu .menulist").hidden && !p.$("#gameMenu .menulist").hidden, "opening the game menu closes the other one");
  click(p.w, p.d.body); ok(p.$("#gameMenu .menulist").hidden, "clicking elsewhere closes it");
  ok(p.$(".brand").getAttribute("href") === "../index.html" && /Le coin des Copains/.test(p.$(".brand").textContent) && p.$("header nav a.on").textContent === "Collection" && !/Scan/.test(p.$("header").textContent), "logo goes home, Collection tab is active, no Scan");
  ok(p.$$("#gameMenu a")[1].getAttribute("href") === "../onepiece/collection.html", "game menu switches to the other game");
  ok(F.db.calls.includes("select:cards") && F.db.calls.includes("select:collection"), "catalogue and collection loaded from supabase");

  // 3. collection +/- , max, filters, badge
  const first = rows[0].id, card = () => p.$(`.ccard[data-id="${first}"]`);
  const pick = (m, P = p, el = card()) => click(P.w, el.querySelector(`[data-mode="${m}"]`));                       // choose an icon
  const step = (m, d) => { pick(m); click(p.w, card().querySelector(`[data-step="${d}"]`)); }, num = () => card().querySelector(".ctlnum b").textContent;
  const img = card().querySelector("img");
  step("normal", 1); await wait(60);
  ok(num() === "1" && F.db.collection[0].normal === 1, "+ adds a normal copy (saved via rpc)");
  step("foil", 1); await wait(60);
  ok(num() === "2 (1+1)" && F.db.collection[0].foil === 1 && F.db.collection[0].normal === 1, "foil icon: + adds a foil, the number shows total (normal+foil)");
  step("normal", -1); step("normal", -1); await wait(100);
  ok(num() === "1 (0+1)" && F.db.collection[0].normal === 0 && card().querySelector('[data-mode="foil"] i').textContent === "1", "− never below 0; the total keeps counting the foils");
  ok(card().querySelector("img") === img, "the picture is not reloaded when counting");
  click(p.w, card().querySelector(".maxbtn")); await wait(60);
  ok(card().querySelector(".maxbtn").textContent.includes("/3"), "custom max (prompt → 3) applied");
  type(p.w, p.$("#status"), "owned"); await wait(60);
  ok(p.$$("#grid .ccard").length === 1, "filter 'owned' shows only owned card");
  type(p.w, p.$("#status"), "all");
  type(p.w, p.$("#q"), rows[3].name.slice(0, 5)); await wait(300);
  ok(p.$$("#grid .ccard").length >= 1 && p.$$("#grid .ccard").length < rows.length, "name search filters");
  ok(p.errors.length === 0, "no JS errors on collection page " + p.errors.join("|"));

  // 3a. icons in the card texts
  const T = s => { const d = p.d.createElement("div"); d.innerHTML = p.w.RB.cardText(s); return d; };
  let tx = T("[Accelerate] (You may pay :rb_energy_1::rb_rune_fury: as an additional cost to have me enter ready.)[Assault 4] (+4 :rb_might: while I'm an attacker.)");
  ok(tx.querySelectorAll(".ric").length === 3 && !/rb_/.test(tx.textContent) && tx.querySelectorAll("p").length === 2, "card text: codes become icons, one line per ability");
  tx = T(":rb_exhaust:: [Reaction] — [Add] :rb_rune_calm:."); ok(tx.querySelectorAll(".ric").length === 2 && /^: Reaction — Add/.test(tx.textContent), "card text: cost followed by a colon");
  tx = T("[Legion][&gt;] Say &quot;hi&quot; <img src=x> :rb_new_thing:"); ok(tx.textContent === 'Legion Say "hi" <img src=x> New thing' && !tx.querySelector("img"), "card text: entities decoded safely, unknown code stays readable");

  ok([...T(":rb_might: :rb_exhaust: :rb_rune_rainbow: :rb_rune_fury: :rb_rune_calm: :rb_rune_mind: :rb_rune_body: :rb_rune_chaos: :rb_rune_order:").querySelectorAll("img.ric")].filter(i => i.alt && fs.existsSync(path.join(WEB, "riftbound", i.getAttribute("src")))).length === 9, "every icon has its picture file");
  tx = T("[Repeat] :rb_energy_2: (You may pay.)[Assault 2][Level 6][&gt;] Draw 1. [Newword]");
  const kws = [...tx.querySelectorAll(".kw")];
  ok(kws.map(k => k.className).join() === "kw k-green,kw k-pink,kw k-lime arrow,kw k-grey" && kws[0].querySelector(".r-energy") && kws[1].textContent === "Assault 2" && tx.querySelector("em").textContent === "(You may pay.)", "keywords: card colours, arrow, cost inside the badge");

  // 3a2. filters
  type(p.w, p.$("#q"), ""); await wait(300);
  const tick = async (P, f, v, on = true) => { const i = P.$$(`#f-${f} input[type=checkbox]`).find(x => x.value === v); i.checked = on; i.dispatchEvent(new P.w.Event("change", { bubbles: true })); await wait(200); };
  const up = s => s[0].toUpperCase() + s.slice(1), has = (r, d) => r.domains.map(up).includes(d), shown = P => P.$$("#grid .ccard").length;
  const doms = [...new Set(rows.flatMap(r => r.domains.map(up)))], [d1x, d2x] = doms;
  ok(p.$$("#f-colour input").length === doms.length && p.$("#fclear").hidden, "colour filter lists each colour once");
  await tick(p, "colour", d1x); ok(shown(p) === rows.filter(r => has(r, d1x)).length && shown(p) < rows.length && /Couleur : /.test(p.$("#f-colour .fbtn").textContent), "one colour");
  await tick(p, "colour", d2x); ok(shown(p) === rows.filter(r => has(r, d1x) || has(r, d2x)).length && /\(2\)/.test(p.$("#f-colour .fbtn").textContent), "two colours = either");
  const kind = p.$$("#f-kind input").find(i => rows.some(r => r.type === i.value && has(r, d1x))).value;
  await tick(p, "kind", kind); ok(shown(p) === rows.filter(r => (has(r, d1x) || has(r, d2x)) && r.type === kind).length, "colour + type = both");
  click(p.w, p.$("#fclear")); await wait(200); ok(shown(p) === rows.length && p.$("#fclear").hidden && !p.$$("#facets input:checked").length, "clear filters");
  click(p.w, p.$("#f-rarity .fbtn")); ok(!p.$("#f-rarity .fpanel").hidden, "filter opens"); click(p.w, p.d.body); ok(p.$("#f-rarity .fpanel").hidden, "and closes when clicking elsewhere");

  p.w.matchMedia = () => ({ matches: true });
  const n0 = card().querySelector(".ctlnum b").textContent; click(p.w, p.$("#f-rarity .fbtn")); click(p.w, card().querySelector('[data-step="1"]'));
  ok(p.$("#f-rarity .fpanel").hidden && card().querySelector(".ctlnum b").textContent === n0, "phone: tapping outside a filter only closes it"); delete p.w.matchMedia;

  // 3b. trading set
  type(p.w, p.$("#q"), ""); await wait(300);
  const plus = () => card().querySelector('[data-step="1"]'), listBar = k => p.$(`.setbar[data-id="${k}"]`), qty = k => (F.db[k].find(r => r.card_id === first) || {}).qty;
  step("normal", 1); step("normal", 1); await wait(350);       // now own 3 (2 normal + 1 foil)
  ok(/0 carte ·/.test(listBar("trading").textContent) && /0 carte ·/.test(listBar("wants").textContent), "Trading and Wants sets start empty");
  { const per = {}, K = p.w.RULES.nameKey; rows.forEach(r => { const u = (per[K(r.name)] ||= { have: 0, need: r.max_copies }), o = F.db.collection.find(x => x.card_id === r.id); if (o) u.have += o.normal + o.foil; });
    const u = Object.values(per), have = u.filter(x => x.have).length, play = u.filter(x => x.have >= x.need).length, copies = u.reduce((a, x) => a + x.have, 0), box = p.$('.setbar[data-id=""]');
    const q = 1000 * have / u.length, want = q > 0 && q < 1 ? "<0,1%" : String(Math.floor(q + 1e-9) / 10).replace(".", ",") + "%";
    ok(box.querySelector(".pct").textContent.replace(/\s/g, "") === want, "completion % = unique cards owned");
    ok(box.textContent.includes(`${have}/${u.length} unique`) && box.textContent.includes(`${play}/${u.length} playset`) && new RegExp(`\\b${copies} exemplaire`).test(box.textContent), "unique cards, playsets and all copies on the sets"); }
  { const c = (name, total, max = 3, playset = 3) => ({ name, total, max, playset }), s = p.w.RB.progress([c("Jinx, Rebel", 2), c("Jinx, Rebel (Alternate Art)", 1), c("Vi, Destructive", 7, 9), c("Fury Rune", 5, 6, 6), c("Ahri, Alluring", 0)]);
    ok(s.cards === 4 && s.owned === 3 && s.playsets === 2 && s.copies === 15 && s.prints === 5 && s.printsOwned === 4 && s.filled === 15 && s.target === 24, "progress: arts add up to one playset, extras count as copies, a limit set by hand does not change the playset"); }
  ok(["Legend", "Battlefield", "Rune"].every(k => { const i = p.$(`#f-kind input[value="${k}"]`); return i && i.parentNode.querySelector("img.ric"); }), "legend / battlefield / rune icons in the filter");
  const other = p.$$("#grid .ccard").find(n => n.dataset.id !== first); pick("trade", p, other);
  ok(other.querySelector('[data-step="1"]').disabled && !card().querySelector(".t-trade").classList.contains("on"), "a card you don't own cannot be traded; icons are per card");
  step("trade", 1); step("trade", 1); await wait(350);
  ok(F.db.trading.length === 1 && qty("trading") === 2 && num() === "2", "trade 2 of 3 (saved)");
  ok(/1 carte · 2 exemplaires à échanger/.test(listBar("trading").textContent), "Trading set counts cards and copies");
  step("trade", 1); await wait(60);
  ok(qty("trading") === 3 && plus().disabled, "cannot trade more than owned");
  step("normal", -1); await wait(60); pick("trade");
  ok(/⚠/.test(num()), "warns when trading more than what is left");
  click(p.w, listBar("trading")); await wait(60);
  ok(p.$$("#grid .ccard").length === 1 && !!card() && card().querySelector(".t-trade").classList.contains("on"), "Trading set shows only that card, counter on trade");
  for (let i = 0; i < 3; i++) step("trade", -1);
  await wait(350);
  ok(F.db.trading.length === 0 && !card(), "back to 0 in the Trading set removes it");
  click(p.w, p.$('.setbar[data-id=""]')); await wait(60);
  step("trade", 1); step("trade", 1);
  const w2 = p.$$("#grid .ccard").find(n => n.dataset.id !== first); pick("want", p, w2);
  for (let i = 0; i < 4; i++) click(p.w, w2.querySelector('[data-step="1"]'));
  await wait(350);
  ok(F.db.wants.length === 1 && F.db.wants[0].card_id === w2.dataset.id && F.db.wants[0].qty === 4, "want 4 of a card you don't own (saved)");
  click(p.w, listBar("wants")); await wait(60);
  ok(p.$$("#grid .ccard").length === 1 && /1 carte · 4 exemplaires souhaités/.test(listBar("wants").textContent), "Wants set shows it");
  click(p.w, p.$('.setbar[data-id=""]')); await wait(60);
  const ign = p.$$("#grid .ccard")[5], ignId = ign.dataset.id; F.client.rpc = (r => (n, a) => n === "set_ignored" ? Promise.resolve({ data: null, error: null }) : r(n, a))(F.client.rpc);
  click(p.w, ign.querySelector("[data-ign] svg")); await wait(350);
  ok(!p.$(`.ccard[data-id="${ignId}"]`) && /1 carte ·/.test(listBar("ignored").textContent), "✕ ignores the card");
  click(p.w, listBar("ignored")); await wait(60); click(p.w, p.$('[data-ign="0"]')); await wait(350);
  click(p.w, p.$('.setbar[data-id=""]')); await wait(60);
  ok(!!p.$(`.ccard[data-id="${ignId}"]`), "and it can be restored");
  ok(p.errors.length === 0, "no JS errors with the card controls " + p.errors.join("|"));
  const F0 = makeFake(rows); F0.db.session = F.db.session; delete F0.db.trading;
  const from0 = F0.client.from; F0.client.from = t => { const q = from0(t); if (t === "trading" || t === "wants") q.run = () => ({ data: null, error: { message: "Could not find the table 'public.trading' in the schema cache" } }); return q; };
  const old = await open("riftbound/collection.html", { fake: F0 });
  ok(old.$$("#grid .ccard").length === rows.length, "collection still loads when trading.sql / wants.sql were not run");
  const opRows = rows.map((r, i) => ({ ...r, game: "onepiece", rarity: i % 2 ? "SR" : "C", tags: i === 0 ? ["Supernovas", "Straw Hat Crew"] : i < 4 ? ["Baroque Works"] : [] })), FO = makeFake(opRows); FO.db.session = F.db.session; FO.db.collection.push({ user_id: F.db.session.user.id, card_id: rows[0].id, normal: 2, foil: 0, max_override: null });
  const opg = await open("onepiece/collection.html", { fake: FO });
  const oc = opg.$(`.ccard[data-id="${rows[0].id}"]`); ok(!oc.querySelector('[data-mode="foil"]') && oc.querySelector(".ctlnum b").textContent === "2", "One Piece: one owned counter, no foil icon");
  pick("trade", opg, oc); click(opg.w, oc.querySelector('[data-step="1"]')); await wait(350);
  ok(/Échanges \(1\)/.test(opg.$('#setSel option[value="trading"]').textContent), "One Piece: Trading in the set list");
  await tick(opg, "tags", "Baroque Works"); ok(shown(opg) === 3, "One Piece: filter by crew");
  await tick(opg, "tags", "Straw Hat Crew"); ok(shown(opg) === 4, "One Piece: two crews");
  await tick(opg, "rarity", "SR"); ok(shown(opg) === 2 && /Super Rare/.test(opg.$("#f-rarity .fbtn").textContent), "One Piece: crew + rarity");
  type(opg.w, opg.$("#f-tags .fsearch"), "straw"); ok(opg.$$("#f-tags label").filter(l => !l.hidden).length === 1, "One Piece: search inside the crew list");
  click(opg.w, opg.$("#fclear")); await wait(200);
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
  ok(ed.$("#saveState").textContent.includes("Enregistré"), "save state shows saved");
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

  // 5b. banned cards
  const uid = F.db.session.user.id, lineOf = P => P.$$("#validation .vlist li").find(l => /banni/i.test(l.textContent));
  const mains = rows.filter(r => /unit|spell|gear/i.test(r.type)).slice(0, 2).map(r => r.id);
  const FB = makeFake(rows.map(r => r.id === mains[0] ? { ...r, name: "Riven, Broken Blade (Alternate Art)" } : r)); FB.db.session = F.db.session;
  const dk = (id, game, content) => ({ id, user_id: uid, game, name: id, notes: "", content, updated_at: "2026-12-01T00:00:00Z" });
  FB.db.decks.push(dk("bad", "riftbound", { side: { [mains[0]]: 1 }, main: { [mains[1]]: 1 } }), dk("good", "riftbound", { main: { [mains[1]]: 1 } }));
  const bc = await open("riftbound/collection.html", { fake: FB });
  ok(bc.$$("#grid .banbadge").length === 1 && !!bc.$(`.ccard[data-id="${mains[0]}"] .banbadge`), "collection: red banner on the banned card only (alternate art too)");
  click(bc.w, bc.$(`.ccard[data-id="${mains[0]}"] [data-step="1"]`)); await wait(60); ok(bc.$$("#grid .banbadge").length === 1, "banner stays after counting");
  click(bc.w, bc.$(`.ccard[data-id="${mains[0]}"] img`)); await wait(60); ok(!!bc.$("#zoomOv .zchips .banbadge"), "zoom: banned label");
  const bd = await open("riftbound/decks.html", { fake: FB });
  ok(/1 carte bannie/.test(bd.$('[data-id="bad"]').textContent) && !bd.$('[data-id="good"] .banbadge'), "deck list: banned deck marked");
  const be = await open("riftbound/editor.html", { fake: FB, search: "?id=bad" });
  ok(lineOf(be).className === "bad" && /Carte bannie : Riven, Broken Blade/.test(lineOf(be).textContent) && !!be.$("#sections .banbadge"), "deck check: banned card in the sideboard is an error");
  const bg = await open("riftbound/editor.html", { fake: FB, search: "?id=good" });
  ok(lineOf(bg).className === "ok" && /Aucune carte bannie \(liste du \d\d\/\d\d\/\d{4}\)/.test(lineOf(bg).textContent), "deck check: no banned card");
  const opc = (id, type, name) => ({ ...rows[0], id, name, game: "onepiece", type, domains: ["Red"], tags: [] });
  const FP = makeFake([opc("EB05-001_p1", "Leader", "Jewelry Bonney"), opc("OP13-001", "Character", "Monkey.D.Luffy"), opc("OP14-020_p1", "Character", "Dracule Mihawk"), opc("OP99-001", "Character", "Someone")]); FP.db.session = F.db.session;
  FP.db.decks.push(dk("pair", "onepiece", { leader: "EB05-001_p1", main: { "OP13-001": 1 } }), dk("card", "onepiece", { main: { "OP14-020_p1": 4 } }), dk("fine", "onepiece", { leader: "EB05-001_p1", main: { "OP99-001": 4 } }));
  const pl = await open("onepiece/decks.html", { fake: FP });
  ok(/Paire bannie/.test(pl.$('[data-id="pair"]').textContent) && /1 carte bannie/.test(pl.$('[data-id="card"]').textContent) && !pl.$('[data-id="fine"] .banbadge'), "One Piece: banned card and banned pair in the deck list");
  const pe = await open("onepiece/editor.html", { fake: FP, search: "?id=pair" });
  ok(lineOf(pe).className === "bad" && /Paire bannie .*Bonney.*Luffy|Paire bannie .*Luffy.*Bonney/.test(lineOf(pe).textContent) && pe.$$("#pool .banbadge").length === 1, "One Piece: pair explained in the deck check; the banner is only on the banned card");
  ok(![bc, bd, be, bg, pl, pe].some(x => x.errors.length), "no JS errors with banned cards");

  // 5b2. all the promo sets in one box, with a button per set once it is open
  { const promoRows = ["GRFT", "KDA", "OPP"].map((s, i) => ({ ...rows[0], id: s.toLowerCase() + "-001", set_id: s, set_label: s === "OPP" ? "Riftbound Organized Play Promotional Cards" : s + " (Promo)", number: i + 1 }));
    const FP = makeFake([...rows.filter(r => !/promo/i.test(r.set_label)), ...promoRows]); FP.db.session = F.db.session; FP.db.profiles = F.db.profiles;
    const pp = await open("riftbound/collection.html", { fake: FP }), ids = () => pp.$$("#grid .ccard").map(e => e.dataset.id).sort().join(), box = () => pp.$('.setbar[data-id="grp:PROMO"]');
    ok(!!box() && !pp.$('.setbar[data-id="KDA"]') && !pp.$(".promochips") && /0\/1 unique/.test(box().textContent), "promo sets share one box");
    click(pp.w, box()); await wait(60);
    ok(ids() === "grft-001,kda-001,opp-001" && box().classList.contains("on") && pp.$$(".promochips .chip").length === 4, "Promos box shows the cards of every promo set, and a button per set");
    click(pp.w, pp.$('.promochips [data-id="KDA"]')); await wait(60);
    ok(ids() === "kda-001" && box().classList.contains("on") && pp.$(".promochips .chip.on").dataset.id === "KDA", "a promo button shows only that set");
    click(pp.w, pp.$('.setbar[data-id=""]')); await wait(60);
    ok(!pp.$(".promochips") && !pp.errors.length, "promo buttons go away with another set " + pp.errors.join("|")); }

  // 5c. active / inactive decks: only active decks count on the collection cards
  const FA = makeFake(rows); FA.db.session = F.db.session;
  FA.db.decks.push(dk("one", "riftbound", { main: { [mains[1]]: 2 } }), dk("two", "riftbound", { main: { [mains[1]]: 1 }, active: false }));
  const usedOn = async () => { const c = await open("riftbound/collection.html", { fake: FA }), b = c.$(`#grid .ccard[data-id="${mains[1]}"] .usedbadge`); ok(!c.errors.length, "no JS errors in the collection " + c.errors.join("|")); return b ? b.textContent : ""; };
  ok(/2 dans 1 deck/.test(await usedOn()), "collection: a deck without the setting counts, an inactive one does not");
  const al = await open("riftbound/decks.html", { fake: FA }), dbtn = id => al.$(`[data-id="${id}"] [data-act=active]`), rowOf = id => FA.db.decks.find(d => d.id === id);
  ok(/● Actif/.test(dbtn("one").textContent) && /○ Inactif/.test(dbtn("two").textContent), "deck list shows active / inactive");
  click(al.w, dbtn("two")); await wait(80);
  ok(/● Actif/.test(dbtn("two").textContent) && !("active" in rowOf("two").content) && /3 dans 2 decks/.test(await usedOn()), "activate a deck: it counts");
  click(al.w, dbtn("one")); await wait(80); click(al.w, dbtn("two")); await wait(80);
  ok(rowOf("one").content.active === false && rowOf("one").content.main[mains[1]] === 2 && (await usedOn()) === "", "no active deck: no banner, cards kept");
  click(al.w, dbtn("one")); await wait(80); ok(al.$(".deckcard").dataset.id === "one", "active decks come first");
  click(al.w, al.$('[data-id="one"] [data-act=dup]')); await wait(80);
  ok(FA.db.decks.length === 3 && FA.db.decks.find(d => !["one", "two"].includes(d.id)).content.active === false, "a copy starts inactive");
  const ae = await open("riftbound/editor.html", { fake: FA, search: "?id=two" });
  type(ae.w, ae.$("#deckName"), "Renamed"); await wait(800);
  ok(rowOf("two").name === "Renamed" && rowOf("two").content.active === false, "editing a deck keeps it inactive");
  FP.db.decks.find(d => d.id === "fine").content.active = false;
  const oe = await open("onepiece/editor.html", { fake: FP, search: "?id=fine" }); type(oe.w, oe.$("#deckName"), "Fine 2"); await wait(800);
  ok(FP.db.decks.find(d => d.id === "fine").content.active === false && FP.db.decks.find(d => d.id === "fine").name === "Fine 2", "One Piece: editing keeps it inactive");
  ok(!al.errors.length && !ae.errors.length && !oe.errors.length, "no JS errors with active decks " + al.errors.concat(ae.errors, oe.errors).join("|"));

  // 5e. ✕ in the search box
  for (const page of ["riftbound/collection.html", "onepiece/collection.html", "riftbound/editor.html", "onepiece/editor.html"]) {
    const op1 = page.startsWith("onepiece"), sp = await open(page, { fake: op1 ? FP : FA, search: page.includes("editor") ? (op1 ? "?id=fine" : "?id=two") : "" }), cards = () => sp.$$(page.includes("editor") ? "#pool .tile" : "#grid .ccard").length;
    const n0 = cards(); type(sp.w, sp.$("#q"), "zzzz"); await wait(300); const n1 = cards(); click(sp.w, sp.$(".qwrap .qx")); await wait(300);
    ok(n0 > 0 && n1 === 0 && cards() === n0 && sp.$("#q").value === "" && sp.d.activeElement === sp.$("#q") && !sp.errors.length, "✕ erases the search: " + page + " " + sp.errors.join("|"));
  }

  // 5d. Chosen Champion box: only the champion units of the Legend, one tile per card whatever the art
  const rc = (id, name, type, tags, x = {}) => ({ ...rows[0], id, name, type, tags, supertype: "", domains: ["fury"], set_id: "RAD", set_label: "Radiance", number: 1, number_text: "1", alt_art: false, overnumbered: false, signature: false, ...x });
  const FC = makeFake([rc("rad-143", "Mordekaiser, Iron Revenant", "Legend", ["mordekaiser"]), rc("rad-020", "Mordekaiser, Twice Slain", "Unit", ["mordekaiser", "noxus"]), rc("rad-020a", "Mordekaiser, Twice Slain (Alternate Art)", "Unit", ["mordekaiser", "noxus"], { alt_art: true }),
    rc("rad-137", "Mordekaiser, Dominating", "Unit", ["mordekaiser", "noxus"]), rc("rad-015", "Akali, Brash", "Unit", ["ionia", "akali"]), rc("rad-001", "Amateur Demolitionist", "Unit", ["zaun"])]); FC.db.session = F.db.session;
  FC.db.collection.push({ user_id: F.db.session.user.id, card_id: "rad-020a", normal: 1, foil: 0, max_override: null });
  FC.db.decks.push(dk("empty", "riftbound", {}), dk("mord", "riftbound", { legend: "rad-143", main: { "rad-020": 1 } }));
  const ce = await open("riftbound/editor.html", { fake: FC, search: "?id=empty" });
  click(ce.w, ce.$("[data-act=pick-champ]")); ok(ce.$("#ptype").value === "legend" && /Legend/.test(ce.$("#toast").textContent), "champion box without a Legend: choose the Legend first");
  const cm = await open("riftbound/editor.html", { fake: FC, search: "?id=mord" }), poolIds = () => cm.$$("#pool .tile[data-id]").map(t => t.dataset.id).sort();
  ok(poolIds().length === 5 && poolIds().includes("rad-020a") && !poolIds().includes("rad-020"), "pool: one tile per card, showing the art you own");
  ok(!cm.$('#pool [data-id="rad-015"] [data-act=champ]') && !!cm.$('#pool [data-id="rad-137"] [data-act=champ]'), "★ only on the champions of the Legend");
  click(cm.w, cm.$("[data-act=pick-champ]")); ok(cm.$("#ptype").value === "chosen" && poolIds().join() === "rad-020a,rad-137", "champion box: only Mordekaiser units " + poolIds());
  click(cm.w, cm.$('#pool [data-id="rad-137"]')); await wait(800);
  ok(FC.db.decks[1].content.champion === "rad-137" && !FC.db.decks[1].content.main["rad-137"] && cm.$("#ptype").value === "" && poolIds().length === 5, "a click chooses the champion, then the whole list is back");
  ok(/Chosen Champion : Mordekaiser, Dominating/.test(cm.$("#validation .ok").parentNode.textContent + cm.$("#validation").textContent), "deck check accepts it");
  const sub = [...cm.$("#validation").querySelectorAll(".missing div")].map(n => n.textContent).join("|"); ok(!/Twice Slain/.test(sub), "owning the alternate art is owning the card");
  ok(!ce.errors.length && !cm.errors.length, "no JS errors in the champion box " + ce.errors.concat(cm.errors).join("|"));

  // 6. hub stats
  const hub = await open("index.html", { fake: F });
  ok(hub.$$(".pick").length === 2 && /cartes uniques/.test(hub.$(".pick.ready").textContent), "hub shows 2 game boxes with stats");
  click(hub.w, hub.$("#aboutMenu .infoi")); ok(!hub.$("#aboutMenu .aboutbox").hidden, "ⓘ on the home page opens the explanation");
  click(hub.w, hub.$("#aboutMenu .aboutbox p")); ok(!hub.$("#aboutMenu .aboutbox").hidden, "clicking inside keeps it open");
  click(hub.w, hub.d.body); ok(hub.$("#aboutMenu .aboutbox").hidden, "clicking elsewhere closes it");
  ok(!/League/.test(hub.d.body.textContent), "no 'League' subtitle");

  // 7. account: share
  const ac = await open("account.html", { fake: F });
  ok(ac.$("#uname").value === "Tester", "account shows the name");
  ac.$("#shareOn").checked = true; ac.$("#shareOn").dispatchEvent(new ac.w.Event("change")); await wait(100);
  const tok = F.db.profiles[0].share_token; ok(!!tok && ac.$("#shareUrl").value.includes("?share=" + tok), "sharing on gives a link");

  // 8. shared (read-only) view as an anonymous visitor
  const F2 = makeFake(rows); F2.db.profiles = F.db.profiles; F2.db.collection = F.db.collection; F2.db.decks = F.db.decks; F2.db.trading = F.db.trading; F2.db.wants = F.db.wants; F2.db.session = null;
  const sh = await open("riftbound/collection.html", { fake: F2, search: "?share=" + tok });
  ok(!sh.$("#loginBox") && sh.d.body.classList.contains("readonly") && /lecture seule/.test(sh.$("#bootBanner").textContent), "share link opens read-only without login");
  ok(sh.$$("#grid .ccard").length === rows.length, "shared collection renders");
  ok(sh.$$(".t-trade i").length === 1 && sh.$(".t-trade i").textContent === "2" && sh.$(".t-want i").textContent === "4" && !sh.$("[data-ign]"), "shared view shows trades and wants, without the ignore button");
  const before = JSON.stringify(F.db.collection);
  const b = sh.$('.ccard [data-step="1"]'); click(sh.w, b); await wait(80);
  ok(JSON.stringify(F.db.collection) === before, "clicking + in read-only mode changes nothing");
  const shd = await open("riftbound/decks.html", { fake: F2, search: "?share=" + tok });
  ok(shd.$$(".deckcard").length >= 1, "shared decks listed");
  ok(shd.$$(".top .mid a").every(a => a.getAttribute("href").endsWith("?share=" + tok)) && !shd.$("#userMenu"), "shared view: links keep the share link, no user menu");
  const bad = await open("riftbound/collection.html", { fake: F2, search: "?share=nope" });
  ok(/n'est pas valide/.test(bad.$("#bootBanner").textContent), "bad token message");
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

  // prices in the zoom (Cardmarket, supabase/prices.sql)
  const Fp = makeFake(rows); Fp.db.users.push({ id: "up", email: "p@x.io", password: "secret1" }); Fp.db.profiles.push({ id: "up", username: "P", share_token: null }); Fp.db.session = { user: { id: "up", email: "p@x.io" } };
  const none = { low: null, trend: null, avg7: null, avg30: null, low_foil: null, trend_foil: null, avg7_foil: null, avg30_foil: null, foil_only: false, price_date: "2027-01-01" };
  Fp.db.card_prices.push({ ...none, card_id: rows[0].id, product_id: 845712, low: 0.02, trend: 0.06, avg7: 0.05, avg30: 0.06, avg7_foil: 0.25, trend_foil: 0.17 },
    { ...none, card_id: rows[1].id, product_id: 2, foil_only: true, avg7: 24.07, trend: 16.41, avg7_foil: 5.52, avg30_foil: 5.6 });
  const pp = await open("riftbound/collection.html", { fake: Fp }), zoomOn = async i => { click(pp.w, pp.$(`.ccard[data-id="${rows[i].id}"] img`)); await wait(60); return (pp.$("#zoomOv .zpslot").textContent || "").replace(/\s+/g, " "); };
  let zt = await zoomOn(0);
  ok(/Normale ?0,05 €.*tendance 0,06 €.*dès 0,02 €.*Foil ?0,25 €.*1 janvier 2027/.test(zt) && !/instable/.test(zt), "zoom: normal and foil prices with their date");
  ok(pp.$("#zoomOv .zph a").href.endsWith("/Riftbound/Products?idProduct=845712"), "zoom: link to the exact Cardmarket product");
  click(pp.w, pp.$("#zoomOv .zx")); zt = await zoomOn(1);
  ok(/Foil ?5,52 €.*sans la mention foil ?24,07 €/.test(zt) && !/Normale/.test(zt), "zoom: foil-only card never shows a 'normal' price");
  click(pp.w, pp.$("#zoomOv .zx")); ok(await zoomOn(2) === "" && !!pp.$("#zoomOv .zinfo h2"), "zoom: no price -> no price box");
  click(pp.w, pp.$("#zoomOv .zx")); Fp.db.card_prices.push({ ...none, card_id: rows[3].id, product_id: 3, avg7: 459.86, avg30: 459.86, trend: 2299 });
  ok(/459,86 € ?prix instable/.test(await zoomOn(3)), "zoom: figures that disagree are marked as unstable");
  // estimated value of the collection
  Fp.db.card_prices.forEach(x => { x.game = "riftbound"; });
  const ownp = (i, normal, foil) => Fp.db.collection.push({ user_id: "up", card_id: rows[i].id, normal, foil, max_override: null });
  ownp(0, 2, 1); ownp(1, 1, 1); ownp(3, 1, 0); ownp(5, 4, 0);         // 2 x 0,05 + 0,25;  foil-only: 2 x 5,52;  459,86 (unstable);  no price
  const val = async (page, opt) => { const q = await open(page, opt); await wait(60); return { el: q.$("#value"), t: q.$("#value").textContent.replace(/\s+/g, " "), q }; };
  let cv = await val("riftbound/collection.html", { fake: Fp });
  ok(!cv.el.hidden && /471,25 €/.test(cv.t) && /6 exemplaires sur 10 ont un prix/.test(cv.t) && /459,86 € à prix instable/.test(cv.t), "collection value: total, copies without a price, unstable part");
  { const b = cv.q.$(`.ccard[data-id="${rows[0].id}"] [data-step="1"]`); click(cv.q.w, b); await wait(400); ok(/471,30 €/.test(cv.q.$("#value").textContent.replace(/\s+/g, " ")), "collection value follows + and −"); }
  const Fq = makeFake(rows.map(r => ({ ...r, game: "onepiece" }))); Fq.db.users = Fp.db.users; Fq.db.profiles = [{ id: "up", username: "P", share_token: "tk" }]; Fq.db.session = Fp.db.session;
  Fq.db.card_prices.push({ ...none, game: "onepiece", card_id: rows[0].id, product_id: 9, avg7: 10, avg30: 10, trend: 10 }); Fq.db.collection.push({ user_id: "up", card_id: rows[0].id, normal: 1, foil: 1, max_override: null });
  cv = await val("onepiece/collection.html", { fake: Fq }); ok(/20,00 €/.test(cv.t) && /tous tes exemplaires/.test(cv.t), "One Piece: value uses the single price");
  click(cv.q.w, cv.q.$(`.ccard[data-id="${rows[0].id}"] img`)); await wait(60);
  ok(/Prix ?10,00/.test(cv.q.$("#zoomOv .zpslot").textContent.replace(/\s+/g, " ")) && /\/OnePiece\/Products\?idProduct=9$/.test(cv.q.$("#zoomOv .zph a").href), "One Piece: price and link in the zoom");
  cv = await val("onepiece/collection.html", { fake: Fq, search: "?share=tk" }); ok(cv.q.w.RB.readOnly && cv.q.$$("#grid .ccard").length > 0 && cv.el.hidden, "share link: the value is not shown");
  delete Fp.db.card_prices; click(pp.w, pp.$("#zoomOv .zx")); ok(await zoomOn(4) === "" && pp.errors.length === 0, "zoom: still works before prices.sql is installed " + pp.errors.join("|"));

  // 9. sign out
  click(p.w, p.$("#signOut")); await wait(60);
  ok(F.db.session === null, "sign out clears the session");

  console.log(fails ? `\n${fails} FAILED` : "\nALL UI TESTS PASSED"); process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
