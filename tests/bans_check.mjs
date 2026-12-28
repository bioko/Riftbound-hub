// Checks web/js/bans.js against the live card catalogue (public, read only):  node tests/bans_check.mjs
import { createRequire } from "module"; import fs from "fs";
const B = createRequire(import.meta.url)("../web/js/bans.js");
const cfg = fs.readFileSync(new URL("../web/js/config.js", import.meta.url), "utf8");
const pick = k => cfg.match(new RegExp(k + ':\\s*"([^"]+)"'))[1], URL_ = pick("SUPABASE_URL").replace(/\/$/, ""), key = pick("SUPABASE_ANON_KEY");
let bad = 0;
for (const game of Object.keys(B.lists)) {
  const cards = [];
  for (let from = 0; ; from += 1000) {
    const r = await fetch(`${URL_}/rest/v1/cards?select=id,name&game=eq.${game}&order=id&limit=1000&offset=${from}`, { headers: { apikey: key } });
    if (!r.ok) throw new Error(`${r.status} ${await r.text()}`);
    const rows = await r.json(); cards.push(...rows); if (rows.length < 1000) break;
  }
  const L = B.lists[game], find = v => cards.filter(c => B.keyOf(game, c) === B.KEY[game](v));
  console.log(`\n${game}: list of ${L.date}, ${L.cards.length} cards, ${L.pairs.length} pairs (catalogue: ${cards.length} cards)`);
  for (const v of [...L.cards, ...new Set(L.pairs.flat())]) {
    const f = find(v); if (!f.length) bad++;
    console.log(f.length ? "  ok      " : "  MISSING ", v, "->", f.map(c => `${c.id} ${c.name}`).join(" | "));
  }
  if (new Set(L.cards.map(B.KEY[game])).size !== L.cards.length) { bad++; console.log("  DUPLICATE line in the list"); }
}
console.log(bad ? `\n${bad} PROBLEM(S)` : "\nALL BANNED CARDS FOUND"); process.exit(bad ? 1 : 0);
