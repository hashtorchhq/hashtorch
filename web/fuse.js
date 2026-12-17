// Hashtorch fuse app. Reads /api/state for the public picture; writes go through the visitor's own wallet (window.ethereum).
// Secrets are made and kept in this browser; only keccak256(abi.encode(secret)) is ever sent.
(() => {
  const $ = (s) => document.querySelector(s);
  const E = window.ethers, coder = E.AbiCoder.defaultAbiCoder();
  const FUSE = ["function wrap(uint256)", "function unwrap(uint256)", "function setLock(bytes32)", "function blow()", "function balanceOf(address) view returns (uint256)",
    "function lockOf(address) view returns (bytes32)", "function commitMove(bytes32)", "function commitBlock(bytes32) view returns (uint256)", "function execute(address)",
    "function revealMove(address,bytes32,address,uint256,bool,bytes32,bytes32)", "function moveHash(address,bytes32,address,uint256,bool,bytes32,bytes32) view returns (bytes32)",
    "function pending(address) view returns (address to,uint256 amount,bool toUnderlying,bytes32 nextLock,uint64 commitBlock,uint64 readyBlock)"];
  const ERC20 = ["function balanceOf(address) view returns (uint256)", "function allowance(address,address) view returns (uint256)", "function approve(address,uint256) returns (bool)"];
  let S = null, pick = "qTSLA", signer = null, me = null;
  const lockFor = (s) => E.keccak256(coder.encode(["bytes32"], [s]));
  const out = (id, t, cls = "") => { const el = $(id); el.textContent = t; el.className = "f-out " + cls; };
  const fuse = () => S.fuses.find((f) => f.key === pick);
  const isHex32 = (s) => /^0x[0-9a-fA-F]{64}$/.test(s || "");
  const download = (name, text) => { const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([text], { type: "text/plain" })); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000); };
  const newSecret = (label) => { const s = E.hexlify(E.randomBytes(32)); download(`hashtorch-${fuse().symbol}-${label}-${new Date().toISOString().slice(0, 16).replace(/[-:]/g, "").replace("T", "-")}-secret.txt`, `Hashtorch ${fuse().symbol} secret (${label})\nfuse ${fuse().address}\nsecret ${s}\nlock   ${lockFor(s)}\nKeep this offline. Anyone with it can move a fused balance after the fuse blows.\n`); return s; };

  async function loadState(fresh) {
    try { S = await (await fetch(fresh ? "/api/state?fresh=1" : "/api/state")).json(); } catch { setTimeout(loadState, 3000); return; }
    if (S.error) { $("#net").textContent = "The chain did not answer. Retrying."; setTimeout(loadState, 4000); return; }
    $("#net").textContent = S.network === "mainnet" ? "Live on Robinhood Chain mainnet" : "Local demo chain";
    $("#fusePick").innerHTML = S.fuses.map((f) => `<button class="filter-pill${f.key === pick ? " active" : ""}" data-k="${f.key}" type="button">${f.symbol} · ${f.threshold}-bit fuse${f.blown ? " · blown" : ""}</button>`).join("");
    document.querySelectorAll("#fusePick .filter-pill").forEach((b) => b.addEventListener("click", () => { pick = b.dataset.k; render(); loadMine(); }));
    $("#ftStatus").textContent = `● threatLevel() ${S.threatLevel} · block ${S.block.number.toLocaleString("en-US")}`;
    render();
  }
  function render() {
    const f = fuse(); if (!f) return;
    document.querySelectorAll("#fusePick .filter-pill").forEach((b) => b.classList.toggle("active", b.dataset.k === pick));
    $("#fName").textContent = f.name;
    $("#fDesc").textContent = f.blown ? `Blown at threatLevel ${f.blownLevel}. Signatures alone no longer move ${f.symbol}; the secret flow below does.`
      : `Armed. It blows when threatLevel() reaches ${f.threshold} bits (now ${S.threatLevel}).`;
    const link = (a) => S.explorer ? `<a href="${S.explorer}/address/${a}" target="_blank" rel="noopener">${a.slice(0, 6)}…${a.slice(-4)}</a>` : a.slice(0, 10) + "…";
    $("#fKv").innerHTML = [["Status", f.blown ? "blown" : "armed"], ["Threshold", f.threshold + " bits"], ["Ladder now", S.threatLevel + " bits"], ["Delay / window", `${f.delay} / ${f.window} blocks`], ["Wrapped", f.supply.toLocaleString("en-US", { maximumFractionDigits: 6 }) + " TSLA"], ["Contract", link(f.address)],
      ...(f.check ? [["Live check", f.check.ok ? "transfer() accepted: plain ERC-20 while armed" : `transfer() rejected on chain: \u201c${f.check.reason}\u201d`]] : []),
      ...(f.blownTx && S.explorer ? [["Blown in", `<a href="${S.explorer}/tx/${f.blownTx}" target="_blank" rel="noopener">${f.blownTx.slice(0, 10)}…${f.blownTx.slice(-4)}</a>`]] : [])]
      .map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join("");
    document.querySelectorAll('[data-phase="armed"]').forEach((el) => el.style.display = f.blown ? "none" : "");
    document.querySelectorAll('[data-phase="blown"]').forEach((el) => el.style.display = f.blown ? "" : "none");
    $("#blow").disabled = f.blown || S.threatLevel < f.threshold;
    $("#blowNote").textContent = f.blown ? `Blown at ${f.blownLevel} bits${f.blownAt ? " on " + new Date(f.blownAt * 1000).toISOString().slice(0, 16).replace("T", " ") + " UTC" : ""}. It cannot be reset.`
      : S.threatLevel >= f.threshold ? "The ladder has reached this threshold. Anyone can blow the fuse now." : `Needs a broken rung of ${f.threshold} bits or more. The ladder is at ${S.threatLevel}.`;
  }

  async function connect() {
    if (!window.ethereum) { out("#lockOut", "No wallet found in this browser. Install a wallet that supports Robinhood Chain.", "bad"); return; }
    const want = S.network === "mainnet" ? "0x1237" : "0x7a69";
    try { await window.ethereum.request({ method: "wallet_switchEthereumChain", params: [{ chainId: want }] }); }
    catch (e) { if (e.code === 4902 && want === "0x1237") await window.ethereum.request({ method: "wallet_addEthereumChain", params: [{ chainId: want, chainName: "Robinhood Chain", nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 }, rpcUrls: ["https://rpc.mainnet.chain.robinhood.com"], blockExplorerUrls: ["https://robinhoodchain.blockscout.com"] }] }); else throw e; }
    const bp = new E.BrowserProvider(window.ethereum); signer = await bp.getSigner(); me = await signer.getAddress();
    $("#connect").textContent = me.slice(0, 6) + "…" + me.slice(-4); loadMine();
  }
  async function loadMine() {
    if (!signer || !S) return;
    const f = fuse(), q = new E.Contract(f.address, FUSE, signer), t = new E.Contract(S.addresses.tsla, ERC20, signer);
    const [qb, tb, lock, pend] = await Promise.all([q.balanceOf(me), t.balanceOf(me), q.lockOf(me), q.pending(me)]);
    $("#youNote").textContent = "Read from your wallet's network.";
    $("#youKv").innerHTML = [["TSLA", E.formatEther(tb)], [f.symbol, E.formatEther(qb)], ["Lock", lock === E.ZeroHash ? "not registered" : lock.slice(0, 10) + "…"],
      ["Pending move", pend.commitBlock === 0n ? "none" : `${E.formatEther(pend.amount)} to ${pend.to.slice(0, 6)}…, ready after block ${pend.readyBlock}`]].map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join("");
  }
  // contract revert reasons, in words a holder can act on
  const nice = (e) => {
    if (e.code === "ACTION_REJECTED" || e.code === 4001 || e.info?.error?.code === 4001) return "You rejected the request in your wallet.";
    const r = e.reason || (String(e.shortMessage || e.message).match(/reverted:? "?([^"]+)"?/) || [])[1] || "", f = S && fuse();
    const M = { commit: `Too early, or no matching commit: reveal at least ${f?.delay ?? "the delay in"} blocks after your commit.`,
      "not ready": `Not ready yet: execute after the ${f?.window ?? ""}-block window ends.`,
      secret: "That secret does not match the lock registered for this wallet.",
      "recipient has no lock": "The recipient has no lock registered. Tick \u201cexit to plain TSLA\u201d, or ask them to register one first.",
      "later commit": "An earlier commit for this balance takes over.",
      "ladder below threshold": "The ladder has not reached this fuse's threshold yet.",
      blown: "This fuse has already blown.", "fuse blown": "This fuse has blown. Use the move steps below.", "fuse blown: use commitMove": "This fuse has blown. Use the move steps below.",
      balance: "Not enough balance for that amount.", "not blown": "The fuse has not blown yet.", transfer: "The TSLA transfer failed. Check your balance and approval." };
    return M[r] || e.shortMessage || e.reason || e.message;
  };
  const need = () => { if (!signer) throw new Error("Connect a wallet first."); return new E.Contract(fuse().address, FUSE, signer); };
  const act = (btn, id, fn) => $(btn).addEventListener("click", async () => {
    const b = $(btn); b.disabled = true;
    try { out(id, "Waiting for your wallet…"); const m = await fn(); out(id, m, "ok"); await loadState(true); await loadMine(); }
    catch (e) { out(id, nice(e), "bad"); } finally { b.disabled = false; }
  });

  $("#connect").addEventListener("click", () => connect().catch((e) => out("#lockOut", nice(e), "bad")));
  $("#genSecret").addEventListener("click", () => { if (!S) return; const s = newSecret("main"); $("#secretIn").value = s; out("#lockOut", "Secret saved to your downloads. Now register its hash.", "ok"); });
  act("#setLock", "#lockOut", async () => { need(); const s = $("#secretIn").value.trim(); if (!isHex32(s)) throw new Error("A secret is 0x followed by 64 hex characters."); const tx = await need().setLock(lockFor(s)); await tx.wait(); return "Lock registered: " + lockFor(s).slice(0, 18) + "… · tx " + tx.hash.slice(0, 12) + "…"; });
  act("#wrap", "#wrapOut", async () => {
    const q = need(), v = E.parseEther($("#amt").value.trim() || "0"); if (v === 0n) throw new Error("Enter an amount.");
    const t = new E.Contract(S.addresses.tsla, ERC20, signer);
    if ((await t.allowance(me, fuse().address)) < v) { out("#wrapOut", "Approve TSLA in your wallet…"); await (await t.approve(fuse().address, v)).wait(); }
    const tx = await q.wrap(v); await tx.wait(); return `Wrapped ${E.formatEther(v)} TSLA · tx ${tx.hash.slice(0, 12)}…`;
  });
  act("#unwrap", "#wrapOut", async () => { const v = E.parseEther($("#amt").value.trim() || "0"); if (v === 0n) throw new Error("Enter an amount."); const tx = await need().unwrap(v); await tx.wait(); return `Unwrapped ${E.formatEther(v)} · tx ${tx.hash.slice(0, 12)}…`; });
  act("#blow", "#blowOut", async () => { const tx = await need().blow(); await tx.wait(); return "Fuse blown · tx " + tx.hash.slice(0, 12) + "…"; });

  // after the fuse: the move parameters are kept in this browser between the three steps
  const KEY = () => `hashtorch-move-${fuse().address}-${me}`;
  act("#mCommit", "#moveOut", async () => {
    need();
    const secret = $("#mSecret").value.trim(), to = $("#mTo").value.trim(), amt = E.parseEther($("#mAmt").value.trim() || "0"), exit = $("#mExit").checked;
    if (!isHex32(secret)) throw new Error("Paste your secret: 0x followed by 64 hex characters.");
    if (!E.isAddress(to) || amt === 0n) throw new Error("Enter a recipient and an amount.");
    const q0 = need();
    if ((await q0.lockOf(me)) !== lockFor(secret)) throw new Error("That secret does not match the lock registered for this wallet.");
    if (!exit && (await q0.lockOf(to)) === E.ZeroHash) throw new Error("The recipient has no lock registered. Tick \u201cexit to plain TSLA\u201d, or ask them to register one first.");
    const next = newSecret("next"), salt = E.hexlify(E.randomBytes(32));
    const mv = { owner: me, secret, to, amount: amt.toString(), exit, nextLock: lockFor(next), salt };
    localStorage.setItem(KEY(), JSON.stringify(mv));
    const q = need(), h = await q.moveHash(me, secret, to, amt, exit, mv.nextLock, salt);
    const tx = await q.commitMove(h); await tx.wait();
    return `Committed at block ${await q.commitBlock(h)}. Your next secret was downloaded. Reveal after ${fuse().delay} blocks.`;
  });
  act("#mReveal", "#moveOut", async () => {
    need(); const mv = JSON.parse(localStorage.getItem(KEY()) || "null"); if (!mv) throw new Error("No committed move in this browser.");
    const tx = await need().revealMove(mv.owner, mv.secret, mv.to, BigInt(mv.amount), mv.exit, mv.nextLock, mv.salt); await tx.wait();
    return `Revealed. Execute after ${fuse().window} blocks.`;
  });
  act("#mExec", "#moveOut", async () => { const tx = await need().execute(me); await tx.wait(); localStorage.removeItem(KEY()); return "Executed · tx " + tx.hash.slice(0, 12) + "…"; });

  loadState(); setInterval(() => { if (!document.hidden) { loadState(); loadMine(); } }, 20000);
})();
