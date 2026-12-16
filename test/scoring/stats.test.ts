import { describe, expect, it } from "vitest";
import {
  clamp,
  hashString,
  isNum,
  median,
  medianCi,
  pickWeighted,
  quantile,
  round,
  seededRandom,
} from "../../src/scoring/stats.ts";

describe("isNum", () => {
  it("accepts only finite numbers", () => {
    expect(isNum(1)).toBe(true);
    expect(isNum(0)).toBe(true);
    expect(isNum(NaN)).toBe(false);
    expect(isNum(Infinity)).toBe(false);
    expect(isNum(null)).toBe(false);
    expect(isNum(undefined)).toBe(false);
    expect(isNum("3")).toBe(false);
  });
});

describe("median", () => {
  it("handles odd length", () => expect(median([3, 1, 2])).toBe(2));
  it("handles even length", () => expect(median([4, 1, 3, 2])).toBe(2.5));
  it("returns null for empty input", () => expect(median([])).toBeNull());
  it("ignores null and non-finite values", () => {
    expect(median([1, null, NaN, 3, undefined, Infinity])).toBe(2);
    expect(median([null, NaN])).toBeNull();
  });
});

describe("quantile / clamp / round", () => {
  it("interpolates quantiles", () => {
    expect(quantile([1, 2, 3, 4, 5], 0)).toBe(1);
    expect(quantile([1, 2, 3, 4, 5], 1)).toBe(5);
    expect(quantile([1, 2, 3, 4], 0.5)).toBe(2.5);
    expect(quantile([], 0.5)).toBeNull();
  });
  it("clamps", () => {
    expect(clamp(5, 0, 3)).toBe(3);
    expect(clamp(-1, 0, 3)).toBe(0);
    expect(clamp(2, 0, 3)).toBe(2);
  });
  it("rounds to digits", () => {
    expect(round(1.23456)).toBe(1.235);
    expect(round(1.23456, 1)).toBe(1.2);
  });
});

describe("medianCi", () => {
  it("returns null for empty input", () => expect(medianCi([])).toBeNull());
  it("widens to [min, max] on a tiny sample", () => {
    expect(medianCi([3, 1, 2])).toEqual({ lo: 1, hi: 3 });
    expect(medianCi([1, 2, 3, 4, 5])).toEqual({ lo: 1, hi: 5 });
  });
  it("uses order statistics on a larger sample", () => {
    const values = Array.from({ length: 20 }, (_, i) => i + 1);
    expect(medianCi(values, 0.9)).toEqual({ lo: 6, hi: 15 });
  });
  it("is wider at higher confidence", () => {
    const values = Array.from({ length: 40 }, (_, i) => i + 1);
    const a = medianCi(values, 0.8)!;
    const b = medianCi(values, 0.95)!;
    expect(b.hi - b.lo).toBeGreaterThan(a.hi - a.lo);
  });
  it("ignores non-finite values", () => {
    expect(medianCi([null, 5, NaN])).toEqual({ lo: 5, hi: 5 });
  });
});

describe("hashString / seededRandom", () => {
  it("hashes deterministically (FNV-1a 32-bit)", () => {
    expect(hashString("")).toBe(0x811c9dc5);
    expect(hashString("a")).toBe(0xe40c292c);
    expect(hashString("abc")).toBe(hashString("abc"));
  });
  it("is deterministic for the same seed", () => {
    const a = seededRandom(42);
    const b = seededRandom(42);
    const seqA = [a(), a(), a(), a()];
    const seqB = [b(), b(), b(), b()];
    expect(seqA).toEqual(seqB);
    expect(seededRandom("day-1")()).toBe(seededRandom("day-1")());
  });
  it("differs across seeds and stays in [0,1)", () => {
    expect(seededRandom(1)()).not.toBe(seededRandom(2)());
    const r = seededRandom("x");
    for (let i = 0; i < 200; i++) {
      const v = r();
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });
});

describe("pickWeighted", () => {
  const options = [
    { value: "a", weight: 1 },
    { value: "b", weight: 0 },
    { value: "c", weight: 3 },
  ];
  it("with explore 0 never picks weight <= 0 and follows weights", () => {
    const rand = seededRandom(7);
    const counts: Record<string, number> = { a: 0, b: 0, c: 0 };
    for (let i = 0; i < 2000; i++) counts[pickWeighted(options, rand, 0)!.value]!++;
    expect(counts.b).toBe(0);
    expect(counts.c!).toBeGreaterThan(counts.a! * 2);
  });
  it("with explore 1 reaches every option, including weight 0", () => {
    const rand = seededRandom(7);
    const seen = new Set<string>();
    for (let i = 0; i < 500; i++) seen.add(pickWeighted(options, rand, 1)!.value);
    expect(seen).toEqual(new Set(["a", "b", "c"]));
  });
  it("is deterministic for the same seed", () => {
    const a = pickWeighted(options, seededRandom(9));
    const b = pickWeighted(options, seededRandom(9));
    expect(a).toEqual(b);
  });
  it("returns null for empty options", () => {
    expect(pickWeighted([], seededRandom(1))).toBeNull();
  });
  it("falls back to uniform when no weight is positive", () => {
    const r = pickWeighted([{ value: "x", weight: 0 }], seededRandom(1), 0);
    expect(r?.value).toBe("x");
  });
});
