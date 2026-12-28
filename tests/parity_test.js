// Compares the JavaScript deck rules with the original Python implementation on fixtures produced by Python.
const R = require("../web/js/rules.js"), fs = require("fs"), assert = require("assert");
const F = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
const byId = {}; F.cards.forEach(c => byId[c.id] = c);
// the website's messages are in French, the Python ones in English: compare the numbers in them, and everything else exactly
const neutral = rep => ({ ...rep, checks: rep.checks.map(c => ({ ...c, text: (c.text.match(/\d+/g) || []).join(" ") })) });
let n = 0, legal = 0;
for (const k of F.cases) {
  const rep = R.validate(k.deck, byId, F.owned);
  assert.deepStrictEqual(neutral(rep), neutral(k.report), "validate mismatch for deck " + k.deck.id);
  const s = R.summary(k.deck, byId, F.owned);
  assert.deepStrictEqual(s, k.summary, "summary mismatch " + k.deck.id);
  assert.strictEqual(R.exportText(k.deck, byId), k.export, "export mismatch " + k.deck.id);
  n++; if (rep.legal) legal++;
}
const imp = R.importText(F.import.text, byId);
assert.deepStrictEqual(imp.deck, F.import.deck); assert.deepStrictEqual(imp.unknown, F.import.unknown);
const groups = {}; F.cards.forEach(c => (groups[R.norm(c.name)] ||= []).push(c));
for (const [name, g] of Object.entries(groups)) assert.strictEqual(R.bestPrinting(g).id, F.bestPrinting[name], "bestPrinting " + name);
console.log(`JS rules match Python on ${n} decks (${legal} legal), import and printing choice`);
