// Hashtorch site + API. node src/server.mjs  ->  http://localhost:5962
// /api/state : the ladder and the fuses read live from the chain (mainnet when data/deploy-mainnet.json exists, else local)
import { createServer } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { existsSync, readFileSync, createReadStream } from "node:fs";
import { join, dirname, extname, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const WEB = join(ROOT, "web");
const PORT = +(process.env.PORT || 5962);
const { ethers } = createRequire(join(ROOT, "engine", "package.json"))("ethers");
const TYPES = { ".html": "text/html; charset=utf-8", ".css": "text/css", ".js": "text/javascript", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp", ".ico": "image/x-icon", ".mp4": "video/mp4" };
const HEADERS = {
  "x-content-type-options": "nosniff", "referrer-policy": "strict-origin-when-cross-origin",
  "content-security-policy": "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; connect-src 'self' https://rpc.mainnet.chain.robinhood.com; frame-ancestors 'none'",
};

const NET = existsSync(join(ROOT, "data/deploy-mainnet.json")) ? "mainnet" : "local";
const DEP = JSON.parse(readFileSync(join(ROOT, `data/deploy-${NET}.json`), "utf8"));
const LADDER = JSON.parse(readFileSync(join(ROOT, "data/ladder.json"), "utf8"));
const provider = NET === "local" ? new ethers.JsonRpcProvider("http://127.0.0.1:8547") : new ethers.JsonRpcProvider("https://rpc.mainnet.chain.robinhood.com", 4663, { staticNetwork: true });
const EXPLORER = NET === "mainnet" ? "https://robinhoodchain.blockscout.com" : null;
const LADDER_ABI = [
  "function threatLevel() view returns (uint256)", "function rungCount() view returns (uint256)", "function sizes(uint256) view returns (uint256)",
  "function rung(uint256) view returns (tuple(uint256 p,uint256 b,uint256 N,uint256 gx,uint256 gy,uint256 qx,uint256 qy,uint256 key,address solver,uint64 brokenAt,uint64 windowEnd,uint64 winnerCommit,uint256 bounty,bool paid))",
  "event Broken(uint256 indexed n, address indexed solver, uint256 key, uint256 commitBlock)",
  "event Funded(uint256 indexed n, address indexed from, uint256 amount)",
];
const FUSE_ABI = ["function blown() view returns (bool)", "function blownAt() view returns (uint64)", "function blownLevel() view returns (uint256)", "function threshold() view returns (uint256)",
  "function delay() view returns (uint256)", "function window() view returns (uint256)", "function totalSupply() view returns (uint256)", "function symbol() view returns (string)", "function name() view returns (string)",
  "event Blown(uint256 level, uint256 at)"];

async function readState() {
  const L = new ethers.Contract(DEP.ladder, LADDER_ABI, provider);
  const [level, count, block] = await Promise.all([L.threatLevel(), L.rungCount(), provider.getBlock("latest")]);
  const ns = await Promise.all(Array.from({ length: Number(count) }, (_, i) => L.sizes(i)));
  const rs = await Promise.all(ns.map((n) => L.rung(n)));
  const logs = await provider.getLogs({ address: DEP.ladder, fromBlock: DEP.ladderBlock || 0, toBlock: "latest" }).catch(() => []);
  const iface = new ethers.Interface(LADDER_ABI), brokenTx = {};
  for (const l of logs) { const e = iface.parseLog(l); if (e?.name === "Broken") brokenTx[Number(e.args.n)] = l.transactionHash; }
  const rungs = ns.map((n, i) => {
    const r = rs[i], N = Number(n), meta = LADDER.rungs.find((x) => x.n === N);
    return { n: N, p: "0x" + r.p.toString(16), N: "0x" + r.N.toString(16), G: ["0x" + r.gx.toString(16), "0x" + r.gy.toString(16)], Q: ["0x" + r.qx.toString(16), "0x" + r.qy.toString(16)],
      ctr: meta ? { p: meta.pctr, b: meta.bctr, G: meta.gctr, Q: meta.qctr } : null,
      broken: r.solver !== ethers.ZeroAddress, solver: r.solver === ethers.ZeroAddress ? null : r.solver, key: r.solver === ethers.ZeroAddress ? null : "0x" + r.key.toString(16),
      brokenAt: Number(r.brokenAt) || null, tx: brokenTx[N] || null, bounty: Number(r.bounty) / 1e6, paid: r.paid };
  }).sort((a, b) => a.n - b.n);
  const fuses = await Promise.all([["qTSLA", DEP.qTSLA], ["qTSLAd", DEP.qTSLAd]].filter(([, a]) => a).map(async ([k, a]) => {
    const F = new ethers.Contract(a, FUSE_ABI, provider);
    const [blown, blownAt, blownLevel, threshold, delay, win, supply, symbol, name] = await Promise.all([F.blown(), F.blownAt(), F.blownLevel(), F.threshold(), F.delay(), F.window(), F.totalSupply(), F.symbol(), F.name()]);
    return { key: k, address: a, name, symbol, blown, blownAt: Number(blownAt) || null, blownLevel: Number(blownLevel) || null, threshold: Number(threshold), delay: Number(delay), window: Number(win), supply: Number(ethers.formatUnits(supply, 18)) };
  }));
  return { network: NET, chainId: DEP.chainId, explorer: EXPLORER, seed: DEP.seed, source: DEP.source, addresses: { ladder: DEP.ladder, qTSLA: DEP.qTSLA, qTSLAd: DEP.qTSLAd, tsla: DEP.tsla, usdg: DEP.usdg },
    threatLevel: Number(level), block: { number: block.number, time: block.timestamp }, rungs, fuses, readAt: Date.now() };
}
let last = null, inflight = null;
// one chain read at a time: a request during a read waits for it instead of starting another
function refresh() {
  if (!inflight) inflight = readState().then((v) => (last = v), (e) => { if (!last || last.error) last = { error: e.shortMessage || e.message }; else last.stale = true; return last; }).finally(() => { inflight = null; });
  return inflight;
}
refresh(); setInterval(refresh, 15_000).unref();

function send(res, code, body, type = "application/json") {
  const cc = type === "application/json" ? "no-store" : /html|css|javascript/.test(type) ? "no-cache" : "public, max-age=86400";
  res.writeHead(code, { ...HEADERS, "content-type": type, "cache-control": cc });
  res.end(typeof body === "string" || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}
createServer(async (req, res) => {
  try {
    const url = new URL(req.url, "http://x");
    if (url.pathname === "/api/state") return send(res, 200, last && !last.error && Date.now() - last.readAt < 60_000 ? last : await refresh());
    if (url.pathname === "/api/ladder") return send(res, 200, await readFile(join(ROOT, "data/ladder.json")));
    let p = normalize(decodeURIComponent(url.pathname)).replace(/^(\.\.[/\\])+/, "");
    if (p.endsWith("/")) p += "index.html";
    const file = join(WEB, p);
    if (!file.startsWith(WEB)) return send(res, 403, "forbidden", "text/plain");
    let st = await stat(file).catch(() => null);
    if (!st && !extname(file)) { st = await stat(file + ".html").catch(() => null); if (st) return send(res, 200, await readFile(file + ".html"), TYPES[".html"]); }
    if (!st) return send(res, 404, "not found", "text/plain");
    if (st.isDirectory()) { res.writeHead(301, { location: url.pathname + "/" }); return res.end(); }
    send(res, 200, await readFile(file), TYPES[extname(file)] || "application/octet-stream");
  } catch (e) { send(res, 500, { error: String(e.message || e) }); }
}).listen(PORT, process.env.HOST || undefined, () => console.log(`Hashtorch (${NET}) on http://localhost:${PORT}`));
