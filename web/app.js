// Hashtorch landing: every number on the page comes from /api/state (the ladder and the fuses, read from the chain).
(() => {
  const $ = (s) => document.querySelector(s);
  const short = (a) => a ? a.slice(0, 6) + "…" + a.slice(-4) : "";
  const pct = (n) => Math.max(0, Math.min(100, (n - 40) / (256 - 40) * 100));
  const ago = (t) => { const s = Math.floor(Date.now() / 1000 - t); return s < 3600 ? Math.max(1, Math.round(s / 60)) + " min ago" : s < 86400 ? Math.round(s / 3600) + " h ago" : Math.round(s / 86400) + " d ago"; };

  const TEAMS = {
    holders: [
      ["ray-left", "Fuse your stock tokens", "Wrap TSLA into qTSLA and register one hash. It trades like TSLA until the 128-bit rung breaks; then only your secret moves it.", "/fuse", "Open the fuse"],
      ["wave-right", "No new keys to manage", "No post-quantum wallet, no signature scheme to learn. The secret is 32 bytes you keep offline.", "/fuse", "How the secret works"],
      ["prism-center", "Watch the alarm", "Every rung, who broke it and when, read live from Robinhood Chain.", "/ladder", "See the ladder"],
    ],
    lenders: [
      ["prism-center", "One view to read", "threatLevel() returns the largest rung ever broken. Lower LTVs or pause markets in the same transaction that sees it rise.", "/ladder#verify", "Contract interface"],
      ["wave-right", "Can't be wound back", "No admin can set, raise or lower the level. Only a proof of a discrete log moves it, and it only goes up.", "/ladder", "See what moved it"],
      ["ray-left", "Calibrated by design", "Rungs from 40 to 256 bits. Small ones fall to laptops; anything past the public classical records is news.", "/ladder", "The full ladder"],
    ],
    solvers: [
      ["wave-right", "Break a rung, get paid", "Find k with k·G = Q. Commit, wait 5 blocks, reveal. The bounty pays out after a 30-block window.", "/ladder", "Open rungs"],
      ["prism-center", "Front-running doesn't work", "A key copied from the mempool loses to any earlier commit of the same key.", "/ladder#verify", "Read the rules"],
      ["ray-left", "Rebuild every curve", "p, b, G and Q come from keccak256 of a Bitcoin block hash. Run the generator and get the same numbers.", "/ladder#verify", "Verify it yourself"],
    ],
  };
  function team(k) {
    $("#teamGrid").innerHTML = TEAMS[k].map(([img, t, d, href, cta], i) => `<div class="team-col"><div class="feature-card${i === 1 ? " dark" : ""}"><div><div class="thumb-box"><img src="img/${img}.jpg" alt="" /></div><h3 class="card-title">${t}</h3><p class="card-desc">${d}</p></div><a href="${href}" class="card-link">${cta} →</a></div></div>`).join("");
  }
  document.querySelectorAll("#teamFilterGroup .filter-pill").forEach((p) => p.addEventListener("click", () => {
    document.querySelectorAll("#teamFilterGroup .filter-pill").forEach((x) => x.classList.toggle("active", x === p)); team(p.dataset.team);
  }));
  team("holders");

  async function load() {
    let s; try { s = await (await fetch("/api/state")).json(); } catch { setTimeout(load, 3000); return; }
    if (s.error) { $("#netBadge").textContent = "The chain did not answer. Retrying."; setTimeout(load, 4000); return; }
    const broken = s.rungs.filter((r) => r.broken), open = s.rungs.filter((r) => !r.broken);
    $("#netBadge").textContent = s.network === "mainnet" ? "Live on Robinhood Chain mainnet" : "Local demo chain";
    $("#winTitle").textContent = `threatLevel() = ${s.threatLevel}`;
    $("#miniRungs").innerHTML = s.rungs.slice(0, 5).map((r) => `<div class="deal-card"><strong>${r.n}-bit</strong><span class="st${r.broken ? " br" : ""}">${r.broken ? "broken" : "holding"}</span></div>`).join("");
    $("#miniLevel").textContent = s.threatLevel || "0"; $("#miniFill").style.width = pct(s.threatLevel || 40) + "%";
    const top = broken.sort((a, b) => b.n - a.n)[0];
    $("#miniNote").textContent = top ? `${top.n}-bit broken ${top.brokenAt ? ago(top.brokenAt) : ""}` : "No rung broken yet";
    $("#flowRungs").textContent = `${s.rungs.length} rungs, ${s.rungs[0].n} to ${s.rungs.at(-1).n} bits`;
    $("#flowLevel").textContent = `threatLevel() = ${s.threatLevel}`;
    const demo = s.fuses.find((f) => f.key === "qTSLAd"), real = s.fuses.find((f) => f.key === "qTSLA");
    if (demo) $("#flowDemo").textContent = demo.blown ? `${demo.symbol} fuse blown at ${demo.blownLevel} bits` : `${demo.symbol} armed at ${demo.threshold} bits`;
    if (real) { $("#flowReal").textContent = real.blown ? `${real.symbol} fuse blown` : `${real.symbol} armed at ${real.threshold} bits`; $("#fuseState").textContent = real.blown ? "blown" : "armed"; }
    $("#ladderStrip").innerHTML = s.rungs.map((r) => `<div class="rung-chip${r.broken ? " br" : ""}">${r.n}<small>${r.broken ? "broken" : "holding"}</small></div>`).join("");
    $("#bentoLevel").textContent = `${s.threatLevel} bits`; $("#bentoFill").style.width = pct(s.threatLevel || 40) + "%"; $("#bentoThumb").style.left = pct(s.threatLevel || 40) + "%";
    if (top && top.solver) $("#commitLine").textContent = `${top.n}-bit: k = ${top.key.length > 24 ? top.key.slice(0, 24) + "…" : top.key}`;
    const bounty = open.reduce((a, r) => a + r.bounty, 0);
    $("#openBounty").innerHTML = `${open.length} <span>open rungs${bounty ? ` · ${bounty.toLocaleString("en-US")} USDG in bounties` : ""}</span>`;
    if (s.explorer) $("#ftLadder").href = `${s.explorer}/address/${s.addresses.ladder}`;
    $("#ftStatus").textContent = `● ${broken.length} of ${s.rungs.length} rungs broken · block ${s.block.number.toLocaleString("en-US")}`;
  }
  load(); setInterval(() => { if (!document.hidden) load(); }, 20000);
})();
