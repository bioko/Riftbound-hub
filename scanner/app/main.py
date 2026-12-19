"""Local scanner: recognises the card in front of the webcam and tells the page WHICH card it is.
The page (static/) then talks to Supabase to read and change your online collection — this server never sees your account."""
import base64
import os
from contextlib import asynccontextmanager
from pathlib import Path

import cv2
import numpy as np
from fastapi import FastAPI, File, Form, HTTPException, Request, UploadFile
from fastapi.staticfiles import StaticFiles

from . import db, recognizer
from .config import DB_PATH, ROOT

STATIC = Path(__file__).parent / "static"
def _find_web():
    """The website folder (shared scripts, styles, config.js). Normally it sits next to scanner/ in the repo."""
    for p in (os.getenv("RIFT_WEB_DIR"), ROOT.parent / "web", ROOT / "web"):
        if p and (Path(p) / "js" / "api.js").exists():
            return Path(p)
    return None


WEB = _find_web()
recog = recognizer.Recognizer()


@asynccontextmanager
async def lifespan(app):
    db.init()
    with db.connect() as conn:  # pick up custom images dropped in data/riftbound/images/
        from . import custom
        if custom.import_images(conn):
            from . import sync
            sync.reindex(conn)
    recog.load_if_needed()
    yield


app = FastAPI(lifespan=lifespan)


def _preview_uri(img):
    small = cv2.resize(img, (200, 280), interpolation=cv2.INTER_AREA)
    ok, buf = cv2.imencode(".jpg", small, [cv2.IMWRITE_JPEG_QUALITY, 70])
    return "data:image/jpeg;base64," + base64.b64encode(buf).decode()


def _allowed_ids(hint):
    """'OGN, promo' -> ids of every card whose set id equals a token or whose set name contains it."""
    tokens = [t.strip().lower() for t in hint.split(",") if t.strip()]
    if not tokens:
        return None
    with db.connect() as conn:
        rows = conn.execute("SELECT id, set_id, set_label FROM cards").fetchall()
    allowed = set()
    for r in rows:
        sid, label = r["set_id"].lower(), (r["set_label"] or "").lower()
        if any(t == sid or t == label or (len(t) >= 3 and t in label) for t in tokens):
            allowed.add(r["id"])
    return allowed


@app.get("/api/status")
def status():
    return {"index": recog.load_if_needed(), "cards": len(recog.index["ids"]) if recog.index else 0, "web": str(WEB) if WEB else None}


@app.post("/api/scan")
def scan(file: UploadFile = File(...), set_hint: str = Form("")):
    if not recog.load_if_needed():
        return {"error": "No recognition index yet. Run ./run.sh sync (or ./run.sh demo)."}
    allowed = _allowed_ids(set_hint)
    if allowed is not None and not allowed:
        return {"error": f"No set matches '{set_hint}'. Use a set code (e.g. OGN) or part of its name, or clear the filter."}
    data = np.frombuffer(file.file.read(), np.uint8)
    frame = cv2.imdecode(data, cv2.IMREAD_COLOR)
    if frame is None:
        raise HTTPException(400, "Bad image")
    candidates, preview, n_cards = recognizer.detect_card(frame)
    if candidates is None:
        return {"detected": False}
    out = {"detected": True, "preview": _preview_uri(preview), "card_id": None, "alternative_ids": []}
    if n_cards > 1:  # never auto-accept when several cards are in view
        out["multiple"] = True
        return out
    ranked, best_img = recog.identify(candidates, allowed)
    top_score = ranked[0][1] if ranked else 0
    if allowed is not None and best_img is not None:
        # Safety net: does the card match clearly better OUTSIDE the set filter? Then the filter is wrong
        # for this card, and the in-filter best is probably just a look-alike. Refuse instead of mis-logging.
        outside = set(recog.index["ids"]) - allowed
        if outside:
            other, _ = recog.identify([best_img], outside, topk=12)
            if other and other[0][1] >= max(recognizer.MIN_INLIERS, 1.3 * top_score):
                out["outside_id"] = other[0][0]
                return out
    if not ranked or top_score < recognizer.MIN_INLIERS:
        out["score"] = top_score
        return out
    out["card_id"] = ranked[0][0]
    out["score"] = ranked[0][1]
    out["alternative_ids"] = [cid for cid, s in ranked[1:4] if s >= recognizer.MIN_INLIERS * 0.6]
    out["ambiguous"] = len(ranked) > 1 and ranked[1][1] >= 0.85 * ranked[0][1]
    return out


@app.middleware("http")
async def no_cache(request: Request, call_next):
    resp = await call_next(request)
    resp.headers["Cache-Control"] = "no-cache"
    return resp


if WEB:
    print(f"[scanner] using the website files in {WEB}")
    app.mount("/web", StaticFiles(directory=str(WEB)), name="web")
else:
    print("\n[scanner] !!! The 'web' folder was not found. The scanner page needs it for its styles and scripts.\n"
          f"[scanner] !!! Put the repo's 'web' folder next to the scanner folder ({ROOT.parent / 'web'}) or inside it ({ROOT / 'web'}).\n")

    @app.get("/web/{rest:path}", include_in_schema=False)
    def no_web(rest: str):
        raise HTTPException(404, "web folder not found next to scanner/")
app.mount("/", StaticFiles(directory=str(STATIC), html=True), name="static")