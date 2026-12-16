import { describe, expect, it } from "vitest";
import { DEFAULT_GOAL, daysBetween, growthStats, rankSharedPosts, sparkline, type SharedPost } from "../../src/growth/math.ts";

const series = (pairs: [string, number][]) => pairs.map(([day, count]) => ({ day, count }));

describe("daysBetween", () => {
  it("counts calendar days, across months and years", () => {
    expect(daysBetween("2026-11-20", "2026-12-31")).toBe(41);
    expect(daysBetween("2026-12-31", "2027-01-01")).toBe(1);
    expect(daysBetween("2026-11-20", "2026-11-20")).toBe(0);
    expect(daysBetween("2026-11-20", "2026-11-13")).toBe(-7);
  });
});

describe("growthStats", () => {
  it("defaults to 10,000 followers by 2026-12-31", () => {
    expect(DEFAULT_GOAL).toEqual({ followers: 10000, by: "2026-12-31" });
  });

  it("reports current, 7-day change, daily average, what is missing and the daily need", () => {
    const s = growthStats(series([["2026-11-10", 1000], ["2026-11-13", 1070], ["2026-11-20", 1100]]), "2026-11-20", DEFAULT_GOAL);
    expect(s.current).toBe(1100);
    expect(s.asOf).toBe("2026-11-20");
    expect(s.change7d).toBe(30);
    expect(s.windowDays).toBe(7);
    expect(s.dailyAvg).toBe(10);
    expect(s.remaining).toBe(8900);
    expect(s.daysLeft).toBe(41);
    expect(s.needPerDay).toBe(218); // 8900 / 41 = 217.07, rounded up so the goal is actually met
    expect(s.reached).toBe(false);
  });

  it("with less than 7 days of history it says over how many days the change really is", () => {
    const s = growthStats(series([["2026-11-17", 500], ["2026-11-20", 530]]), "2026-11-20", DEFAULT_GOAL);
    expect(s.change7d).toBe(30);
    expect(s.windowDays).toBe(3);
    expect(s.dailyAvg).toBe(10);
  });

  it("a single reading has a current value but no change or average", () => {
    const s = growthStats(series([["2026-11-20", 530]]), "2026-11-20", DEFAULT_GOAL);
    expect(s.current).toBe(530);
    expect(s.change7d).toBeNull();
    expect(s.dailyAvg).toBeNull();
    expect(s.needPerDay).toBe(231);
  });

  it("no data at all: nothing is invented", () => {
    const s = growthStats([], "2026-11-20", DEFAULT_GOAL);
    expect(s).toMatchObject({ current: null, asOf: null, change7d: null, dailyAvg: null, remaining: null, needPerDay: null, reached: false });
  });

  it("a negative change stays negative (unfollows are real)", () => {
    const s = growthStats(series([["2026-11-13", 1000], ["2026-11-20", 980]]), "2026-11-20", DEFAULT_GOAL);
    expect(s.change7d).toBe(-20);
    expect(s.dailyAvg).toBeCloseTo(-2.9, 1);
  });

  it("goal reached: nothing missing and no daily need", () => {
    const s = growthStats(series([["2026-11-20", 10200]]), "2026-11-20", DEFAULT_GOAL);
    expect(s.reached).toBe(true);
    expect(s.remaining).toBe(0);
    expect(s.needPerDay).toBeNull();
  });

  it("deadline passed: remaining is shown, the daily need is not", () => {
    const s = growthStats(series([["2027-01-05", 4000]]), "2027-01-05", DEFAULT_GOAL);
    expect(s.daysLeft).toBe(0);
    expect(s.remaining).toBe(6000);
    expect(s.needPerDay).toBeNull();
  });

  it("ignores readings dated after today and unsorted input", () => {
    const s = growthStats(series([["2026-11-25", 9999], ["2026-11-20", 1100], ["2026-11-10", 1000]]), "2026-11-20", DEFAULT_GOAL);
    expect(s.current).toBe(1100);
    expect(s.change7d).toBe(100);
    expect(s.windowDays).toBe(10);
  });

  it("the average looks at the last 30 days only", () => {
    const s = growthStats(series([["2026-09-01", 100], ["2026-10-20", 400], ["2026-11-19", 700], ["2026-11-20", 730]]), "2026-11-20", DEFAULT_GOAL);
    // baseline is the latest reading at least 30 days back (2026-10-20, 31 days): 330 followers over 31 days. The September reading is ignored.
    expect(s.dailyAvg).toBe(10.6);
  });
});

describe("sparkline", () => {
  it("is null with fewer than two readings", () => {
    expect(sparkline([], 100, 20)).toBeNull();
    expect(sparkline(series([["2026-11-20", 5]]), 100, 20)).toBeNull();
  });

  it("scales into the box: first point at the left, highest value at the top, lowest at the bottom", () => {
    const sp = sparkline(series([["2026-11-18", 10], ["2026-11-19", 30], ["2026-11-20", 20]]), 100, 20)!;
    expect(sp.points).toBe("0,20 50,0 100,10");
    expect(sp.min).toBe(10);
    expect(sp.max).toBe(30);
  });

  it("a flat series draws a horizontal line in the middle instead of dividing by zero", () => {
    expect(sparkline(series([["2026-11-19", 7], ["2026-11-20", 7]]), 100, 20)!.points).toBe("0,10 100,10");
  });

  it("spaces points by calendar day, so a gap in the data shows as a gap", () => {
    const sp = sparkline(series([["2026-11-10", 0], ["2026-11-19", 10], ["2026-11-20", 20]]), 100, 20)!;
    expect(sp.points).toBe("0,20 90,10 100,0");
  });
});

const post = (id: string, over: Partial<SharedPost> = {}): SharedPost => ({
  postId: id, url: `https://www.instagram.com/reel/${id}/`, caption: `caption ${id}`, publishedAt: 1, shares: 0, saves: 0, reach: 100, ...over,
});

describe("rankSharedPosts", () => {
  it("ranks by sends (counted double) plus saves, and keeps the numbers", () => {
    const out = rankSharedPosts([post("a", { shares: 1, saves: 9 }), post("b", { shares: 6, saves: 0 }), post("c", { shares: 2, saves: 3 })], 5);
    expect(out.map((p) => p.postId)).toEqual(["b", "a", "c"]); // 12, 11, 7
    expect(out[0]).toMatchObject({ shares: 6, saves: 0, score: 12 });
  });

  it("leaves out posts with nothing shared or saved, or with no data, and caps the list", () => {
    const out = rankSharedPosts([post("a"), post("b", { shares: null, saves: null }), post("c", { saves: 1 }), post("d", { saves: 2 }), post("e", { saves: 3 })], 2);
    expect(out.map((p) => p.postId)).toEqual(["e", "d"]);
  });

  it("breaks ties by reach, then by newest", () => {
    const out = rankSharedPosts([post("a", { saves: 2, reach: 10 }), post("b", { saves: 2, reach: 50 }), post("c", { saves: 2, reach: 50, publishedAt: 9 })], 5);
    expect(out.map((p) => p.postId)).toEqual(["c", "b", "a"]);
  });
});

describe("addDays", () => {
  it("moves across month and year boundaries", async () => {
    const { addDays } = await import("../../src/growth/math.ts");
    expect(addDays("2026-11-20", -90)).toBe("2026-08-22");
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
  });
});
