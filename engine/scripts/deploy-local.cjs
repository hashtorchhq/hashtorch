// Local demo chain (hardhat node on 8547): mock TSLA and USDG, the same ladder and fuses as mainnet.
const { ethers } = require("hardhat");
const fs = require("node:fs"); const path = require("node:path");
const L = JSON.parse(fs.readFileSync(path.join(__dirname, "../../data/ladder.json"), "utf8"));
async function main() {
  const T = await ethers.getContractFactory("MockToken");
  const tsla = await T.deploy("Tesla", "TSLA", 18), usdg = await T.deploy("Global Dollar", "USDG", 6);
  const ladder = await (await ethers.getContractFactory("KanariLadder")).deploy(L.seed, await usdg.getAddress());
  for (const r of L.rungs) await (await ladder.register(r.n, r.pctr, r.bctr, r.gctr, r.qctr, r.N)).wait();
  const F = await ethers.getContractFactory("QuantumFuse");
  const q = await F.deploy(await tsla.getAddress(), await ladder.getAddress(), 128, 25, 150, "Fused Tesla", "qTSLA");
  const qd = await F.deploy(await tsla.getAddress(), await ladder.getAddress(), 48, 5, 30, "Fused Tesla (demo, 48-bit fuse)", "qTSLAd");
  const [me] = await ethers.getSigners();
  await usdg.mint(me.address, 1000_000000n); await usdg.approve(await ladder.getAddress(), ethers.MaxUint256);
  for (const [n, a] of [[40, 1], [48, 2], [56, 5], [64, 10], [72, 25], [80, 50], [128, 250]]) await ladder.fund(n, BigInt(a) * 1_000000n);
  const out = { network: "local", chainId: 31337, seed: L.seed, source: L.source, tsla: await tsla.getAddress(), usdg: await usdg.getAddress(), ladder: await ladder.getAddress(), qTSLA: await q.getAddress(), qTSLAd: await qd.getAddress(), deployedAt: new Date().toISOString() };
  fs.writeFileSync(path.join(__dirname, "../../data/deploy-local.json"), JSON.stringify(out, null, 2)); console.log(out);
}
main().catch((e) => { console.error(e); process.exit(1); });
