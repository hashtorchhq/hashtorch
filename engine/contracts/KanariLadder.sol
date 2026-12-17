// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import { ToyCurve } from "./ToyCurve.sol";

interface IERC20 {
    function transfer(address, uint256) external returns (bool);
    function transferFrom(address, address, uint256) external returns (bool);
}

/// @title KanariLadder
/// @notice A ladder of discrete-log locks, one toy curve per size n (40, 48, ... 256 bits), all derived from one
///         public seed so that nobody, the deployer included, knows k with k*G = Q. Whoever proves k for a rung
///         breaks it: threatLevel() becomes the highest n ever broken, and any contract can read it.
/// @dev Registration re-derives p, b, G and Q from the seed and checks every property on chain: p prime and
///      7 mod 12, N prime and inside the Hasse bound, N != p (not anomalous), embedding degree above 20 (no MOV
///      shortcut), G and Q from hash-to-curve with the first counter that lands on the curve, and N*G = O.
///      Claims are commit then reveal: commit keccak(n, k, solver), reveal at least REVEAL_DELAY blocks later.
///      For CLAIM_WINDOW blocks after the first valid reveal, a reveal backed by an earlier commit takes over,
///      so copying a k seen in the mempool never wins.
contract KanariLadder {
    using ToyCurve for ToyCurve.J;

    struct Rung {
        uint256 p; uint256 b; uint256 N;
        uint256 gx; uint256 gy; uint256 qx; uint256 qy;
        uint256 key;              // k, once broken
        address solver;
        uint64 brokenAt;          // timestamp of the first valid reveal
        uint64 windowEnd;         // block after which the winner is final
        uint64 winnerCommit;      // commit block of the current winner
        uint256 bounty;           // USDG waiting for the solver
        bool paid;
    }

    bytes32 public immutable seed;
    IERC20 public immutable usdg;
    uint256 public constant REVEAL_DELAY = 5;
    uint256 public constant CLAIM_WINDOW = 30;
    uint256 public constant MR_ROUNDS = 24;

    mapping(uint256 => Rung) internal rungs;
    uint256[] public sizes;
    mapping(bytes32 => uint256) public commitBlock;
    uint256 public threatLevel;

    event RungRegistered(uint256 indexed n, uint256 p, uint256 N);
    event Committed(bytes32 indexed h, address indexed by, uint256 blockNumber);
    event Broken(uint256 indexed n, address indexed solver, uint256 key, uint256 commitBlock);
    event Funded(uint256 indexed n, address indexed from, uint256 amount);
    event BountyPaid(uint256 indexed n, address indexed solver, uint256 amount);

    constructor(bytes32 seed_, IERC20 usdg_) { seed = seed_; usdg = usdg_; }

    // ---------------- derivation, identical to tools/curves.py ----------------
    function H(string memory tag, uint256 n, uint256 ctr) public view returns (uint256) {
        return uint256(keccak256(abi.encode(keccak256(bytes(tag)), seed, n, ctr)));
    }

    function derivePrime(uint256 n, uint256 pctr) public view returns (uint256 c) {
        require(n >= 32 && n <= 256 && n % 8 == 0, "size");
        uint256 top = 1 << (n - 1);
        c = (H("kanari.p", n, pctr) % top) + top;
        require(c <= type(uint256).max - 7, "edge");
        c = c - (c % 12) + 7;
        if (n < 256 && c >= (1 << n)) c -= 12;
    }

    function hashToCurve(string memory tag, uint256 n, uint256 b, uint256 p, uint256 ctr) internal view returns (uint256 x, uint256 y) {
        uint256 e = (p - 1) / 2;
        for (uint256 i; i < ctr; i++) {   // every earlier counter must miss the curve
            uint256 xi = H(tag, n, i) % p;
            uint256 vi = addmod(mulmod(mulmod(xi, xi, p), xi, p), b, p);
            require(vi != 0 && ToyCurve.modexp(vi, e, p) == p - 1, "ctr not first");
        }
        uint256 h = H(tag, n, ctr);
        x = h % p;
        uint256 v = addmod(mulmod(mulmod(x, x, p), x, p), b, p);
        y = ToyCurve.modexp(v, (p + 1) / 4, p);
        require(mulmod(y, y, p) == v, "not on curve");
        if (h & 1 == 1 && y != 0) y = p - y;
    }

    // ---------------- registration: anyone, fully checked ----------------
    function register(uint256 n, uint256 pctr, uint256 bctr, uint256 gctr, uint256 qctr, uint256 N) external {
        require(rungs[n].p == 0, "exists");
        uint256 p = derivePrime(n, pctr);
        require(p % 12 == 7 && ToyCurve.isPrime(p, MR_ROUNDS), "p");
        uint256 b = H("kanari.b", n, bctr) % p;
        require(b != 0, "b");
        require(N != p && ToyCurve.isPrime(N, MR_ROUNDS), "N");
        uint256 t = p + 1 > N ? p + 1 - N : N - (p + 1);
        require(t <= 2 * ToyCurve.isqrt(p) + 2, "hasse");
        uint256 x = 1;
        for (uint256 k = 1; k <= 20; k++) { x = mulmod(x, p, N); require(x != 1, "embedding"); }
        (uint256 gx, uint256 gy) = hashToCurve("kanari.G", n, b, p, gctr);
        (uint256 qx, uint256 qy) = hashToCurve("kanari.Q", n, b, p, qctr);
        require(ToyCurve.mul(N, gx, gy, p).z == 0, "order");   // N prime, N*G = O, N > 4 sqrt p  =>  #E = N
        Rung storage r = rungs[n];
        (r.p, r.b, r.N, r.gx, r.gy, r.qx, r.qy) = (p, b, N, gx, gy, qx, qy);
        sizes.push(n);
        emit RungRegistered(n, p, N);
    }

    // ---------------- bounty ----------------
    function fund(uint256 n, uint256 amount) external {
        Rung storage r = rungs[n];
        require(r.p != 0 && !r.paid, "closed");
        require(usdg.transferFrom(msg.sender, address(this), amount), "transfer");
        r.bounty += amount;
        emit Funded(n, msg.sender, amount);
    }

    // ---------------- claims ----------------
    function commitHash(uint256 n, uint256 k, address solver) public pure returns (bytes32) { return keccak256(abi.encode(n, k, solver)); }

    function commit(bytes32 h) external {
        if (commitBlock[h] == 0) { commitBlock[h] = block.number; emit Committed(h, msg.sender, block.number); }
    }

    function reveal(uint256 n, uint256 k) external {
        Rung storage r = rungs[n];
        require(r.p != 0, "no rung");
        uint256 cb = commitBlock[commitHash(n, k, msg.sender)];
        require(cb != 0 && block.number >= cb + REVEAL_DELAY, "commit");
        require(k > 0 && k < r.N && ToyCurve.mul(k, r.gx, r.gy, r.p).eqAffine(r.qx, r.qy, r.p), "wrong key");
        if (r.solver == address(0)) {
            r.brokenAt = uint64(block.timestamp);
            r.windowEnd = uint64(block.number + CLAIM_WINDOW);
            if (n > threatLevel) threatLevel = n;
        } else {
            require(block.number <= r.windowEnd && cb < r.winnerCommit, "later");
        }
        (r.solver, r.key, r.winnerCommit) = (msg.sender, k, uint64(cb));
        emit Broken(n, msg.sender, k, cb);
    }

    function claim(uint256 n) external {
        Rung storage r = rungs[n];
        require(r.solver != address(0) && block.number > r.windowEnd && !r.paid, "not final");
        r.paid = true;
        uint256 amt = r.bounty; r.bounty = 0;
        if (amt > 0) require(usdg.transfer(r.solver, amt), "transfer");
        emit BountyPaid(n, r.solver, amt);
    }

    // ---------------- views ----------------
    function rung(uint256 n) external view returns (Rung memory) { return rungs[n]; }
    function brokenAt(uint256 n) external view returns (uint256) { return rungs[n].brokenAt; }
    function rungCount() external view returns (uint256) { return sizes.length; }
}
