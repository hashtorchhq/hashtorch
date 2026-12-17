// Hashtorch ladder page: rows from /api/state, read live from the chain.
(() => {
  const $ = (s) => document.querySelector(s);
  const short = (a, n = 6) => a ? a.slice(0, n) + "…" + a.slice(-4) : "";
  const hexBits = (h) => (BigInt(h).toString(2).length);
  const when = (t) => t ? new Date(t * 1000).toISOString().slice(0, 16).replace("T", " ") + " UTC" : "–";
  async function load() {
    let s; try { s = await (await fetch("/api/state")).json(); } catch { setTimeout(load, 3000); return; }
    if (s.error) { $("#net").textContent = "The chain did not answer. Retrying."; setTimeout(load, 4000); return; }
    const link = (kind, v, label) => s.explorer ? `<a href="${s.explorer}/${kind}/${v}" target="_blank" rel="noopener">${label}</a>` : label;
    $("#net").textContent = s.network === "mainnet" ? "Live on Robinhood Chain mainnet" : "Local demo chain";
    const broken = s.rungs.filter((r) => r.broken), open = s.rungs.filter((r) => !r.broken);
    $("#sLevel").textContent = s.threatLevel; $("#sBroken").textContent = broken.length; $("#sOpen").textContent = open.length;
    $("#sBounty").textContent = open.reduce((a, r) => a + r.bounty, 0).toLocaleString("en-US");
    $("#rows").innerHTML = s.rungs.map((r) => `<tr>
      <td><b>${r.n}-bit</b></td>
      <td>${r.broken ? '<span class="tag br">broken</span>' : r.n > 120 ? '<span class="tag gold">holding</span>' : '<span class="tag">holding</span>'}</td>
      <td class="mono" title="${r.p}">${hexBits(r.p)}-bit · ${short(r.p, 8)}</td>
      <td class="mono" title="${r.N}">${short(r.N, 8)}</td>
      <td class="mono">${r.solver ? link("address", r.solver, short(r.solver)) : "–"}</td>
      <td>${r.brokenAt ? (r.tx ? link("tx", r.tx, when(r.brokenAt)) : when(r.brokenAt)) : "–"}</td>
      <td class="mono" title="${r.key || ""}">${r.key ? short(r.key, 10) : "–"}</td>
      <td>${r.bounty ? r.bounty.toLocaleString("en-US") + " USDG" : r.paid ? "paid" : "–"}</td></tr>`).join("");
    $("#seedList").innerHTML = [["Source", `Bitcoin block #${s.source.height.toLocaleString("en-US")}`], ["Block hash", `<span class="mono">${short(s.source.hash, 14)}</span>`], ["Seed (bytes32)", `<span class="mono">${short(s.seed, 14)}</span>`], ["Checked against", s.source.checked.join(", ")]]
      .map(([k, v]) => `<div><span>${k}</span><b>${v}</b></div>`).join("");
    $("#addrList").innerHTML = [["KanariLadder", s.addresses.ladder], ["qTSLA (128-bit fuse)", s.addresses.qTSLA], ["qTSLAd (48-bit demo fuse)", s.addresses.qTSLAd]]
      .map(([k, a]) => `<div><span>${k}</span><b class="mono">${a ? link("address", a, short(a)) : "–"}</b></div>`).join("");
    $("#ftStatus").textContent = `● ${broken.length} of ${s.rungs.length} rungs broken · block ${s.block.number.toLocaleString("en-US")}`;
  }
  load(); setInterval(() => { if (!document.hidden) load(); }, 20000);
})();
