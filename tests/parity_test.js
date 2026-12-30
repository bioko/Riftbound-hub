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

// the number shown comes from the card id when the catalogue lost a part of it (SP1 stored as "1", 019a as "19"...)
for (const [id, text, want, number] of [["ven-sp1-006", "1", "SP1", 1], ["rad-sp1", "sp1", "SP1", null], ["ven-r01", "1", "R01", 1], ["ven-r01a", "R01a", "R01a", 1],
  ["ven-019a-166", "19", "19a", 19], ["ogn-299*-298", "299", "299*", 299], ["pr-036a-298", "167", "36a", 36], ["ven-001-166", "1", "1", 1], ["rad-001", "001", "001", 1], ["custom", "7", "7", 7]]) {
  const c = R.cardFrom({ id, name: "x", number: number, number_text: text }); assert.strictEqual(c.number_text, want, id); assert.strictEqual(c.number, number, id);
}
console.log("card numbers OK");
