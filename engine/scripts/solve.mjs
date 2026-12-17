// node scripts/solve.mjs <n> [network] : breaks rung n on chain. Runs the rho solver (tools/rho) if the key is not known
// yet, commits keccak(n, k, solver), waits REVEAL_DELAY blocks, reveals, and after the window claims any bounty.
// The solver wallet is the Kanari deployer (~/.kanari-mainnet/deployer.key). network: mainnet (default) or local.
import fs from "node:fs"; import path from "node:path"; import os from "node:os"; import { execFileSync } from "node:child_process";
import { ethers } from "ethers";
const here = path.dirname(new URL(import.meta.url).pathname), root = path.join(here, "../..");
const n = +process.argv[2], net = process.argv[3] || "mainnet";
const L = JSON.parse(fs.readFileSync(path.join(root, "data/ladder.json"), "utf8")), r = L.rungs.find((x) => x.n === n);
if (!r) throw new Error("no rung " + n);
const solPath = path.join(root, "data/private/solutions.json"), sol = fs.existsSync(solPath) ? JSON.parse(fs.readFileSync(solPath, "utf8")) : {};
if (!sol[n]) {
  if (n > 64) throw new Error("the bundled solver handles rungs up to 64 bits");
  console.log(`solving ${n}-bit rung with Pollard rho...`);
  sol[n] = execFileSync(path.join(root, "tools/rho"), [r.p, r.b, r.N, r.Gx, r.Gy, r.Qx, r.Qy, String(os.cpus().length)], { encoding: "utf8" }).trim();
  fs.mkdirSync(path.dirname(solPath), { recursive: true }); fs.writeFileSync(solPath, JSON.stringify(sol, null, 1));
}
const k = BigInt(sol[n]);
const dep = JSON.parse(fs.readFileSync(path.join(root, `data/deploy-${net}.json`), "utf8"));
const p = net === "local" ? new ethers.JsonRpcProvider("http://127.0.0.1:8547") : new ethers.JsonRpcProvider("https://rpc.mainnet.chain.robinhood.com", 4663, { staticNetwork: true });
const w = net === "local" ? await p.getSigner(0) : new ethers.Wallet(fs.readFileSync(os.homedir() + "/.kanari-mainnet/deployer.key", "utf8").trim(), p);
const abi = ["function commitHash(uint256,uint256,address) view returns (bytes32)", "function commit(bytes32)", "function commitBlock(bytes32) view returns (uint256)",
  "function reveal(uint256,uint256)", "function claim(uint256)", "function threatLevel() view returns (uint256)", "function REVEAL_DELAY() view returns (uint256)",
  "function rung(uint256) view returns (tuple(uint256 p,uint256 b,uint256 N,uint256 gx,uint256 gy,uint256 qx,uint256 qy,uint256 key,address solver,uint64 brokenAt,uint64 windowEnd,uint64 winnerCommit,uint256 bounty,bool paid))"];
const c = new ethers.Contract(dep.ladder, abi, w), me = await w.getAddress();
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
// block.number inside the contract is the L1 block on Robinhood Chain: read it through a view that returns it
const l1 = async () => { const b = await p.send("eth_getBlockByNumber", ["latest", false]); return net === "local" ? Number(b.number) : Number(b.l1BlockNumber); };
let st = await c.rung(n);
if (st.solver === ethers.ZeroAddress) {
  const h = await c.commitHash(n, k, me);
  if ((await c.commitBlock(h)) === 0n) { const tx = await c.commit(h); await tx.wait(); console.log("committed", tx.hash); }
  const cb = Number(await c.commitBlock(h)), delay = Number(await c.REVEAL_DELAY());
  while ((await l1()) < cb + delay) { process.stdout.write("."); await sleep(net === "local" ? 300 : 6000); }
  const tx = await c.reveal(n, k); await tx.wait(); console.log("\nrevealed", tx.hash);
  st = await c.rung(n);
}
console.log(`rung ${n}: broken by ${st.solver}, threatLevel ${await c.threatLevel()}`);
if (!st.paid && st.bounty > 0n && st.solver === me) {
  while ((await l1()) <= Number(st.windowEnd)) { process.stdout.write("."); await sleep(net === "local" ? 300 : 6000); }
  const tx = await c.claim(n); await tx.wait(); console.log("\nbounty claimed", tx.hash);
}
