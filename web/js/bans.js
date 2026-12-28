// ============ BANNED CARDS (tournament rules) — edit this file when a new ban list comes out ============
// Riftbound: one card NAME per line (every printing and alternate art is found automatically).
// One Piece: one card NUMBER per line (same: every art).  "pairs" = two cards that cannot be in the same deck.
// Change "date" too: it is shown on the website.  Then run  node tests/bans_check.mjs  to check that every line matches a card.
(function (root) {
  const BANS = {
    riftbound: {
      date: "2026-11-23", source: "https://playriftbound.com/en-us/rules-hub/",     // Standard Constructed (the 2v2-only bans are not listed)
      cards: [
        // battlefields
        "Aspirant's Climb",
        "Emperor's Dais",
        "Obelisk of Power",
        "Reaver's Row",
        "Star Spring",
        "The Arena's Greatest",
        "The Dreaming Tree",
        // other cards
        "Baited Hook",
        "Brynhir Thundersong",
        "Called Shot",
        "Dazzling Aurora",
        "Draven, Vanquisher",
        "Ekko, Recurrent",
        "Fight or Flight",
        "Nocturne, Horrifying",
        "Rhasa the Sunderer",
        "Riven, Broken Blade",
        "Scrapheap",
        "Stacked Deck",
        "Stealthy Pursuer",
        "Stellacorn Herder",
        "Zhonya's Hourglass",
      ],
      pairs: [],
    },
    onepiece: {
      date: "2026-11-27", source: "https://en.onepiece-cardgame.com/rules/restriction/",
      cards: [
        "OP03-040",   // Nami
        "OP06-047",   // Charlotte Pudding
        "OP06-086",   // Gecko Moria
        "OP06-116",   // Reject
        "OP14-020",   // Dracule Mihawk
        "ST10-001",   // Trafalgar Law
      ],
      pairs: [
        ["OP07-115", "EB04-058"],   // I Re-Quasar Helllp!! + Borsalino
        ["OP11-040", "OP11-067"],   // Monkey.D.Luffy + Charlotte Katakuri
        ["OP11-040", "OP08-069"],   // Monkey.D.Luffy + Charlotte Linlin
        ["EB05-001", "OP13-001"],   // Jewelry Bonney + Monkey.D.Luffy
        ["EB05-001", "OP01-002"],   // Jewelry Bonney + Trafalgar Law
      ],
    },
  };
  // ============ nothing to edit below ============
  // "Riven, Broken Blade (Alternate Art)" and "Riven - Broken Blade" are the same card; "OP14-020_p1" is another art of OP14-020
  const KEY = {
    riftbound: s => String(s).replace(/\s*\([^()]*\)\s*$/, "").normalize("NFD").toLowerCase().replace(/[^a-z0-9]/g, ""),
    onepiece: s => String(s).replace(/_[a-z]+\d*$/i, "").toUpperCase(),
  };
  const keyOf = (game, c) => KEY[game](game === "onepiece" ? c.id : c.name);
  const sets = {};
  for (const g of Object.keys(BANS)) sets[g] = new Set(BANS[g].cards.map(KEY[g]));
  const isBanned = (game, c) => !!sets[game] && sets[game].has(keyOf(game, c));
  const date = game => BANS[game].date.split("-").reverse().join("/");
  // cards = the cards of one deck  ->  { cards: [names], pairs: ["A + B"] }
  function inDeck(game, cards) {
    const by = new Map(cards.map(c => [keyOf(game, c), c.name + (game === "onepiece" ? ` (${KEY.onepiece(c.id)})` : "")]));
    return { cards: [...by].filter(([k]) => sets[game].has(k)).map(([, n]) => n),
      pairs: BANS[game].pairs.map(p => p.map(KEY[game])).filter(([a, b]) => by.has(a) && by.has(b)).map(([a, b]) => `${by.get(a)} + ${by.get(b)}`) };
  }
  // the lines of the deck check
  function checks(game, cards) {
    const { cards: c, pairs: p } = inDeck(game, cards), out = [];
    if (c.length) out.push([false, `${c.length > 1 ? "Cartes bannies" : "Carte bannie"} : ${c.join(", ")}`]);
    if (p.length) out.push([false, `${p.length > 1 ? "Paires bannies" : "Paire bannie"} (pas dans le même deck) : ${p.join(" ; ")}`]);
    if (!out.length) out.push([true, `Aucune carte bannie (liste du ${date(game)})`]);
    return { lines: out, count: c.length, pairs: p.length };
  }
  const badge = (game, c) => isBanned(game, c) ? `<span class="banbadge" title="Carte bannie en tournoi (liste du ${date(game)})">⛔ Banni</span>` : "";
  const api = { lists: BANS, isBanned, checks, badge, date, keyOf, KEY };
  root.RB_BANS = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
