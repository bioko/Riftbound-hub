"""Runs scanner/app/publish.py against a tiny fake Supabase HTTP server and checks the requests it makes."""
import json, os, subprocess, sys, threading, tempfile, shutil
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

log = {"bucket": [], "objects": {}, "rows": [], "auth": set(), "headers": [], "online": []}

class H(BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def do_GET(self):      # the ids already online (every card except two), for --new
        out = json.dumps([{"id": i} for i in log["online"]]).encode()
        self.send_response(200); self.end_headers(); self.wfile.write(out)
    def do_POST(self):
        body = self.rfile.read(int(self.headers.get("Content-Length", 0)))
        log["auth"].add(self.headers.get("Authorization"))
        if self.path == "/storage/v1/bucket":
            log["bucket"].append(json.loads(body)); code = 200 if len(log["bucket"]) == 1 else 400
            out = b'{"name":"cards"}' if code == 200 else b'{"message":"The resource already exists"}'
        elif self.path.startswith("/storage/v1/object/cards/"):
            log["objects"][self.path.split("/object/cards/")[1]] = len(body); log["headers"].append(dict(self.headers)); code, out = 200, b"{}"
        elif self.path.startswith("/rest/v1/cards"):
            log["rows"] += json.loads(body); log["headers"].append(dict(self.headers)); code, out = 201, b""
        else:
            code, out = 404, b"{}"
        self.send_response(code); self.end_headers(); self.wfile.write(out)

srv = HTTPServer(("127.0.0.1", 0), H); threading.Thread(target=srv.serve_forever, daemon=True).start()
port = srv.server_address[1]
root = Path(__file__).resolve().parent.parent / "scanner"
data = Path(sys.argv[1])    # a demo data folder made by `python -m app.demo`
env = {**os.environ, "RIFT_DATA_DIR": str(data), "SUPABASE_URL": f"http://127.0.0.1:{port}", "SUPABASE_SERVICE_KEY": "secret-key"}
tmp = Path(tempfile.mkdtemp()); shutil.copytree(data, tmp / "d")
env["RIFT_DATA_DIR"] = str(tmp / "d")
def run(*args):
    p = subprocess.run([sys.executable, "-m", "app.publish", *args], cwd=root, env=env, capture_output=True, text=True)
    print(p.stdout.strip()); assert p.returncode == 0, p.stdout + p.stderr
run()
n = len(log["rows"]); fails = 0
def ok(c, m):
    global fails
    print(("ok  : " if c else "FAIL: ") + m); fails += (not c)
ok(n == 54, f"54 cards upserted ({n})")
ok(len(log["objects"]) == 54 and "riftbound/DEMO-001.jpg" in log["objects"], "54 pictures uploaded under riftbound/<id>.jpg")
ok(max(log["objects"].values()) < 60000, "pictures are small thumbnails (<60 KB)")
ok(log["auth"] == {"Bearer secret-key"}, "service key sent as Bearer token")
r = next(x for x in log["rows"] if x["id"] == "DEMO-L01")
ok(isinstance(r["domains"], list) and r["image_path"] == "riftbound/DEMO-L01.jpg" and r["max_copies"] == 1 and r["alt_art"] is False, "row shape: arrays, booleans, image_path, legend max 1")
ok(any(h.get("x-upsert") == "true" for h in log["headers"]) and any("merge-duplicates" in h.get("Prefer", "") for h in log["headers"]), "upsert headers set")
log["objects"].clear(); log["rows"].clear()
run()
ok(len(log["objects"]) == 0 and len(log["rows"]) == 54, "second run uploads no pictures again, refreshes rows")
log["rows"].clear(); run("--no-images")
ok(len(log["rows"]) == 54 and all(x["image_path"] for x in log["rows"]), "--no-images keeps previously published pictures referenced")
ids = [x["id"] for x in log["rows"]]; log["online"] = ids[2:]; log["rows"].clear(); log["objects"].clear(); run("--new")
ok(sorted(x["id"] for x in log["rows"]) == sorted(ids[:2]), "--new sends only the cards that are not online")
log["online"] = ids; log["rows"].clear(); run("--new")
ok(not log["rows"], "--new with nothing new sends nothing")
log["rows"].clear(); run("--only", "DEMO-001,DEMO-L01")
ok(sorted(x["id"] for x in log["rows"]) == ["DEMO-001", "DEMO-L01"], "--only sends just these cards")
sys.path.insert(0, str(root)); os.environ["RIFT_DATA_DIR"] = str(tmp / "d")
from app.sync import legend_name
for name, tags, want in [("Rogue Assassin (Metal)", ["Akali"], "Akali, Rogue Assassin (Metal)"), ("Yordle, Kennen - Heart of the Tempest", ["Yordle", "Kennen"], "Kennen, Heart of the Tempest"),
                         ("Jinx - Loose Cannon", ["Jinx"], "Jinx - Loose Cannon"), ("Ziggs, Hexplosives Expert", ["yordle", "ziggs"], "Ziggs, Hexplosives Expert"), ("Rek'sai - Void Burrower", ["Rek'Sai"], "Rek'sai - Void Burrower")]:
    ok(legend_name(name, tags) == want, f"legend name: {want}")
sys.exit(1 if fails else 0)
