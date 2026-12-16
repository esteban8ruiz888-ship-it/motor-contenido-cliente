import { describe, expect, it } from "vitest";
import { ageBucketFor, dueBuckets } from "../../src/metrics/buckets.ts";

const MIN = 60_000;
const H = 60 * MIN;
const D = 24 * H;
const pub = new Date("2026-11-01T10:00:00Z");
const at = (ms: number) => new Date(pub.getTime() + ms);

describe("ageBucketFor", () => {
  const cases: [string, number, string | null][] = [
    ["just before 1h window", 44 * MIN, null],
    ["1h lower edge", 45 * MIN, "1h"],
    ["1h upper edge", 120 * MIN, "1h"],
    ["just after 1h window", 121 * MIN, null],
    ["just before 24h", 20 * H - MIN, null],
    ["24h lower edge", 20 * H, "24h"],
    ["24h upper edge", 30 * H, "24h"],
    ["just after 24h", 30 * H + MIN, null],
    ["just before 72h", 60 * H - MIN, null],
    ["72h lower edge", 60 * H, "72h"],
    ["72h upper edge", 84 * H, "72h"],
    ["just after 72h", 84 * H + MIN, null],
    ["just before 7d", 6 * D - MIN, null],
    ["7d lower edge", 6 * D, "7d"],
    ["7d upper edge", 8 * D, "7d"],
    ["just after 7d", 8 * D + MIN, null],
    ["just before 30d", 28 * D - MIN, null],
    ["30d lower edge", 28 * D, "30d"],
    ["30d upper edge", 32 * D, "30d"],
    ["just after 30d", 32 * D + MIN, null],
    ["captured before publication", -H, null],
    ["very old", 400 * D, null],
  ];
  for (const [name, age, expected] of cases) {
    it(name, () => expect(ageBucketFor(pub, at(age))).toBe(expected));
  }
});

describe("dueBuckets", () => {
  it("lists the bucket whose window contains now", () => {
    expect(dueBuckets(pub, at(25 * H), [])).toEqual(["24h"]);
  });
  it("omits buckets already captured", () => {
    expect(dueBuckets(pub, at(25 * H), ["24h"])).toEqual([]);
  });
  it("returns nothing outside every window", () => {
    expect(dueBuckets(pub, at(10 * H), [])).toEqual([]);
  });
  it("keeps other buckets that were captured earlier from blocking this one", () => {
    expect(dueBuckets(pub, at(7 * D), ["1h", "24h", "72h"])).toEqual(["7d"]);
  });
});
