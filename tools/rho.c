// Kanari solver: parallel Pollard rho with distinguished points for y^2 = x^3 + b over F_p, p and N below 2^64.
// Finds k with k*G = Q. Usage: ./rho p b N Gx Gy Qx Qy [threads]   (numbers in hex or decimal)
// Build: cc -O3 -march=native -pthread rho.c -o rho
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <pthread.h>
#include <time.h>

typedef unsigned __int128 u128;
typedef uint64_t u64;
static u64 P, B, N;
typedef struct { u64 x, y; int inf; } pt;

static inline u64 addm(u64 a, u64 b, u64 m) { u64 s = a + b; if (s < a || s >= m) s -= m; return s; }
static inline u64 subm(u64 a, u64 b, u64 m) { return a >= b ? a - b : a + (m - b); }
static inline u64 mulm(u64 a, u64 b, u64 m) { return (u64)((u128)a * b % m); }
static u64 invm(u64 a, u64 m) {  // a^-1 mod m, extended Euclid
  __int128 t = 0, nt = 1, r = m, nr = a % m;
  while (nr) { __int128 q = r / nr, tmp = t - q * nt; t = nt; nt = tmp; tmp = r - q * nr; r = nr; nr = tmp; }
  if (t < 0) t += m; return (u64)t;
}
static pt padd(pt a, pt b) {
  if (a.inf) return b; if (b.inf) return a;
  u64 l;
  if (a.x == b.x) { if (addm(a.y, b.y, P) == 0) return (pt){0, 0, 1}; l = mulm(mulm(3, mulm(a.x, a.x, P), P), invm(addm(a.y, a.y, P), P), P); }
  else l = mulm(subm(b.y, a.y, P), invm(subm(b.x, a.x, P), P), P);
  u64 x = subm(subm(mulm(l, l, P), a.x, P), b.x, P);
  return (pt){x, subm(mulm(l, subm(a.x, x, P), P), a.y, P), 0};
}
static pt pmul(u64 k, pt a) { pt r = {0, 0, 1}; while (k) { if (k & 1) r = padd(r, a); a = padd(a, a); k >>= 1; } return r; }

#define R 32          // r-adding walk multipliers
#define W 256         // walks per thread (batch inversion)
static pt G, Q, M[R]; static u64 MC[R], MD[R];
static u64 DPMASK; static volatile int done = 0; static u64 answer = 0;
static u64 rng_state = 0x9e3779b97f4a7c15ULL;
static pthread_mutex_t mu = PTHREAD_MUTEX_INITIALIZER;
static u64 rnd(u64 *s) { *s ^= *s << 13; *s ^= *s >> 7; *s ^= *s << 17; return *s; }

// distinguished point table: open addressing on x
#define TBITS 24
typedef struct { u64 x, y, a, b; int used; } ent;
static ent *T; static u64 dps = 0, steps_total = 0;

static void record(u64 x, u64 y, u64 a, u64 b) {
  pthread_mutex_lock(&mu);
  u64 h = (x * 0x9E3779B97F4A7C15ULL) >> (64 - TBITS);
  while (T[h].used && T[h].x != x) h = (h + 1) & ((1ULL << TBITS) - 1);
  if (!T[h].used) { T[h] = (ent){x, y, a, b, 1}; dps++; }
  else if (!done) {
    ent e = T[h]; u64 num, den;
    if (e.y == y) { num = subm(e.a, a, N); den = subm(b, e.b, N); }          // aG+bQ = a'G+b'Q
    else { num = N - addm(e.a, a, N); if (num == N) num = 0; den = addm(e.b, b, N); }  // aG+bQ = -(a'G+b'Q)
    if (den) { u64 k = mulm(num, invm(den, N), N); pt t = pmul(k, G);
      if (!t.inf && t.x == Q.x && t.y == Q.y) { answer = k; done = 1; } }
  }
  pthread_mutex_unlock(&mu);
}

static void fresh(pt *r, u64 *a, u64 *b, u64 *s) {
  do { *a = rnd(s) % N; *b = rnd(s) % N; *r = padd(pmul(*a, G), pmul(*b, Q)); } while (r->inf);
}

static void *worker(void *arg) {
  u64 s = rng_state ^ (u64)(uintptr_t)arg * 0x2545F4914F6CDD1DULL; if (!s) s = 1;
  pt r[W]; u64 a[W], b[W], dx[W], pre[W]; int j[W];
  for (int i = 0; i < W; i++) fresh(&r[i], &a[i], &b[i], &s);
  u64 local = 0;
  while (!done) {
    // batch inversion of (M_j.x - r.x) for all walks
    u64 acc = 1;
    for (int i = 0; i < W; i++) {
      j[i] = (int)(r[i].x % R);
      if (M[j[i]].x == r[i].x) { fresh(&r[i], &a[i], &b[i], &s); j[i] = (int)(r[i].x % R); }
      dx[i] = subm(M[j[i]].x, r[i].x, P); pre[i] = acc; acc = mulm(acc, dx[i], P);
    }
    u64 inv = invm(acc, P);
    for (int i = W - 1; i >= 0; i--) {
      u64 di = mulm(inv, pre[i], P); inv = mulm(inv, dx[i], P);
      pt m = M[j[i]];
      u64 l = mulm(subm(m.y, r[i].y, P), di, P);
      u64 x = subm(subm(mulm(l, l, P), r[i].x, P), m.x, P);
      u64 y = subm(mulm(l, subm(r[i].x, x, P), P), r[i].y, P);
      r[i].x = x; r[i].y = y; a[i] = addm(a[i], MC[j[i]], N); b[i] = addm(b[i], MD[j[i]], N);
      if ((x & DPMASK) == 0) { record(x, y, a[i], b[i]); fresh(&r[i], &a[i], &b[i], &s); }
    }
    local += W;
    if ((local & ((1 << 22) - 1)) < W) { pthread_mutex_lock(&mu); steps_total += 1 << 22; pthread_mutex_unlock(&mu); }
  }
  return 0;
}

int main(int c, char **v) {
  if (c < 8) { fprintf(stderr, "usage: rho p b N Gx Gy Qx Qy [threads]\n"); return 1; }
  P = strtoull(v[1], 0, 0); B = strtoull(v[2], 0, 0); N = strtoull(v[3], 0, 0);
  G = (pt){strtoull(v[4], 0, 0), strtoull(v[5], 0, 0), 0}; Q = (pt){strtoull(v[6], 0, 0), strtoull(v[7], 0, 0), 0};
  int th = c > 8 ? atoi(v[8]) : 8;
  int nb = 64 - __builtin_clzll(N), dpb = nb / 4 - 2; if (dpb < 4) dpb = 4; DPMASK = (1ULL << dpb) - 1;
  rng_state ^= (u64)time(0) ^ P;
  for (int i = 0; i < R; i++) { MC[i] = rnd(&rng_state) % N; MD[i] = rnd(&rng_state) % N; M[i] = padd(pmul(MC[i], G), pmul(MD[i], Q)); }
  T = calloc(1ULL << TBITS, sizeof(ent));
  fprintf(stderr, "rho: %d-bit group, %d threads x %d walks, dp bits %d\n", nb, th, W, dpb);
  time_t t0 = time(0); pthread_t ts[64];
  for (int i = 0; i < th; i++) pthread_create(&ts[i], 0, worker, (void *)(uintptr_t)(i + 1));
  for (int i = 0; i < th; i++) pthread_join(ts[i], 0);
  printf("0x%llx\n", (unsigned long long)answer);
  fprintf(stderr, "found in %lds, %llu distinguished points\n", (long)(time(0) - t0), (unsigned long long)dps);
  return 0;
}
