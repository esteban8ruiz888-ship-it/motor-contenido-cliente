import { describe, expect, it } from "vitest";
import {
  competitorAttribution,
  featureAttribution,
  lengthBucket,
  slotBucket,
  type AttributionRow,
} from "../../src/learn/attribution.ts";

const rowsOf = (value: string, xs: number[]): AttributionRow[] => xs.map((x) => ({ x, features: { format: value } }));

// 29 rows; sorted, the 15th value is exactly 1.0, so the overall median is 1.
const DATA: AttributionRow[] = [
  ...rowsOf("W", [3, 3, 3, 3, 3]),
  ...rowsOf("L", [0.2, 0.2, 0.2, 0.2, 0.2]),
  ...rowsOf("U", [0.8, 1.0, 1.2, 1.4, 1.5]),
  ...rowsOf("D", [0.5, 0.7, 0.8, 1.0, 1.2]),
  ...rowsOf("F", [0.9, 0.95, 1.0, 1.05, 1.1]),
  ...rowsOf("G", [1, 1, 1, 1]),
];

describe("featureAttribution", () => {
  const result = featureAttribution(DATA, { dimensions: ["format"] });
  const stat = (v: string) => {
    const s = result.stats.find((x) => x.value === v);
    if (!s) throw new Error(`no stat for ${v}`);
    return s;
  };

  it("computes the overall median and per-value n, median and lift", () => {
    expect(result.overallMedian).toBe(1);
    expect(result.n).toBe(29);
    expect(stat("W")).toMatchObject({ dimension: "format", n: 5, medianX: 3, lift: 3 });
    expect(stat("U")).toMatchObject({ n: 5, medianX: 1.2, lift: 1.2 });
  });

  it("clear_win only when the whole interval is above the overall median", () => {
    expect(stat("W").verdict).toBe("clear_win");
    expect(stat("W").ci).toEqual({ lo: 3, hi: 3 });
    // lift 1.2 but the interval [0.8, 1.5] crosses the overall median
    expect(stat("U").verdict).toBe("leaning_up");
  });

  it("clear_loss only when the whole interval is below the overall median", () => {
    expect(stat("L").verdict).toBe("clear_loss");
    expect(stat("D").verdict).toBe("leaning_down");
  });

  it("flat when lift is within 0.9 and 1.1 and the interval crosses", () => {
    expect(stat("F").verdict).toBe("flat");
  });

  it("is a gap at n = 4 and not at n = 5", () => {
    expect(stat("G")).toMatchObject({ n: 4, verdict: "gap" });
    expect(stat("F").n).toBe(5);
    expect(stat("F").verdict).not.toBe("gap");
  });

  it("honours a custom minN", () => {
    const r = featureAttribution(DATA, { dimensions: ["format"], minN: 4 });
    expect(r.stats.find((s) => s.value === "G")?.verdict).not.toBe("gap");
    const r6 = featureAttribution(DATA, { dimensions: ["format"], minN: 6 });
    expect(r6.stats.every((s) => s.verdict === "gap")).toBe(true);
  });

  it("every stat has one plain line and gap lines start with GAP:", () => {
    for (const s of result.stats) {
      expect(s.line).not.toContain("\n");
      expect(s.line.length).toBeGreaterThan(10);
      expect(s.line.startsWith("GAP:")).toBe(s.verdict === "gap");
    }
  });

  it("skips rows that lack a dimension and ignores dimensions not requested", () => {
    const rows: AttributionRow[] = [
      ...rowsOf("W", [3, 3, 3, 3, 3]),
      { x: 1, features: { pillar: "p" } },
      { x: 1, features: { format: null } },
    ];
    const r = featureAttribution(rows, { dimensions: ["format"] });
    expect(r.stats.map((s) => s.dimension)).toEqual(["format"]);
    expect(r.stats[0]?.n).toBe(5);
  });

  it("returns no lift when there is no data", () => {
    const r = featureAttribution([], {});
    expect(r.overallMedian).toBeNull();
    expect(r.stats).toEqual([]);
  });

  it("orders stats by dimension then value", () => {
    const rows: AttributionRow[] = [
      { x: 1, features: { pillar: "b", format: "z" } },
      { x: 1, features: { pillar: "a", format: "y" } },
    ];
    const r = featureAttribution(rows, {});
    expect(r.stats.map((s) => `${s.dimension}:${s.value}`)).toEqual(["pillar:a", "pillar:b", "format:y", "format:z"]);
  });
});

describe("competitorAttribution", () => {
  it("groups classified outliers by hook, format, angle and cta using x", () => {
    const outliers = Array.from({ length: 6 }, (_, i) => ({
      x: 2 + i * 0.1,
      hookPattern: "list",
      format: "talking_head",
      angle: "tutorial",
      ctaType: "follow",
    }));
    outliers.push({ x: 9, hookPattern: "story", format: "reaction", angle: "news", ctaType: "link" });
    const r = competitorAttribution(outliers);
    expect(r.stats.map((s) => s.dimension).sort()).toEqual([
      "angle", "angle", "cta_type", "cta_type", "format", "format", "hook_pattern", "hook_pattern",
    ]);
    const list = r.stats.find((s) => s.dimension === "hook_pattern" && s.value === "list");
    expect(list).toMatchObject({ n: 6, verdict: expect.any(String) });
    expect(r.stats.find((s) => s.dimension === "hook_pattern" && s.value === "story")?.verdict).toBe("gap");
  });
});

describe("lengthBucket", () => {
  it.each([
    [0, "0-15s"],
    [14.9, "0-15s"],
    [15, "15-30s"],
    [29.9, "15-30s"],
    [30, "30-45s"],
    [45, "45-60s"],
    [59.9, "45-60s"],
    [60, "60-90s"],
    [89.9, "60-90s"],
    [90, "90s+"],
    [400, "90s+"],
  ])("%s seconds -> %s", (s, bucket) => {
    expect(lengthBucket(s)).toBe(bucket);
  });
});

describe("slotBucket", () => {
  const at = (hh: string) => new Date(`2026-11-15T${hh}:00Z`);
  it.each([
    ["00:00", "night"],
    ["04:59", "night"],
    ["05:00", "early-morning"],
    ["08:59", "early-morning"],
    ["09:00", "morning"],
    ["11:59", "morning"],
    ["12:00", "afternoon"],
    ["16:59", "afternoon"],
    ["17:00", "evening"],
    ["20:59", "evening"],
    ["21:00", "night"],
    ["23:30", "night"],
  ])("%s UTC -> %s", (hh, bucket) => {
    expect(slotBucket(at(hh), "UTC")).toBe(bucket);
  });

  it("depends on the time zone", () => {
    const d = at("13:00");
    expect(slotBucket(d, "UTC")).toBe("afternoon");
    expect(slotBucket(d, "America/Bogota")).toBe("early-morning"); // 08:00
    expect(slotBucket(d, "Asia/Tokyo")).toBe("night"); // 22:00
  });

  it("accepts a timestamp", () => {
    expect(slotBucket(at("10:00").getTime(), "UTC")).toBe("morning");
  });
});
