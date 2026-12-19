const $ = s => document.querySelector(s);
const params = new URLSearchParams(location.search);
const SECS = Math.max(2, Number(params.get("t")) || 5);   // auto-confirm delay, e.g. /?t=7
const hintEl = $("#setHint");
let loopGen = 0;
const S = { stream: null, running: false, card: null, mode: "", manual: false, iv: null, deadline: 0,
            candId: null, streak: 0, absent: 0, blockedId: null, n: 0 };
const STREAK_NEEDED = 4, ABSENT_REARM = 4, POLL_MS = 250;
let actx = null;

function tone(freqs, dur, vol, type = "sine") {
  try {
    actx = actx || new (window.AudioContext || window.webkitAudioContext)();
    const t = actx.currentTime;
    freqs.forEach((f, i) => {
      const o = actx.createOscillator(), g = actx.createGain(), s = t + i * dur * 0.9;
      o.type = type; o.frequency.value = f; o.connect(g); g.connect(actx.destination);
      g.gain.setValueAtTime(0.0001, s); g.gain.exponentialRampToValueAtTime(vol, s + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, s + dur * 1.6); o.start(s); o.stop(s + dur * 1.7);
    });
  } catch (e) {}
}
const SOUNDS = { green: () => tone([880, 1318], 0.16, 0.3), amber: () => tone([440, 440], 0.09, 0.18, "triangle"),
                 red: () => tone([200, 150], 0.16, 0.25, "sawtooth") };

function setStatus(msg, cls = "") { const s = $("#status"); s.textContent = msg; s.className = cls; }

async function listCams() {
  const sel = $("#camSel"), cur = sel.value;
  const devs = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === "videoinput");
  sel.innerHTML = devs.map((d, i) => `<option value="${d.deviceId}">${d.label || "Camera " + (i + 1)}</option>`).join("");
  if (cur) sel.value = cur;
}

async function startCam() {
  try {
    await RB.ready;
    if (S.stream) S.stream.getTracks().forEach(t => t.stop());
    const id = $("#camSel").value;
    S.stream = await navigator.mediaDevices.getUserMedia({
      video: { width: { ideal: 1280 }, height: { ideal: 720 }, ...(id ? { deviceId: { exact: id } } : {}) }, audio: false });
    $("#video").srcObject = S.stream;
    await listCams();
    tone([1], 0.01, 0.0001); // unlock audio
    setStatus("Camera on. Show one card at a time.");
    $("#stopBtn").disabled = false;
    if (!S.running) { S.running = true; loop(++loopGen); }
  } catch (e) { setStatus("Camera error: " + e.message, "err"); }
}

function stopCam() {
  S.running = false; loopGen++;                       // ends the scan loop
  if (S.stream) S.stream.getTracks().forEach(t => t.stop());   // releases the webcam (light goes off)
  S.stream = null; $("#video").srcObject = null;
  S.candId = null; S.streak = 0; S.absent = 0;
  $("#stopBtn").disabled = true; $("#preview").removeAttribute("src");
  setStatus("Camera off.");
}

function grab() {
  const v = $("#video"), w = Math.min(v.videoWidth, 1280), h = Math.round(w * v.videoHeight / v.videoWidth);
  if (!w) return Promise.resolve(null);
  const c = document.createElement("canvas"); c.width = w; c.height = h;
  c.getContext("2d").drawImage(v, 0, 0, w, h);
  return new Promise(r => c.toBlob(r, "image/jpeg", 0.85));
}

async function scan(blob) {
  const fd = new FormData(); fd.append("file", blob, "frame.jpg"); fd.append("set_hint", hintEl.value.trim());
  const r = await fetch("/api/scan", { method: "POST", body: fd });
  if (!r.ok) throw new Error("scan failed (" + r.status + ")");
  const res = await r.json();
  // the local server only says WHICH card it is; the card details + your counts come from your online collection
  if (res.card_id) { res.card = await RB.card(res.card_id, { fresh: true }); res.alternatives = await RB.cardsByIds(res.alternative_ids || []); }
  if (res.outside_id) res.outside = await RB.card(res.outside_id);
  if (res.card_id && !res.card) { res.card = null; res.error = "That card is not in the online catalogue yet — run ./run.sh publish."; }
  return res;
}

async function loop(gen) {
  if (!S.running || gen !== loopGen) return;
  try {
    if (!S.card) { const b = await grab(); if (b) { const res = await scan(b); if (S.running && gen === loopGen) handle(res); } }
  } catch (e) { setStatus("Error: " + e.message, "err"); }
  setTimeout(() => loop(gen), POLL_MS);
}

function handle(res) {
  if (res.error) { setStatus(res.error, "err"); return; }
  if (res.preview) $("#preview").src = res.preview;
  if (res.multiple) {            // several cards in view: never accept
    S.candId = null; S.streak = 0;
    setStatus("Several cards in view — show one card at a time", "err");
    return;
  }
  if (res.outside) {             // matches a card outside the set filter: don't guess
    S.candId = null; S.streak = 0; S.absent = 0;
    setStatus(`Looks like ${res.outside.name} (${res.outside.set_id}) — outside your set filter. Change the filter or clear it.`, "err");
    return;
  }
  if (!res.detected || !res.card) {
    S.absent++; S.candId = null; S.streak = 0;
    if (S.absent >= ABSENT_REARM) S.blockedId = null;   // card left the view: ready for the next one
    const f = hintEl.value.trim();
    setStatus(res.detected ? (f ? `Card seen but not found in “${f}” — wrong set filter?` : "Card seen but not recognised (hold it flatter / better light)…") : "No card in view");
    return;
  }
  S.absent = 0;
  const c = res.card;
  setStatus(`${c.name} · ${c.set_id} ${c.number_text} · match ${res.score}`, "ok");
  if (c.id === S.blockedId) return;
  if (S.candId === c.id) S.streak++; else { S.candId = c.id; S.streak = 1; }
  if (S.streak >= STREAK_NEEDED) openPopup(c, res.alternatives || [], res.ambiguous);
}

// ---------- popup ----------
// green = below the limit (auto-logs) · amber = at the limit, a foil could still swap in · red = nothing can change
const modeOf = c => c.state === "need" ? "green" : c.normal > 0 ? "amber" : "red";

function openPopup(card, alts, ambiguous) {
  clearInterval(S.iv);
  S.card = card; S.streak = 0; S.mode = modeOf(card); S.manual = !!ambiguous;
  $("#pFoil").checked = false;
  $("#pImg").src = card.image || ""; $("#pImg").style.display = card.image ? "" : "none";
  $("#pTitle").textContent = card.name;
  $("#pSub").textContent = `${card.set_label || card.set_id} · #${card.number_text}${card.type ? " · " + card.type : ""}`;
  $("#pWarn").textContent = ambiguous ? "⚠ Several versions look alike — pick the right one below, then confirm. No auto-log for this one." : "";
  $("#pAlts").innerHTML = alts.length ? "Wrong card? " + alts.map((a, i) =>
    `<button data-i="${i}">${a.name} (${a.set_id} ${a.number_text})</button>`).join("") : "";
  $("#pAlts").querySelectorAll("button").forEach(b => b.onclick = () =>
    openPopup(alts[b.dataset.i], [card, ...alts.filter((_, j) => j != b.dataset.i)], false));
  $("#popup").classList.remove("hidden");
  renderPopup();
  SOUNDS[S.mode]();
  if (S.manual) { $("#pBar").style.width = "0%"; $("#pCount").textContent = "Waiting for you (Enter to confirm, Esc to skip)"; }
  else { S.deadline = Date.now() + SECS * 1000; S.iv = setInterval(tickTimer, 50); tickTimer(); }
}

function tickTimer() {
  const left = S.deadline - Date.now();
  $("#pBar").style.width = Math.max(0, 100 * left / (SECS * 1000)) + "%";
  const s = Math.max(0, Math.ceil(left / 1000));
  const foil = $("#pFoil").checked;
  $("#pCount").textContent = S.mode === "red" ? `Next card in ${s}s`
    : S.mode === "amber" ? `${foil ? "Swapping in foil" : "Moving on"} in ${s}s — tick Foil if it is one`
    : `Logging ${foil ? "as foil " : ""}in ${s}s — Esc to cancel`;
  if (left <= 0) confirmPopup();
}

function renderPopup() {
  const c = S.card, foil = $("#pFoil").checked;
  $("#pcard").className = "pcard" + (S.mode === "amber" ? " full" : S.mode === "red" ? " red" : "");
  $(".foilbox").style.display = S.mode === "red" ? "none" : "";
  $("#pSkip").style.display = S.mode === "red" ? "none" : "";
  let msg;
  if (S.mode === "green") msg = `✅ New copy — you have ${c.total}/${c.max}. Keep it on the side.`;
  else if (S.mode === "amber") msg = !foil ? `⚠️ You already have ${c.total}/${c.max}. Is this one a foil?`
    : `✨ Foil replaces a non-foil spot (non-foil ${c.normal} → ${c.normal - 1}, foil ${c.foil} → ${c.foil + 1}). Take one non-foil out of your binder.`;
  else msg = `⛔ Already complete: ${c.foil}/${c.max} are foils. Nothing to do.`;
  $("#pMsg").textContent = msg;
  $("#pOk").textContent = S.mode === "red" ? "Next card (Enter)" : "Confirm now (Enter)";
}

function closePopup() {
  clearInterval(S.iv);
  S.blockedId = S.card && S.card.id; S.card = null; S.candId = null; S.streak = 0; S.absent = 0;
  $("#popup").classList.add("hidden");
}

function logLine(text, change) {
  const li = document.createElement("li"); li.textContent = text;
  if (change) li.dataset.change = "1"; else li.className = "dim";
  $("#log").prepend(li);
}

async function confirmPopup() {
  if (!S.card) return;
  clearInterval(S.iv);
  const c = S.card, foil = $("#pFoil").checked;
  if (S.mode === "red") { logLine(`— ${c.name} (already ${c.max} foils)`, false); return closePopup(); }
  try {
    const d = await RB.confirm(c.id, foil);
    if (d.action === "nothing") logLine(`— ${c.name} (at limit, not foil)`, false);
    else {
      S.n++; $("#count").textContent = S.n;
      logLine(`${d.action === "swapped" ? "✨ swap" : d.action === "added_foil" ? "✨ +foil" : "+1"} ${c.name} → ${d.card.normal} normal / ${d.card.foil} foil`, true);
    }
  } catch (e) { setStatus("Could not save: " + e.message, "err"); }
  closePopup();
}

$("#pOk").onclick = confirmPopup;
$("#pSkip").onclick = closePopup;
$("#pFoil").onchange = () => { renderPopup(); if (!S.manual) tickTimer(); };
document.addEventListener("keydown", e => {
  if ($("#popup").classList.contains("hidden") || !S.card) return;
  if (e.key === "Enter") { e.preventDefault(); confirmPopup(); }
  else if (e.key === "Escape") closePopup();
  else if ((e.key === "f" || e.key === "F") && S.mode !== "red") { $("#pFoil").checked = !$("#pFoil").checked; renderPopup(); if (!S.manual) tickTimer(); }
});

// ---------- set filter ----------
const hintTokens = () => hintEl.value.split(",").map(t => t.trim()).filter(Boolean);
function syncChips() {
  const on = hintTokens().map(t => t.toLowerCase());
  document.querySelectorAll("#setChips .chip").forEach(c => c.classList.toggle("on", on.includes(c.dataset.id.toLowerCase())));
}
function hintChanged() {
  try { localStorage.setItem("setHint", hintEl.value); } catch (e) {}
  S.candId = null; S.streak = 0; S.blockedId = null; syncChips();
}
hintEl.value = (() => { try { return localStorage.getItem("setHint") || ""; } catch (e) { return ""; } })();
hintEl.oninput = hintChanged;
$("#clearHint").onclick = () => { hintEl.value = ""; hintChanged(); };
RB.ready.then(() => RB.catalog()).then(cat => {
  const seen = new Map(); cat.forEach(c => seen.has(c.set_id) || seen.set(c.set_id, { set_id: c.set_id, label: c.set_label }));
  const sets = [...seen.values()].sort((a, b) => RULES.cmpKeys(RULES.setSortKey(a.set_id, a.set_label), RULES.setSortKey(b.set_id, b.set_label)));
  $("#setList").innerHTML = sets.map(s => `<option value="${s.set_id}">${s.label}</option>`).join("");
  $("#setChips").innerHTML = sets.map(s => `<button class="chip" data-id="${s.set_id}" title="${s.label}">${s.set_id}</button>`).join("");
  document.querySelectorAll("#setChips .chip").forEach(b => b.onclick = () => {
    const t = hintTokens(), i = t.findIndex(x => x.toLowerCase() === b.dataset.id.toLowerCase());
    if (i >= 0) t.splice(i, 1); else t.push(b.dataset.id);
    hintEl.value = t.join(", "); hintChanged();
  });
  syncChips();
});

$("#startBtn").onclick = startCam;
$("#stopBtn").onclick = stopCam;
$("#undoBtn").onclick = async () => {
  let d; try { d = await RB.undo(); } catch (e) { return setStatus("Undo failed: " + e.message, "err"); }
  setStatus(d.card ? `Undid last change on ${d.card.name}` : "Nothing to undo");
  const li = $("#log").querySelector("li[data-change]");
  if (li && d.card) { li.remove(); S.n = Math.max(0, S.n - 1); $("#count").textContent = S.n; }
};
$("#testFile").onchange = async e => {
  const f = e.target.files[0]; if (!f) return;
  const res = await scan(f);
  if (res.error) return setStatus(res.error, "err");
  if (res.preview) $("#preview").src = res.preview;
  if (res.multiple) setStatus("Several cards in view — show one card at a time", "err");
  else if (res.outside) setStatus(`Looks like ${res.outside.name} (${res.outside.set_id}) — outside your set filter.`, "err");
  else if (res.card) openPopup(res.card, res.alternatives || [], res.ambiguous);
  else setStatus(res.detected ? "Card seen but not recognised" : "No card found in that image");
  e.target.value = "";
};
if (navigator.mediaDevices) listCams().catch(() => {});
fetch("/api/status").then(r => r.json()).then(st => { if (!st.index) setStatus("No recognition index yet — run ./run.sh sync first.", "err"); }).catch(() => setStatus("The local scanner server is not answering.", "err"));
