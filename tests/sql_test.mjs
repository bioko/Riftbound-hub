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

console.log(fails ? `\n${fails} FAILED` : "\nALL SQL TESTS PASSED");
process.exit(fails ? 1 : 0);
