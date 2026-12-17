const { expect } = require("chai");
const { ethers, network } = require("hardhat");
const fs = require("node:fs");
const path = require("node:path");

const L = JSON.parse(fs.readFileSync(path.join(__dirname, "../../data/ladder.json"), "utf8"));
const SOL = JSON.parse(fs.readFileSync(path.join(__dirname, "../../data/private/solutions.json"), "utf8"));
const R = (n) => L.rungs.find((r) => r.n === n);
const mine = (k) => network.provider.send("hardhat_mine", ["0x" + k.toString(16)]);
const coder = ethers.AbiCoder.defaultAbiCoder();

describe("Kanari", function () {
  let ladder, usdg, tsla, owner, solver, thief, other;

  before(async () => {
    [owner, solver, thief, other] = await ethers.getSigners();
    const T = await ethers.getContractFactory("MockToken");
    usdg = await T.deploy("Global Dollar", "USDG", 6); tsla = await T.deploy("Tesla", "TSLA", 18);
    ladder = await (await ethers.getContractFactory("KanariLadder")).deploy(L.seed, await usdg.getAddress());
  });

  const reg = (r, over = {}) => ladder.register(r.n, over.pctr ?? r.pctr, over.bctr ?? r.bctr, over.gctr ?? r.gctr, over.qctr ?? r.qctr, over.N ?? r.N);

  it("registers every rung from the Bitcoin seed, each re-derived and checked on chain", async () => {
    for (const r of L.rungs) {
      const tx = await reg(r); const rc = await tx.wait();
      const s = await ladder.rung(r.n);
      expect(s.p).to.equal(BigInt(r.p)); expect(s.N).to.equal(BigInt(r.N));
      expect(s.gx).to.equal(BigInt(r.Gx)); expect(s.gy).to.equal(BigInt(r.Gy));
      expect(s.qx).to.equal(BigInt(r.Qx)); expect(s.qy).to.equal(BigInt(r.Qy));
      console.log(`      n=${String(r.n).padStart(3)}  register gas ${rc.gasUsed}`);
    }
    expect(await ladder.rungCount()).to.equal(L.rungs.length);
  });

  it("rejects a forged rung: wrong order, a counter that is not the first, a duplicate", async () => {
    const L2 = await (await ethers.getContractFactory("KanariLadder")).deploy(L.seed, await usdg.getAddress());
    const r = R(64);
    await expect(L2.register(r.n, r.pctr, r.bctr, r.gctr, r.qctr, BigInt(r.N) + 2n)).to.be.reverted;
    if (r.gctr > 0) await expect(L2.register(r.n, r.pctr, r.bctr, r.gctr - 1, r.qctr, r.N)).to.be.revertedWith("not on curve");
    await expect(L2.register(r.n, r.pctr, r.bctr, r.gctr + 1, r.qctr, r.N)).to.be.revertedWith("ctr not first");
    await L2.register(r.n, r.pctr, r.bctr, r.gctr, r.qctr, r.N);
    await expect(L2.register(r.n, r.pctr, r.bctr, r.gctr, r.qctr, r.N)).to.be.revertedWith("exists");
  });

  it("breaks a rung by commit then reveal, and pays the bounty after the window", async () => {
    const n = 40, k = BigInt(SOL[n]);
    await usdg.mint(owner.address, 50_000_000n); await usdg.approve(await ladder.getAddress(), 50_000_000n);
    await ladder.fund(n, 50_000_000n);
    await ladder.connect(solver).commit(await ladder.commitHash(n, k, solver.address));
    await expect(ladder.connect(solver).reveal(n, k)).to.be.revertedWith("commit");          // too early
    await mine(5);
    await expect(ladder.connect(solver).reveal(n, k + 1n)).to.be.reverted;                    // wrong key
    const tx = await ladder.connect(solver).reveal(n, k); const rc = await tx.wait();
    console.log(`      reveal (40-bit scalar mult on chain) gas ${rc.gasUsed}`);
    expect(await ladder.threatLevel()).to.equal(40);
    expect((await ladder.rung(n)).key).to.equal(k);
    await expect(ladder.claim(n)).to.be.revertedWith("not final");
    await mine(31);
    await ladder.claim(n);
    expect(await usdg.balanceOf(solver.address)).to.equal(50_000_000n);
  });

  it("a key copied from the mempool cannot take the rung; an earlier commit can", async () => {
    const n = 48, k = BigInt(SOL[n]);
    await ladder.connect(other).commit(await ladder.commitHash(n, k, other.address));     // honest, early
    await mine(3);
    await ladder.connect(solver).commit(await ladder.commitHash(n, k, solver.address));   // first to reveal
    await mine(5);
    await ladder.connect(solver).reveal(n, k);
    await ladder.connect(thief).commit(await ladder.commitHash(n, k, thief.address));     // copied after seeing k
    await mine(5);
    await expect(ladder.connect(thief).reveal(n, k)).to.be.revertedWith("later");
    await ladder.connect(other).reveal(n, k);                                              // earlier commit wins
    expect((await ladder.rung(n)).solver).to.equal(other.address);
    expect(await ladder.threatLevel()).to.equal(48);
  });

  it("the 64-bit rung (broken in 44 s on a laptop) verifies on chain", async () => {
    const n = 64, k = BigInt(SOL[n]);
    await ladder.connect(solver).commit(await ladder.commitHash(n, k, solver.address)); await mine(5);
    await ladder.connect(solver).reveal(n, k);
    expect(await ladder.threatLevel()).to.equal(64);
  });

  describe("QuantumFuse", () => {
    let q, qhigh;
    const secret = ethers.id("owner secret, registered while ECDSA is safe");
    const lockOf = (s) => ethers.keccak256(coder.encode(["bytes32"], [s]));
    const next = ethers.id("next secret");

    before(async () => {
      const F = await ethers.getContractFactory("QuantumFuse");
      q = await F.deploy(await tsla.getAddress(), await ladder.getAddress(), 48, 5, 20, "Fused Tesla (demo)", "qTSLAd");
      qhigh = await F.deploy(await tsla.getAddress(), await ladder.getAddress(), 128, 5, 20, "Fused Tesla", "qTSLA");
      await tsla.mint(owner.address, ethers.parseEther("10"));
      await tsla.approve(await q.getAddress(), ethers.MaxUint256); await tsla.approve(await qhigh.getAddress(), ethers.MaxUint256);
    });

    it("is a plain ERC-20 until the ladder crosses its threshold", async () => {
      await qhigh.wrap(ethers.parseEther("1"));
      await qhigh.transfer(other.address, ethers.parseEther("0.25"));
      await expect(qhigh.blow()).to.be.revertedWith("ladder below threshold");   // level 64 < 128
      await qhigh.unwrap(ethers.parseEther("0.75"));
    });

    it("blows at 48, then ECDSA alone moves nothing and the secret holder still exits", async () => {
      await q.wrap(ethers.parseEther("2"));
      await q.setLock(lockOf(secret));
      await q.transfer(thief.address, 1n);                                          // thief holds dust, no lock
      await q.blow();
      expect(await q.blown()).to.equal(true);
      await expect(q.transfer(other.address, 1n)).to.be.revertedWith("fuse blown: use commitMove");
      await expect(q.unwrap(1n)).to.be.revertedWith("fuse blown: use commitMove");

      // a quantum thief with the owner's private key but no secret cannot make a commit that opens
      const fake = ethers.id("guess");
      const hf = await q.moveHash(owner.address, fake, thief.address, ethers.parseEther("2"), true, fake, ethers.ZeroHash);
      await q.connect(thief).commitMove(hf); await mine(6);
      await expect(q.connect(thief).revealMove(owner.address, fake, thief.address, ethers.parseEther("2"), true, fake, ethers.ZeroHash)).to.be.revertedWith("secret");

      // the owner: commit, wait, reveal, wait out the window, execute
      const amt = ethers.parseEther("2"), salt = ethers.id("salt");
      const h = await q.moveHash(owner.address, secret, solver.address, amt, true, lockOf(next), salt);
      await q.commitMove(h); await mine(5);
      await q.revealMove(owner.address, secret, solver.address, amt, true, lockOf(next), salt);

      // the secret is public now; a copy-cat commit is later and cannot replace the queued move
      const h2 = await q.moveHash(owner.address, secret, thief.address, amt, true, lockOf(fake), salt);
      await q.connect(thief).commitMove(h2); await mine(5);
      await expect(q.connect(thief).revealMove(owner.address, secret, thief.address, amt, true, lockOf(fake), salt)).to.be.revertedWith("later commit");

      await mine(21);
      await q.execute(owner.address);
      expect(await tsla.balanceOf(solver.address)).to.equal(amt - 1n);          // exited to plain TSLA (all of the 2 minus the 1 wei sent before the fuse)
      expect(await q.lockOf(owner.address)).to.equal(lockOf(next));             // spent secret replaced
      expect(await q.balanceOf(thief.address)).to.equal(1n);                    // no lock: frozen
    });

    it("refuses an internal move to a holder with no lock (it would freeze the funds)", async () => {
      const h = await q.moveHash(owner.address, next, thief.address, 1n, false, lockOf(secret), ethers.ZeroHash);
      await q.commitMove(h); await mine(5);
      await expect(q.revealMove(owner.address, next, thief.address, 1n, false, lockOf(secret), ethers.ZeroHash)).to.be.revertedWith("recipient has no lock");
    });
  });
});
