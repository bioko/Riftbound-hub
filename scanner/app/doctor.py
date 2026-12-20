"""Quick health check of your card data:  ./run.sh doctor [name]

Prints what the deck builder sees (types, supertypes, domains) and the stored fields of every card whose name contains
the given text (default: kennen). Paste the output if something looks wrong.
"""
import collections
import json
import sys

from . import db
from .config import DB_PATH


def api_sets():
    """./run.sh doctor sets  -> which sets the Riftcodex API lists, and how many cards of each you have locally."""
    import requests
    from .sync import API, HEADERS
    local = collections.Counter()
    if DB_PATH.exists():
        db.init()
        with db.connect() as conn:
            local = collections.Counter(c["set_id"] for c in db.catalog(conn))
    page, seen = 1, []
    while True:
        r = requests.get(f"{API}/sets", params={"page": page, "size": 100}, headers=HEADERS, timeout=60)
        r.raise_for_status()
        d = r.json()
        seen += d.get("items", [])
        if page >= (d.get("pages") or 1) or not d.get("items"):
            break
        page += 1
    print(f"{len(seen)} sets listed by the API:")
    for st in seen:
        sid = str(st.get("set_id") or st.get("id") or "?").upper()
        extra = {k: v for k, v in st.items() if k not in ("set_id", "id", "label", "name") and not isinstance(v, (dict, list))}
        print(f"  {sid:<6} {str(st.get('label') or st.get('name')):<28} local cards: {local.get(sid, 0):<4} {extra}")
    ids = {str(st.get("set_id") or st.get("id")).upper() for st in seen}
    for sid, n in local.items():
        if sid not in ids:
            print(f"  {sid:<6} (not listed by the API) local cards: {n}")


def main():
    if len(sys.argv) > 1 and sys.argv[1] == "sets":
        return api_sets()
    needle = (sys.argv[1] if len(sys.argv) > 1 else "kennen").lower()
    if not DB_PATH.exists():
        print(f"No database at {DB_PATH}. Run ./run.sh sync first.")
        return
    db.init()
    with db.connect() as conn:
        cards = db.catalog(conn)
        raw = {r["id"]: r["raw"] for r in conn.execute("SELECT id, raw FROM cards")}
    print(f"{len(cards)} cards in {DB_PATH}")
    print("with supertype:", sum(1 for c in cards if c["supertype"]), "| with domains:", sum(1 for c in cards if c["domains"]),
          "| with tags:", sum(1 for c in cards if c["tags"]), "| champion units:", sum(1 for c in cards if c["is_champion"]))
    print("kinds:", dict(collections.Counter(c["kind"] for c in cards)))
    print("type/supertype pairs:", dict(collections.Counter((c["type"], c["supertype"]) for c in cards).most_common(15)))
    print("sets:", dict(collections.Counter(c["set_id"] for c in cards)))
    hits = [c for c in cards if needle in c["name"].lower()]
    print(f"\ncards matching '{needle}': {len(hits)}")
    for c in hits[:12]:
        print(f"  {c['id']:<16} {c['name']:<38} type={c['type']!r} supertype={c['supertype']!r} kind={c['kind']} "
              f"champion={c['is_champion']} domains={c['domains']} tags={c['tags']}")
    if hits:
        try:
            print("\nraw API record of the first match:\n" + json.dumps(json.loads(raw[hits[0]["id"]]), indent=1)[:1800])
        except Exception:
            pass


if __name__ == "__main__":
    main()