"""Add cards that Riftcodex does not have yet (e.g. Radiance) from the RiftHunt API.      ./run.sh rifthunt

    ./run.sh rifthunt                 add the missing cards of RAD
    ./run.sh rifthunt --sets RAD,VEN  choose the sets (only cards you don't already have are added, so nothing is duplicated)
    ./run.sh rifthunt --list          show the sets RiftHunt knows
    ./run.sh rifthunt --no-images     card data only
Afterwards run  ./run.sh publish  to put them on the website.   Your collection counts are never touched.
RiftHunt is free and needs no key (https://rifthunt.com/api/). Card data and pictures belong to Riot Games.
"""
import argparse
import json
import re
import time
from concurrent.futures import ThreadPoolExecutor

import requests

from . import custom, db
from .config import DATA_DIR, max_copies_for
from .sync import download_image, reindex, upsert

API = "https://api.rifthunt.com"
HEADERS = {"User-Agent": "riftbound-organizer/0.2 (personal collection tool)"}


def get(path, **params):
    url = path if path.startswith("http") else API + path
    for i in range(4):
        r = requests.get(url, params=params or None, headers=HEADERS, timeout=60)
        if r.status_code == 404:
            return None                           # "no match" is a 404 on this API
        if r.status_code == 429 or r.status_code >= 500:
            time.sleep(2 * (i + 1)); continue
        r.raise_for_status()
        return r.json()
    raise RuntimeError(f"RiftHunt keeps failing for {url}")


def listing(d):
    if isinstance(d, list):
        return d
    for k in ("data", "items", "sets", "cards", "results"):
        if isinstance(d, dict) and isinstance(d.get(k), list):
            return d[k]
    return []


def set_names():
    try:
        out = {}
        for s in listing(get("/sets") or []):
            out[str(s.get("code") or s.get("id") or "").upper()] = s.get("name") or s.get("label")
        return out
    except Exception:
        return {}


def fetch_set(code):
    cards, nxt, page = [], None, 1
    while True:
        d = get(nxt, ) if nxt else get("/cards/search", q=f"s:{code.lower()}", unique="prints", page=page)
        if not d:
            break
        cards += listing(d)
        if isinstance(d, dict) and d.get("has_more") and d.get("next_page"):
            nxt = d["next_page"]; time.sleep(0.2)
        else:
            break
    return cards


def _list(v):
    if isinstance(v, list):
        return [str(x) for x in v if x]
    return [x.strip() for x in re.split(r"[,/]", str(v or "")) if x.strip()]


def is_token(raw):
    cn = str(raw.get("collector_number") or raw.get("number") or "")
    return "token" in str(raw.get("type") or "").lower() or "token" in str(raw.get("supertype") or "").lower() or bool(re.match(r"^t\d+[a-z]*$", cn, re.I))


def normalise(raw, label=None):
    code = str(raw.get("set") or "").upper()
    cn = str(raw.get("collector_number") or raw.get("number") or "").strip()
    ctype = str(raw.get("type") or "")
    supertype = str(raw.get("supertype") or "")
    if "champion" in ctype.lower():                         # "Champion Unit" -> Unit + Champion
        supertype = supertype or "Champion"; ctype = re.sub(r"(?i)champion\s*", "", ctype).strip() or "Unit"
    variant = str(raw.get("variant") or "").lower()
    imgs = raw.get("images") or {}
    m = re.match(r"\d+", cn)
    cid = f"{code}-{cn}".lower()
    return {
        "id": cid, "name": raw.get("name") or cid, "set_id": code, "set_label": label or code,
        "number": int(m.group()) if m else None, "number_text": cn, "type": ctype,
        "rarity": str(raw.get("rarity") or "").title(),
        "orientation": "landscape" if "battlefield" in ctype.lower() else "portrait",
        "max_copies": max_copies_for(ctype, "landscape" if "battlefield" in ctype.lower() else ""),
        "image_url": imgs.get("large") or imgs.get("normal") or imgs.get("small"),
        "raw": json.dumps(raw),
        "energy": raw.get("energy"), "might": raw.get("might"), "power": raw.get("power"), "supertype": supertype,
        "domains": json.dumps(_list(raw.get("domains") or raw.get("domain"))), "tags": json.dumps(_list(raw.get("tags"))),
        "alt_art": int(variant in ("alternate", "showcase")), "overnumbered": int(variant == "overnumbered"),
        "signature": int(variant == "signature"),
        "clean_name": re.sub(r"[^a-z0-9]+", " ", str(raw.get("name") or "").lower()).strip(),
    }


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--sets", default="RAD"); ap.add_argument("--list", action="store_true"); ap.add_argument("--no-images", action="store_true")
    a = ap.parse_args(argv)
    names = set_names()
    if a.list:
        for k, v in names.items():
            print(f"  {k:<6} {v}")
        return
    db.init()
    with db.connect() as conn:
        gone = conn.execute("DELETE FROM cards WHERE number_text GLOB '[tT][0-9]*' OR lower(coalesce(supertype,'')) LIKE '%token%'").rowcount
        if gone:
            print(f"{gone} token card(s) removed from your local list"); conn.commit()
        have = {(c["set_id"].upper(), str(c["number_text"]).lower()) for c in db.catalog(conn)}
        new = []
        for code in [s.strip().upper() for s in a.sets.split(",") if s.strip()]:
            raw = fetch_set(code)
            if not raw:
                print(f"{code}: RiftHunt returned no cards"); continue
            if raw:
                (DATA_DIR / f"rifthunt_{code}_sample.json").write_text(json.dumps(raw[0], indent=2))
            raw = [x for x in raw if not is_token(x)]                      # tokens are not collectable: skipped
            cards = [normalise(r, names.get(code)) for r in raw]
            seen, fresh = set(), []
            for c in cards:
                k = (c["set_id"], c["number_text"].lower())
                if k in have or k in seen:
                    continue
                seen.add(k); fresh.append(c)
            print(f"{code}: {len(raw)} printings at RiftHunt, {len(fresh)} new for you")
            new += fresh
        if not new:
            print("Nothing to add."); return
        upsert(conn, new)
        if not a.no_images:
            print(f"Downloading {len(new)} picture(s)...")
            with ThreadPoolExecutor(6) as ex:
                ok = sum(ex.map(download_image, new))
            print(f"{ok}/{len(new)} pictures downloaded")
        custom.import_images(conn)
        reindex(conn)
    print("Done. Now run  ./run.sh publish  to put the new cards on the website.")


if __name__ == "__main__":
    main()