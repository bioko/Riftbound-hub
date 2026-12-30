"""Upload the card catalogue and card pictures to Supabase.      ./run.sh publish

Run it after ./run.sh sync (new set released) or after adding custom images.  Needs, in scanner/.env :
    SUPABASE_URL=https://xxxx.supabase.co
    SUPABASE_SERVICE_KEY=...   (the SECRET "service_role" key — never put it in the website or on GitHub)
Options:  --new        only the cards that are not on the website yet (nothing already online is changed; tokens are skipped)
          --only ID,ID  only these cards (to correct them)
          --no-images  only the card data      --force-images  upload every picture again
"""
import argparse
import io
import json
import os
import re
import sys
from concurrent.futures import ThreadPoolExecutor

import requests
from PIL import Image

from . import custom, db
from .config import DATA_DIR, ROOT, image_path, max_copies_for

BUCKET, PREFIX = "cards", "riftbound"
THUMB = 420            # longest side of the pictures the website downloads (the scanner keeps its own bigger copies)
REVISED = {"rad-184": 2}   # pictures corrected after going online: a new address, because browsers keep the old one for a year
DONE = DATA_DIR / "published.json"   # remembers which pictures are already online


def load_env():
    p = ROOT / ".env"
    if p.exists():
        for line in p.read_text().splitlines():
            line = line.strip()
            if line and not line.startswith("#") and "=" in line:
                k, v = line.split("=", 1)
                os.environ.setdefault(k.strip(), v.strip().strip('"').strip("'"))
    url, key = os.getenv("SUPABASE_URL", "").rstrip("/"), os.getenv("SUPABASE_SERVICE_KEY", "")
    if not url or not key or "YOUR" in url + key:
        sys.exit("Missing SUPABASE_URL / SUPABASE_SERVICE_KEY. Copy .env.example to .env and fill it in (README step 3).")
    return url, key


def card_text(c):
    """Rules text / flavour from the Riftcodex record saved at sync time (field names are guessed defensively)."""
    try:
        raw = json.loads(c.get("raw") or "{}")
    except ValueError:
        return {}
    def pick(*keys):
        for k in keys:
            v = raw.get(k)
            if isinstance(v, dict):
                v = v.get("plain") or v.get("text") or v.get("rich")
            if isinstance(v, str) and v.strip():
                return v.strip()
        return ""
    out = {"text": pick("text", "effect", "ability", "rules_text", "description"), "flavor": pick("flavour_text", "flavor_text", "flavour", "flavor")}
    return {k: v for k, v in out.items() if v}


def row_for(c, has_pic):
    j = lambda v: list(v or [])   # db.catalog() already decoded the JSON columns
    return {"id": c["id"], "name": c["name"], "set_id": c["set_id"], "set_label": c["set_label"], "number": c["number"],
            "number_text": c["number_text"], "type": c["type"], "rarity": c["rarity"], "orientation": c["orientation"],
            "max_copies": max_copies_for(c["type"], c["orientation"]),   # always from the current rules, never a stale local value
             "energy": c["energy"], "might": c["might"], "power": c["power"],
            "supertype": c["supertype"], "domains": j(c["domains"]), "tags": j(c["tags"]),
            "alt_art": bool(c["alt_art"]), "overnumbered": bool(c["overnumbered"]), "signature": bool(c["signature"]),
            "clean_name": c["clean_name"], "extra": card_text(c), "image_path": f"{PREFIX}/{c['id']}.jpg" + (f"?v={REVISED[c['id']]}" if c["id"] in REVISED else "") if has_pic else None}


def online_ids(url, H):
    ids = set()
    while True:
        r = requests.get(f"{url}/rest/v1/cards?select=id&game=eq.riftbound&order=id&limit=1000&offset={len(ids)}", headers=H, timeout=60)
        r.raise_for_status()
        got = r.json(); ids |= {x["id"] for x in got}
        if len(got) < 1000:
            return ids


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--no-images", action="store_true")
    ap.add_argument("--force-images", action="store_true")
    ap.add_argument("--new", action="store_true"); ap.add_argument("--only", default="")
    a = ap.parse_args(argv)
    url, key = load_env()
    # new-style secret keys (sb_secret_...) go in the apikey header only; the old service_role JWT also goes in Authorization
    H = {"apikey": key} if key.startswith("sb_") else {"Authorization": f"Bearer {key}", "apikey": key}
    db.init()
    with db.connect() as conn:
        custom.import_images(conn)          # make sure dropped-in custom pictures are cards first
        cards = db.catalog(conn)
    print(f"{len(cards)} cards in the local catalogue")
    if a.only:
        ids = {x.strip() for x in a.only.split(",") if x.strip()}
        cards = [c for c in cards if c["id"] in ids]
        if len(cards) != len(ids):
            sys.exit(f"Unknown card id: {', '.join(sorted(ids - {c['id'] for c in cards}))}")
    if a.new:
        online = online_ids(url, H)
        cards = [c for c in cards if c["id"] not in online and c["kind"] != "token" and not re.match(r"t\d", c["number_text"] or "", re.I)]
        print(f"{len(online)} already online, {len(cards)} new")
        if not cards:
            return

    if not a.no_images:   # the public bucket the website reads pictures from
        r = requests.post(f"{url}/storage/v1/bucket", headers=H, json={"id": BUCKET, "name": BUCKET, "public": True}, timeout=30)
        if r.status_code >= 400 and "exist" not in r.text.lower():
            sys.exit(f"Could not create the storage bucket: {r.status_code} {r.text[:200]}")

    done = {} if a.force_images or not DONE.exists() else json.loads(DONE.read_text())
    has_pic = {}
    todo = []
    for c in cards:
        p = image_path(c["id"])
        has_pic[c["id"]] = p.exists()
        if p.exists() and not a.no_images and done.get(c["id"]) != p.stat().st_mtime_ns:
            todo.append((c["id"], p))

    def upload(item):
        cid, p = item
        im = Image.open(p).convert("RGB")
        im.thumbnail((THUMB, THUMB))
        buf = io.BytesIO(); im.save(buf, "JPEG", quality=80, optimize=True)
        for _ in range(3):
            try:
                r = requests.post(f"{url}/storage/v1/object/{BUCKET}/{PREFIX}/{cid}.jpg", data=buf.getvalue(), timeout=60,
                                  headers={**H, "Content-Type": "image/jpeg", "x-upsert": "true", "cache-control": "max-age=31536000"})
                if r.status_code < 300:
                    return cid, p.stat().st_mtime_ns, None
                err = f"{r.status_code} {r.text[:120]}"
            except requests.RequestException as e:
                err = str(e)
        return cid, None, err

    if todo:
        print(f"Uploading {len(todo)} picture(s)...")
        bad = 0
        with ThreadPoolExecutor(6) as ex:
            for cid, mt, err in ex.map(upload, todo):
                if err:
                    bad += 1; has_pic[cid] = False; print(f"  ! {cid}: {err}")
                else:
                    done[cid] = mt
        DONE.write_text(json.dumps(done))
        print(f"  {len(todo) - bad} uploaded" + (f", {bad} failed (run again to retry)" if bad else ""))
    elif not a.no_images:
        print("All pictures are already online.")

    # a picture counts as online if it was uploaded now or on an earlier run
    rows = [row_for(c, c["id"] in done and (has_pic[c["id"]] or a.no_images)) for c in cards]
    for i in range(0, len(rows), 200):
        r = requests.post(f"{url}/rest/v1/cards?on_conflict=id", json=rows[i:i + 200], timeout=60,
                          headers={**H, "Content-Type": "application/json", "Prefer": "resolution=merge-duplicates,return=minimal"})
        if r.status_code >= 300:
            sys.exit(f"Could not save cards: {r.status_code} {r.text[:300]}\nDid you run supabase/schema.sql first (README step 1)?")
    print(f"Catalogue published: {len(rows)} cards ({sum(1 for r in rows if r['image_path'])} with a picture). Reload the website.")


if __name__ == "__main__":
    main()