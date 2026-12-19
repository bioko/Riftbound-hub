# Riftbound hub

A card-collection website for Riftbound, with accounts for you and your friends.

| Part | What it is | Where it runs |
|---|---|---|
| `web/` | The website: login, collection, deck editor, share link. Plain HTML/JS, no build step. | **Netlify** (static hosting) |
| `supabase/` | The database: tables, security rules, scan logic. | **Supabase** (free plan is enough) |
| `scanner/` | The webcam scanner (Python + OpenCV). Recognises the card and saves it **straight into your online collection**. | **Your own computer** |

Every user has their own private collection and decks. Nobody can change anybody else's data — the rules are enforced by the database itself (Row Level Security), not just by the pages. A user can optionally switch on a **read-only share link**.

```
 your webcam ─► scanner (your PC) ──"it's card X"──► the scanner page ──► Supabase ◄── website (Netlify) ◄── you / friends
                 recognition only                      (signed in as you)   data, logins
```

---

## Setup, step by step

### 1. Supabase (the database) — about 5 minutes
1. Create a free account at <https://supabase.com> and click **New project** (pick a region near you, save the database password somewhere).
2. Open **SQL Editor → New query**, paste the whole content of `supabase/schema.sql`, press **Run**. It says "Success". (You can run it again later without harm.)
3. **Authentication → Sign In / Providers → Email**: for a small group of friends, switch **off** "Confirm email". (Otherwise every new account needs a confirmation mail, and the free built-in mail service only sends a few per hour.)
4. **Project Settings → API** (or **API Keys**): keep this page open, you need three things:
   - **Project URL** (`https://xxxx.supabase.co`)
   - the **anon / publishable** key — public, goes in the website
   - the **service_role / secret** key — **private**, only for the scanner folder on your PC

### 2. Tell the website about your project
Open `web/js/config.js` and paste the Project URL and the anon/publishable key. That is the only file to edit for the website. (The anon key is *meant* to be public; the security comes from step 1.)

### 3. Put the cards in the database (from your PC)
This needs Python 3.10+ on your computer.
1. In `scanner/`, copy `.env.example` to `.env` and paste the Project URL and the **secret** key.
2. **Already used the old local version?** Copy its `data/` folder into `scanner/` (so the card pictures are not downloaded again). If not, nothing to copy.
3. Run, in `scanner/`:
   ```bash
   ./run.sh sync      # downloads the card list + pictures from Riftcodex, builds the recognition index (a few minutes the first time)
   ./run.sh publish   # uploads the catalogue and small pictures to Supabase
   ```
   Run both again whenever a new set comes out. Pictures you add yourself (e.g. the alt-art runes) go in `scanner/data/riftbound/images/` — `<set>-r01a.jpg`, `lgc-r06a.jpg`… (see `scanner/app/custom.py`) — and the next `./run.sh publish` creates the cards.

### 4. Put the website online (Netlify)
1. Create a GitHub repository and push this whole folder (the `.gitignore` keeps your secret key and data out).
2. <https://app.netlify.com> → **Add new site → Import an existing project** → pick the repo. `netlify.toml` already says "publish the `web` folder, no build command". Deploy.
   *(No GitHub? You can also drag the `web` folder onto Netlify's "Deploy manually" box.)*
3. Open the site URL Netlify gives you. Put the same URL in Supabase: **Authentication → URL Configuration → Site URL** (used by confirmation / password mails).
4. Optional: put the URL in `web/js/config.js` as `SITE_URL` — the scanner page then shows links back to the website.

### 5. Create your account and import your old collection
1. Open the website, **Create an account**.
2. **Had the old local version?** In `scanner/` run `./run.sh export-old` (makes `old_collection.json`), then on the website: **👤 your name → Import from the old local version**.
3. **Account page → Share my collection** gives you the read-only link for friends.

### 6. Scan cards
```bash
cd scanner && ./run.sh        # then open http://127.0.0.1:8000
```
Sign in with the same account the first time (the scanner remembers you afterwards). It works exactly as before — 5-second auto-confirm, foil box, set filter, undo — but each confirmed card now updates your **online** collection, so you can check it from your phone at the card shop.

Friends can scan on their own computer too: clone the repo, then in `scanner/` run `./run.sh sync` and `./run.sh` (no `.env` needed — `publish` is only for you, the owner), and sign in with their own account on the scanner page.

---

## How the pieces fit
* **Catalogue** (`cards` table + `cards` storage bucket): the same for everybody, read-only for users. Only `./run.sh publish` (secret key) writes it.
* **Collection**: changed only through database functions (`confirm_scan`, `adjust_card`, `undo_last`, `set_max`, `import_collection`). Direct writes are refused, so nobody can type "999 copies" through the browser console, and the 6-copy / foil-swap rules live in one place.
* **Decks**: one row per deck, the card list is a JSON document. The deck rules (40 cards, 12 runes, 3 battlefields, 3 copies, domains, signature cards, sideboard of 10) run in `web/js/rules.js`.
* **Share link**: a random token stored on your profile. Anyone holding it can call `shared_view` and read your collection and decks; switching it off or making a new link kills the old one.
* **Scanner server** (`scanner/app/main.py`) never sees your account — it only says *which card* is in the picture. The page does the saving.

## Good to know
* **Free-plan limits (Supabase):** a project with no activity for a week is *paused* (one click to resume in the dashboard); 500 MB database and 1 GB file storage are far more than this needs; file traffic is limited to about 5 GB/month — the site uses small ~30 KB pictures and long browser caching to stay far below that.
* **API key names:** Supabase recently renamed its keys. "anon" = "publishable key", "service_role" = "secret key". Either generation works here.
* **Card art** belongs to Riot Games. Keep this as a personal / friends tool.
* **Backups:** Supabase dashboard → Database → Backups, or `Table Editor → export CSV` for `collection` and `decks`.
* **Adding another game** (One Piece): add an entry in `web/js/hub.js`, a `web/<game>/` folder, and its own tables (copy the pattern in `schema.sql`).

## Tests
```bash
cd tests && npm install && npm test     # database rules (PGlite), JS-vs-Python deck rules, page flows with a fake Supabase
python tests/publish_test.py <demo-data-folder>   # checks the upload tool against a fake server (needs `./run.sh demo` once)
```
The tests use a fake Supabase and an in-memory Postgres, so they check the logic but not your real project — after step 5, do a quick real run-through: sign up, add a card, reload, open the share link in a private window.
# Riftbound-hub
