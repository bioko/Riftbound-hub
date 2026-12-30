"""Download all Riftbound cards (+ images) from the Riftcodex API and build the recognition index.

    python -m app.sync              # full sync
    python -m app.sync --no-images  # card data only
    python -m app.sync --reindex    # rebuild the recognition index from images already on disk

Your collection counts are never touched by a re-sync.
"""
import argparse
import collections
import io
import json
import re
import time
from concurrent.futures import ThreadPoolExecutor

import requests
from PIL import Image

from . import db, recognizer
from .config import DATA_DIR, image_path, max_copies_for


API = "https://api.riftcodex.com"
HEADERS = {"User-Agent": "riftbound-organizer/0.1"}


def _fetch(size):
    items, page = [], 1
    while True:
        r = requests.get(f"{API}/cards", params={"page": page, "size": size}, headers=HEADERS, timeout=60)
        r.raise_for_status()
        d = r.json()
        got = d.get("items", [])
        items += got
        pages = d.get("pages") or 1
        print(f"  page {page}/{pages}", end="\r", flush=True)
        if page >= pages or not got:
            break
        page += 1
    print()
    return items


def fetch_all_cards():
    for size in (100, 50, 20):
        try:
            return _fetch(size)
        except requests.HTTPError as e:
            if e.response is not None and e.response.status_code in (400, 422):
                print(f"  page size {size} refused, retrying smaller")
                continue
            raise
    raise RuntimeError("Could not fetch cards from Riftcodex")


def _first(*vals):
    for v in vals:
        if v not in (None, "", []):
            return v
    return None


def printed_number(rid, text):
    """The number printed on the card. Riftcodex only sends digits ("1" for SP1, "19" for 019a), but the card id has the
    full number: ven-sp1-006 -> SP1, ven-r01 -> R01, ven-019a-166 -> 19a. Same rule in web/js/rules.js."""
    text = "" if text is None else str(text)
    m = re.fullmatch(r"[a-z]+-((?:sp|r)?\d+[a-z]*\*?)(?:-\d+)?", rid or "", re.I)
    if not m:
        return text
    def bare(s):
        return re.sub(r"^0+(?=\d)", "", s.lower())
    if m[1][0].isdigit():
        return text if bare(m[1]) == bare(text) else bare(m[1])
    return re.sub(r"^(sp|r)", lambda p: p[0].upper(), m[1], flags=re.I)


def normalise(raw):
    """Map a Riftcodex card record to our flat schema. Field names are defensive on purpose."""
    rid = str(_first(raw.get("riftbound_id"), raw.get("id"), raw.get("public_code")) or raw.get("name"))
    s = raw.get("set") or {}
    set_id = str(_first(s.get("set_id"), s.get("id"), "UNK")).upper()
    media = raw.get("media") or {}
    cls = raw.get("classification") or {}
    ctype = str(_first(cls.get("type"), raw.get("type"), "") or "")
    rarity = str(_first(cls.get("rarity"), raw.get("rarity"), "") or "")
    orientation = str(_first(raw.get("orientation"), media.get("orientation"), "") or "")
    num_text = _first(raw.get("collector_number"), raw.get("number"))
    attrs = raw.get("attributes") or {}
    meta = raw.get("metadata") or {}
    parts = rid.split("-")
    if num_text is None and len(parts) >= 3:
        num_text = parts[1]
    num_text = printed_number(rid, num_text)
    m = re.search(r"\d+", num_text)
    number = int(m.group()) if m else None
    return {
        "id": rid,
        "name": raw.get("name") or rid,
        "set_id": set_id,
        "set_label": _first(s.get("label"), s.get("name"), set_id),
        "number": number,
        "number_text": num_text,
        "type": ctype,
        "rarity": rarity,
        "orientation": orientation,
        "max_copies": max_copies_for(ctype, orientation),
        "image_url": media.get("image_url"),
        "raw": json.dumps(raw),
        "energy": attrs.get("energy"), "might": attrs.get("might"), "power": attrs.get("power"),
        "supertype": str(cls.get("supertype") or ""),
        "domains": json.dumps(cls.get("domain") or []),
        "tags": json.dumps(raw.get("tags") or []),
        "alt_art": int(bool(meta.get("alternate_art"))), "overnumbered": int(bool(meta.get("overnumbered"))),
        "signature": int(bool(meta.get("signature"))), "clean_name": meta.get("clean_name"),
    }


# cards the sources file under another set (the id stays the same, so nobody's collection is touched)
SET_FIX = {"pr-139a-166": ("GRFT", "Gift of the Rift (Promo)")}      # "ramen" Akali: only sold in the Gift of the Rift bundle


def legend_name(name, tags):
    """A Legend's name starts with its champion. Riftcodex forgets it on some ("Rogue Assassin" -> "Akali, Rogue Assassin")
    or puts the species first ("Yordle, Kennen - Heart of the Tempest" -> "Kennen, Heart of the Tempest")."""
    champ = [t for t in tags if t.lower() != "yordle"]
    if len(champ) != 1 or name.lower().startswith(champ[0].lower()):
        return name
    rest = re.sub(rf"^yordle,\s*{re.escape(champ[0])}\s*(?:-|,)\s*", "", name, flags=re.I)
    return f"{champ[0]}, {rest}"


def upsert(conn, cards):
    for c in cards:
        if c["type"] == "Legend":
            c = {**c, "name": legend_name(c["name"], json.loads(c["tags"] or "[]"))}
        if c["id"] in SET_FIX:
            c = {**c, "set_id": SET_FIX[c["id"]][0], "set_label": SET_FIX[c["id"]][1]}
        conn.execute(
            """INSERT INTO cards(id,name,set_id,set_label,number,number_text,type,rarity,orientation,
                                 max_copies,image_url,raw,energy,might,power,supertype,domains,tags,
                                 alt_art,overnumbered,signature,clean_name)
               VALUES(:id,:name,:set_id,:set_label,:number,:number_text,:type,:rarity,:orientation,
                      :max_copies,:image_url,:raw,:energy,:might,:power,:supertype,:domains,:tags,
                      :alt_art,:overnumbered,:signature,:clean_name)
               ON CONFLICT(id) DO UPDATE SET name=excluded.name,set_id=excluded.set_id,
                 set_label=excluded.set_label,number=excluded.number,number_text=excluded.number_text,
                 type=excluded.type,rarity=excluded.rarity,orientation=excluded.orientation,
                 max_copies=excluded.max_copies,image_url=excluded.image_url,raw=excluded.raw,
                 energy=excluded.energy,might=excluded.might,power=excluded.power,supertype=excluded.supertype,
                 domains=excluded.domains,tags=excluded.tags,alt_art=excluded.alt_art,
                 overnumbered=excluded.overnumbered,signature=excluded.signature,clean_name=excluded.clean_name""",
            c,
        )
    conn.commit()


def download_image(card):
    path = image_path(card["id"])
    if path.exists():
        return True
    if not card["image_url"]:
        return False
    for attempt in range(3):
        try:
            r = requests.get(card["image_url"], headers=HEADERS, timeout=60)
            r.raise_for_status()
            im = Image.open(io.BytesIO(r.content)).convert("RGB")
            if card.get("orientation") == "landscape" and im.height > im.width:
                im = im.rotate(-90, expand=True)          # a battlefield sent standing on its side (rad-184)
            im.thumbnail((560, 560))
            im.save(path, "JPEG", quality=88)
            return True
        except Exception:
            time.sleep(1 + attempt)
    return False


def reindex(conn):
    rows = conn.execute("SELECT id FROM cards").fetchall()
    present = [(r["id"], image_path(r["id"])) for r in rows if image_path(r["id"]).exists()]
    conn.execute("UPDATE cards SET has_image = 0")
    for cid, _ in present:
        conn.execute("UPDATE cards SET has_image = 1 WHERE id = ?", (cid,))
    conn.commit()
    print(f"Building recognition index for {len(present)} cards...")
    n = recognizer.build_index(present)
    print(f"Index ready: {n} cards")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--no-images", action="store_true")
    ap.add_argument("--reindex", action="store_true")
    a = ap.parse_args()
    db.init()
    with db.connect() as conn:
        if not a.reindex:
            print("Fetching card list from Riftcodex...")
            raw_cards = fetch_all_cards()
            if raw_cards:
                (DATA_DIR / "raw_sample.json").write_text(json.dumps(raw_cards[0], indent=2))
            cards = [normalise(r) for r in raw_cards]
            upsert(conn, cards)
            print(f"{len(cards)} cards stored")
            if not a.no_images:
                print("Downloading images (cached, resumable)...")
                with ThreadPoolExecutor(8) as ex:
                    ok = sum(ex.map(download_image, cards))
                print(f"{ok}/{len(cards)} images available")
            by_set = collections.Counter(c["set_id"] for c in cards)
            by_type = collections.Counter(c["type"] or "(none)" for c in cards)
            by_max = collections.Counter(c["max_copies"] for c in cards)
            print("Cards per set:", dict(by_set))
            print("Card types seen:", dict(by_type))
            print("Supertypes seen:", dict(collections.Counter(c["supertype"] or "(none)" for c in cards)))
            print("Copy limits:", dict(by_max), "<- legends/battlefields 1, runes 6, others 3")
        from . import custom
        custom.import_images(conn)
        reindex(conn)


if __name__ == "__main__":
    main()