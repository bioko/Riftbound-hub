// A small in-memory stand-in for the Supabase client, mirroring what schema.sql does (that SQL is tested separately in sql_test.mjs).
module.exports = function makeFake(catalogRows) {
  const db = { cards: catalogRows, card_prices: [], collection: [], trading: [], wants: [], history: [], decks: [], profiles: [], seq: 1, users: [], session: null, calls: [] };
  const uid = () => db.session && db.session.user.id;
  const need = () => { if (!uid()) throw new Error("not signed in"); };
  const maxOf = id => { const r = db.collection.find(x => x.user_id === uid() && x.card_id === id), c = db.cards.find(x => x.id === id); return (r && r.max_override) || (c && c.max_copies); };
  const row = id => { let r = db.collection.find(x => x.user_id === uid() && x.card_id === id); if (!r) { r = { user_id: uid(), card_id: id, normal: 0, foil: 0, max_override: null }; db.collection.push(r); } return r; };
  function adjust(id, dn, df, note) {
    if (!db.cards.find(c => c.id === id)) throw new Error("unknown card " + id);
    const r = row(id), n = r.normal, f = r.foil;
    r.normal = Math.max(0, n + dn); r.foil = Math.max(0, f + df);
    if (r.normal !== n || r.foil !== f) db.history.push({ id: db.seq++, user_id: uid(), card_id: id, d_normal: r.normal - n, d_foil: r.foil - f, note });
    return { normal: r.normal, foil: r.foil };
  }
  const rpcs = {
    adjust_card: a => { need(); return adjust(a.p_card, a.p_normal, a.p_foil, a.p_note); },
    confirm_scan: a => { need(); const r = row(a.p_card), mx = maxOf(a.p_card); let act, o;
      if (r.normal + r.foil < mx) { o = a.p_foil ? adjust(a.p_card, 0, 1, "scan foil") : adjust(a.p_card, 1, 0, "scan"); act = a.p_foil ? "added_foil" : "added"; }
      else if (a.p_foil && r.normal > 0) { o = adjust(a.p_card, -1, 1, "foil swap"); act = "swapped"; }
      else { o = { normal: r.normal, foil: r.foil }; act = "nothing"; }
      return { ...o, action: act }; },
    undo_last: () => { need(); const hs = db.history.filter(h => h.user_id === uid()); if (!hs.length) return null; const h = hs[hs.length - 1], r = row(h.card_id);
      r.normal = Math.max(0, r.normal - h.d_normal); r.foil = Math.max(0, r.foil - h.d_foil); db.history.splice(db.history.indexOf(h), 1);
      return { card_id: h.card_id, normal: r.normal, foil: r.foil }; },
    set_max: a => { need(); row(a.p_card).max_override = a.p_max || null; return null; },
    set_want_qty: a => { need(); db.wants = db.wants.filter(x => !(x.user_id === uid() && x.card_id === a.p_card)); if (a.p_qty) db.wants.push({ user_id: uid(), card_id: a.p_card, qty: a.p_qty }); return null; },
    shared_wants_qty: a => { const p = db.profiles.find(x => x.share_token && x.share_token === a.p_token); return p ? Object.fromEntries(db.wants.filter(x => x.user_id === p.id).map(x => [x.card_id, x.qty])) : {}; },
    set_trading_qty: a => { need(); const r = db.trading.find(x => x.user_id === uid() && x.card_id === a.p_card);
      if (!a.p_qty) { if (r) db.trading.splice(db.trading.indexOf(r), 1); } else if (r) r.qty = a.p_qty; else db.trading.push({ user_id: uid(), card_id: a.p_card, qty: a.p_qty }); return null; },
    shared_trading_qty: a => { const p = db.profiles.find(x => x.share_token && x.share_token === a.p_token); return p ? Object.fromEntries(db.trading.filter(x => x.user_id === p.id).map(x => [x.card_id, x.qty])) : {}; },
    set_trading: a => { need(); const i = db.trading.findIndex(x => x.user_id === uid() && x.card_id === a.p_card);
      if (a.p_trading && i < 0) db.trading.push({ user_id: uid(), card_id: a.p_card, qty: 1 }); else if (!a.p_trading && i >= 0) db.trading.splice(i, 1); return null; },
    shared_trading: a => { const p = db.profiles.find(x => x.share_token && x.share_token === a.p_token); return p ? db.trading.filter(x => x.user_id === p.id).map(x => x.card_id) : []; },
    import_collection: a => { need(); let ok = 0; const skipped = []; for (const [k, v] of Object.entries(a.p_items)) { if (db.cards.find(c => c.id === k)) { const r = row(k); r.normal = v[0]; r.foil = v[1]; ok++; } else skipped.push(k); } return { imported: ok, skipped }; },
    set_sharing: a => { need(); const p = db.profiles.find(x => x.id === uid()); p.share_token = !a.p_enabled ? null : (p.share_token && !a.p_regenerate ? p.share_token : "tok-" + db.seq++); return p.share_token; },
    shared_view: a => { const p = db.profiles.find(x => x.share_token && x.share_token === a.p_token); if (!p) return null;
      return { username: p.username, collection: db.collection.filter(r => r.user_id === p.id && (r.normal || r.foil)).map(r => ({ card_id: r.card_id, normal: r.normal, foil: r.foil, max_override: r.max_override })),
        decks: db.decks.filter(d => d.user_id === p.id).map(d => ({ id: d.id, name: d.name, notes: d.notes, content: d.content, updated_at: d.updated_at })) }; },
  };
  class Q {
    constructor(t) { this.t = t; this.f = []; this.op = "select"; this.sel = "*"; this.rng = null; this.ord = null; this.one = null; this.patch = null; }
    select(c) { if (this.op === "select") this.sel = c; this.ret = true; return this; }
    order(c, o) { this.ord = [c, !(o && o.ascending === false)]; return this; }
    range(a, b) { this.rng = [a, b]; return this; }
    eq(c, v) { this.f.push([c, v]); return this; }
    insert(o) { this.op = "insert"; this.patch = o; return this; }
    update(o) { this.op = "update"; this.patch = o; return this; }
    delete() { this.op = "delete"; return this; }
    single() { this.one = "single"; return this; }
    maybeSingle() { this.one = "maybe"; return this; }
    then(res, rej) { return Promise.resolve().then(() => this.run()).then(res, rej); }
    run() {
      try {
        const T = db[this.t], mine = r => !["collection", "trading", "wants", "decks", "history"].includes(this.t) || r.user_id === uid();
        if (["collection", "trading", "wants", "decks", "history", "profiles"].includes(this.t) && !uid()) return { data: null, error: { message: "permission denied" } };
        let rows = T.filter(r => mine(r) && (this.t !== "profiles" || r.id === uid()) && this.f.every(([c, v]) => r[c] === v || String(r[c]) === String(v)));
        let out;
        if (this.op === "insert") { const o = { id: db.seq++, user_id: uid(), updated_at: new Date().toISOString(), ...this.patch }; T.push(o); out = [o]; }
        else if (this.op === "update") { rows.forEach(r => Object.assign(r, this.patch, this.t === "decks" ? { updated_at: new Date().toISOString() } : {})); out = rows; }
        else if (this.op === "delete") { rows.forEach(r => T.splice(T.indexOf(r), 1)); out = []; }
        else {
          if (this.ord) { const [c, asc] = this.ord; rows = [...rows].sort((a, b) => (a[c] < b[c] ? -1 : a[c] > b[c] ? 1 : 0) * (asc ? 1 : -1)); }
          if (this.rng) rows = rows.slice(this.rng[0], this.rng[1] + 1);
          out = rows;
        }
        db.calls.push(this.op + ":" + this.t);
        out = JSON.parse(JSON.stringify(out));
        if (this.one === "single") return out.length ? { data: out[0], error: null } : { data: null, error: { message: "no rows" } };
        if (this.one === "maybe") return { data: out[0] || null, error: null };
        return { data: out, error: null };
      } catch (e) { return { data: null, error: { message: e.message } }; }
    }
  }
  const client = {
    from: t => new Q(t),
    rpc: (n, a) => Promise.resolve().then(() => { db.calls.push("rpc:" + n); try { return { data: JSON.parse(JSON.stringify(rpcs[n](a || {}) ?? null)), error: null }; } catch (e) { return { data: null, error: { message: e.message } }; } }),
    auth: {
      getSession: async () => ({ data: { session: db.session } }),
      signInWithPassword: async ({ email, password }) => { const u = db.users.find(x => x.email === email && x.password === password); if (!u) return { data: null, error: { message: "Invalid login credentials" } }; db.session = { user: { id: u.id, email } }; return { data: { user: db.session.user, session: db.session }, error: null }; },
      signUp: async ({ email, password, options }) => { const id = "u" + db.seq++; db.users.push({ id, email, password }); db.profiles.push({ id, username: (options && options.data && options.data.username) || email.split("@")[0], share_token: null }); db.session = { user: { id, email } }; return { data: { user: db.session.user, session: db.session }, error: null }; },
      signOut: async () => { db.session = null; return { error: null }; },
    },
  };
  return { client, db };
};
