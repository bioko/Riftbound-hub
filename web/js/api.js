// Data layer: everything the pages need, on top of Supabase.  Pages never talk to Supabase directly.
(function (root) {
  const CFG = root.RB_CONFIG || {};
  const R = root.RULES;
  const RB = { cfg: CFG, sb: null, user: null, readOnly: false, shared: null };
  let _ok; RB.ready = new Promise(r => { _ok = r; }); RB._ok = () => _ok();
  const mem = { catalog: null, own: null, decks: null };
  const PAGE = 1000;                       // Supabase returns at most 1000 rows per request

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
  RB.signOut = async () => { await RB.connect().auth.signOut(); RB.user = null; mem.own = mem.decks = null; };

  // ---------- catalogue ----------
  const CKEY = "rb_catalog_v1", TTL = 15 * 60 * 1000;
  RB.catalog = async function (force) {
    if (mem.catalog && !force) return mem.catalog;
    if (!force) {
      try {
        const c = JSON.parse(localStorage.getItem(CKEY) || "null");
        if (c && Date.now() - c.t < TTL && c.rows.length) return (mem.catalog = c.rows);
      } catch (e) {}
    }
    const rows = await fetchAll(() => RB.connect().from("cards").select("*").order("id"));
    mem.catalog = rows;
    try { localStorage.setItem(CKEY, JSON.stringify({ t: Date.now(), rows })); } catch (e) {}
    return rows;
  };

  // ---------- collection ----------
  async function own() {
    if (mem.own) return mem.own;
    let rows;
    if (RB.shared) rows = RB.shared.collection;
    else rows = await fetchAll(() => RB.connect().from("collection").select("card_id,normal,foil,max_override").order("card_id"));
    mem.own = new Map(rows.map(r => [r.card_id, r]));
    return mem.own;
  }
  const setOwn = (id, patch) => { const o = mem.own; if (o) o.set(id, { card_id: id, normal: 0, foil: 0, max_override: null, ...(o.get(id) || {}), ...patch }); };

  // ---------- decks ----------
  const deckFromRow = r => { const c = r.content || {}; return { id: r.id, name: r.name, notes: r.notes || "", updated: r.updated_at,
    legend: c.legend || null, champion: c.champion || null, battlefields: c.battlefields || [], runes: c.runes || {}, main: c.main || {}, side: c.side || {} }; };
  async function deckRows() {
    if (mem.decks) return mem.decks;
    if (RB.shared) mem.decks = RB.shared.decks;
    else mem.decks = must(await RB.connect().from("decks").select("id,name,notes,content,updated_at").order("updated_at", { ascending: false }));
    return mem.decks;
  }

  function usageOf(rows) {
    const use = {};
    for (const r of rows) {
      const d = deckFromRow(r), per = new Map();
      const bump = (cid, q) => per.set(cid, (per.get(cid) || 0) + q);
      if (d.legend) bump(d.legend, 1);
      if (d.champion) bump(d.champion, 1);
      d.battlefields.forEach(b => bump(b, 1));
      for (const m of [d.main, d.side]) for (const [cid, q] of Object.entries(m)) bump(cid, q);
      for (const [cid, q] of per) {
        const u = (use[cid] ||= { qty: 0, decks: [] });
        u.qty += q; u.decks.push({ id: d.id, name: d.name, qty: q });
      }
    }
    return use;
  }

  async function context() {
    const [cat, o, drows] = await Promise.all([RB.catalog(), own(), deckRows()]);
    const base = imageBase(), usage = usageOf(drows);
    const cards = cat.map(r => {
      const c = R.cardFrom(r, o.get(r.id), base), u = usage[r.id];
      c.used = u ? u.qty : 0; c.used_in = u ? u.decks : [];
      return c;
    });
    const byId = {}, owned = {};
    cards.forEach(c => { byId[c.id] = c; owned[R.norm(c.name)] = (owned[R.norm(c.name)] || 0) + c.total; });
    return { cards, byId, owned };
  }
  RB.allCards = async () => (await context()).cards;

  RB.filterCards = function (list, { set_id = "", status = "all", q = "" } = {}) {
    q = (q || "").trim().toLowerCase();
    const out = list.filter(c => {
      if (set_id && c.set_id !== set_id) return false;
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
    const cmp = (a, b) => R.cmpKeys(R.setSortKey(a.set_id, a.set_label), R.setSortKey(b.set_id, b.set_label)) || (a.number || 0) - (b.number || 0) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
    return out.sort(cmp);
  };
  RB.cards = async opts => RB.filterCards((await context()).cards, opts);

  RB.sets = async function () {
    const agg = {};
    for (const c of (await context()).cards) {
      const s = (agg[c.set_id] ||= { set_id: c.set_id, label: c.set_label, cards: 0, owned: 0, copies: 0, target: 0, foils: 0 });
      s.cards++; if (c.total > 0) s.owned++; s.copies += Math.min(c.total, c.max); s.target += c.max; s.foils += c.foil;
    }
    return Object.values(agg).sort((a, b) => R.cmpKeys(R.setSortKey(a.set_id, a.set_label), R.setSortKey(b.set_id, b.set_label)));
  };
  RB.stats = async function () {
    const { cards } = await context(), rows = await deckRows();
    return { cards: cards.length, owned: cards.filter(c => c.total > 0).length, copies: cards.reduce((a, c) => a + c.total, 0), decks: rows.length };
  };

  // one card, with the freshest counts (used by the scanner so it never needs the whole collection)
  RB.card = async function (id, { fresh = false } = {}) {
    const cat = await RB.catalog(), row = cat.find(r => r.id === id);
    if (!row) return null;
    if (fresh && !RB.shared) {
      const r = must(await RB.connect().from("collection").select("card_id,normal,foil,max_override").eq("card_id", id).maybeSingle());
      if (mem.own) { if (r) mem.own.set(id, r); else mem.own.delete(id); }
      return R.cardFrom(row, r || {}, imageBase());
    }
    const o = await own();
    return R.cardFrom(row, o.get(id), imageBase());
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
    const { byId, owned } = await context();
    return (await deckRows()).map(r => R.summary(deckFromRow(r), byId, owned));
  };
  RB.getDeck = async function (id) {
    const row = (await deckRows()).find(r => String(r.id) === String(id));
    if (!row) return null;
    const { byId, owned } = await context(), deck = deckFromRow(row);
    return { deck, report: R.validate(deck, byId, owned) };
  };
  RB.saveDeck = async function (id, deck) {
    const c = R.cleanDeck(deck);
    const row = must(await RB.connect().from("decks").update({ name: c.name, notes: c.notes, content: c.content }).eq("id", id)
      .select("id,name,notes,content,updated_at").single());
    mem.decks = (await deckRows()).filter(r => String(r.id) !== String(id)); mem.decks.unshift(row);
    return RB.getDeck(id);
  };
  async function insertDeck(name, notes, content) {
    const row = must(await RB.connect().from("decks").insert({ name, notes, content }).select("id,name,notes,content,updated_at").single());
    mem.decks = [row, ...(await deckRows())];
    return row.id;
  }
  RB.createDeck = async name => insertDeck((name || "New deck").trim().slice(0, 80) || "New deck", "", {});
  RB.importDeck = async function (text, name) {
    const { byId } = await context(), { deck, unknown } = R.importText(text, byId);
    deck.name = name || "Imported deck";
    const c = R.cleanDeck(deck);
    return { id: await insertDeck(c.name, c.notes, c.content), unknown };
  };
  RB.duplicateDeck = async function (id) {
    const d = (await RB.getDeck(id)).deck, c = R.cleanDeck({ ...d, name: (d.name + " (copy)").slice(0, 80) });
    return insertDeck(c.name, c.notes, c.content);
  };
  RB.deleteDeck = async function (id) {
    must(await RB.connect().from("decks").delete().eq("id", id));
    mem.decks = (await deckRows()).filter(r => String(r.id) !== String(id));
  };
  RB.exportDeck = async function (id) {
    const g = await RB.getDeck(id); const { byId } = await context();
    return R.exportText(g.deck, byId);
  };

  // ---------- account / sharing ----------
  RB.profile = async () => must(await RB.connect().from("profiles").select("username,share_token").maybeSingle());
  RB.setUsername = async name => must(await RB.connect().from("profiles").update({ username: name.trim().slice(0, 30) }).eq("id", RB.user.id));
  RB.setSharing = async (enabled, regenerate = false) => must(await RB.connect().rpc("set_sharing", { p_enabled: enabled, p_regenerate: regenerate }));
  RB.loadShared = async function (token) {
    const d = must(await RB.connect().rpc("shared_view", { p_token: token }));
    if (!d) return null;
    RB.shared = d; RB.readOnly = true; mem.own = mem.decks = null;
    return d;
  };
  RB.importCollection = async obj => must(await RB.connect().rpc("import_collection", { p_items: obj }));
  RB.importDecks = async function (list) {
    let n = 0;
    for (const d of list) { const c = R.cleanDeck(d); await insertDeck(c.name, c.notes, c.content); n++; }
    return n;
  };
  RB.reset = () => { mem.own = mem.decks = null; };

  root.RB = RB;
  if (typeof module !== "undefined" && module.exports) module.exports = RB;
})(typeof window !== "undefined" ? window : globalThis);
