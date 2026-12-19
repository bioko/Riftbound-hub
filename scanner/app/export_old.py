"""Export the collection and decks stored by the OLD local version into one JSON file you can import on the website
(Account page -> "Import from the old local version").      ./run.sh export-old
"""
import json
import sqlite3
import sys

from .config import DB_PATH, ROOT


def main():
    if not DB_PATH.exists():
        sys.exit(f"No database at {DB_PATH}. Copy your old data/ folder into the scanner folder first.")
    c = sqlite3.connect(DB_PATH); c.row_factory = sqlite3.Row
    have = {r[0] for r in c.execute("SELECT name FROM sqlite_master WHERE type='table'")}
    out = {"collection": {}, "max_overrides": {}, "decks": []}
    if "collection" in have:
        for r in c.execute("SELECT card_id, normal, foil FROM collection WHERE normal > 0 OR foil > 0"):
            out["collection"][r["card_id"]] = [r["normal"], r["foil"]]
    for r in c.execute("SELECT id, max_override FROM cards WHERE max_override IS NOT NULL"):
        out["max_overrides"][r["id"]] = r["max_override"]
    if "decks" in have:
        for d in c.execute("SELECT * FROM decks ORDER BY id"):
            deck = {"name": d["name"], "notes": d["notes"], "legend": None, "champion": None, "battlefields": [], "runes": {}, "main": {}, "side": {}}
            for x in c.execute("SELECT zone, card_id, qty FROM deck_cards WHERE deck_id=? ORDER BY rowid", (d["id"],)):
                z = x["zone"]
                if z in ("legend", "champion"):
                    deck[z] = x["card_id"]
                elif z == "battlefield":
                    deck["battlefields"].append(x["card_id"])
                else:
                    deck[{"rune": "runes", "main": "main", "side": "side"}[z]][x["card_id"]] = x["qty"]
            out["decks"].append(deck)
    path = ROOT / "old_collection.json"
    path.write_text(json.dumps(out, indent=1))
    print(f"Wrote {path}: {len(out['collection'])} cards, {len(out['decks'])} deck(s). Import it on the website (Account page).")


if __name__ == "__main__":
    main()
