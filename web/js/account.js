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
  $("#saveName").onclick = async () => { try { await RB.setUsername($("#uname").value || "Joueur"); $("#saveName").textContent = "Enregistré ✓"; setTimeout(() => $("#saveName").textContent = "Enregistrer", 1500); } catch (e) { alert(RB.errText(e)); } };
  $("#shareOn").onchange = async e => { try { drawShare(await RB.setSharing(e.target.checked)); } catch (err) { alert(RB.errText(err)); e.target.checked = !e.target.checked; } };
  $("#newShare").onclick = async () => { if (confirm("Les anciens liens ne marcheront plus. Continuer ?")) drawShare(await RB.setSharing(true, true)); };
  for (const [btn, inp] of [["#copyShare", "#shareUrl"], ["#copyShareOp", "#shareUrlOp"]])
    $(btn).onclick = async () => { try { await navigator.clipboard.writeText($(inp).value); $(btn).textContent = "Copié ✓"; setTimeout(() => $(btn).textContent = "Copier", 1500); } catch (e) { $(inp).select(); } };
}).catch(e => alert(RB.errText(e)));