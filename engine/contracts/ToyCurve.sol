// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title ToyCurve
/// @notice Arithmetic on y^2 = x^3 + b over F_p (j = 0, the secp256k1 family) for any prime p below 2^256,
///         plus the number theory the ladder needs: modexp, Miller-Rabin, integer square root.
/// @dev Jacobian coordinates (X, Y, Z): x = X/Z^2, y = Y/Z^3, Z = 0 is the point at infinity. No inversions.
library ToyCurve {
    struct J { uint256 x; uint256 y; uint256 z; }

    function modexp(uint256 base, uint256 e, uint256 m) internal view returns (uint256 r) {
        assembly {
            let f := mload(0x40)
            mstore(f, 0x20) mstore(add(f, 0x20), 0x20) mstore(add(f, 0x40), 0x20)
            mstore(add(f, 0x60), base) mstore(add(f, 0x80), e) mstore(add(f, 0xa0), m)
            if iszero(staticcall(gas(), 0x05, f, 0xc0, f, 0x20)) { revert(0, 0) }
            r := mload(f)
        }
    }

    function sub(uint256 a, uint256 b, uint256 p) private pure returns (uint256) { return addmod(a, p - b, p); }

    function dbl(J memory P, uint256 p) internal pure returns (J memory R) {
        if (P.z == 0 || P.y == 0) return J(0, 0, 0);
        uint256 A = mulmod(P.x, P.x, p);
        uint256 B = mulmod(P.y, P.y, p);
        uint256 C = mulmod(B, B, p);
        uint256 t = addmod(P.x, B, p);
        uint256 D = mulmod(2, sub(sub(mulmod(t, t, p), A, p), C, p), p);
        uint256 E = mulmod(3, A, p);
        uint256 F = mulmod(E, E, p);
        R.x = sub(F, mulmod(2, D, p), p);
        R.y = sub(mulmod(E, sub(D, R.x, p), p), mulmod(8, C, p), p);
        R.z = mulmod(mulmod(2, P.y, p), P.z, p);
    }

    /// @dev P (Jacobian) + (qx, qy) (affine, not infinity)
    function addAffine(J memory P, uint256 qx, uint256 qy, uint256 p) internal pure returns (J memory R) {
        if (P.z == 0) return J(qx, qy, 1);
        uint256 z1z1 = mulmod(P.z, P.z, p);
        uint256 u2 = mulmod(qx, z1z1, p);
        uint256 s2 = mulmod(mulmod(qy, P.z, p), z1z1, p);
        uint256 h = sub(u2, P.x, p);
        uint256 r = mulmod(2, sub(s2, P.y, p), p);
        if (h == 0) return r == 0 ? dbl(J(qx, qy, 1), p) : J(0, 0, 0);
        uint256 hh = mulmod(h, h, p);
        uint256 i = mulmod(4, hh, p);
        uint256 j = mulmod(h, i, p);
        uint256 v = mulmod(P.x, i, p);
        R.x = sub(sub(mulmod(r, r, p), j, p), mulmod(2, v, p), p);
        R.y = sub(mulmod(r, sub(v, R.x, p), p), mulmod(mulmod(2, P.y, p), j, p), p);
        uint256 zh = addmod(P.z, h, p);
        R.z = sub(sub(mulmod(zh, zh, p), z1z1, p), hh, p);
    }

    /// @notice k * (gx, gy), left to right double and add.
    function mul(uint256 k, uint256 gx, uint256 gy, uint256 p) internal pure returns (J memory R) {
        if (k == 0) return J(0, 0, 0);
        uint256 bit = 255;
        while ((k >> bit) & 1 == 0) bit--;
        R = J(gx, gy, 1);
        while (bit > 0) {
            bit--;
            R = dbl(R, p);
            if ((k >> bit) & 1 == 1) R = addAffine(R, gx, gy, p);
        }
    }

    /// @notice Jacobian R equals affine (x, y)
    function eqAffine(J memory R, uint256 x, uint256 y, uint256 p) internal pure returns (bool) {
        if (R.z == 0) return false;
        uint256 z2 = mulmod(R.z, R.z, p);
        return R.x == mulmod(x, z2, p) && R.y == mulmod(y, mulmod(z2, R.z, p), p);
    }

    function onCurve(uint256 x, uint256 y, uint256 b, uint256 p) internal pure returns (bool) {
        return x < p && y < p && mulmod(y, y, p) == addmod(mulmod(mulmod(x, x, p), x, p), b, p);
    }

    /// @notice Miller-Rabin with bases derived from keccak(n, i); error below 4^-rounds.
    function isPrime(uint256 n, uint256 rounds) internal view returns (bool) {
        if (n < 2) return false;
        uint8[12] memory small = [2, 3, 5, 7, 11, 13, 17, 19, 23, 29, 31, 37];
        for (uint256 i; i < 12; i++) { if (n % small[i] == 0) return n == small[i]; }
        uint256 d = n - 1; uint256 s;
        while (d & 1 == 0) { d >>= 1; s++; }
        for (uint256 i; i < rounds; i++) {
            uint256 a = 2 + uint256(keccak256(abi.encode(n, i))) % (n - 3);
            uint256 x = modexp(a, d, n);
            if (x == 1 || x == n - 1) continue;
            bool witness = true;
            for (uint256 r = 1; r < s; r++) {
                x = mulmod(x, x, n);
                if (x == n - 1) { witness = false; break; }
            }
            if (witness) return false;
        }
        return true;
    }

    function isqrt(uint256 x) internal pure returns (uint256 y) {
        if (x == 0) return 0;
        uint256 z = (x >> 1) + 1; y = x;
        while (z < y) { y = z; z = (x / z + z) >> 1; }
    }
}
