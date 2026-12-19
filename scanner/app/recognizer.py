"""Card detection (webcam frame -> flat card image) and recognition (flat card -> card id).

Recognition is language independent: it matches the *artwork* (identical on French and English
cards) using a cheap colour-thumbnail pre-filter followed by ORB feature matching + RANSAC.
All images are normalised to a portrait 400x560 "canonical" form; landscape cards
(battlefields) are rotated 90 degrees clockwise to get there.
"""
import os
import pickle

import cv2
import numpy as np

from .config import INDEX_PATH

CW, CH = 400, 560
MIN_INLIERS = int(os.getenv("RIFT_MIN_INLIERS", "14"))  # lower = more permissive
TOPK = int(os.getenv("RIFT_TOPK", "30"))


# ---------- helpers shared by indexing and querying ----------
def to_canonical(img):
    h, w = img.shape[:2]
    if w > h:
        img = cv2.rotate(img, cv2.ROTATE_90_CLOCKWISE)
    return cv2.resize(img, (CW, CH), interpolation=cv2.INTER_AREA)


def thumb_vec(img):
    s = cv2.resize(img, (12, 16), interpolation=cv2.INTER_AREA).astype(np.float32).ravel()
    s -= s.mean()
    return s / (s.std() + 1e-6)


def orb_features(img):
    g = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    g = cv2.createCLAHE(2.0, (8, 8)).apply(g)
    orb = cv2.ORB_create(nfeatures=700, fastThreshold=8)
    kps, desc = orb.detectAndCompute(g, None)
    if desc is None or len(kps) == 0:
        return np.zeros((0, 2), np.float32), np.zeros((0, 32), np.uint8)
    return np.float32([k.pt for k in kps]), desc


def count_inliers(qpts, qdesc, rpts, rdesc):
    if len(rdesc) < 8 or len(qdesc) < 8:
        return 0
    bf = cv2.BFMatcher(cv2.NORM_HAMMING)
    pairs = bf.knnMatch(rdesc, qdesc, k=2)
    good = [p[0] for p in pairs if len(p) == 2 and p[0].distance < 0.75 * p[1].distance]
    if len(good) < 8:
        return 0
    src = rpts[[g.queryIdx for g in good]].reshape(-1, 1, 2)
    dst = qpts[[g.trainIdx for g in good]].reshape(-1, 1, 2)
    H, mask = cv2.findHomography(src, dst, cv2.RANSAC, 6.0)
    return int(mask.sum()) if mask is not None else 0


# ---------- index ----------
def build_index(card_ids_and_paths, log=print):
    ids, thumbs, pts, descs = [], [], [], []
    n = len(card_ids_and_paths)
    for i, (cid, path) in enumerate(card_ids_and_paths, 1):
        img = cv2.imread(str(path))
        if img is None:
            continue
        c = to_canonical(img)
        p, d = orb_features(c)
        ids.append(cid)
        thumbs.append(thumb_vec(c))
        pts.append(p)
        descs.append(d)
        if i % 50 == 0 or i == n:
            log(f"  indexed {i}/{n}")
    with open(INDEX_PATH, "wb") as f:
        pickle.dump({"ids": ids, "thumbs": np.array(thumbs, np.float32), "pts": pts, "descs": descs}, f)
    return len(ids)


class Recognizer:
    def __init__(self):
        self.index = None
        self._mtime = None

    def load_if_needed(self):
        if not INDEX_PATH.exists():
            self.index = None
            return False
        m = INDEX_PATH.stat().st_mtime
        if m != self._mtime:
            with open(INDEX_PATH, "rb") as f:
                self.index = pickle.load(f)
            self._mtime = m
        return True

    def identify(self, candidates, allowed=None, topk=None):
        """candidates: list of canonical images (e.g. upright and upside-down).
        allowed: optional set of card ids to restrict the search to (the set filter).
        Returns ([(id, inliers)], best_candidate_image)."""
        idx = self.index
        if not idx or len(idx["ids"]) == 0:
            return [], None
        mask = None
        if allowed is not None:
            mask = np.array([cid in allowed for cid in idx["ids"]])
            if not mask.any():
                return [], None
        best, best_img, best_score = {}, candidates[0], -1
        for img in candidates:
            tv = thumb_vec(img)
            d = ((idx["thumbs"] - tv) ** 2).sum(1)
            if mask is not None:
                d = np.where(mask, d, np.inf)
            top = [i for i in np.argsort(d)[:topk or TOPK] if np.isfinite(d[i])]
            qpts, qdesc = orb_features(img)
            if len(qdesc) < 8:
                continue
            for i in top:
                n = count_inliers(qpts, qdesc, idx["pts"][i], idx["descs"][i])
                cid = idx["ids"][i]
                if n > best.get(cid, 0):
                    best[cid] = n
                if n > best_score:
                    best_score, best_img = n, img
        return sorted(best.items(), key=lambda x: -x[1])[:5], best_img


# ---------- card detection in a webcam frame ----------
def _warp(frame, quad):
    c = quad.mean(axis=0)
    ang = np.arctan2(quad[:, 1] - c[1], quad[:, 0] - c[0])
    p = quad[np.argsort(ang)].astype(np.float32)  # clockwise order, no mirroring
    w = int((np.linalg.norm(p[1] - p[0]) + np.linalg.norm(p[2] - p[3])) / 2)
    h = int((np.linalg.norm(p[3] - p[0]) + np.linalg.norm(p[2] - p[1])) / 2)
    w, h = max(w, 80), max(h, 80)
    dst = np.float32([[0, 0], [w, 0], [w, h], [0, h]])
    M = cv2.getPerspectiveTransform(p, dst)
    out = cv2.warpPerspective(frame, M, (w, h))
    if w > h:
        out = cv2.rotate(out, cv2.ROTATE_90_CLOCKWISE)
    return cv2.resize(out, (CW, CH), interpolation=cv2.INTER_AREA)


def detect_card(frame):
    """Find card-shaped quadrilaterals. Returns (candidates, preview, n_cards).

    The biggest one is the card to identify; n_cards > 1 means another distinct card of
    comparable size is also in view (the caller should refuse to auto-accept).
    """
    h, w = frame.shape[:2]
    scale = 900.0 / max(h, w) if max(h, w) > 900 else 1.0
    small = cv2.resize(frame, None, fx=scale, fy=scale, interpolation=cv2.INTER_AREA) if scale < 1 else frame
    gray = cv2.GaussianBlur(cv2.cvtColor(small, cv2.COLOR_BGR2GRAY), (5, 5), 0)
    edges = cv2.Canny(gray, 30, 100)
    k = np.ones((3, 3), np.uint8)
    edges = cv2.morphologyEx(cv2.dilate(edges, k, iterations=1), cv2.MORPH_CLOSE, k, iterations=2)
    cnts, _ = cv2.findContours(edges, cv2.RETR_LIST, cv2.CHAIN_APPROX_SIMPLE)
    frame_area = small.shape[0] * small.shape[1]
    valid = []
    for cnt in sorted(cnts, key=cv2.contourArea, reverse=True)[:12]:
        area = cv2.contourArea(cnt)
        if area < 0.06 * frame_area or area > 0.92 * frame_area:
            continue
        hull = cv2.convexHull(cnt)
        approx = cv2.approxPolyDP(hull, 0.02 * cv2.arcLength(hull, True), True)
        quad = approx.reshape(4, 2) if len(approx) == 4 else cv2.boxPoints(cv2.minAreaRect(hull))
        quad = quad.astype(np.float32)
        sides = [np.linalg.norm(quad[i] - quad[(i + 1) % 4]) for i in range(4)]
        long_s, short_s = max(sides), min(sides)
        if short_s < 10 or not (0.55 <= short_s / long_s <= 0.85):
            continue
        valid.append((area, quad))
    if not valid:
        return None, None, 0
    a0, q0 = valid[0]
    c0 = q0.mean(axis=0)
    n_cards = 1
    for a, q in valid[1:]:
        # a second, clearly separate card of similar size (nested outlines of the same card don't count)
        if a >= 0.5 * a0 and np.linalg.norm(q.mean(axis=0) - c0) > 0.6 * np.sqrt(a0):
            n_cards += 1
    warped = _warp(frame, q0 / scale)
    return [warped, cv2.rotate(warped, cv2.ROTATE_180)], warped, n_cards
