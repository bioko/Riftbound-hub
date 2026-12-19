const $ = s => document.querySelector(s);
const shareLink = (t, game = "riftbound") => new URL(game + "/collection.html?share=" + t, location.href).href;
function drawShare(token) {
  $("#shareOn").checked = !!token; $("#shareBox").classList.toggle("hidden", !token);
  $("#shareUrl").value = token ? shareLink(token) : "";
  $("#shareUrlOp").value = token ? shareLink(token, "onepiece") : "";
}
RB.ready.then(async () => {
  const p = await RB.profile();
  $("#uname").value = p.username; $("#email").textContent = RB.user.email; drawShare(p.share_token);
  $("#saveName").onclick = async () => { try { await RB.setUsername($("#uname").value || "player"); $("#saveName").textContent = "Saved ✓"; setTimeout(() => $("#saveName").textContent = "Save", 1500); } catch (e) { alert(e.message); } };
  $("#shareOn").onchange = async e => { try { drawShare(await RB.setSharing(e.target.checked)); } catch (err) { alert(err.message); e.target.checked = !e.target.checked; } };
  $("#newShare").onclick = async () => { if (confirm("The old links will stop working. Continue?")) drawShare(await RB.setSharing(true, true)); };
  for (const [btn, inp] of [["#copyShare", "#shareUrl"], ["#copyShareOp", "#shareUrlOp"]])
    $(btn).onclick = async () => { try { await navigator.clipboard.writeText($(inp).value); $(btn).textContent = "Copied ✓"; setTimeout(() => $(btn).textContent = "Copy", 1500); } catch (e) { $(inp).select(); } };
  $("#importOld").onclick = async () => {
    const f = $("#oldFile").files[0], msg = t => $("#importMsg").textContent = t;
    if (!f) return msg("Choose old_collection.json first.");
    try {
      const data = JSON.parse(await f.text()), col = data.collection || {};
      msg("Importing…");
      const r = await RB.importCollection(col);
      for (const [id, v] of Object.entries(data.max_overrides || {})) if (!(r.skipped || []).includes(id)) await RB.setMax(id, v);
      const nd = await RB.importDecks(data.decks || []);
      msg(`Done: ${r.imported} cards, ${nd} deck(s) imported.` + (r.skipped.length ? ` ${r.skipped.length} card id(s) are not in the catalogue yet (run ./run.sh publish) and were skipped: ${r.skipped.slice(0, 8).join(", ")}${r.skipped.length > 8 ? "…" : ""}` : ""));
    } catch (e) { msg("Import failed: " + e.message); }
  };
}).catch(e => alert(e.message));