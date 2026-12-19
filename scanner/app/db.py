"""Local card catalogue (SQLite): what the scanner recognises and what ./run.sh publish uploads.
Your collection and decks live online in Supabase — this file no longer stores them."""
import json
import sqlite3

from .config import DB_PATH

SCHEMA = """
CREATE TABLE IF NOT EXISTS cards(
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  set_id TEXT NOT NULL,
  set_label TEXT,
  number INTEGER,
  number_text TEXT,
  type TEXT,
  rarity TEXT,
  orientation TEXT,
  max_copies INTEGER NOT NULL DEFAULT 6,
  max_override INTEGER,
  image_url TEXT,
  has_image INTEGER NOT NULL DEFAULT 0,
  raw TEXT,
  energy INTEGER, might INTEGER, power INTEGER,
  supertype TEXT, domains TEXT, tags TEXT,
  alt_art INTEGER DEFAULT 0, overnumbered INTEGER DEFAULT 0, signature INTEGER DEFAULT 0,
  clean_name TEXT
);
"""

NEW_COLS = {"energy": "INTEGER", "might": "INTEGER", "power": "INTEGER", "supertype": "TEXT", "domains": "TEXT",
            "tags": "TEXT", "alt_art": "INTEGER DEFAULT 0", "overnumbered": "INTEGER DEFAULT 0",
            "signature": "INTEGER DEFAULT 0", "clean_name": "TEXT"}


def connect():
    conn = sqlite3.connect(DB_PATH, timeout=10)
    conn.row_factory = sqlite3.Row
    return conn


def init():
    with connect() as c:
        c.executescript(SCHEMA)
        have = {r["name"] for r in c.execute("PRAGMA table_info(cards)")}
        for col, typ in NEW_COLS.items():  # upgrade databases created by older versions
            if col not in have:
                c.execute(f"ALTER TABLE cards ADD COLUMN {col} {typ}")


def _j(v):
    try:
        return json.loads(v) if v else []
    except Exception:
        return []


def kind_of(type_, supertype):
    t, st = (type_ or "").lower(), (supertype or "").lower()
    if "token" in st:
        return "token"
    for k in ("legend", "battlefield", "rune", "unit", "spell", "gear"):
        if k in t:
            return k
    return "other"


def catalog(conn):
    """Every card as a plain dict (JSON columns decoded)."""
    out = []
    for r in conn.execute("SELECT * FROM cards"):
        d = dict(r)
        d["domains"], d["tags"] = _j(d.get("domains")), _j(d.get("tags"))
        d["kind"] = kind_of(d["type"], d["supertype"])
        d["is_champion"] = d["kind"] == "unit" and "champion" in ((d["supertype"] or "") + " " + (d["type"] or "")).lower()
        out.append(d)
    return out
