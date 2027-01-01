// Runs supabase/schema.sql in an in-memory Postgres (PGlite) with a tiny fake of Supabase's auth schema,
// then checks the rules: per-user isolation, scan logic, undo, sharing, no direct writes.
import { PGlite } from "@electric-sql/pglite";
import fs from "fs";
const db = new PGlite();
let fails = 0;
const ok = (c, m) => { if (!c) { fails++; console.log("FAIL:", m); } else console.log("ok  :", m); };
const A = "11111111-1111-1111-1111-111111111111", B = "22222222-2222-2222-2222-222222222222";

await db.exec(`
create role anon nologin; create role authenticated nologin;
create schema auth;
create table auth.users(id uuid primary key default gen_random_uuid(), email text, raw_user_meta_data jsonb default '{}');
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true),'')::uuid $$;
grant usage on schema auth to anon, authenticated; grant usage on schema public to anon, authenticated;
`);
await db.exec(fs.readFileSync("../supabase/schema.sql", "utf8"));
await db.exec(fs.readFileSync("../supabase/schema.sql", "utf8")); // idempotent
const trading = fs.readFileSync("../supabase/trading.sql", "utf8");
await db.exec(trading);                                             // fresh install
await db.exec(`drop table trading; create table trading(user_id uuid not null references auth.users(id) on delete cascade, card_id text not null references cards(id) on delete cascade, added_at timestamptz not null default now(), primary key (user_id, card_id));`);
for (let i = 0; i < 2; i++) await db.exec(trading);                 // upgrade of the on/off version, then idempotent
for (let i = 0; i < 2; i++) await db.exec(fs.readFileSync("../supabase/wants.sql", "utf8"));
await db.exec(`grant all on all tables in schema public to anon, authenticated;`);
await db.exec(`insert into cards(id,name,set_id,set_label,max_copies) values ('c1','Alpha','OGN','Origins',6),('l1','Legend','OGN','Origins',2),('c2','Beta','OGN','Origins',6);`);
await db.exec(`insert into auth.users(id,email,raw_user_meta_data) values ('${A}','alice@x.io','{"username":"Alice"}'),('${B}','bob@x.io','{}');`);

async function as(uid, sql, params = []) {
  await db.exec(`set role ${uid ? "authenticated" : "anon"}; select set_config('request.jwt.claim.sub','${uid || ""}', false);`);
  try { return { rows: (await db.query(sql, params)).rows }; }
  catch (e) { return { err: e.message }; }
  finally { await db.exec("reset role;"); }
}
const one = r => r.rows && r.rows[0] && Object.values(r.rows[0])[0];

// profiles
let r = await as(A, "select username from profiles"); ok(r.rows.length === 1 && r.rows[0].username === "Alice", "profile created from metadata, only own visible");
r = await as(B, "select username from profiles"); ok(r.rows[0].username === "bob", "username falls back to email prefix");

// scan logic on a 6-max card
for (let i = 0; i < 5; i++) await as(A, "select confirm_scan('c1', false)");
r = await as(A, "select confirm_scan('c1', true)"); let j = one(r); ok(j.action === "added_foil" && j.normal === 5 && j.foil === 1, "6th copy as foil added");
r = await as(A, "select confirm_scan('c1', false)"); j = one(r); ok(j.action === "nothing", "at limit, non-foil -> nothing");
r = await as(A, "select confirm_scan('c1', true)"); j = one(r); ok(j.action === "swapped" && j.normal === 4 && j.foil === 2, "at limit + foil -> swap");
// legend limit 2
await as(A, "select confirm_scan('l1', false)"); await as(A, "select confirm_scan('l1', false)");
j = one(await as(A, "select confirm_scan('l1', false)")); ok(j.action === "nothing", "legend capped at 2");
j = one(await as(A, "select confirm_scan('l1', true)")); ok(j.action === "swapped", "legend foil swaps");
// all foil -> nothing even with foil
await as(A, "select confirm_scan('l1', true)");
j = one(await as(A, "select confirm_scan('l1', true)")); ok(j.action === "nothing", "all foil: nothing");

// isolation
r = await as(B, "select * from collection"); ok(r.rows.length === 0, "bob sees none of alice's collection");
r = await as(A, "select count(*)::int c from collection"); ok(one(r) === 2, "alice sees hers");
r = await as(B, "select confirm_scan('c1', false)"); ok(one(r).normal === 1, "bob has own counts for same card");

// direct writes blocked
r = await as(A, "update collection set normal = 500 where card_id='c1'"); const chk = await as(A, "select normal from collection where card_id='c1'");
ok(one(chk) === 4, "direct UPDATE of collection does nothing (still 4)");
r = await as(A, "insert into collection(user_id,card_id,normal) values (auth.uid(),'c2',900)"); ok(!!r.err, "direct INSERT into collection refused");
r = await as(A, "update cards set name='hack'"); const nm = await as(A, "select name from cards where id='c1'"); ok(one(nm) === "Alpha", "catalogue cannot be edited by users");
r = await as(null, "select confirm_scan('c1', false)"); ok(!!r.err, "anon cannot call confirm_scan");
r = await as(null, "select count(*)::int from cards"); ok(one(r) === 3, "anon can read the catalogue");
r = await as(null, "select count(*)::int from collection"); ok(one(r) === 0, "anon sees no collection rows");
r = await as(A, "select _adjust('" + B + "','c1',99,0,'x')"); ok(!!r.err, "internal _adjust not callable by users");

// adjust / history / undo
await as(A, "select adjust_card('c2', 1, 0)"); await as(A, "select adjust_card('c2', 1, 1)");
j = one(await as(A, "select undo_last()")); ok(j.card_id === "c2" && j.normal === 1 && j.foil === 0, "undo reverts the last change");
j = one(await as(A, "select adjust_card('c2', -50, 0)")); ok(j.normal === 0, "never below zero");
j = one(await as(B, "select undo_last()")); ok(j.card_id === "c1", "bob's undo touches only bob's history");

// max override per user
await as(A, "select set_max('c2', 3)");
await as(A, "select adjust_card('c2', 3, 0)"); j = one(await as(A, "select confirm_scan('c2', false)")); ok(j.action === "nothing", "custom max 3 respected");
await as(A, "select set_max('c2', 0)"); j = one(await as(A, "select confirm_scan('c2', false)")); ok(j.action === "added", "max reset to default");

// import
j = one(await as(B, `select import_collection('{"c1":[3,1],"c2":[2,0],"nope":[1,1]}'::jsonb)`)); ok(j.imported === 2 && j.skipped[0] === "nope", "import counts + skips unknown");
j = await as(B, "select normal,foil from collection where card_id='c1'"); ok(j.rows[0].normal === 3 && j.rows[0].foil === 1, "imported values stored");

// decks
r = await as(A, `insert into decks(name,content) values ('My deck','{"legend":"l1"}') returning id`); const did = one(r); ok(did > 0, "alice creates a deck");
r = await as(B, "select * from decks"); ok(r.rows.length === 0, "bob cannot see alice's deck");
r = await as(B, `update decks set name='x' where id=${did}`); r = await as(A, "select name from decks"); ok(one(r) === "My deck", "bob cannot edit alice's deck");
r = await as(B, `insert into decks(user_id,name) values ('${A}','spoof')`); ok(!!r.err, "bob cannot create a deck for alice");
r = await as(B, `delete from decks where id=${did}`); r = await as(A, "select count(*)::int from decks"); ok(one(r) === 1, "bob cannot delete alice's deck");
r = await as(A, `update decks set name='Renamed' where id=${did}`); r = await as(A, "select name, updated_at >= created_at u from decks"); ok(r.rows[0].name === "Renamed" && r.rows[0].u, "alice edits own deck");
r = await as(A, `insert into decks(name) values ('')`); ok(!!r.err, "empty deck name refused");

// trading list
await as(A, "select set_trading('c1', true)"); await as(A, "select set_trading('c1', true)"); await as(A, "select set_trading('c2', true)"); await as(A, "select set_trading('c2', false)");
r = await as(A, "select card_id from trading"); ok(r.rows.length === 1 && r.rows[0].card_id === "c1", "trading: add (twice = once) and remove");
r = await as(B, "select * from trading"); ok(r.rows.length === 0, "bob cannot see alice's trading list");
r = await as(B, `insert into trading(user_id,card_id) values ('${A}','c2')`); ok(!!r.err, "direct INSERT into trading refused");
r = await as(null, "select set_trading('c1', true)"); ok(!!r.err, "anon cannot call set_trading");
r = await as(A, "select set_trading('nope', true)"); ok(!!r.err, "unknown card refused");

await as(A, "select set_trading_qty('c1', 2)"); await as(A, "select set_trading_qty('c2', 4)"); await as(A, "select set_trading_qty('c2', 0)");
r = await as(A, "select card_id, qty from trading"); ok(r.rows.length === 1 && r.rows[0].qty === 2, "trading count: set, change, 0 removes");
r = await as(null, "select set_trading_qty('c1', 1)"); ok(!!r.err, "anon cannot call set_trading_qty");

// wants list
await as(A, "select set_want_qty('c1', 3)"); await as(A, "select set_want_qty('c1', 5)"); await as(A, "select set_want_qty('c2', 1)"); await as(A, "select set_want_qty('c2', 0)");
r = await as(A, "select card_id, qty from wants"); ok(r.rows.length === 1 && r.rows[0].qty === 5, "wants: set, change, 0 removes");
r = await as(B, "select * from wants"); ok(r.rows.length === 0, "bob cannot see alice's wants");
r = await as(B, `insert into wants(user_id,card_id,qty) values ('${A}','c2',1)`); ok(!!r.err, "direct INSERT into wants refused");
r = await as(null, "select set_want_qty('c1', 1)"); ok(!!r.err, "anon cannot call set_want_qty");

// sharing
r = await as(null, "select shared_view('00000000-0000-0000-0000-000000000000')"); ok(one(r) === null, "unknown token -> nothing");
const tok = one(await as(A, "select set_sharing(true)")); ok(!!tok, "sharing on returns token");
j = one(await as(null, `select shared_view('${tok}')`)); ok(j.username === "Alice" && j.collection.length === 3 && j.decks.length === 1, "anon with token sees alice's data read-only");
j = one(await as(null, `select shared_trading('${tok}')`)); ok(j.length === 1 && j[0] === "c1", "share link shows the trading list");
j = one(await as(null, `select shared_trading_qty('${tok}')`)); ok(j.c1 === 2 && Object.keys(j).length === 1, "share link shows the trading counts");
j = one(await as(null, `select shared_wants_qty('${tok}')`)); ok(j.c1 === 5 && Object.keys(j).length === 1, "share link shows the wants");
const tok2 = one(await as(A, "select set_sharing(true, true)")); ok(tok2 !== tok, "regenerate changes the link");
ok(one(await as(null, `select shared_view('${tok}')`)) === null, "old link stops working");
await as(A, "select set_sharing(false)"); ok(one(await as(null, `select shared_view('${tok2}')`)) === null, "sharing off disables link");
ok(one(await as(null, `select shared_trading('${tok2}')`)).length === 0 && one(await as(null, "select shared_trading(null)")).length === 0, "sharing off hides the trading list");
ok(Object.keys(one(await as(null, `select shared_wants_qty('${tok2}')`))).length === 0, "sharing off hides the wants");
r = await as(B, `select share_token from profiles where id='${A}'`); ok(r.rows.length === 0, "bob cannot read alice's token");

// card prices: supabase/prices.sql with fake downloads (the http and cron extensions do not exist here)
await db.exec(`create schema if not exists extensions; create schema cron; create table jobs(name text primary key, at text, cmd text);
create function cron.schedule(a text, b text, c text) returns int language sql as $$ insert into jobs values (a,b,c) on conflict (name) do update set at = b returning 1 $$;
create table files(u text primary key, status int, content text);
create function extensions.http_get(p text) returns table(status int, content text) language sql as $$ select f.status, f.content from files f where p like '%' || f.u $$;
alter table cards add column if not exists game text not null default 'riftbound';      -- the live database has it, schema.sql does not
insert into cards(id,name,set_id,game) values ('ogn-001-298','Blazing Scorcher','OGN','riftbound'),('rad-021','Ekko, Revolutionary','RAD','riftbound'),('rad-176s','Jarvan IV (Signature)','RAD','riftbound'),
  ('opp-249-298','Volibear - Relentless Storm (Metal)','OPP','riftbound'),('opp-249-298-promo','Volibear - Relentless Storm','OPP','riftbound'),('opp-109-166-top8','Illaoi (Top 8)','OPP','riftbound'),
  ('pr-276a-298','Aspirant''s Climb','PR','riftbound'),('sfd-005-221','Other Name','SFD','riftbound');`);
const RH = (riftboundId, name, id, finishes = ["normal", "foil"]) => ({ riftboundId, name, cardmarketId: id && String(id), finishes });
const rh = { cards: [RH("ogn-001-298", "Blazing Scorcher", 1), RH("rad-021-167", "Ekko, Revolutionary", 2, ["foil"]), RH("rad-176-167", "Jarvan IV (Overnumbered)", 3, ["foil"]), RH("rad-176*-167", "Jarvan IV (Signature)", 4, ["foil"]),
  RH("opp-249-298", "Volibear, Relentless Storm", 5), RH("opp-249-298", "Volibear, Relentless Storm (Metal)", null), RH("opp-109-166", "Illaoi (Champion)", 6), RH("opp-109-166", "Illaoi (Top 8)", 7),
  RH("rftb-276a-298", "Aspirant's Climb", 8), RH("sfd-005-221", "Some Card", 9)] };
const guide = (day, x) => ({ createdAt: day + "T02:42:52+0100", priceGuides: [1, 2, 3, 4, 5, 6, 7, 8, 9].map(i => ({ idProduct: i, low: i, trend: 0, avg7: i * x, avg30: null, "low-foil": i, "trend-foil": i, "avg7-foil": i * 2 * x, "avg30-foil": i })) });
const put = (u, status, c) => db.query("insert into files values ($1,$2,$3) on conflict (u) do update set status=$2, content=$3", [u, status, typeof c === "string" ? c : JSON.stringify(c)]);
await put("price_guide_18.json", 200, { createdAt: "2027-01-01", priceGuides: [{ idProduct: 999 }] }); await put("products_singles_18.json", 200, { products: [] }); await put("getcards?game=onepiece", 200, []);
await put("price_guide_22.json", 200, guide("2027-01-01", 1)); await put("/bulk/cards", 200, rh);
const psql = fs.readFileSync("../supabase/prices.sql", "utf8").replace(/^create extension.*$/gm, "");
for (let i = 0; i < 2; i++) await db.exec(psql);
r = await as(null, "select card_id, product_id p from card_prices order by product_id");
ok(r.rows.map(x => x.card_id + "=" + x.p).join() === "ogn-001-298=1,rad-021=2,rad-176s=4,opp-249-298-promo=5,opp-109-166-top8=7,pr-276a-298=8", "prices: each printing gets its own product, readable by everyone");
ok(!r.rows.some(x => x.card_id === "opp-249-298"), "prices: the Metal promo does not take the price of the ordinary one");
ok(!r.rows.some(x => x.card_id === "sfd-005-221"), "prices: same number but another name -> no price");
j = (await as(null, "select * from card_prices where card_id='rad-021'")).rows[0]; ok(j.foil_only && j.trend === null && Number(j.avg7_foil) === 4, "prices: foil-only is known, 0 means no price");
ok((await db.query("select * from jobs")).rows.length === 2, "prices: one job per game, even when the file is run twice");
await put("price_guide_22.json", 200, guide("2027-01-02", 3)); await put("/bulk/cards", 503, "down"); await db.exec("select refresh_prices()");
j = (await db.query("select avg7::float a, price_date::text d from card_prices where card_id='ogn-001-298'")).rows[0]; ok(j.a === 3 && j.d === "2027-01-02", "prices: still updated when RiftHunt is down");
await put("price_guide_22.json", 503, "down"); let boom = false; try { await db.exec("select refresh_prices()"); } catch (e) { boom = true; }
ok(boom && (await db.query("select count(*)::int n from card_prices where avg7 is not null")).rows[0].n === 6, "prices: Cardmarket down -> the run fails, yesterday's prices stay");
r = await as(A, "select refresh_prices()"); ok(!!r.err, "users cannot start a refresh");
await db.exec("grant all on card_prices to authenticated"); r = await as(A, "insert into card_prices(card_id,product_id) values ('c1',1)"); ok(!!r.err, "users cannot write prices");

// One Piece prices
await db.exec(`insert into cards(id,name,set_id,set_label,game) values ${[["OP01-001"], ["OP01-001_p1"], ["OP01-002"], ["OP01-002_p1"], ["OP01-003"], ["OP01-003_p1"], ["OP01-003_p2"], ["OP01-004"], ["OP01-005"], ["OP01-006"], ["P-001", "Promotion card"], ["P-002", "Promotion card"]]
  .map(([i, l]) => `('${i}','N','X','${l || 'BOOSTER PACK <br class="x">-ROMANCE DAWN-'}','onepiece')`).join()}`);
//  product, set (10 = English, 20 = Japanese), number, price
const OPP = [[101, 10, "OP01-001", 9], [102, 10, "OP01-001", 1], [103, 10, "OP01-002", 1], [104, 10, "OP01-002", 20], [105, 10, "OP01-003", 2], [106, 10, "OP01-003", 900], [107, 10, "OP01-003", 30], [108, 10, "OP01-004", 5], [109, 10, "OP01-005", 1], [110, 10, "OP01-005", 2], [111, 10, "OP01-006", 400],
  [201, 20, "OP01-001", 0.5], [202, 20, "OP01-004", 2], [301, 30, "P-001", 10], [302, 30, "P-002", 600]];
const DG = [["OP01-001", 102, 1], ["OP01-001_p1", 101, 10], ["OP01-002", 103, 1], ["OP01-002_p1", null, 25], ["OP01-003", null, 2], ["OP01-003_p1", null, 35], ["OP01-003_p2", null, 1000], ["OP01-004", null, 5], ["OP01-005", null, 1], ["OP01-006", null, 0.2], ["P-001", 301, 11], ["P-002", 302, 0.5]]
  .map(([id, cmid, price]) => ({ id, cmid: cmid && String(cmid), price: String(price), foilPrice: "0.000000", language: "en" }));
const g18 = day => ({ createdAt: day + "T02:42:46+0100", priceGuides: OPP.map(p => ({ idProduct: p[0], low: 0.5, trend: p[3], avg7: p[3], avg30: p[3], "trend-foil": 0 })) });
await put("price_guide_18.json", 200, g18("2027-01-04")); await put("products_singles_18.json", 200, { products: OPP.map(p => ({ idProduct: p[0], idExpansion: p[1], name: `N (${p[2]})` })) }); await put("getcards?game=onepiece", 200, DG);
await db.exec("select refresh_prices_onepiece(true)");
const got = Object.fromEntries((await db.query("select card_id, product_id from card_prices where game='onepiece'")).rows.map(x => [x.card_id, x.product_id]));
ok(got["OP01-001"] === 102 && got["OP01-001_p1"] === 101 && got["OP01-002_p1"] === 104, "One Piece: ordinary card = the cheapest product, other art = the other one");
ok(got["OP01-003"] === 105 && got["OP01-003_p1"] === 107 && got["OP01-003_p2"] === 106, "One Piece: three versions are told apart with the US prices");
ok(got["OP01-004"] === 108, "One Piece: English set, not the Japanese one");
ok(!("OP01-005" in got), "One Piece: more products than versions -> no price"); ok(!("OP01-006" in got) && !("P-002" in got), "One Piece: a price far from the US price is refused");
ok(got["P-001"] === 301, "One Piece: promo matched by dotgg");
await put("getcards?game=onepiece", 503, "down"); await put("price_guide_18.json", 200, g18("2027-01-05")); await db.exec("select refresh_prices_onepiece(true)");
ok((await db.query("select count(*)::int n from card_prices where game='onepiece' and price_date='2027-01-05'")).rows[0].n === Object.keys(got).length, "One Piece: prices still updated when dotgg is down");
r = await as(A, "select refresh_prices_onepiece(true)"); ok(!!r.err, "users cannot start a One Piece refresh");

console.log(fails ? `\n${fails} FAILED` : "\nALL SQL TESTS PASSED");
process.exit(fails ? 1 : 0);
