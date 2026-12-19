"""Import your own card images (e.g. alt-art / promo runes missing from Riftcodex).

Drop JPG (or PNG) files named  <set>-r<NN><letter>.png  (e.g. sfd-r03b.jpg, unl-r01a.png, lgc-r06a.jpg)
into  data/riftbound/images/  and start the app (or run ./run.sh import).
Each file that has no card yet becomes a Rune card; the image is resized and stored like the
downloaded ones.  Files named after an existing card id (e.g. opp-007b-298.png) just supply
the image if that card has none.  Cards created here survive ./run.sh sync (sync never deletes).
"""
import io
import json
import re

from PIL import Image

from .config import IMG_DIR, image_path, max_copies_for

RUNE_RE = re.compile(r"^([a-z]{2,4})-r(\d{2})([a-z])$")
COLOURS = {1: "Fury", 2: "Calm", 3: "Mind", 4: "Body", 5: "Chaos", 6: "Order"}


def _save_thumb(src, dst):
    im = Image.open(src).convert("RGB")
    im.thumbnail((560, 560))
    im.save(dst, "JPEG", quality=88)


def import_images(conn, verbose=True):
    """Returns the number of images newly stored (the recognition index must be rebuilt if > 0)."""
    known = {r["id"] for r in conn.execute("SELECT id FROM cards")}
    labels = {r["set_id"]: r["set_label"] for r in conn.execute(
        "SELECT set_id, set_label FROM cards WHERE set_label NOT LIKE '%romo%' GROUP BY set_id")}
    new_imgs = created = 0
    files = sorted(p for p in IMG_DIR.iterdir() if p.suffix.lower() in (".png", ".webp", ".jpeg", ".jpg"))
    for p in files:
        cid = p.stem.lower()
        m = RUNE_RE.match(cid)
        if cid not in known and m:
            set_id, num, var = m.group(1).upper(), int(m.group(2)), m.group(3)
            colour = COLOURS.get(num)
            if not colour:
                print(f"[import] skipped {p.name}: no colour for R{num:02d}")
                continue
            conn.execute(
                """INSERT INTO cards(id,name,set_id,set_label,number,number_text,type,rarity,orientation,
                                     max_copies,raw,supertype,domains,tags,alt_art,overnumbered,signature)
                   VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,1,0,0)""",
                (cid, f"{colour} Rune", set_id, labels.get(set_id, set_id), num, f"R{num:02d}{var}", "Rune",
                 "Promo" if var == "b" else "Rune", "portrait", max_copies_for("Rune"),
                 json.dumps({"custom": True, "file": p.name}), "Basic", json.dumps([colour]), "[]"),
            )
            known.add(cid)
            created += 1
        if cid in known:
            dst = image_path(cid)
            if p != dst and not dst.exists():
                try:
                    _save_thumb(p, dst)
                    new_imgs += 1
                except Exception as e:
                    print(f"[import] could not read {p.name}: {e}")
    conn.commit()
    if verbose and (created or new_imgs):
        print(f"[import] {created} new rune cards, {new_imgs} images added")
    return new_imgs + created