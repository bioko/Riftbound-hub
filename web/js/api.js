// Data layer: everything the pages need, on top of Supabase.  Pages never talk to Supabase directly.
(function (root) {
  const CFG = root.RB_CONFIG || {};
  const R = root.RULES;
  const RB = { cfg: CFG, sb: null, user: null, readOnly: false, shared: null, game: "riftbound" };
  // each game has its own rules module (card mapping, deck rules, sorting)
  const rules = game => (game === "onepiece" && root.RULES_OP) ? root.RULES_OP : R;
  const G = game => rules(game || RB.game);
  RB.setGame = g => { RB.game = g || "riftbound"; };
  let _ok; RB.ready = new Promise(r => { _ok = r; }); RB._ok = () => _ok();
  const mem = { catalog: {}, own: null, decks: null, trade: null, want: null };
  const PAGE = 1000;                       // Supabase returns at most 1000 rows per request

  // error messages come from Supabase / the browser in English: the usual ones in French, the others as they are
  const ERR = [
    [/invalid login credentials/i, "Email ou mot de passe incorrect."],
    [/already (been )?registered/i, "Un compte existe déjà avec cet email."],
    [/email not confirmed/i, "Confirme d'abord ton email : clique sur le lien que tu as reçu."],
    [/rate limit|for security purposes/i, "Trop de tentatives, réessaie un peu plus tard."],
    [/password should|weak.?password/i, "Mot de passe trop faible : choisis-en un plus long."],
    [/validate email|email address .*invalid/i, "Cette adresse email n'est pas valide."],
    [/signups? not allowed|signups? (are )?disabled/i, "Les inscriptions sont fermées pour le moment."],
    [/failed to fetch|networkerror|load failed/i, "Connexion impossible, vérifie ton accès à internet."],
    [/not signed in|jwt expired/i, "Tu n'es plus connecté : recharge la page."],
  ];
  RB.errText = e => { const m = String((e && e.message) || e || ""), r = ERR.find(([re]) => re.test(m)); return r ? r[1] : m || "Une erreur est survenue."; };
  const must = ({ data, error }) => { if (error) throw new Error(error.message || String(error)); return data; };
  async function fetchAll(make) {
    const out = [];
    for (let from = 0; ; from += PAGE) {
      const rows = must(await make().range(from, from + PAGE - 1));
      out.push(...rows);
      if (rows.length < PAGE) break;
    }
    return out;
  }
  const imageBase = () => (CFG.SUPABASE_URL || "").replace(/\/$/, "") + "/storage/v1/object/public/cards/";

  // ---------- connection / auth ----------
  // tolerate "abcd.supabase.co", stray spaces/quotes, or a pasted dashboard/REST address
  const cleanUrl = u => {
    u = String(u || "").trim().replace(/^["']|["']$/g, "");
    if (u && !/^https?:\/\//i.test(u)) u = "https://" + u;
    const m = u.match(/^(https?:\/\/[^/?#]+)/i);
    return m ? m[1] : u;
  };
  CFG.SUPABASE_URL = cleanUrl(CFG.SUPABASE_URL);
  CFG.SUPABASE_ANON_KEY = String(CFG.SUPABASE_ANON_KEY || "").trim();
  RB.configured = () => !!(CFG.SUPABASE_URL && CFG.SUPABASE_ANON_KEY && !/YOUR[-_ ]/i.test(CFG.SUPABASE_URL + CFG.SUPABASE_ANON_KEY));
  RB.connect = function () {
    if (!RB.sb) RB.sb = (CFG._client) || root.supabase.createClient(CFG.SUPABASE_URL, CFG.SUPABASE_ANON_KEY, { auth: { persistSession: true, autoRefreshToken: true } });
    return RB.sb;
  };
  RB.session = async function () {
    const { data } = await RB.connect().auth.getSession();
    RB.user = data.session ? data.session.user : null;
    return data.session;
  };
  RB.signIn = async (email, password) => { const d = must(await RB.connect().auth.signInWithPassword({ email, password })); RB.user = d.user; return d; };
  RB.signUp = async (email, password, username) => {
    const d = must(await RB.connect().auth.signUp({ email, password, options: { data: { username } } }));
    if (d.session) RB.user = d.user;
    return { session: d.session, needsConfirm: !d.session };
  };
  RB.signOut = async () => { await RB.connect().auth.signOut(); RB.user = null; mem.own = mem.decks = mem.trade = mem.want = null; };

  // ---------- catalogue ----------
  const CKEY = "rb_catalog_v2_", TTL = 15 * 60 * 1000;
  const COLS = "id,name,set_id,set_label,number,number_text,type,rarity,orientation,max_copies,energy,might,power,supertype,domains,tags,alt_art,overnumbered,signature,image_path,game,extra";
  RB.catalog = async function (force, game) {
    game = game || RB.game;
    if (mem.catalog[game] && !force) return mem.catalog[game];
    if (!force) {
      try {
        const c = JSON.parse(localStorage.getItem(CKEY + game) || "null");
        if (c && Date.now() - c.t < TTL && c.rows.length) return (mem.catalog[game] = c.rows);
      } catch (e) {}
    }
    const rows = await fetchAll(() => RB.connect().from("cards").select(COLS).eq("game", game).order("id"));
    mem.catalog[game] = rows;
    try { localStorage.setItem(CKEY + game, JSON.stringify({ t: Date.now(), rows })); } catch (e) {}
    return rows;
  };

  // ---------- collection ----------
  async function own() {
    if (mem.own) return mem.own;
    let rows;
    if (RB.shared) rows = RB.shared.collection;
    else rows = await fetchAll(() => RB.connect().from("collection").select("card_id,normal,foil,max_override,ignored").order("card_id"));
    mem.own = new Map(rows.map(r => [r.card_id, r]));
    return mem.own;
  }
  const setOwn = (id, patch) => { const o = mem.own; if (o) o.set(id, { card_id: id, normal: 0, foil: 0, max_override: null, ignored: false, ...(o.get(id) || {}), ...patch }); };

  // ---------- trading + wants lists (Maps: card id -> copies) ----------
  const LISTS = {
    trade: { table: "trading", save: "set_trading_qty", shared: "shared_trading_qty", sql: "supabase/trading.sql", field: "trading" },
    want: { table: "wants", save: "set_want_qty", shared: "shared_wants_qty", sql: "supabase/wants.sql", field: "wanted" },
  };
  const notInstalled = e => /could not find the (table|function)|does not exist/i.test(e.message);   // the list's .sql file was not run yet
  async function qtyList(k) {
    if (mem[k]) return mem[k];
    const L = LISTS[k]; let rows = [];
    try {
      if (RB.shared) rows = Object.entries(must(await RB.connect().rpc(L.shared, { p_token: RB.shareToken })) || {});
      else rows = (await fetchAll(() => RB.connect().from(L.table).select("card_id,qty").order("card_id"))).map(r => [r.card_id, r.qty]);
    } catch (e) { if (!notInstalled(e)) throw e; }    // the rest of the collection still works without it
    return (mem[k] = new Map(rows));
  }

  // ---------- decks ----------
  const gameOf = r => r.game || "riftbound";
  async function deckRows(game) {
    const all = await allDeckRows();
    return all.filter(r => gameOf(r) === (game || RB.game));
  }
  async function allDeckRows() {
    if (mem.decks) return mem.decks;
    if (RB.shared) mem.decks = RB.shared.decks;
    else mem.decks = must(await RB.connect().from("decks").select("id,game,name,notes,content,updated_at").order("updated_at", { ascending: false }));
    return mem.decks;
  }

  // which cards the active decks use (inactive decks are ignored)
  function usageOf(rows, game) {
    const g = G(game), use = {};
    for (const r of rows) {
      const d = g.deckFromRow(r), per = new Map();
      if (!d.active) continue;
      for (const [cid, q] of g.deckCards(d)) per.set(cid, (per.get(cid) || 0) + q);
      for (const [cid, q] of per) {
        const u = (use[cid] ||= { qty: 0, decks: [] });
        u.qty += q; u.decks.push({ id: d.id, name: d.name, qty: q });
      }
    }
    return use;
  }

  // tokens are not collectable cards: dropped everywhere (collection numbers like t01, t01b)
  const isToken = r => /token/i.test(r.supertype || "") || /token/i.test(r.type || "") || /^t\d+[a-z]*$/i.test(r.number_text || "");
  // order inside a set (Riftbound): numbered cards first, then special prints (sp1, sp2...), then runes
  const slot = c => /rune/i.test(c.type || "") ? 2 : /^\d/.test(c.number_text || "") ? 0 : 1;
  const numIn = c => { const m = String(c.number_text || "").match(/\d+/); return m ? parseInt(m[0], 10) : (c.number || 0); };

  async function context(game) {
    game = game || RB.game;
    const g = G(game);
    const [cat, o, drows, tr, wa] = await Promise.all([RB.catalog(false, game), own(), deckRows(game), qtyList("trade"), qtyList("want")]);
    const base = imageBase(), usage = usageOf(drows, game);
    const cards = cat.filter(r => !isToken(r)).map(r => {
      const c = g.cardFrom(r, o.get(r.id), base), u = usage[r.id];
      c.extra = r.extra || {};
      c.ignored = !!(o.get(r.id) || {}).ignored;
      c.playset = r.max_copies || c.max;              // the game's own limit, whatever the limit set by hand on this printing
      c.trading = tr.get(r.id) || 0; c.wanted = wa.get(r.id) || 0;
      c.used = u ? u.qty : 0; c.used_in = u ? u.decks : [];
      return c;
    });
    const byId = {}, owned = {};
    cards.forEach(c => { byId[c.id] = c; const k = g.key(c); owned[k] = (owned[k] || 0) + c.total; });
    const ctx = { cards, byId, owned };
    mem.lastCtx = mem.lastCtx || {}; mem.lastCtx[game] = ctx;
    return ctx;
  }
  RB.allCards = async () => (await context()).cards;

  RB.filterCards = function (list, { set_id = "", status = "all", q = "" } = {}) {
    q = (q || "").trim().toLowerCase();
    const out = list.filter(c => {
      if (set_id === "trading" || set_id === "wants") { if (!(set_id === "wants" ? c.wanted : c.trading)) return false; }   // these views mix all sets, ignored cards included
      else if ((set_id === "ignored") !== !!c.ignored) return false;  // ignored cards only show in the 'Ignored' (or Trading / Wants) view
      if (set_id && set_id !== "ignored" && set_id !== "trading" && set_id !== "wants" && (set_id.startsWith("grp:") ? G().groupOf(c.set_id, c.set_label) !== set_id.slice(4) : c.set_id !== set_id)) return false;
      if (q && !c.name.toLowerCase().includes(q) && !(c.number_text || "").toLowerCase().includes(q)) return false;
      switch (status) {
        case "owned": return c.total > 0;
        case "missing": return c.total === 0;
        case "incomplete": return c.total < c.max;
        case "complete": return c.total >= c.max;
        case "foil": return c.foil > 0;
        case "foilfull": return c.foil >= c.max;
        case "indecks": return c.used > 0;
        case "short": return c.used > c.total;
        default: return true;
      }
    });
    const g = G(), cmp = (a, b) => R.cmpKeys(g.setSortKey(a.set_id, a.set_label), g.setSortKey(b.set_id, b.set_label)) || (RB.game === "riftbound" ? slot(a) - slot(b) || numIn(a) - numIn(b) || String(a.number_text).localeCompare(String(b.number_text)) : 0) || (a.number || 0) - (b.number || 0) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
    return out.sort(cmp);
  };
  RB.cards = async opts => RB.filterCards((await context()).cards, opts);

  // Progress of some cards. cards / owned: unique cards, all arts and printings of a card count as one; playsets: unique cards with a full
  // playset, all printings together; copies: everything owned, extras included; prints..target: every printing on its own (master set)
  RB.progress = function (list) {
    const g = G(), per = new Map(), s = { cards: 0, owned: 0, playsets: 0, copies: 0, prints: 0, printsOwned: 0, filled: 0, target: 0 };
    for (const c of list) {
      const k = g.key(c), u = per.get(k) || { have: 0, need: 0 };
      u.have += c.total; u.need = Math.max(u.need, c.playset); per.set(k, u);
      s.copies += c.total; s.prints++; if (c.total > 0) s.printsOwned++;
      s.filled += Math.min(c.total, c.max); s.target += c.max;
    }
    for (const u of per.values()) { s.cards++; if (u.have > 0) s.owned++; if (u.have >= u.need) s.playsets++; }
    return s;
  };
  RB.sets = async function () {
    const agg = {};
    let ign = 0, trading = 0, tradingCopies = 0, wants = 0, wantsCopies = 0;
    for (const c of (await context()).cards) {
      if (c.trading) { trading++; tradingCopies += c.trading; }
      if (c.wanted) { wants++; wantsCopies += c.wanted; }
      if (c.ignored) { ign++; continue; }
      (agg[c.set_id] ||= { set_id: c.set_id, label: c.set_label, list: [] }).list.push(c);
    }
    const g = G(), out = Object.values(agg).map(s => ({ ...s, ...RB.progress(s.list) })).sort((a, b) => R.cmpKeys(g.setSortKey(a.set_id, a.set_label), g.setSortKey(b.set_id, b.set_label)));
    out.ignored = ign; out.trading = trading; out.tradingCopies = tradingCopies; out.wants = wants; out.wantsCopies = wantsCopies; return out;
  };
  RB.stats = async function (game) {
    const { cards } = await context(game), rows = await deckRows(game);
    const g = G(game), act = cards.filter(c => !c.ignored), uniq = l => new Set(l.map(g.key)).size;      // unique cards, like the collection page
    return { cards: uniq(act), owned: uniq(act.filter(c => c.total > 0)), copies: act.reduce((a, c) => a + c.total, 0), decks: rows.length };
  };

  // one card, with the freshest counts (used by the scanner so it never needs the whole collection)
  RB.card = async function (id, { fresh = false } = {}) {
    const cat = await RB.catalog(), row = cat.find(r => r.id === id);
    if (!row) return null;
    const g = G();
    if (fresh && !RB.shared) {
      const r = must(await RB.connect().from("collection").select("card_id,normal,foil,max_override,ignored").eq("card_id", id).maybeSingle());
      if (mem.own) { if (r) mem.own.set(id, r); else mem.own.delete(id); }
      return g.cardFrom(row, r || {}, imageBase());
    }
    const o = await own();
    return g.cardFrom(row, o.get(id), imageBase());
  };
  // ---------- Cardmarket prices (supabase/prices.sql) ----------
  const prices = new Map();
  // one card, or null: no price, or that file was not run yet
  RB.price = async function (id) {
    if (!prices.has(id)) {
      const { data, error } = await RB.connect().from("card_prices").select("*").eq("card_id", id).maybeSingle();
      if (error) return null;
      prices.set(id, data && data.price_date ? data : null);
    }
    return prices.get(id);
  };
  // the figures of one finish (s = "" or "_foil"), the one to show first: average of the sales of the last 7 days, else 30 days, else the trend.
  // shaky = they disagree a lot: few sales, or a price that moves fast
  RB.priceOf = function (p, s) {
    const all = [["avg7", "moy. 7 j"], ["avg30", "moy. 30 j"], ["trend", "tendance"]].map(([k, label]) => ({ label, v: Number(p[k + s]) || 0 })).filter(x => x.v);
    if (!all.length) return null;
    const v = all.map(x => x.v);
    return { value: v[0], label: all[0].label, rest: all.slice(1), low: Number(p["low" + s]) || 0, shaky: v[0] >= 1 && Math.max(...v) > 1.5 * Math.min(...v) };
  };
  // estimated value of everything you own in this game: { total, shaky, priced, copies } or null (no prices)
  const allPrices = {};
  RB.collectionValue = async function () {
    const game = RB.game, { cards } = await context(game);
    try {
      allPrices[game] ||= await fetchAll(() => RB.connect().from("card_prices").select("card_id,foil_only,avg7,avg30,trend,avg7_foil,avg30_foil,trend_foil,price_date").eq("game", game).order("card_id"));
    } catch (e) { return null; }
    if (!allPrices[game].length) return null;
    const by = new Map(allPrices[game].map(p => [p.card_id, p])), out = { total: 0, shaky: 0, priced: 0, copies: 0 };
    for (const c of cards) {
      if (!c.total) continue;
      out.copies += c.total;
      const p = by.get(c.id); if (!p || !p.price_date) continue;
      const normal = RB.priceOf(p, ""), foil = RB.priceOf(p, "_foil");
      // printed in one finish only (every One Piece card, foil-only Riftbound cards): the same price whatever the counter
      const one = game === "onepiece" ? normal : p.foil_only ? foil || normal : null;
      for (const [n, x] of [[c.normal, one || normal], [c.foil, one || foil]]) {
        if (!n || !x) continue;
        out.priced += n; out.total += n * x.value; if (x.shaky) out.shaky += n * x.value;
      }
    }
    return out;
  };
  RB.cardsByIds = async ids => (await Promise.all(ids.map(i => RB.card(i, { fresh: true })))).filter(Boolean);

  async function withUsage(id) {
    const c = (await context()).byId[id]; return c;
  }
  RB.adjust = async function (id, dn, df) {
    const r = must(await RB.connect().rpc("adjust_card", { p_card: id, p_normal: dn, p_foil: df, p_note: "manual" }));
    await own(); setOwn(id, { normal: r.normal, foil: r.foil });
    return withUsage(id);
  };

  // ---------- instant +/- : change the screen now, send to Supabase later ----------
  // adjustFast() updates the local copy immediately (no waiting). The net change per card is sent in ONE request
  // once you stop clicking for RB.SYNC_DELAY ms, when you leave the tab/page, or when you click a link.
  RB.SYNC_DELAY = 5000;
  const pend = new Map();                      // card id -> { n, f }, "trade:" / "want:" + card id -> copies  (changes not yet saved online)
  let syncTimer = null, flushing = null, syncState = "saved", syncErr = "";
  const emit = st => { syncState = st; try { RB.onSync && RB.onSync(st, pend.size, syncErr); } catch (e) {} };
  RB.pendingCount = () => pend.size;
  RB.adjustFast = function (id, dn, df) {
    if (RB.readOnly) return null;
    const ctx = mem.lastCtx && mem.lastCtx[RB.game], c = ctx && ctx.byId[id];
    if (!c || !mem.own) return null;           // data not loaded yet: caller falls back to RB.adjust
    const n = Math.max(0, c.normal + dn), f = Math.max(0, c.foil + df), an = n - c.normal, af = f - c.foil;
    if (!an && !af) return c;
    c.normal = n; c.foil = f; c.total = n + f; c.state = c.total >= c.max ? "full" : "need";
    setOwn(id, { normal: n, foil: f });
    const p = pend.get(id) || { n: 0, f: 0 }; p.n += an; p.f += af;
    if (!p.n && !p.f) pend.delete(id); else pend.set(id, p);
    clearTimeout(syncTimer); syncTimer = pend.size ? setTimeout(RB.flush, RB.SYNC_DELAY) : null;
    emit(pend.size ? "pending" : "saved");
    return c;
  };
  RB.setQtyFast = function (k, id, qty) {               // k: "trade" or "want"
    const ctx = mem.lastCtx && mem.lastCtx[RB.game], c = ctx && ctx.byId[id], field = LISTS[k].field;
    if (RB.readOnly || !c || !mem[k]) return null;
    qty = Math.min(999, Math.max(0, qty)); if (qty === c[field]) return c;
    c[field] = qty; if (qty) mem[k].set(id, qty); else mem[k].delete(id);
    pend.set(k + ":" + id, qty);
    clearTimeout(syncTimer); syncTimer = setTimeout(RB.flush, RB.SYNC_DELAY);
    emit("pending");
    return c;
  };
  const listKey = key => { const m = /^(trade|want):(.+)$/.exec(key); return m && { L: LISTS[m[1]], id: m[2] }; };
  async function saveQty(key, qty) {
    const { L, id } = listKey(key);
    try { must(await RB.connect().rpc(L.save, { p_card: id, p_qty: qty })); return true; }
    catch (e) {
      syncErr = notInstalled(e) ? `lance ${L.sql} dans le SQL Editor de Supabase` : RB.errText(e);
      if (!pend.has(key)) pend.set(key, qty);        // try again, unless it was changed meanwhile
      return false;
    }
  }
  RB.flush = function () {
    clearTimeout(syncTimer); syncTimer = null;
    if (flushing) return flushing.then(() => pend.size ? RB.flush() : null);
    if (!pend.size) return Promise.resolve();
    const batch = [...pend]; batch.forEach(([id]) => pend.delete(id)); emit("saving");
    flushing = (async () => {
      let failed = 0;
      for (const [id, p] of batch) {
        if (listKey(id)) { if (!await saveQty(id, p)) failed++; continue; }
        try { must(await RB.connect().rpc("adjust_card", { p_card: id, p_normal: p.n, p_foil: p.f, p_note: "manual" })); }
        catch (e) { failed++; syncErr = RB.errText(e); const q = pend.get(id) || { n: 0, f: 0 }; q.n += p.n; q.f += p.f; pend.set(id, q); }
      }
      flushing = null;
      if (failed) { emit("error"); syncTimer = setTimeout(RB.flush, 8000); } else { syncErr = ""; emit(pend.size ? "pending" : "saved"); if (pend.size) syncTimer = setTimeout(RB.flush, RB.SYNC_DELAY); }
    })();
    return flushing;
  };
  if (typeof document !== "undefined") {
    document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden" && pend.size) RB.flush(); });
    window.addEventListener("pagehide", () => { if (pend.size) RB.flush(); });
    window.addEventListener("beforeunload", e => { if (pend.size || flushing) { RB.flush(); e.preventDefault(); e.returnValue = ""; } });
    document.addEventListener("click", e => {          // leaving through a link: save first, then go
      const a = e.target.closest && e.target.closest("a[href]");
      if (!a || !(pend.size || flushing) || a.target === "_blank" || /^#|^javascript:/.test(a.getAttribute("href") || "")) return;
      e.preventDefault(); const href = a.href;
      RB.flush().then(() => { if (pend.size && !confirm("Tes derniers changements ne sont pas encore enregistrés. Quitter quand même ?")) return; pend.clear(); location.href = href; });
    }, true);
  }
  RB.setIgnored = async function (id, v) {
    const ctx = mem.lastCtx && mem.lastCtx[RB.game], c = ctx && ctx.byId[id];
    await own(); setOwn(id, { ignored: !!v }); if (c) c.ignored = !!v;
    try { must(await RB.connect().rpc("set_ignored", { p_card: id, p_ignored: !!v })); }
    catch (e) { setOwn(id, { ignored: !v }); if (c) c.ignored = !v; throw e; }
    return c;
  };
  RB.setMax = async function (id, v) {
    const n = parseInt(v, 10) || null;
    must(await RB.connect().rpc("set_max", { p_card: id, p_max: n }));
    await own(); setOwn(id, { max_override: n });
    return withUsage(id);
  };
  RB.confirm = async function (id, foil) {
    const r = must(await RB.connect().rpc("confirm_scan", { p_card: id, p_foil: !!foil }));
    if (mem.own) setOwn(id, { normal: r.normal, foil: r.foil });
    return { card: await RB.card(id, { fresh: true }), action: r.action };
  };
  RB.undo = async function () {
    const r = must(await RB.connect().rpc("undo_last"));
    if (!r) return { card: null };
    if (mem.own) setOwn(r.card_id, { normal: r.normal, foil: r.foil });
    return { card: await RB.card(r.card_id, { fresh: true }) };
  };

  // ---------- decks ----------
  RB.listDecks = async function () {
    const { byId, owned } = await context(), g = G();
    const list = (await deckRows()).map(r => { const d = g.deckFromRow(r); return { ...g.summary(d, byId, owned), active: d.active }; });
    return [...list.filter(d => d.active), ...list.filter(d => !d.active)];      // active decks first
  };
  RB.getDeck = async function (id) {
    const row = (await deckRows()).find(r => String(r.id) === String(id));
    if (!row) return null;
    const { byId, owned } = await context(), g = G(), deck = g.deckFromRow(row);
    return { deck, report: g.validate(deck, byId, owned) };
  };
  RB.saveDeck = async function (id, deck) {
    const c = G().cleanDeck(deck);
    const row = must(await RB.connect().from("decks").update({ name: c.name, notes: c.notes, content: c.content }).eq("id", id)
      .select("id,game,name,notes,content,updated_at").single());
    mem.decks = (await allDeckRows()).filter(r => String(r.id) !== String(id)); mem.decks.unshift(row);
    return RB.getDeck(id);
  };
  RB.setDeckActive = async function (id, active) {
    const cur = must(await RB.connect().from("decks").select("content").eq("id", id).single());    // fresh: the deck may have been edited on another device
    const { active: _, ...content } = cur.content || {};
    if (!active) content.active = false;
    const row = must(await RB.connect().from("decks").update({ content }).eq("id", id).select("id,game,name,notes,content,updated_at").single());
    mem.decks = (await allDeckRows()).map(r => String(r.id) === String(id) ? row : r);
  };
  async function insertDeck(name, notes, content) {      // a new deck starts inactive
    content = { ...content, active: false };
    const row = must(await RB.connect().from("decks").insert({ name, notes, content, game: RB.game }).select("id,game,name,notes,content,updated_at").single());
    mem.decks = [row, ...(await allDeckRows())];
    return row.id;
  }
  RB.createDeck = async name => insertDeck((name || "Nouveau deck").trim().slice(0, 80) || "Nouveau deck", "", {});
  RB.importDeck = async function (text, name) {
    const { byId } = await context(), g = G(), { deck, unknown } = g.importText(text, byId);
    deck.name = name || "Deck importé";
    const c = g.cleanDeck(deck);
    return { id: await insertDeck(c.name, c.notes, c.content), unknown };
  };
  RB.duplicateDeck = async function (id) {
    const d = (await RB.getDeck(id)).deck, c = G().cleanDeck({ ...d, name: (d.name + " (copie)").slice(0, 80) });
    return insertDeck(c.name, c.notes, c.content);
  };
  RB.deleteDeck = async function (id) {
    must(await RB.connect().from("decks").delete().eq("id", id));
    mem.decks = (await allDeckRows()).filter(r => String(r.id) !== String(id));
  };
  RB.exportDeck = async function (id) {
    const g = await RB.getDeck(id); const { byId } = await context();
    return G().exportText(g.deck, byId);
  };

  // ---------- account / sharing ----------
  RB.profile = async () => must(await RB.connect().from("profiles").select("username,share_token").maybeSingle());
  RB.setUsername = async name => must(await RB.connect().from("profiles").update({ username: name.trim().slice(0, 30) }).eq("id", RB.user.id));
  RB.setSharing = async (enabled, regenerate = false) => must(await RB.connect().rpc("set_sharing", { p_enabled: enabled, p_regenerate: regenerate }));
  RB.loadShared = async function (token) {
    const d = must(await RB.connect().rpc("shared_view", { p_token: token }));
    if (!d) return null;
    RB.shared = d; RB.readOnly = true; RB.shareToken = token; mem.own = mem.decks = mem.trade = mem.want = null;
    return d;
  };
  RB.importCollection = async obj => must(await RB.connect().rpc("import_collection", { p_items: obj }));
  RB.importDecks = async function (list) {
    let n = 0;
    for (const d of list) { const c = R.cleanDeck(d); await insertDeck(c.name, c.notes, c.content); n++; }   // old local decks are Riftbound decks
    return n;
  };
  RB.reset = () => { mem.own = mem.decks = mem.trade = mem.want = null; };

  root.RB = RB;
  if (typeof module !== "undefined" && module.exports) module.exports = RB;
})(typeof window !== "undefined" ? window : globalThis);