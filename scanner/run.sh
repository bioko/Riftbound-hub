#!/usr/bin/env bash
# Usage:  ./run.sh                -> start the scanner  (open http://127.0.0.1:8000)
#         ./run.sh sync           -> download card data + pictures from Riftcodex and build the recognition index
#         ./run.sh import         -> add pictures you dropped in data/riftbound/images/ (also automatic at start)
#         ./run.sh publish        -> upload the card catalogue + pictures to Supabase (website reads them)
#         ./run.sh onepiece       -> scrape the One Piece card list + pictures and upload them (options: --only OP01, --no-images, --list)
#         ./run.sh rifthunt       -> add cards Riftcodex lacks (Radiance...) from the RiftHunt API (--sets RAD,VEN  --promos  --list)
#         ./run.sh export-old     -> export the collection/decks of the old local version to old_collection.json
#         ./run.sh doctor [name]  -> check what the card data contains (default name: kennen);  ./run.sh doctor sets  -> sets the API lists vs your local cards
#         ./run.sh demo           -> start with fake demo cards (no internet) to test recognition
set -e
cd "$(dirname "$0")"
MODE="$1"
if [ "$MODE" = "demo" ]; then export RIFT_DATA_DIR="$PWD/data_demo"; fi
[ -d .venv ] || python -m venv .venv
. .venv/bin/activate
pip install -q -r requirements.txt
case "$MODE" in
  sync) shift; python -m app.sync "$@"; exit 0 ;;
  import) python -m app.sync --reindex; exit 0 ;;
  publish) shift; python -m app.publish "$@"; exit 0 ;;
  onepiece) shift; python -m app.onepiece "$@"; exit 0 ;;
  rifthunt) shift; python -m app.rifthunt "$@"; exit 0 ;;
  export-old) python -m app.export_old; exit 0 ;;
  doctor) shift; python -m app.doctor "$@"; exit 0 ;;
esac
if [ "$MODE" = "demo" ] && [ ! -f data_demo/riftbound/collection.db ]; then python -m app.demo; fi
echo ">>> Open http://127.0.0.1:8000"
exec uvicorn app.main:app --host 127.0.0.1 --port 8000