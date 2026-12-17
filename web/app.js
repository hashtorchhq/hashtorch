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
      ["wave-right", "Break a rung, claim its bounty", "Find k with k·G = Q. Commit, wait 5 blocks, reveal. Any USDG funded on that rung pays out after a 30-block window.", "/ladder", "Open rungs"],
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
    $("#miniLevel").textContent = s.threatLevel || "0";
    const top = [...broken].sort((a, b) => b.n - a.n)[0], next = open.sort((a, b) => a.n - b.n)[0];
    $("#miniSegs").innerHTML = s.rungs.map((r) => `<i class="${r.broken ? "on" : r.n > 120 ? "far" : ""}" title="${r.n}-bit ${r.broken ? "broken" : "holding"}"></i>`).join("");
    $("#miniLast").textContent = top ? `${top.n}-bit · ${top.brokenAt ? ago(top.brokenAt) : ""}` : "none yet";
    $("#miniNext").textContent = next ? `${next.n}-bit · holding` : "all broken";
    $("#flowRungs").textContent = `${s.rungs.length} rungs, ${s.rungs[0].n} to ${s.rungs.at(-1).n} bits`;
    $("#flowLevel").textContent = `threatLevel() = ${s.threatLevel}`;
    const demo = s.fuses.find((f) => f.key === "qTSLAd"), real = s.fuses.find((f) => f.key === "qTSLA");
    if (demo) $("#flowDemo").textContent = demo.blown ? `${demo.symbol} fuse blown at ${demo.blownLevel} bits` : `${demo.symbol} armed at ${demo.threshold} bits`;
    if (real) { $("#flowReal").textContent = real.blown ? `${real.symbol} fuse blown` : `${real.symbol} armed at ${real.threshold} bits`; $("#fuseState").textContent = real.blown ? "blown" : "armed"; }
    window.__drawChart && window.__drawChart(s.rungs); window.__drawFlow && window.__drawFlow();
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

// ---------- Altura details: radial dots, flow connectors, work chart ----------
(() => {
  const dots = document.getElementById("dots");
  if (dots) dots.innerHTML = Array.from({ length: 7 }, (_, i) => { const a = (i / 8) * Math.PI * 2 - Math.PI / 2; return `<i style="left:${21.5 + Math.cos(a) * 19}px;top:${21.5 + Math.sin(a) * 19}px"></i>`; }).join("");

  // connectors: every left pill merges into the core tile; the core tile branches out to every right pill
  const svg = document.getElementById("flowLines");
  function draw() {
    if (!svg) return;
    const box = svg.getBoundingClientRect(), core = document.querySelector(".core-tile-wrap").getBoundingClientRect();
    if (!box.width) return;
    const P = (x, y) => [x - box.left, y - box.top];
    const [cl, cy] = P(core.left, core.top + core.height / 2), [cr] = P(core.right, 0);
    const lefts = [...document.querySelectorAll(".pill-stack.left .glass-node")].map((n) => n.getBoundingClientRect());
    const rights = [...document.querySelectorAll(".pill-stack.right .glass-node")].map((n) => n.getBoundingClientRect());
    const r = 10, out = [], pts = [];
    const mx = (cl + Math.max(...lefts.map((b) => P(b.right, 0)[0]))) / 2;
    for (const b of lefts) {
      const [x, y] = P(b.right, b.top + b.height / 2), dy = cy - y, s = Math.sign(dy) || 1;
      out.push(Math.abs(dy) < 1 ? `M${x},${y} H${cl}` : `M${x},${y} H${mx - r} Q${mx},${y} ${mx},${y + s * r} V${cy - s * r} Q${mx},${cy} ${mx + r},${cy} H${cl}`);
      pts.push([x, y], [(x + mx) / 2, y]);
    }
    const mr = (cr + Math.min(...rights.map((b) => P(b.left, 0)[0]))) / 2;
    for (const b of rights) {
      const [x, y] = P(b.left, b.top + b.height / 2), dy = y - cy, s = Math.sign(dy) || 1;
      out.push(Math.abs(dy) < 1 ? `M${cr},${cy} H${x}` : `M${cr},${cy} H${mr - r} Q${mr},${cy} ${mr},${cy + s * r} V${y - s * r} Q${mr},${y} ${mr + r},${y} H${x}`);
      pts.push([x, y], [(mr + x) / 2, y]);
    }
    pts.push([mx, cy], [mr, cy]);
    svg.innerHTML = out.map((d) => `<path d="${d}"/>`).join("") + pts.map(([x, y]) => `<circle cx="${x}" cy="${y}" r="2.6"/>`).join("")
      + `<circle class="ring" cx="${cl}" cy="${cy}" r="5"/><circle class="ring" cx="${cr}" cy="${cy}" r="5"/>`;
  }
  addEventListener("resize", draw); addEventListener("load", draw); setTimeout(draw, 300);
  window.__drawFlow = draw;

  // work chart: x = rung size, y = log2 of the rho work (n/2); lit points are broken rungs
  window.__drawChart = (rungs) => {
    const el = document.getElementById("chart"); if (!el || !rungs?.length) return;
    const W = el.clientWidth || 360, H = el.clientHeight || 170, L = 26, B = 16;
    const xs = (n) => L + (n - 40) / (256 - 40) * (W - L - 6), ys = (v) => (H - B) - (v - 0) / (128 - 0) * (H - B - 8);
    const pts = rungs.map((r) => [xs(r.n), ys(r.n / 2), r]);
    let d = `M${pts[0][0]},${pts[0][1]}`;
    for (let i = 1; i < pts.length; i++) { const [x0, y0] = pts[i - 1], [x1, y1] = pts[i], cx = (x0 + x1) / 2; d += ` C${cx},${y0} ${cx},${y1} ${x1},${y1}`; }
    const area = d + ` L${pts.at(-1)[0]},${H - B} L${pts[0][0]},${H - B} Z`;
    const grid = [0, 32, 64, 96, 128].map((v) => `<line x1="${L}" x2="${W}" y1="${ys(v)}" y2="${ys(v)}"/>`).join("") + [40, 96, 160, 224].map((n) => `<line y1="8" y2="${H - B}" x1="${xs(n)}" x2="${xs(n)}"/>`).join("");
    const axis = [0, 32, 64, 96, 128].map((v) => `<text x="0" y="${ys(v) + 3}">2^${v}</text>`).join("") + [40, 128, 256].map((n) => `<text x="${xs(n) - 8}" y="${H - 2}">${n}-bit</text>`).join("");
    el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none"><defs><linearGradient id="areaFill" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="rgba(246,227,181,.45)"/><stop offset="1" stop-color="rgba(246,227,181,0)"/></linearGradient></defs>
      <g class="grid">${grid}</g><g class="axis">${axis}</g><path class="area" d="${area}"/><path class="line" d="${d}"/>
      ${pts.map(([x, y, r]) => `<circle class="pt${r.broken ? "" : " open"}" cx="${x}" cy="${y}" r="${r.broken ? 3.6 : 2.4}"><title>${r.n}-bit: ${r.broken ? "broken" : "holding"}</title></circle>`).join("")}</svg>`;
  };
})();

// ---------- demo films: one per feature; plays only while on screen, never on its own for reduced motion ----------
(() => {
  const vid = document.getElementById("demoVid"); if (!vid) return;
  const cap = document.getElementById("demoCap"), play = document.getElementById("demoPlay");
  const CAPS = {
    seed: "Every prime, curve and point of all 14 locks comes from the hash of Bitcoin block #980,519. Nobody holds a key.",
    ladder: "Fourteen locks from 40 to 256 bits. The four smallest fell to one laptop on purpose; every 8 bits after that is 16× more work.",
    proof: "Pollard rho finds k. The solver commits, waits five blocks and reveals, and an earlier commit wins, so a copied key loses.",
    level: "threatLevel() is the largest lock ever broken. No admin can set it, and it never goes down.",
    fuse: "The 48-bit demo fuse blew on mainnet. qTSLA stays armed until the 128-bit lock breaks.",
    site: "The ladder page, read live from Robinhood Chain: every lock, who broke it, when, and the key.",
  };
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  let seen = false;
  const go = () => { if (still) { play.hidden = false; return; } vid.play().catch(() => { play.hidden = false; }); };
  play.addEventListener("click", () => { play.hidden = true; vid.controls = still; vid.play().catch(() => {}); });
  const tabs = document.querySelectorAll(".demo-tabs [data-v]");
  tabs.forEach((b) => b.addEventListener("click", () => {
    tabs.forEach((x) => { const on = x === b; x.classList.toggle("active", on); x.setAttribute("aria-selected", on ? "true" : "false"); });
    const v = b.dataset.v; vid.classList.add("swap");
    vid.poster = `video/${v}.jpg`; vid.src = `video/${v}.mp4`; cap.textContent = CAPS[v];
    vid.addEventListener("loadeddata", () => vid.classList.remove("swap"), { once: true });
    vid.load(); if (seen) go();
  }));
  new IntersectionObserver(([e]) => { seen = e.isIntersecting; if (seen) { if (vid.preload === "none") { vid.preload = "auto"; vid.load(); } go(); } else vid.pause(); }, { threshold: .35 }).observe(vid);
})();
