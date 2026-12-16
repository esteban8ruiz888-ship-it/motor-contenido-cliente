import { describe, expect, it } from "vitest";
import { dailyRotation } from "../../src/providers/rotation.ts";

const items = ["a", "b", "c", "d", "e", "f", "g"];
const d = (s: string) => new Date(`${s}T12:00:00Z`);

describe("dailyRotation", () => {
  it("picks perDay items and moves the window day by day", () => {
    const r1 = dailyRotation(items, { date: d("2026-01-01"), perDay: 3 });
    const r2 = dailyRotation(items, { date: d("2026-01-02"), perDay: 3 });
    expect(r1.count).toBe(3);
    expect(r1.picked).toHaveLength(3);
    expect(r2.start).toBe((r1.start + 3) % items.length);
    expect(r2.picked[0]).toBe(items[(r1.start + 3) % items.length]);
  });

  it("wraps around the end of the list", () => {
    const starts = [1, 2, 3].map((n) => dailyRotation(items, { date: d(`2026-01-0${n}`), perDay: 3 }));
    const wrapped = starts.find((r) => r.start + 3 > items.length)!;
    expect(wrapped.picked).toHaveLength(3);
    expect(new Set(wrapped.picked).size).toBe(3);
  });

  it("is deterministic and pure", () => {
    const before = [...items];
    const a = dailyRotation(items, { date: d("2026-05-05"), perDay: 2 });
    const b = dailyRotation(items, { date: d("2026-05-05"), perDay: 2 });
    expect(a).toEqual(b);
    expect(items).toEqual(before);
  });

  it("returns everything once when perDay exceeds the list", () => {
    const r = dailyRotation(items, { date: d("2026-03-03"), perDay: 20 });
    expect(r.count).toBe(7);
    expect([...r.picked].sort()).toEqual(items);
  });

  it("handles empty lists and zero perDay", () => {
    expect(dailyRotation([], { date: d("2026-01-01"), perDay: 3 })).toMatchObject({ picked: [], count: 0, start: 0 });
    expect(dailyRotation(items, { date: d("2026-01-01"), perDay: 0 }).picked).toEqual([]);
  });

  it("shrinks when the budget cannot cover perDay every remaining day", () => {
    // 10 USD, 1 USD per item, 10 days left => 1 item per day affordable.
    const r = dailyRotation(items, {
      date: d("2026-01-01"),
      perDay: 3,
      budget: { remainingUsd: 10, costPerItemUsd: 1, daysLeft: 10 },
    });
    expect(r.count).toBe(1);
    expect(r.limitedBy).toBe("budget");
  });

  it("does not limit when the budget is enough or cost is 0", () => {
    const ok = dailyRotation(items, {
      date: d("2026-01-01"),
      perDay: 3,
      budget: { remainingUsd: 100, costPerItemUsd: 1, daysLeft: 10 },
    });
    expect(ok.count).toBe(3);
    expect(ok.limitedBy).toBeUndefined();
    const free = dailyRotation(items, {
      date: d("2026-01-01"),
      perDay: 3,
      budget: { remainingUsd: 0, costPerItemUsd: 0, daysLeft: 10 },
    });
    expect(free.count).toBe(3);
    expect(free.limitedBy).toBeUndefined();
  });

  it("picks nothing when the budget is exhausted", () => {
    const r = dailyRotation(items, {
      date: d("2026-01-01"),
      perDay: 3,
      budget: { remainingUsd: 0.5, costPerItemUsd: 1, daysLeft: 5 },
    });
    expect(r.count).toBe(0);
    expect(r.limitedBy).toBe("budget");
  });

  it("uses the given time zone for the day of year", () => {
    const instant = new Date("2026-01-02T02:00:00Z");
    const utc = dailyRotation(items, { date: instant, perDay: 1, timeZone: "UTC" });
    const ny = dailyRotation(items, { date: instant, perDay: 1, timeZone: "America/New_York" });
    expect(utc.start).not.toBe(ny.start);
  });
});
