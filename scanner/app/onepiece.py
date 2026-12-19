"""One Piece Card Game catalogue: scrape the official card list, then upload it to Supabase.   ./run.sh onepiece

  ./run.sh onepiece                 scrape every series, download pictures, upload everything
  ./run.sh onepiece --only OP01     only one series (series code or the site's id)
  ./run.sh onepiece --no-images     card data only
  ./run.sh onepiece --list          just print the series the site offers
DON!! cards are ignored.  Leaders: 1 copy in the collection, everything else 4.
Raw pages are saved in data/onepiece/raw/ so a parsing problem can be diagnosed (send me one file).
"""
import argparse
import io
import json
import re
import sys
import time
from concurrent.futures import ThreadPoolExecutor

import requests
from bs4 import BeautifulSoup
from PIL import Image

from .config import DATA_ROOT
from .publish import THUMB, load_env

BASE = "https://en.onepiece-cardgame.com"
LIST = BASE + "/cardlist/"
OPDIR = DATA_ROOT / "onepiece"
RAW, IMGS, CACHE, DONE = OPDIR / "raw", OPDIR / "images", OPDIR / "cards.json", OPDIR / "published.json"
BUCKET, PREFIX = "cards", "onepiece"
UA = {"User-Agent": "Mozilla/5.0 (collection organiser; personal use)"}
ID_RE = re.compile(r"^([A-Z]{1,3}\d{0,2})-(\d{3})(_[a-z]+\d*)?$", re.I)
LABELS = {"life": "life", "cost": "cost", "attribute": "attribute", "power": "power", "counter": "counter", "color": "color",
          "colour": "color", "type": "traits", "effect": "effect", "trigger": "trigger", "block": "block"}


def max_copies(type_):
    return 1 if (type_ or "").lower() == "leader" else 4


def set_of(card_id):
    """OP01-001_p1 -> OP01 ; P-001 -> P ; EB01-010 -> EB01"""
    m = ID_RE.match(card_id)
    return (m.group(1) if m else card_id.split("-")[0]).upper()


def num(text):
    m = re.search(r"\d+", text or "")
    return int(m.group()) if m else None


def parse(html, series_label=""):
    """Return a list of card dicts from one card-list page. Works from the labelled <h3> fields, not from fixed classes."""
    soup = BeautifulSoup(html, "html.parser")
    out, seen = [], set()
    for box in soup.find_all(id=ID_RE):
        cid = box.get("id").strip()
        if cid in seen:
            continue
        seen.add(cid)
        head = box.find(class_="infoCol")
        parts = [s.get_text(" ", strip=True) for s in head.find_all("span")] if head else []
        rarity = parts[1] if len(parts) > 1 else ""
        ctype = parts[2] if len(parts) > 2 else ""
        nm = box.find(class_="cardName")
        name = nm.get_text(" ", strip=True) if nm else ""
        fields = {}
        for h in box.find_all("h3"):
            lab = LABELS.get(h.get_text(" ", strip=True).lower().rstrip(":"))
            if not lab:
                continue
            parent = h.parent
            txt = parent.get_text(" ", strip=True)
            fields[lab] = re.sub(r"^" + re.escape(h.get_text(" ", strip=True)) + r"\s*", "", txt).strip()
        img = box.find("img")
        src = ""
        if img:
            src = img.get("data-src") or img.get("src") or ""
            if "dummy" in src:
                src = img.get("data-src") or ""
        src = requests.compat.urljoin(LIST, src).split("?")[0] if src else f"{BASE}/images/cardlist/card/{cid}.png"
        ctype = ctype.title()
        if ctype.upper().startswith("DON") or name.upper().startswith("DON!!"):
            continue                                          # DON!! cards are ignored
        colours = [c.strip().title() for c in re.split(r"[/,]", fields.get("color", "")) if c.strip()]
        traits = [t.strip() for t in re.split(r"/", fields.get("traits", "")) if t.strip()]
        is_leader = ctype.lower() == "leader"
        m = ID_RE.match(cid)
        out.append({
            "id": cid, "name": name, "set_id": set_of(cid), "set_label": series_label or set_of(cid),
            "number": int(m.group(2)) if m else None, "number_text": m.group(2) if m else cid, "type": ctype, "rarity": rarity,
            "orientation": "portrait", "max_copies": max_copies(ctype),
            "energy": None if is_leader else num(fields.get("cost")), "power": num(fields.get("power")),
            "domains": colours, "tags": traits, "alt_art": bool(m and m.group(3)),
            "extra": {"counter": num(fields.get("counter")), "life": num(fields.get("life")) if is_leader else None,
                      "attribute": (fields.get("attribute") or "").strip() or None, "effect": fields.get("effect", ""),
                      "trigger": fields.get("trigger", ""), "variant": (m.group(3) or "").lstrip("_") if m else ""},
            "image_url": src,
        })
    return out


def series_options(html):
    soup = BeautifulSoup(html, "html.parser")
    sel = soup.find("select", attrs={"name": "series"}) or next((s for s in soup.find_all("select") if s.find("option", value=re.compile(r"^\d{5,}$"))), None)
    res = []
    for o in (sel.find_all("option") if sel else []):
        v, t = (o.get("value") or "").strip(), re.sub(r"\s+", " ", re.sub(r"<[^>]*>", " ", o.get_text(" ", strip=True))).strip()
        if not v or not t:
            continue
        m = re.search(r"\[([A-Z0-9\-]+)\]\s*$", t)
        res.append({"value": v, "label": re.sub(r"\s*\[[^\]]*\]\s*$", "", t).strip(), "code": (m.group(1).replace("-", "") if m else "")})
    return res


def get(url, **kw):
    for i in range(4):
        try:
            r = requests.get(url, headers=UA, timeout=40, **kw)
            if r.status_code == 200:
                return r
        except requests.RequestException:
            pass
        time.sleep(1.5 * (i + 1))
    return None


def scrape(only=None):
    page = get(LIST)
    if not page:
        sys.exit("Could not reach the official card list. Check your internet connection.")
    RAW.mkdir(parents=True, exist_ok=True)
    (RAW / "cardlist.html").write_text(page.text, encoding="utf-8")
    series = series_options(page.text)
    if not series:
        sys.exit(f"Could not find the series list on the page. A copy was saved in {RAW / 'cardlist.html'} — send it to me.")
    if only:
        series = [s for s in series if only.upper() in (s["value"], s["code"].upper())]
    cards = {}
    for s in series:
        r = get(LIST, params={"series": s["value"]})
        if not r:
            print(f"  ! {s['label']}: download failed"); continue
        (RAW / f"{s['value']}.html").write_text(r.text, encoding="utf-8")
        got = parse(r.text, s["label"])
        for c in got:
            if s["code"] and not re.match(r"^(OP|EB|PRB|ST|P)", c["set_id"]):
                c["set_id"] = s["code"]
            cards.setdefault(c["id"], c)
        print(f"  {s['label']} [{s['code']}]: {len(got)} cards")
        if not got:
            print(f"    (nothing parsed — raw page saved as {RAW / (s['value'] + '.html')})")
    return list(cards.values())


def fetch_image(c):
    p = IMGS / f"{c['id']}.jpg"
    if p.exists():
        return c["id"], True
    r = get(c["image_url"])
    if not r:
        return c["id"], False
    try:
        im = Image.open(io.BytesIO(r.content)).convert("RGB")
        im.thumbnail((THUMB, THUMB))
        im.save(p, "JPEG", quality=80, optimize=True)
        return c["id"], True
    except Exception:
        return c["id"], False


def upload(cards, no_images):
    url, key = load_env()
    H = {"apikey": key} if key.startswith("sb_") else {"Authorization": f"Bearer {key}", "apikey": key}
    done = json.loads(DONE.read_text()) if DONE.exists() else {}
    if not no_images:
        r = requests.post(f"{url}/storage/v1/bucket", headers=H, json={"id": BUCKET, "name": BUCKET, "public": True}, timeout=30)
        if r.status_code >= 400 and "exist" not in r.text.lower():
            sys.exit(f"Could not create the storage bucket: {r.status_code} {r.text[:200]}")
        todo = [c for c in cards if (IMGS / f"{c['id']}.jpg").exists() and done.get(c["id"]) != (IMGS / f"{c['id']}.jpg").stat().st_mtime_ns]

        def up(c):
            p = IMGS / f"{c['id']}.jpg"
            for _ in range(3):
                try:
                    r = requests.post(f"{url}/storage/v1/object/{BUCKET}/{PREFIX}/{c['id']}.jpg", data=p.read_bytes(), timeout=60,
                                      headers={**H, "Content-Type": "image/jpeg", "x-upsert": "true", "cache-control": "max-age=31536000"})
                    if r.status_code < 300:
                        return c["id"], p.stat().st_mtime_ns
                except requests.RequestException:
                    pass
            return c["id"], None
        if todo:
            print(f"Uploading {len(todo)} picture(s)...")
            with ThreadPoolExecutor(6) as ex:
                for cid, mt in ex.map(up, todo):
                    if mt:
                        done[cid] = mt
            DONE.write_text(json.dumps(done))
    rows = []
    for c in cards:
        rows.append({"id": c["id"], "game": "onepiece", "name": c["name"], "set_id": c["set_id"], "set_label": c["set_label"], "number": c["number"],
                     "number_text": c["number_text"], "type": c["type"], "rarity": c["rarity"], "orientation": "portrait",
                     "max_copies": max_copies(c["type"]), "energy": c["energy"], "power": c["power"], "supertype": "",
                     "domains": c["domains"], "tags": c["tags"], "alt_art": c["alt_art"], "overnumbered": False, "signature": False,
                     "clean_name": re.sub(r"[^a-z0-9]+", " ", c["name"].lower()).strip(), "extra": c["extra"],
                     "image_path": f"{PREFIX}/{c['id']}.jpg" if c["id"] in done else None})
    for i in range(0, len(rows), 200):
        r = requests.post(f"{url}/rest/v1/cards?on_conflict=id", json=rows[i:i + 200], timeout=60,
                          headers={**H, "Content-Type": "application/json", "Prefer": "resolution=merge-duplicates,return=minimal"})
        if r.status_code >= 300:
            sys.exit(f"Could not save cards: {r.status_code} {r.text[:300]}\nDid you run the latest supabase/schema.sql first?")
    print(f"One Piece catalogue published: {len(rows)} cards ({sum(1 for r in rows if r['image_path'])} with a picture). Reload the website.")


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--only"); ap.add_argument("--no-images", action="store_true"); ap.add_argument("--list", action="store_true")
    ap.add_argument("--offline", action="store_true", help="skip scraping, re-use data/onepiece/cards.json")
    a = ap.parse_args(argv)
    OPDIR.mkdir(parents=True, exist_ok=True); IMGS.mkdir(exist_ok=True)
    if a.list:
        p = get(LIST)
        for s in (series_options(p.text) if p else []):
            print(s["code"] or "?", "-", s["label"])
        return
    if a.offline and CACHE.exists():
        cards = json.loads(CACHE.read_text())
    else:
        print("Reading the official card list...")
        cards = scrape(a.only)
        if not cards:
            sys.exit("No cards found. The raw pages are in " + str(RAW) + " — send me one of them so I can adapt the parser.")
        old = {c["id"]: c for c in (json.loads(CACHE.read_text()) if CACHE.exists() and a.only else [])}
        old.update({c["id"]: c for c in cards}); cards = list(old.values())
        CACHE.write_text(json.dumps(cards))
    print(f"{len(cards)} cards (DON!! ignored)")
    if not a.no_images:
        todo = [c for c in cards if not (IMGS / f"{c['id']}.jpg").exists()]
        if todo:
            print(f"Downloading {len(todo)} picture(s) (this can take a while; you can stop and re-run)...")
            with ThreadPoolExecutor(4) as ex:
                bad = sum(1 for _, ok in ex.map(fetch_image, todo) if not ok)
            print(f"  done, {bad} failed" if bad else "  done")
    upload(cards, a.no_images)


if __name__ == "__main__":
    main()