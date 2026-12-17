// Deploys Kanari to Robinhood Chain mainnet. Idempotent: reads data/deploy-mainnet.json and only does what is missing.
//   npx hardhat run scripts/deploy-mainnet.cjs --network rhmain
// 1. KanariLadder(seed = Bitcoin block 980519 hash, USDG)   2. registers every rung of data/ladder.json (checked on chain)
// 3. QuantumFuse qTSLA: the official TSLA token, threshold 128 bits, delay 25 L1 blocks (~5 min), window 150 (~30 min)
// 4. QuantumFuse qTSLAd: the demo fuse, threshold 48 bits, delay 5 (~1 min), window 30 (~6 min), so it can be shown blowing
const { ethers } = require("hardhat");
const fs = require("node:fs");
const path = require("node:path");

const TSLA = "0x322F0929c4625eD5bAd873c95208D54E1c003b2d";   // official Robinhood TSLA token
const USDG = "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168";
const OUT = path.join(__dirname, "../../data/deploy-mainnet.json");
const L = JSON.parse(fs.readFileSync(path.join(__dirname, "../../data/ladder.json"), "utf8"));

async function main() {
  const [me] = await ethers.getSigners();
  const net = await ethers.provider.getNetwork();
  if (net.chainId !== 4663n) throw new Error("not Robinhood Chain mainnet");
  const d = fs.existsSync(OUT) ? JSON.parse(fs.readFileSync(OUT, "utf8")) : { network: "robinhood-mainnet", chainId: 4663, deployer: me.address, seed: L.seed, source: L.source, tsla: TSLA, usdg: USDG };
  const save = () => fs.writeFileSync(OUT, JSON.stringify(d, null, 2));
  console.log("deployer", me.address, "ETH", ethers.formatEther(await ethers.provider.getBalance(me.address)));

  if (!d.ladder) {
    const c = await (await ethers.getContractFactory("KanariLadder")).deploy(L.seed, USDG);
    await c.waitForDeployment(); d.ladder = await c.getAddress(); d.ladderBlock = (await c.deploymentTransaction().wait()).blockNumber; save();
    console.log("KanariLadder", d.ladder);
  }
  const ladder = await ethers.getContractAt("KanariLadder", d.ladder);
  for (const r of L.rungs) {
    if ((await ladder.rung(r.n)).p !== 0n) continue;
    const tx = await ladder.register(r.n, r.pctr, r.bctr, r.gctr, r.qctr, r.N, { gasLimit: 3_000_000 });
    const rc = await tx.wait(); console.log(`rung ${r.n} registered, gas ${rc.gasUsed}`);
  }
  d.rungs = L.rungs.map((r) => r.n); save();

  const F = await ethers.getContractFactory("QuantumFuse");
  if (!d.qTSLA) {
    const c = await F.deploy(TSLA, d.ladder, 128, 25, 150, "Fused Tesla", "qTSLA"); await c.waitForDeployment();
    d.qTSLA = await c.getAddress(); save(); console.log("qTSLA", d.qTSLA);
  }
  if (!d.qTSLAd) {
    const c = await F.deploy(TSLA, d.ladder, 48, 5, 30, "Fused Tesla (demo, 48-bit fuse)", "qTSLAd"); await c.waitForDeployment();
    d.qTSLAd = await c.getAddress(); save(); console.log("qTSLAd", d.qTSLAd);
  }
  d.deployedAt = d.deployedAt || new Date().toISOString(); save();
  console.log("done", OUT);
}
main().catch((e) => { console.error(e); process.exit(1); });
