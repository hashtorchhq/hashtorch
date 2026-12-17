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

// Every read is ONE eth_call through Multicall3 (the public RPC is slow with many parallel or batched calls),
// plus an incremental log scan for the Broken events.
const MC3 = new ethers.Contract("0xcA11bde05977b3631167028862bE2a173976CA11", ["function aggregate3((address target,bool allowFailure,bytes callData)[] calls) view returns ((bool success,bytes returnData)[])"], provider);
const LI = new ethers.Interface(LADDER_ABI), FI = new ethers.Interface(FUSE_ABI);
const SIZES = LADDER.rungs.map((r) => r.n);
const FUSES = [["qTSLA", DEP.qTSLA], ["qTSLAd", DEP.qTSLAd]].filter(([, a]) => a);
const FUSE_FIELDS = ["blown", "blownAt", "blownLevel", "threshold", "delay", "window", "totalSupply", "symbol", "name"];
const brokenTx = {}; let scannedTo = (DEP.ladderBlock || 0) - 1;
async function scanLogs(latest) {
  if (latest <= scannedTo) return;
  const logs = await provider.getLogs({ address: DEP.ladder, fromBlock: scannedTo + 1, toBlock: latest });
  for (const l of logs) { const e = LI.parseLog(l); if (e?.name === "Broken") brokenTx[Number(e.args.n)] = l.transactionHash; }
  scannedTo = latest;
}
// Live proof that a fuse really locks: simulate transfer(dead, 0) from the deployer on each fuse. An armed fuse accepts it;
// a blown fuse rejects it with "fuse blown: use commitMove". Plus the transaction that blew each fuse, found once in its logs.
const DEAD = "0x000000000000000000000000000000000000dEaD", blownTx = {};
const FT = new ethers.Interface(["function transfer(address,uint256) returns (bool)"]);
async function fuseCheck(address) {
  try { await provider.call({ to: address, from: DEP.deployer || DEAD, data: FT.encodeFunctionData("transfer", [DEAD, 0]) }); return { call: "transfer(0x…dEaD, 0)", ok: true }; }
  catch (e) { const d = e.data || e.info?.error?.data; let reason = e.reason || e.shortMessage || "reverted"; try { reason = ethers.AbiCoder.defaultAbiCoder().decode(["string"], "0x" + d.slice(10))[0]; } catch {} return { call: "transfer(0x…dEaD, 0)", ok: false, reason }; }
}
async function findBlown(address, latest) {
  if (blownTx[address] !== undefined) return blownTx[address];
  const logs = await provider.getLogs({ address, topics: [FI.getEvent("Blown").topicHash], fromBlock: DEP.ladderBlock || 0, toBlock: latest }).catch(() => null);
  if (logs === null) return null; blownTx[address] = logs[0]?.transactionHash || null; if (!blownTx[address]) delete blownTx[address]; return logs[0]?.transactionHash || null;
}
async function readState() {
  const calls = [{ target: DEP.ladder, allowFailure: false, callData: LI.encodeFunctionData("threatLevel") },
    ...SIZES.map((n) => ({ target: DEP.ladder, allowFailure: false, callData: LI.encodeFunctionData("rung", [n]) })),
    ...FUSES.flatMap(([, a]) => FUSE_FIELDS.map((f) => ({ target: a, allowFailure: false, callData: FI.encodeFunctionData(f) })))];
  // a chain without Multicall3 (the local demo chain) gets the same calls one by one
  const multi = NET === "mainnet" ? MC3.aggregate3(calls) : Promise.all(calls.map(async (c) => ({ success: true, returnData: await provider.call({ to: c.target, data: c.callData }) })));
  const [res, block] = await Promise.all([multi, provider.getBlock("latest")]);
  await scanLogs(block.number).catch(() => {});
  const dec = (iface, fn, i) => iface.decodeFunctionResult(fn, res[i].returnData);
  const level = dec(LI, "threatLevel", 0)[0];
  const rungs = SIZES.map((N, i) => {
    const r = dec(LI, "rung", 1 + i)[0], meta = LADDER.rungs.find((x) => x.n === N), open = r.solver === ethers.ZeroAddress;
    return { n: N, p: "0x" + r.p.toString(16), N: "0x" + r.N.toString(16), G: ["0x" + r.gx.toString(16), "0x" + r.gy.toString(16)], Q: ["0x" + r.qx.toString(16), "0x" + r.qy.toString(16)],
      ctr: meta ? { p: meta.pctr, b: meta.bctr, G: meta.gctr, Q: meta.qctr } : null,
      broken: !open, solver: open ? null : r.solver, key: open ? null : "0x" + r.key.toString(16),
      brokenAt: Number(r.brokenAt) || null, tx: brokenTx[N] || null, bounty: Number(r.bounty) / 1e6, paid: r.paid };
  });
  let k = 1 + SIZES.length;
  const fuses = FUSES.map(([key, address]) => {
    const v = Object.fromEntries(FUSE_FIELDS.map((f) => [f, dec(FI, f, k++)[0]]));
    return { key, address, name: v.name, symbol: v.symbol, blown: v.blown, blownTx: null, check: null, blownAt: Number(v.blownAt) || null, blownLevel: Number(v.blownLevel) || null,
      threshold: Number(v.threshold), delay: Number(v.delay), window: Number(v.window), supply: Number(ethers.formatUnits(v.totalSupply, 18)) };
  });
  await Promise.all(fuses.map(async (f) => { f.check = await fuseCheck(f.address); if (f.blown) f.blownTx = await findBlown(f.address, block.number); }));
  return { network: NET, chainId: DEP.chainId, explorer: EXPLORER, seed: DEP.seed, source: DEP.source, addresses: { ladder: DEP.ladder, qTSLA: DEP.qTSLA, qTSLAd: DEP.qTSLAd, tsla: DEP.tsla, usdg: DEP.usdg },
    threatLevel: Number(level), block: { number: block.number, time: block.timestamp }, rungs, fuses, readAt: Date.now() };
}
let last = null, inflight = null;
const withTimeout = (p, ms) => Promise.race([p, new Promise((_, no) => setTimeout(() => no(new Error("chain read timed out")), ms))]);
// one chain read at a time, never longer than 20 s; visitors always get the last good read right away
function refresh() {
  if (!inflight) inflight = withTimeout(readState(), 20_000).then((v) => (last = v), (e) => { if (!last || last.error) last = { error: e.shortMessage || e.message }; else last.stale = true; return last; }).finally(() => { inflight = null; });
  return inflight;
}
async function current() {
  if (last && !last.error) { if (Date.now() - last.readAt > 15_000) refresh(); return last; }
  return withTimeout(refresh(), 12_000).catch(() => ({ error: "chain read timed out" }));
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
    if (url.pathname === "/api/state") return send(res, 200, url.searchParams.has("fresh") ? await withTimeout(refresh(), 20_000).catch(() => current()) : await current());
    if (url.pathname === "/api/ladder") return send(res, 200, await readFile(join(ROOT, "data/ladder.json")));
    let p = normalize(decodeURIComponent(url.pathname)).replace(/^(\.\.[/\\])+/, "");
    if (p.endsWith("/")) p += "index.html";
    const file = join(WEB, p);
    if (!file.startsWith(WEB)) return send(res, 403, "forbidden", "text/plain");
    let st = await stat(file).catch(() => null);
    if (!st && !extname(file)) { st = await stat(file + ".html").catch(() => null); if (st) return send(res, 200, await readFile(file + ".html"), TYPES[".html"]); }
    if (!st) return send(res, 404, "not found", "text/plain");
    if (st.isDirectory()) { res.writeHead(301, { location: url.pathname + "/" }); return res.end(); }
    if (extname(file) === ".mp4") {
      // videos stream with byte ranges (Safari and iOS need them)
      const size = st.size, m = /bytes=(\d*)-(\d*)/.exec(req.headers.range || "");
      const base = { ...HEADERS, "content-type": "video/mp4", "accept-ranges": "bytes", "cache-control": "public, max-age=86400" };
      if (!m) { res.writeHead(200, { ...base, "content-length": size }); return createReadStream(file).pipe(res); }
      let a = m[1] === "" ? size - Number(m[2]) : Number(m[1]), b = m[1] !== "" && m[2] !== "" ? Number(m[2]) : size - 1;
      if (!(a >= 0 && a <= b && b < size)) { res.writeHead(416, { ...base, "content-range": `bytes */${size}` }); return res.end(); }
      res.writeHead(206, { ...base, "content-range": `bytes ${a}-${b}/${size}`, "content-length": b - a + 1 });
      return createReadStream(file, { start: a, end: b }).pipe(res);
    }
    send(res, 200, await readFile(file), TYPES[extname(file)] || "application/octet-stream");
  } catch (e) { send(res, 500, { error: String(e.message || e) }); }
}).listen(PORT, process.env.HOST || undefined, () => console.log(`Hashtorch (${NET}) on http://localhost:${PORT}`));
