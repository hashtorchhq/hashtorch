#!/usr/bin/env python3
"""
Kanari ladder: nothing-up-my-sleeve toy curves, one per rung size n.

Every value is derived from a public seed with keccak256, so anyone can rebuild the ladder and nobody,
including whoever deploys it, knows the discrete log of Q to base G.

Curve family: y^2 = x^3 + b over F_p (j = 0, the secp256k1 family), p prime, p = 7 (mod 12):
  p = 1 (mod 3)  makes the six possible group orders computable exactly (Cornacchia), no point counting needed
  p = 3 (mod 4)  makes square roots one modexp: y = (x^3+b)^((p+1)/4)

Derivation (every hash is keccak256 over abi.encode-style 32-byte words, mirrored in KanariLadder.sol):
  p   = first ctr with  P(ctr) = (H("kanari.p", seed, n, ctr) mod 2^(n-1)) + 2^(n-1), adjusted to 7 mod 12, prime,
        and with at least one prime order among its six twists
  b   = first ctr with  b = H("kanari.b", seed, n, ctr) mod p, b != 0, whose curve order N is prime, N != p,
        and whose embedding degree is > 20
  G,Q = hash-to-curve(tag, seed, n): first ctr where x = H(tag, seed, n, ctr) mod p gives a square x^3+b;
        y = sqrt, and y is negated when the hash is odd so that y's parity follows the hash
"""
import json, sys, random, math
from Cryptodome.Hash import keccak as _k  # pip install pycryptodomex

def keccak(b):
    return _k.new(digest_bits=256, data=b).digest()

def H(*words):
    out = b""
    for w in words:
        if isinstance(w, str): w = int.from_bytes(keccak(w.encode()), "big")  # tags are hashed to a word
        out += int(w).to_bytes(32, "big")
    return int.from_bytes(keccak(out), "big")

def is_prime(n, rounds=40):
    if n < 2: return False
    for q in (2, 3, 5, 7, 11, 13, 17, 19, 23, 29, 31, 37):
        if n % q == 0: return n == q
    d, s = n - 1, 0
    while d % 2 == 0: d //= 2; s += 1
    rnd = random.Random(n)
    for _ in range(rounds):
        a = rnd.randrange(2, n - 1); x = pow(a, d, n)
        if x in (1, n - 1): continue
        for _ in range(s - 1):
            x = x * x % n
            if x == n - 1: break
        else: return False
    return True

# ---------- curve arithmetic (affine, enough for generation and checks) ----------
def add(P, Q, p):
    if P is None: return Q
    if Q is None: return P
    (x1, y1), (x2, y2) = P, Q
    if x1 == x2 and (y1 + y2) % p == 0: return None
    l = (3 * x1 * x1) * pow(2 * y1, -1, p) % p if P == Q else (y2 - y1) * pow(x2 - x1, -1, p) % p
    x3 = (l * l - x1 - x2) % p
    return (x3, (l * (x1 - x3) - y1) % p)

def mul(k, P, p):
    R = None
    while k:
        if k & 1: R = add(R, P, p)
        P = add(P, P, p); k >>= 1
    return R

# ---------- order of y^2 = x^3 + b: one of six values from 4p = t^2 + 3v^2 ----------
def sqrt_mod(a, p):  # p = 3 mod 4
    r = pow(a, (p + 1) // 4, p)
    return r if r * r % p == a % p else None

def cornacchia_4p(p):
    """t, v with t^2 + 3 v^2 = 4p (p = 1 mod 3)."""
    r = sqrt_mod((-3) % p, p)
    if r is None: raise ValueError("-3 is not a square")
    if r % 2 != 1: r = p - r        # need r = t (mod 2) with 4p = t^2 + 3v^2, t odd here
    a, b, lim = 2 * p, r, math.isqrt(4 * p)
    while b > lim: a, b = b, a % b
    t, rest = b, 4 * p - b * b
    if rest % 3: raise ValueError("no representation")
    v2 = rest // 3; v = math.isqrt(v2)
    if v * v != v2: raise ValueError("no representation")
    return t, v

def candidate_orders(p):
    t, v = cornacchia_4p(p)
    traces = {t, -t, (t + 3 * v) // 2, -(t + 3 * v) // 2, (t - 3 * v) // 2, -(t - 3 * v) // 2}
    return sorted(p + 1 - tr for tr in traces)

def point_from_x(x, b, p):
    y = sqrt_mod((x * x * x + b) % p, p)
    return None if y is None else (x, y)

def order_of_curve(b, p, cands, seed_int):
    """The one candidate N with N*P = O for a few random points P."""
    rnd = random.Random(seed_int)
    left = list(cands)
    for _ in range(8):
        while True:
            P = point_from_x(rnd.randrange(p), b, p)
            if P: break
        left = [N for N in left if mul(N, P, p) is None]
        if len(left) == 1: return left[0]
    raise ValueError("order not unique")

def embedding_ok(p, N, kmax=20):
    x = 1
    for _ in range(kmax):
        x = x * p % N
        if x == 1: return False
    return True

def hash_to_curve(tag, seed, n, b, p):
    ctr = 0
    while True:
        h = H(tag, seed, n, ctr); x = h % p
        P = point_from_x(x, b, p)
        if P:
            y = P[1] if h & 1 == 0 else (p - P[1]) % p   # parity of y follows the hash
            return (x, y), ctr
        ctr += 1

def make_prime(seed, n):
    ctr = 0
    while True:
        c = (H("kanari.p", seed, n, ctr) % (1 << (n - 1))) + (1 << (n - 1))
        c = c - (c % 12) + 7
        if c >= (1 << n): c -= 12
        # keep p only if one of its six possible orders is a usable prime (else no b can ever work)
        if is_prime(c) and any(is_prime(N) and N != c and embedding_ok(c, N) for N in candidate_orders(c)): return c, ctr
        ctr += 1

def make_rung(seed, n):
    p, pctr = make_prime(seed, n)
    cands = candidate_orders(p)
    bctr = 0
    while True:
        b = H("kanari.b", seed, n, bctr) % p
        if b:
            N = order_of_curve(b, p, cands, H("kanari.order", seed, n, bctr))
            if is_prime(N) and N != p and embedding_ok(p, N): break
        bctr += 1
    G, gctr = hash_to_curve("kanari.G", seed, n, b, p)
    Q, qctr = hash_to_curve("kanari.Q", seed, n, b, p)
    assert mul(N, G, p) is None and mul(N, Q, p) is None
    return {"n": n, "p": hex(p), "b": hex(b), "N": hex(N), "Gx": hex(G[0]), "Gy": hex(G[1]), "Qx": hex(Q[0]), "Qy": hex(Q[1]),
            "pctr": pctr, "bctr": bctr, "gctr": gctr, "qctr": qctr}

if __name__ == "__main__":
    seed = int(sys.argv[1], 16)
    sizes = [int(x) for x in sys.argv[2].split(",")] if len(sys.argv) > 2 else [40, 48, 56, 64, 80, 96, 112, 128, 144, 160, 192, 224, 256]
    out = {"seed": "0x" + seed.to_bytes(32, "big").hex(), "rungs": []}
    for n in sizes:
        r = make_rung(seed, n); out["rungs"].append(r)
        print(f"n={n:3d}  N bits={int(r['N'],16).bit_length()}  pctr={r['pctr']} bctr={r['bctr']} gctr={r['gctr']} qctr={r['qctr']}", file=sys.stderr)
    print(json.dumps(out, indent=1))
