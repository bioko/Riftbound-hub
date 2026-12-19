// Opens the real pages in Chromium with the fake Supabase injected, for a visual check.
const { chromium } = require(require("child_process").execSync("npm root -g").toString().trim() + "/playwright"), fs = require("fs"), path = require("path"), http = require("http");
const rows = JSON.parse(fs.readFileSync(process.argv[2])).cards.map(c => ({ id: c.id, name: c.name, set_id: c.set_id, set_label: c.set_label, number: c.number, number_text: c.number_text, type: c.type, rarity: c.rarity, orientation: c.orientation, max_copies: c.max, energy: c.energy, domains: c.domains, tags: c.tags, supertype: c.supertype, alt_art: c.alt_art, overnumbered: false, signature: c.signature, image_path: null }));
const fakeSrc = fs.readFileSync(path.join(__dirname, "fake_supabase.js"), "utf8");
const WEB = path.join(__dirname, "../web");
const srv = http.createServer((q, r) => { let p = q.url.split("?")[0]; if (p.endsWith("/")) p += "index.html"; const f = path.join(WEB, p);
  if (p.endsWith("config.js")) { r.setHeader("content-type", "text/javascript"); return r.end(`var module={};${fakeSrc};const F=module.exports(${JSON.stringify(rows)});window.__F=F;window.RB_CONFIG={SUPABASE_URL:"https://x.supabase.co",SUPABASE_ANON_KEY:"k",_client:F.client,SCANNER_URL:"http://127.0.0.1:8000"};`); }
  if (fs.existsSync(f)) { r.setHeader("content-type", { ".html": "text/html", ".js": "text/javascript", ".css": "text/css" }[path.extname(f)] || "text/plain"); r.end(fs.readFileSync(f)); } else { r.statusCode = 404; r.end(); } }).listen(0, async () => {
  const port = srv.address().port, out = process.argv[3];
  const b = await chromium.launch(), pg = await b.newPage({ viewport: { width: 1200, height: 800 } }); const errs = [];
  pg.on("pageerror", e => errs.push(e.message)); await pg.route("**/cdn.jsdelivr.net/**", r => r.abort());
  await pg.goto(`http://localhost:${port}/riftbound/collection.html`); await pg.waitForTimeout(400);
  await pg.screenshot({ path: out + "/login.png" });
  await pg.click("#lgSwap"); await pg.fill("#lgName", "Le B"); await pg.fill("#lgMail", "a@b.io"); await pg.fill("#lgPass", "secret1"); await pg.click("#lgGo"); await pg.waitForTimeout(600);
  await pg.screenshot({ path: out + "/collection.png" });
  await pg.goto(`http://localhost:${port}/account.html`); await pg.waitForTimeout(400); await pg.screenshot({ path: out + "/account.png" });
  console.log("page errors:", errs); await b.close(); srv.close();
});
