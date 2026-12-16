import { describe, expect, it } from "vitest";
import {
  computeBaseline,
  isBaselineEligible,
  isMemeClip,
  type PostSample,
} from "../../src/scoring/baseline.ts";

const now = new Date("2026-06-01T12:00:00Z");
const daysAgo = (d: number): string => new Date(now.getTime() - d * 86_400_000).toISOString();
const hoursAgo = (h: number): string => new Date(now.getTime() - h * 3_600_000).toISOString();

const post = (over: Partial<PostSample> = {}): PostSample => ({
  publishedAt: daysAgo(10),
  views: 1000,
  likes: 100,
  comments: 10,
  shares: 5,
  durationS: 30,
  ...over,
});

describe("isMemeClip", () => {
  it("flags clips shorter than the max", () => {
    expect(isMemeClip(post({ durationS: 8 }))).toBe(true);
    expect(isMemeClip(post({ durationS: 12 }))).toBe(false);
  });
  it("treats unknown duration as not a meme", () => {
    expect(isMemeClip(post({ durationS: undefined }))).toBe(false);
  });
  it("respects a custom memeMaxS", () => {
    expect(isMemeClip(post({ durationS: 20 }), 25)).toBe(true);
  });
});

describe("isBaselineEligible", () => {
  it("accepts a regular mature post", () => {
    expect(isBaselineEligible(post(), now)).toBe(true);
  });
  it("excludes pinned posts", () => {
    expect(isBaselineEligible(post({ isPinned: true }), now)).toBe(false);
  });
  it("excludes immature posts (< 48 h)", () => {
    expect(isBaselineEligible(post({ publishedAt: hoursAgo(47) }), now)).toBe(false);
    expect(isBaselineEligible(post({ publishedAt: hoursAgo(48) }), now)).toBe(true);
  });
  it("excludes posts older than 120 days", () => {
    expect(isBaselineEligible(post({ publishedAt: daysAgo(121) }), now)).toBe(false);
    expect(isBaselineEligible(post({ publishedAt: daysAgo(120) }), now)).toBe(true);
  });
  it("excludes meme clips unless disabled", () => {
    expect(isBaselineEligible(post({ durationS: 5 }), now)).toBe(false);
    expect(isBaselineEligible(post({ durationS: 5 }), now, { excludeMemes: false })).toBe(true);
  });
  it("excludes invalid dates", () => {
    expect(isBaselineEligible(post({ publishedAt: "nope" }), now)).toBe(false);
  });
});

describe("computeBaseline", () => {
  it("computes per-metric medians over eligible posts only", () => {
    const posts = [
      post({ views: 100, comments: 1 }),
      post({ views: 200, comments: 2 }),
      post({ views: 300, comments: 3 }),
      post({ views: 400, comments: 4 }),
      post({ views: 500, comments: 5 }),
      post({ views: 999999, comments: 9999, isPinned: true }),
      post({ views: 999999, comments: 9999, publishedAt: hoursAgo(10) }),
      post({ views: 999999, comments: 9999, publishedAt: daysAgo(200) }),
      post({ views: 999999, comments: 9999, durationS: 6 }),
    ];
    const b = computeBaseline(posts, now);
    expect(b.n).toBe(5);
    expect(b.sufficient).toBe(true);
    expect(b.views).toBe(300);
    expect(b.comments).toBe(3);
    expect(b.computedAt).toBe(now.toISOString());
  });
  it("is insufficient with fewer than 5 posts", () => {
    const b = computeBaseline([post(), post(), post(), post()], now);
    expect(b.n).toBe(4);
    expect(b.sufficient).toBe(false);
  });
  it("respects a custom minPosts", () => {
    const b = computeBaseline([post(), post()], now, { minPosts: 2 });
    expect(b.sufficient).toBe(true);
  });
  it("gives null medians for metrics never reported", () => {
    const posts = Array.from({ length: 5 }, () => post({ shares: undefined }));
    expect(computeBaseline(posts, now).shares).toBeNull();
  });
  it("handles empty input", () => {
    const b = computeBaseline([], now);
    expect(b).toMatchObject({ n: 0, sufficient: false, views: null });
  });
});
