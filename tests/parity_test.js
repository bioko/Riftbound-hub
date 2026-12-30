// Compares the JavaScript deck rules with the original Python implementation on fixtures produced by Python.
const R = require("../web/js/rules.js"), fs = require("fs"), assert = require("assert");
const F = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
const byId = {}; F.cards.forEach(c => byId[c.id] = c);
const owned = {}; for (const [n, q] of Object.entries(F.owned)) owned[R.nameKey(n)] = (owned[R.nameKey(n)] || 0) + q;      // the website groups by nameKey, the fixtures by lower-case name
// the website's messages are in French, the Python ones in English: compare the numbers in them, and everything else exactly
const neutral = rep => ({ ...rep, checks: rep.checks.map(c => ({ ...c, text: (c.text.match(/\d+/g) || []).join(" ") })) });
let n = 0, legal = 0;
for (const k of F.cases) {
  const rep = R.validate(k.deck, byId, owned);
  assert.deepStrictEqual(neutral(rep), neutral(k.report), "validate mismatch for deck " + k.deck.id);
  const s = R.summary(k.deck, byId, owned);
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

// every printing of a card is the same card in the deck rules
{
  const mk = (id, name, x = {}) => R.cardFrom({ id, name, type: "Unit", domains: ["fury"], tags: ["Jinx"], set_id: "OGN", set_label: "Origins", number: 1, ...x });
  const L = [mk("a", "Jinx - Rebel"), mk("b", "Jinx, Rebel (Alternate Art)", { alt_art: true, signature: true }), mk("c", "Jinx, Rebel (Top 8)", { set_label: "Promo" }), mk("d", "Vi, Destructive", { tags: ["Vi", "Piltover"] }), mk("e", "Mystic Poro", { tags: ["Poro"] }),
    mk("l", "Jinx, Loose Cannon", { type: "Legend", tags: ["Jinx", "Yordle"] }), mk("s", "Rocket", { type: "Spell", supertype: "Signature" })], by = Object.fromEntries(L.map(c => [c.id, c]));
  const D = { legend: "l", champion: "a", battlefields: [], runes: {}, main: { b: 2, c: 1 }, side: {} }, rep = R.validate(D, by, { [R.key(by.a)]: 4, [R.key(by.l)]: 1 });
  assert(rep.checks.some(c => !c.ok && /^Plus de 3 exemplaires : 4× Jinx, Rebel$/.test(c.text)), "4 copies over several arts are too many");
  assert.strictEqual(rep.missing.length, 0, "owning any art is owning the card");
  assert(!rep.checks.some(c => /Signature/.test(c.text)) && by.s.signature && !by.b.signature, "autographs are not Signature cards");
  assert(by.a.is_champion && by.d.is_champion && !by.e.is_champion && R.canBeChosen(by.b, by.l) && !R.canBeChosen(by.d, by.l) && !R.canBeChosen(by.e, by.l), "champion units");
  assert.strictEqual(by.a.domains[0], "Fury");
  assert(/3 Jinx, Rebel\n/.test(R.exportText(D, by)) && !/\(/.test(R.exportText(D, by)), "export: one line per card, no art name");
  const im = R.importText("3 Jinx, Rebel\n1 Jinx, Rebel (Alternate Art)", by).deck.main; assert.deepStrictEqual(im, { a: 3, b: 1 });
  console.log("alternate arts and champions OK");
}
