import { describe, expect, it } from "vitest";
import { scoreOwnPosts, type OwnPost } from "../../src/learn/own-scores.ts";
import { resolveRule } from "../../src/scoring/outlier.ts";

const NOW = new Date("2026-11-15T15:00:00Z");
const rule = resolveRule("instagram");
const HOUR = 3_600_000;

const post = (postId: string, hoursAgo: number, comments: number, views: number): OwnPost => ({
  postId,
  publishedAt: new Date(NOW.getTime() - hoursAgo * HOUR),
  durationS: 30,
  comments,
  views,
});

describe("scoreOwnPosts", () => {
  const base = [80, 90, 100, 100, 110, 120].map((c, i) => post(`m${i}`, 100 + i * 24, c, 1000));
  const fresh = post("fresh", 10, 300, 3000); // too young for the baseline, still scored
  const low = post("low", 200, 5, 100); // below the comments floor, still scored

  it("scores every own post against the own baseline, outlier or not", () => {
    const { baseline, scores } = scoreOwnPosts([...base, fresh, low], NOW, rule);
    expect(baseline.sufficient).toBe(true);
    expect(baseline.n).toBe(7);
    expect(baseline.comments).toBe(100);

    const by = Object.fromEntries(scores.map((s) => [s.postId, s]));
    expect(scores).toHaveLength(8);
    expect(by.fresh?.x).toBe(3);
    expect(by.fresh?.isOutlier).toBe(true);
    expect(by.m2?.x).toBe(1);
    expect(by.m2?.isOutlier).toBe(false);
    expect(by.low?.x).toBeCloseTo(0.065, 3);
    expect(by.low?.isOutlier).toBe(false);
    expect(scores.every((s) => typeof s.x === "number")).toBe(true);
  });

  it("gives a null x to everyone when the own baseline has too few posts", () => {
    const { baseline, scores } = scoreOwnPosts(base.slice(0, 3), NOW, rule);
    expect(baseline.sufficient).toBe(false);
    expect(scores.map((s) => s.x)).toEqual([null, null, null]);
  });

  it("keeps the input order", () => {
    const { scores } = scoreOwnPosts([fresh, ...base], NOW, rule);
    expect(scores[0]?.postId).toBe("fresh");
  });
});
