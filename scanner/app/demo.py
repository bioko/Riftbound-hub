"""Generate fake cards + fake "webcam frames" so you can test the whole pipeline offline.

    ./run.sh demo
"""
import json

import cv2
import numpy as np

from . import db, recognizer
from .config import DATA_DIR, image_path

CW, CH = 400, 560


def make_art(rng, w=340, h=310):
    c1, c2 = rng.integers(20, 235, 3), rng.integers(20, 235, 3)
    t = np.linspace(0, 1, h)[:, None, None]
    img = (c1 * (1 - t) + c2 * t) * np.ones((h, w, 3))
    img = img.astype(np.uint8)
    for _ in range(70):
        col = tuple(int(x) for x in rng.integers(0, 255, 3))
        x, y = int(rng.integers(0, w)), int(rng.integers(0, h))
        k = rng.integers(0, 3)
        if k == 0:
            cv2.circle(img, (x, y), int(rng.integers(5, 45)), col, -1 if rng.random() < .6 else 2)
        elif k == 1:
            cv2.rectangle(img, (x, y), (x + int(rng.integers(10, 80)), y + int(rng.integers(10, 80))), col, -1 if rng.random() < .6 else 2)
        else:
            cv2.line(img, (x, y), (int(rng.integers(0, w)), int(rng.integers(0, h))), col, int(rng.integers(1, 6)))
    img = np.clip(img.astype(np.int16) + rng.normal(0, 10, img.shape), 0, 255).astype(np.uint8)
    return cv2.GaussianBlur(img, (3, 3), 0)


def render_card(art, title, lines, frame_col, landscape=False):
    card = np.full((CH, CW, 3), frame_col, np.uint8)
    cv2.rectangle(card, (10, 10), (CW - 10, CH - 10), (20, 20, 20), 3)
    cv2.rectangle(card, (25, 22), (CW - 25, 62), (235, 235, 235), -1)
    cv2.putText(card, title, (32, 52), cv2.FONT_HERSHEY_SIMPLEX, 0.8, (10, 10, 10), 2)
    card[75:75 + art.shape[0], 30:30 + art.shape[1]] = art
    cv2.rectangle(card, (25, 400), (CW - 25, CH - 30), (240, 235, 220), -1)
    for i, ln in enumerate(lines):
        cv2.putText(card, ln, (35, 430 + i * 30), cv2.FONT_HERSHEY_SIMPLEX, 0.55, (30, 30, 30), 1)
    return cv2.rotate(card, cv2.ROTATE_90_COUNTERCLOCKWISE) if landscape else card


def _background(rng):
    bg = np.full((720, 1280, 3), (45, 60, 75), np.uint8)
    return np.clip(bg.astype(np.int16) + rng.normal(0, 8, bg.shape), 0, 255).astype(np.uint8)


def _place(rng, bg, card_img, center, size, angle):
    h, w = card_img.shape[:2]
    scale = size / max(h, w)
    cw, ch = w * scale, h * scale
    a = np.deg2rad(angle)
    R = np.array([[np.cos(a), -np.sin(a)], [np.sin(a), np.cos(a)]])
    corners = np.array([[-cw / 2, -ch / 2], [cw / 2, -ch / 2], [cw / 2, ch / 2], [-cw / 2, ch / 2]])
    dst = (corners @ R.T + center + rng.normal(0, 4, (4, 2))).astype(np.float32)
    src = np.float32([[0, 0], [w, 0], [w, h], [0, h]])
    M = cv2.getPerspectiveTransform(src, dst)
    warped = cv2.warpPerspective(card_img, M, (1280, 720))
    mask = cv2.warpPerspective(np.full((h, w), 255, np.uint8), M, (1280, 720))
    return np.where(mask[..., None] > 0, warped, bg)


def _finish(rng, out):
    out = cv2.convertScaleAbs(out, alpha=0.85, beta=10)
    out = cv2.GaussianBlur(out, (3, 3), 0)
    return np.clip(out.astype(np.int16) + rng.normal(0, 4, out.shape), 0, 255).astype(np.uint8)


def webcam_frame(rng, card_img, angle, flip=False):
    out = _place(rng, _background(rng), card_img, [640, 360], 440.0, angle + (180 if flip else 0))
    return _finish(rng, out)


def two_card_frame(rng, a, b):
    out = _place(rng, _background(rng), a, [330, 360], 400.0, 5)
    out = _place(rng, out, b, [950, 360], 400.0, -8)
    return _finish(rng, out)


DOM = [["Fury"], ["Order"], ["Fury"], ["Order"], ["Mind"], ["Colorless"]]


def build_specs():
    sp = []

    def add(set_id, label, cid, name, num, kind, land=False, domains=None, energy=None, supertype="", tags=None, sig=False):
        sp.append(dict(set=set_id, label=label, id=cid, name=name, num=num, type=kind, land=land, domains=domains or [],
                       energy=energy, supertype=supertype, tags=tags or [], sig=sig))

    for i in range(1, 37):
        add("DEMO", "Demo Set", f"DEMO-{i:03d}", f"Demo Card {i}", i, ["Unit", "Spell", "Gear"][(i - 1) % 3],
            domains=DOM[i % 6], energy=i % 7)
    for s_ in sp:  # a couple of special cards
        if s_["id"] in ("DEMO-007", "DEMO-013"):
            s_.update(supertype="Champion", domains=["Fury"], tags=["Kennen"])
        if s_["id"] == "DEMO-014":
            s_.update(domains=["Fury"], tags=["Kennen"], sig=True)
    add("DEMO", "Demo Set", "DEMO-L01", "Demo Legend", 37, "Legend", domains=["Fury", "Order"], tags=["Kennen"])
    add("DEMO", "Demo Set", "DEMO-B01", "Demo Battlefield", 38, "Battlefield", land=True)
    for i in range(1, 9):
        add("DPR", "Demo Promos", f"DPR-{i:03d}", f"Promo Card {i}", i, "Spell", domains=["Fury"], energy=2)
    add("DEMO", "Demo Set", "DEMO-L02", "Demo Legend Two", 39, "Legend", domains=["Mind", "Body"], tags=["Other"])
    for n in (2, 3, 4):
        add("DEMO", "Demo Set", f"DEMO-B0{n}", f"Demo Battlefield {n}", 37 + n, "Battlefield", land=True)
    for j, d in enumerate(["Fury", "Order", "Mind", "Body"]):
        add("DEMO", "Demo Set", f"DEMO-R{j + 1}", f"{d} Rune", 50 + j, "Rune", domains=[d])
    return sp


def main():
    rng = np.random.default_rng(42)
    db.init()
    frames_dir = DATA_DIR / "test_frames"
    frames_dir.mkdir(exist_ok=True)
    french = {}
    with db.connect() as conn:
        for sp in build_specs():
            cid, name, land = sp["id"], sp["name"], sp["land"]
            art = make_art(rng)
            col = tuple(int(x) for x in rng.integers(60, 200, 3))
            en = render_card(art, name, [f"Effect text {sp['num']}", "English rules text", "More words here"], col, land)
            fr = render_card(art, name.replace("Card", "Carte"), ["Texte de l'effet", "Regles en francais", "Encore des mots"], col, land)
            cv2.imwrite(str(image_path(cid)), en, [cv2.IMWRITE_JPEG_QUALITY, 90])
            french[cid] = fr
            mx = 2 if sp["type"] in ("Legend", "Battlefield") else 6
            conn.execute(
                "INSERT OR REPLACE INTO cards(id,name,set_id,set_label,number,number_text,type,rarity,orientation,"
                "max_copies,has_image,raw,energy,supertype,domains,tags,signature,clean_name) "
                "VALUES(?,?,?,?,?,?,?,?,?,?,1,?,?,?,?,?,?,?)",
                (cid, name, sp["set"], sp["label"], sp["num"], str(sp["num"]), sp["type"], "Common",
                 "landscape" if land else "portrait", mx, json.dumps({}), sp["energy"], sp["supertype"],
                 json.dumps(sp["domains"]), json.dumps(sp["tags"]), int(sp["sig"]), name.lower()),
            )
        conn.commit()
        rows = conn.execute("SELECT id FROM cards").fetchall()
    recognizer.build_index([(r["id"], image_path(r["id"])) for r in rows])

    for cid, angle, flip in [("DEMO-001", 8, False), ("DEMO-002", -15, False), ("DEMO-003", 20, True), ("DEMO-004", 5, False),
                             ("DEMO-007", 0, False), ("DPR-004", -25, False), ("DEMO-L01", 12, False), ("DEMO-B01", 10, False)]:
        cv2.imwrite(str(frames_dir / f"frame_{cid}.jpg"), webcam_frame(rng, french[cid], angle, flip))
    cv2.imwrite(str(frames_dir / "frame_TWO-CARDS.jpg"), two_card_frame(rng, french["DEMO-007"], french["DEMO-008"]))
    print(f"Demo data ready in {DATA_DIR}")


if __name__ == "__main__":
    main()
