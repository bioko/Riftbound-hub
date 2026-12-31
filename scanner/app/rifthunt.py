"""Add cards that Riftcodex does not have yet (e.g. Radiance) from the RiftHunt API.      ./run.sh rifthunt

    ./run.sh rifthunt                 add the missing cards of RAD
    ./run.sh rifthunt --sets RAD,VEN  choose the sets (only cards you don't already have are added, so nothing is duplicated)
    ./run.sh rifthunt --promos        add the missing promo cards and runes of every set (add --dry-run to only see the list)
    ./run.sh rifthunt --list          show the sets RiftHunt knows
    ./run.sh rifthunt --no-images     card data only
Afterwards run  ./run.sh publish --new  to put them on the website.   Your collection counts are never touched.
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
from .sync import download_image, printed_number, reindex, upsert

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


def add(conn, new, images=True):
    upsert(conn, new)
    if images:
        print(f"Downloading {len(new)} picture(s)...")
        with ThreadPoolExecutor(6) as ex:
            ok = sum(ex.map(download_image, new))
        print(f"{ok}/{len(new)} pictures downloaded")
    custom.import_images(conn)
    reindex(conn)
    print("Done. Now run  ./run.sh publish --new  to put the new cards on the website.")


# ---------- promos ----------
PROMO_SETS = {"OPP": "Riftbound Organized Play Promotional Cards", "PR": "Riftbound Promotional Cards", "JDG": "Riftbound Judge Promotional Cards",
              "SGN": "Secret Garden (Promo)", "KDA": "K/DA Couture Collection (Promo)", "GRFT": "Gift of the Rift (Promo)",
              "T1A": "T1 Worlds Champion Player Bundle (Promo)"}   # "Promo" in the label: sorted last, never the default printing in decks
RUNE_SETS = ("SFD", "UNL", "VEN", "RAD")                        # sets with their own runes (r01, r01a, r01b...): Riftcodex lacks some
SUFFIX = re.compile(r"\s*\(([^()]*)\)\s*$")
bare_name = lambda s: SUFFIX.sub("", s or "").strip()


def promo_cards(have, fetched):
    """Missing promos as card rows.  have = {id: card} of the local list, fetched = every RiftHunt printing.
    Name, type, domains... are copied from the normal printing we already have, so decks see the promo as the same card."""
    rid = lambda r: str(r.get("riftbound_id") or "").lower()
    base = {}
    for starter in (False, True):                               # oracle id -> our normal printing ("(Starter)" ones only if there is no other)
        for r in fetched:
            c = have.get(rid(r)) or have.get(f"{r['set']}-{r.get('collector_number')}".lower())      # cards added from RiftHunt have short ids (rad-110)
            if c and "promo" not in str(c["set_label"]).lower() and (starter or not SUFFIX.search(c["name"])):
                base.setdefault(r["oracle_id"], c)
    todo = [r for r in fetched if rid(r) and not is_token(r) and (
        r["set"].upper() in PROMO_SETS or (r["set"].upper() in RUNE_SETS and r.get("type") == "Rune"))]
    twins = {}
    for r in todo:
        twins.setdefault(rid(r), []).append(r)
    out = []
    for i, group in twins.items():
        for r in group:
            m = SUFFIX.search(r["name"]); suffix = m[1] if m else ""
            cid, mine = i, have.get(i)
            if len(group) > 1:                                  # same number, several versions (Metal, Champion, Top 8): one id each
                m2 = SUFFIX.search(mine["name"]) if mine else None
                if mine and (m2[1] if m2 else "") == suffix:
                    continue
                cid = i + "-" + (re.sub(r"[^a-z0-9]+", "", suffix.lower()) or "promo")
            if cid in have:
                continue
            c = normalise(r, PROMO_SETS.get(r["set"].upper()))
            b = base.get(r["oracle_id"])
            c["id"] = cid
            if b:
                for k in ("type", "supertype", "orientation", "max_copies", "energy", "might", "power"):
                    c[k] = b[k]
                c["domains"], c["tags"] = json.dumps(b["domains"]), json.dumps(b["tags"])
                c["name"] = bare_name(b["name"]) + (f" ({suffix})" if suffix else "")
                c["set_label"] = PROMO_SETS.get(c["set_id"]) or next((x["set_label"] for x in have.values() if x["set_id"] == c["set_id"]), c["set_id"])
            c["number_text"] = re.sub(r"^0+(?=\d)", "", printed_number(i, c["number_text"]))
            c["signature"] = int("*" in i)
            if c["type"].lower() == "rune":
                c["alt_art"] = int(c["number_text"][-1:].isalpha())
                if c["number_text"].endswith("a"):
                    c["rarity"] = "Rune"                        # like the alternate art runes we already have
                c["name"] = bare_name(c["name"])
            c["clean_name"] = re.sub(r"[^a-z0-9]+", " ", c["name"].lower()).strip()
            c["_base"] = b["id"] if b else None
            out.append(c)
    return out


# Promos no card API has yet: id -> (id of the normal printing, picture).  If RiftHunt adds them later they keep the same id: no duplicate.
EXTRA = {
    "t1a-001-005": ("ven-084-166", "https://cdn.exburst.dev/cards/riftbound/T1A-001-005-3fd941c3fcce9f43.jpg"),   # Ambessa, The Wolf (Doran)
    "t1a-002-005": ("sfd-176-221", "https://cdn.exburst.dev/cards/riftbound/T1A-002-005-6bdb3d859c470a46.jpg"),   # Xin Zhao, Vigilant (Oner)
    "t1a-003-005": ("unl-171-219", "https://cdn.exburst.dev/cards/riftbound/T1A-003-005-f3c8134cf19bf4ad.jpg"),   # Galio, Indefatigable (Faker)
    "t1a-004-005": ("ogn-193-298", "https://cdn.exburst.dev/cards/riftbound/T1A-004-005-8cc4ecaf08f16f49.jpg"),   # Miss Fortune, Buccaneer (Gumayusi)
    "t1a-005-005": ("rad-138", "https://cdn.exburst.dev/cards/riftbound/T1A-005-005-778c406e1ee74377.jpg"),       # Seraphine, Not Alone (Keria)
}


def extra_cards(have):
    """The missing EXTRA cards: a copy of the normal printing (name, text, cost...) with its own set, number and picture."""
    out = []
    for cid, (base, url) in EXTRA.items():
        b = have.get(base)
        if cid in have or not b:
            continue
        code, num = cid.split("-")[0].upper(), int(cid.split("-")[1])
        out.append({**b, "id": cid, "set_id": code, "set_label": PROMO_SETS[code], "number": num, "number_text": str(num),
                    "rarity": "Showcase", "image_url": url, "alt_art": 1, "overnumbered": 0, "signature": 0,
                    "domains": json.dumps(b["domains"]), "tags": json.dumps(b["tags"]), "_base": base})
    return out


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--sets", default="RAD"); ap.add_argument("--list", action="store_true"); ap.add_argument("--no-images", action="store_true")
    ap.add_argument("--promos", action="store_true"); ap.add_argument("--dry-run", action="store_true")
    a = ap.parse_args(argv)
    names = set_names()
    if a.list:
        for k, v in names.items():
            print(f"  {k:<6} {v}")
        return
    db.init()
    if a.promos:
        with ThreadPoolExecutor(3) as ex:
            fetched = [r for cards in ex.map(fetch_set, names) for r in cards]
        with db.connect() as conn:
            have = {c["id"].lower(): c for c in db.catalog(conn)}
            new = promo_cards(have, fetched)
            new += extra_cards({**have, **{c["id"]: c for c in new}})
            print(f"{len(fetched)} printings at RiftHunt, {len(new)} missing promo(s) / rune(s)")
            for c in new:
                print(f"  {c['id']:<26} {c['name']}  [{c['set_id']} #{c['number_text']}, {c['rarity']}]" + ("" if c["_base"] else "  ! no normal printing found"))
            if new and not a.dry_run:
                add(conn, new, not a.no_images)
        return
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
        add(conn, new, not a.no_images)


if __name__ == "__main__":
    main()