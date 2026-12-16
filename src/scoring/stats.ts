export function isNum(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v);
}

function cleanSorted(values: readonly unknown[]): number[] {
  return values.filter(isNum).sort((a, b) => a - b);
}

export function quantile(values: readonly unknown[], q: number): number | null {
  const s = cleanSorted(values);
  if (s.length === 0) return null;
  const pos = clamp(q, 0, 1) * (s.length - 1);
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  const a = s[lo] as number;
  const b = s[hi] as number;
  return a + (b - a) * (pos - lo);
}

export function median(values: readonly unknown[]): number | null {
  return quantile(values, 0.5);
}

export function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

export function round(v: number, digits = 3): number {
  const f = 10 ** digits;
  return Math.round(v * f) / f;
}

/** P(X <= k) for X ~ Binomial(n, 1/2). */
function binomialCdfHalf(n: number, k: number): number {
  if (k < 0) return 0;
  let term = 0.5 ** n; // C(n,0) / 2^n
  let sum = term;
  for (let i = 1; i <= Math.min(k, n); i++) {
    term = (term * (n - i + 1)) / i;
    sum += term;
  }
  return Math.min(1, sum);
}

/**
 * Distribution-free confidence interval for the median (order statistics /
 * sign test). Falls back to [min, max] when the sample is too small.
 */
export function medianCi(
  values: readonly unknown[],
  confidence = 0.9,
): { lo: number; hi: number } | null {
  const s = cleanSorted(values);
  const n = s.length;
  if (n === 0) return null;
  const alpha = 1 - confidence;
  let k = 1;
  // Largest k (1-indexed) with P(X <= k-1) <= alpha/2.
  if (binomialCdfHalf(n, 0) > alpha / 2) {
    return { lo: s[0] as number, hi: s[n - 1] as number };
  }
  while (k + 1 <= n / 2 && binomialCdfHalf(n, k) <= alpha / 2) k++;
  return { lo: s[k - 1] as number, hi: s[n - k] as number };
}

/** FNV-1a 32-bit. */
export function hashString(str: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/** mulberry32 PRNG; returns floats in [0, 1). */
export function seededRandom(seed: number | string): () => number {
  let a = (typeof seed === "string" ? hashString(seed) : seed) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * With probability `explore` picks uniformly; otherwise proportional to weight.
 * Options with weight <= 0 are only reachable by exploration.
 */
export function pickWeighted<T extends { weight: number }>(
  options: readonly T[],
  rand: () => number,
  explore = 0.2,
): T | null {
  if (options.length === 0) return null;
  const uniform = (): T => options[Math.min(options.length - 1, Math.floor(rand() * options.length))] as T;
  const total = options.reduce((acc, o) => acc + Math.max(0, o.weight), 0);
  if (total <= 0 || rand() < explore) return uniform();
  let r = rand() * total;
  for (const o of options) {
    const w = Math.max(0, o.weight);
    if (w === 0) continue;
    if (r < w) return o;
    r -= w;
  }
  return options.filter((o) => o.weight > 0).at(-1) ?? uniform();
}
