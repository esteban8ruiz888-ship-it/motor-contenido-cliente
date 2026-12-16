import { describe, expect, it } from "vitest";
import type { Dimension } from "../../src/learn/attribution.ts";
import { blendWeights, type LiftStat } from "../../src/learn/weights.ts";

const stat = (dimension: Dimension, value: string, lift: number | null, verdict: LiftStat["verdict"] = "clear_win"): LiftStat => ({
  dimension,
  value,
  lift,
  verdict,
});

describe("blendWeights", () => {
  it("with no own posts the weights are the competitor lifts", () => {
    const r = blendWeights({
      own: [stat("pillar", "alpha", 3)],
      competitor: [stat("hook_pattern", "list", 1.5)],
      ownPosts: 0,
    });
    expect(r.ownShare).toBe(0);
    expect(r.weights.hook_pattern?.list).toBe(1.5);
    // own lift is ignored entirely at share 0 (competitor missing => 1)
    expect(r.weights.pillar?.alpha).toBe(1);
  });

  it("at 10 own posts the share is 0.5 and the lifts are averaged", () => {
    const r = blendWeights({
      own: [stat("format", "reel", 1.8)],
      competitor: [stat("format", "reel", 1.0)],
      ownPosts: 10,
    });
    expect(r.ownShare).toBe(0.5);
    expect(r.weights.format?.reel).toBeCloseTo(1.4, 6);
  });

  it("at 20 or more own posts only the own lift counts", () => {
    for (const ownPosts of [20, 35]) {
      const r = blendWeights({
        own: [stat("format", "reel", 1.8)],
        competitor: [stat("format", "reel", 0.6)],
        ownPosts,
      });
      expect(r.ownShare).toBe(1);
      expect(r.weights.format?.reel).toBeCloseTo(1.8, 6);
    }
  });

  it("clamps every weight to [0.5, 2] by default", () => {
    const r = blendWeights({
      own: [stat("pillar", "hi", 5), stat("pillar", "lo", 0.1, "clear_loss")],
      competitor: [],
      ownPosts: 30,
    });
    expect(r.weights.pillar?.hi).toBe(2);
    expect(r.weights.pillar?.lo).toBe(0.5);
  });

  it("honours custom min, max and fullTrustAt", () => {
    const r = blendWeights({
      own: [stat("pillar", "hi", 5), stat("pillar", "lo", 0.1)],
      competitor: [],
      ownPosts: 5,
      fullTrustAt: 5,
      min: 0.8,
      max: 1.5,
    });
    expect(r.ownShare).toBe(1);
    expect(r.weights.pillar).toEqual({ hi: 1.5, lo: 0.8 });
  });

  it("counts insufficient (gap) or lift-less stats as 1", () => {
    const r = blendWeights({
      own: [stat("pillar", "thin", 2, "gap"), stat("pillar", "nolift", null, "flat"), stat("pillar", "ok", 2)],
      competitor: [stat("pillar", "ok", null, "gap")],
      ownPosts: 10,
    });
    expect(r.weights.pillar?.thin).toBe(1);
    expect(r.weights.pillar?.nolift).toBe(1);
    // 0.5 * 2 + 0.5 * 1 (competitor insufficient)
    expect(r.weights.pillar?.ok).toBeCloseTo(1.5, 6);
  });

  it("a stat present on one side only is blended with 1 on the other", () => {
    const r = blendWeights({ own: [stat("pillar", "x", 2)], competitor: [], ownPosts: 10 });
    expect(r.weights.pillar?.x).toBeCloseTo(1.5, 6);
  });

  it("returns empty weights when there are no stats", () => {
    expect(blendWeights({ own: [], competitor: [], ownPosts: 3 }).weights).toEqual({});
  });
});
