import { describe, expect, it } from "vitest";
import type { Baseline, PostSample } from "../../src/scoring/baseline.ts";
import { DEFAULT_PLATFORM_RULES, resolveRule, scorePost } from "../../src/scoring/outlier.ts";

const baseline = (over: Partial<Baseline> = {}): Baseline => ({
  views: 10000,
  likes: 500,
  comments: 40,
  shares: 10,
  n: 12,
  sufficient: true,
  computedAt: "2026-06-01T12:00:00.000Z",
  ...over,
});

const post = (over: Partial<PostSample> = {}): PostSample => ({
  publishedAt: "2026-05-20T10:00:00Z",
  durationS: 30,
  views: 30000,
  likes: 900,
  comments: 180,
  shares: 20,
  ...over,
});

const ig = DEFAULT_PLATFORM_RULES.instagram;

describe("default rules", () => {
  it("ships the documented platform rules", () => {
    expect(DEFAULT_PLATFORM_RULES.instagram).toMatchObject({
      weights: { comments: 0.7, views: 0.3 },
      threshold: 2,
      floors: { comments: 50 },
    });
    expect(DEFAULT_PLATFORM_RULES.tiktok).toMatchObject({
      weights: { views: 1 },
      threshold: 5,
      floors: { views: 20000 },
    });
    expect(DEFAULT_PLATFORM_RULES.youtube).toMatchObject({
      weights: { views: 0.8, comments: 0.2 },
      threshold: 3,
      floors: { views: 10000 },
    });
  });
});

describe("scorePost", () => {
  it("flags a true outlier (x = 4.05)", () => {
    const r = scorePost(post(), baseline(), ig);
    expect(r.x).toBe(4.05);
    expect(r.ratios).toEqual({ views: 3, comments: 4.5 });
    expect(r.floorsMet).toBe(true);
    expect(r.isMeme).toBe(false);
    expect(r.isOutlier).toBe(true);
    expect(r.reason).toContain("4.05");
  });

  it("is not an outlier when the ratio passes but a floor is not met", () => {
    const r = scorePost(post({ views: 3000, comments: 45 }), baseline({ views: 1000, comments: 10 }), ig);
    expect(r.x!).toBeGreaterThanOrEqual(2);
    expect(r.floorsMet).toBe(false);
    expect(r.isOutlier).toBe(false);
    expect(r.reason.toLowerCase()).toContain("floor");
  });

  it("is not an outlier below the threshold", () => {
    const r = scorePost(post({ views: 11000, comments: 50 }), baseline(), ig);
    expect(r.floorsMet).toBe(true);
    expect(r.x!).toBeLessThan(2);
    expect(r.isOutlier).toBe(false);
  });

  it("never marks a meme clip as an outlier", () => {
    const r = scorePost(post({ durationS: 6 }), baseline(), ig);
    expect(r.isMeme).toBe(true);
    expect(r.x).toBe(4.05);
    expect(r.isOutlier).toBe(false);
    expect(r.reason.toLowerCase()).toContain("meme");
  });

  it("does not explode when the baseline median is 0", () => {
    const r = scorePost(post({ views: 1000, comments: 100 }), baseline({ views: 0, comments: 0 }), ig);
    expect(Number.isFinite(r.x)).toBe(true);
    expect(r.ratios).toEqual({ views: 1000, comments: 100 });
    expect(r.x).toBe(round3(0.7 * 100 + 0.3 * 1000));
  });

  it("renormalises weights when a metric is missing", () => {
    const r = scorePost(post({ views: null }), baseline(), ig);
    expect(r.x).toBe(4.5);
    expect(r.ratios).toEqual({ comments: 4.5 });
    const r2 = scorePost(post({ comments: undefined }), baseline(), ig);
    expect(r2.x).toBe(3);
    expect(r2.floorsMet).toBe(false); // missing metric fails its floor
    expect(r2.isOutlier).toBe(false);
  });

  it("returns x null when the baseline is insufficient", () => {
    const r = scorePost(post(), baseline({ sufficient: false, n: 3 }), ig);
    expect(r.x).toBeNull();
    expect(r.isOutlier).toBe(false);
    expect(r.reason.toLowerCase()).toContain("baseline");
  });

  it("returns x null when the baseline is missing", () => {
    expect(scorePost(post(), null, ig).x).toBeNull();
  });

  it("returns x null when no weighted metric is available", () => {
    const r = scorePost(post({ views: null, comments: null }), baseline(), ig);
    expect(r.x).toBeNull();
    expect(r.isOutlier).toBe(false);
  });

  it("skips metrics whose baseline is null", () => {
    const r = scorePost(post(), baseline({ views: null }), ig);
    expect(r.x).toBe(4.5);
  });
});

describe("resolveRule", () => {
  it("returns the default for a platform", () => {
    expect(resolveRule("tiktok")).toEqual(DEFAULT_PLATFORM_RULES.tiktok);
  });
  it("applies overrides without mutating defaults", () => {
    const r = resolveRule("instagram", { threshold: 1.5, floors: { comments: 10 } });
    expect(r.threshold).toBe(1.5);
    expect(r.floors).toEqual({ comments: 10 });
    expect(r.weights).toEqual(ig.weights);
    expect(DEFAULT_PLATFORM_RULES.instagram.threshold).toBe(2);
  });
  it("changes outcomes when overridden", () => {
    const p = post({ views: 3000, comments: 45 });
    const b = baseline({ views: 1000, comments: 10 });
    expect(scorePost(p, b, ig).isOutlier).toBe(false);
    expect(scorePost(p, b, resolveRule("instagram", { floors: { comments: 20 } })).isOutlier).toBe(true);
  });
  it("throws on an unknown platform", () => {
    expect(() => resolveRule("myspace")).toThrow();
  });
});

function round3(v: number): number {
  return Math.round(v * 1000) / 1000;
}
