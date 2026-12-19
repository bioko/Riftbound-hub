import os
import re
import shutil
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA_ROOT = Path(os.getenv("RIFT_DATA_DIR", ROOT / "data"))   # holds one sub-folder per game
GAME = "riftbound"
DATA_DIR = DATA_ROOT / GAME                                    # this game's data
IMG_DIR = DATA_DIR / "images"
DB_PATH = DATA_DIR / "collection.db"
INDEX_PATH = DATA_DIR / "index.pkl"
DATA_DIR.mkdir(parents=True, exist_ok=True)

# Older versions kept everything directly in data/. Move it into data/riftbound/ once (nothing is deleted or rewritten).
if (DATA_ROOT / "collection.db").exists() and not DB_PATH.exists():
    for _name in ("collection.db", "index.pkl", "raw_sample.json", "images"):
        _src = DATA_ROOT / _name
        if _src.exists() and not (DATA_DIR / _name).exists():
            shutil.move(str(_src), str(DATA_DIR / _name))
    print(f"[riftbound] moved your existing data into {DATA_DIR}")
IMG_DIR.mkdir(parents=True, exist_ok=True)

# Default copies kept per card, and for card types that are limited to fewer.
DEFAULT_MAX = 3
LIMITS = {"legend": 1, "battlefield": 1, "rune": 6}   # copies kept per card type; every other card: DEFAULT_MAX


def max_copies_for(type_, orientation=""):
    """Playset size of a Riftbound card: 1 legend / battlefield, 6 runes, 3 of everything else."""
    t = (type_ or "").lower()
    for k, v in LIMITS.items():
        if k in t:
            return v
    return LIMITS["battlefield"] if (orientation or "").lower() == "landscape" else DEFAULT_MAX  # battlefields are the landscape cards


def image_path(card_id: str) -> Path:
    return IMG_DIR / (re.sub(r"[^A-Za-z0-9_.-]", "_", card_id) + ".jpg")