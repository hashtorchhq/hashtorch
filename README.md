# Hashtorch

*The contracts keep the project's working name, Kanari (KanariLadder), because deployed and verified contracts cannot be renamed.*

A quantum alarm that can't be faked, and stock tokens that lock themselves when it rings.

[hashtorch.com](https://hashtorch.com) · [The ladder](https://hashtorch.com/ladder) · [The fuse](https://hashtorch.com/fuse) · [Live state](https://hashtorch.com/api/state)

**KanariLadder** is a ladder of discrete-log locks on toy elliptic curves (y² = x³ + b, the secp256k1 family), one per size
from 40 to 256 bits. Every curve and both points of every rung come from keccak256 of a public seed, the hash of Bitcoin block
#980,519, so nobody, the deployer included, knows any key. Whoever proves k with k·G = Q breaks the rung, and `threatLevel()`
becomes the largest rung ever broken. No admin can set it, and it never goes down.

**QuantumFuse** wraps a token 1:1 (qTSLA for TSLA). It is a plain ERC-20 until `threatLevel()` reaches its threshold. Then the
fuse blows for good: a signature alone moves nothing, and a balance moves only through commit, delay and reveal of a secret
whose hash the holder registered while keys were still safe.

## Robinhood Chain mainnet (chain id 4663)

| Contract | Address | Sourcify |
|---|---|---|
| KanariLadder | [`0x884b25FEfB276C40aAc1d847d626cfa513da4c8a`](https://robinhoodchain.blockscout.com/address/0x884b25FEfB276C40aAc1d847d626cfa513da4c8a) | [exact match](https://repo.sourcify.dev/4663/0x884b25FEfB276C40aAc1d847d626cfa513da4c8a) |
| qTSLA, 128-bit fuse | [`0x80FbE81a3C7F4fd9651a9Ec0471fdC44d5a82817`](https://robinhoodchain.blockscout.com/address/0x80FbE81a3C7F4fd9651a9Ec0471fdC44d5a82817) | [exact match](https://repo.sourcify.dev/4663/0x80FbE81a3C7F4fd9651a9Ec0471fdC44d5a82817) |
| qTSLAd, 48-bit demo fuse | [`0xe2E8105A7D3530944E88eC2e9F2Dad60408fC177`](https://robinhoodchain.blockscout.com/address/0xe2E8105A7D3530944E88eC2e9F2Dad60408fC177) | [exact match](https://repo.sourcify.dev/4663/0xe2E8105A7D3530944E88eC2e9F2Dad60408fC177) |

The 40, 48, 56 and 64-bit rungs were broken on mainnet with the bundled solver (Pollard rho on one laptop: 0.6 s, 0.7 s, 3 s
and 44 s), so `threatLevel()` reads 64 and the demo fuse qTSLAd has blown. qTSLA, at 128 bits, is armed.

These four breaks are classical calibration, made by the deployer on purpose; nothing quantum has been measured.
The quantum signal starts at the 128-bit rung, where qTSLA's fuse sits.

Proof that a fuse really locks, live on mainnet (`/api/state` runs the same calls): `transfer(0x…dEaD, 0)` on qTSLA is
accepted, while on the blown qTSLAd it reverts with `fuse blown: use commitMove`. qTSLAd was blown in
[`0x1dc9…7e59`](https://robinhoodchain.blockscout.com/tx/0x1dc9669a48f647d02443d75b0b75f2754700be348aa560644207458d0c4a7e59).

## What the contract checks before it accepts a rung

p is re-derived from the seed and must be prime and 7 mod 12; N must be prime, inside the Hasse bound, not equal to p
(anomalous) and with embedding degree above 20 (MOV); G and Q are re-derived by hash-to-curve and every earlier counter must
miss the curve; and N·G must be the point at infinity. Claims are commit then reveal (5 L1 blocks), and for 30 blocks after the
first valid reveal an earlier commit of the same key takes over, so a key copied from the mempool never wins.

## Layout

    tools/curves.py      rebuilds the ladder from the seed (Python 3 + pycryptodomex)
    tools/rho.c          parallel Pollard rho for rungs up to 64 bits
    engine/              contracts, tests (npx hardhat test), deploy and solve scripts
    data/ladder.json     every rung's p, b, N, G, Q and counters
    web/, src/server.mjs the site (Altura layout) and its API

## Check it yourself

    pip install pycryptodomex
    python3 tools/curves.py 0x000000000000000000004bd613d77291641361542468cc12ee1cbca186b73787 40,48,56,64
    cc -O3 -march=native -pthread -o rho tools/rho.c
    cd engine && npm install && npx hardhat test

The first command prints the same p, b, N, G and Q as `data/ladder.json` and the contract.

## Limits

Not audited. The rungs below about 120 bits are calibration: they fall to classical computers. The fuse has no recovery path
for holders who never registered a lock. Nothing here is investment advice.
