import { describe, expect, it } from "vitest";
import { checkBudget, DEFAULT_DAILY_CALLS } from "../../src/runner/budget.ts";
import { memDb } from "./helpers.ts";

async function addRun(db: Awaited<ReturnType<typeof memDb>>, id: string, at: number, cacheHit = 0) {
  await db.execute({
    sql: "INSERT INTO llm_runs (id, task, model, cache_hit, ok, created_at) VALUES (?, 't', 'm', ?, 1, ?)",
    args: [id, cacheHit, at],
  });
}

describe("checkBudget", () => {
  const now = new Date("2026-03-10T15:00:00Z");

  it("defaults to 40 calls", () => {
    expect(DEFAULT_DAILY_CALLS).toBe(40);
  });

  it("counts only today's non-cache-hit rows", async () => {
    const db = await memDb();
    await addRun(db, "a", Date.parse("2026-03-10T01:00:00Z"));
    await addRun(db, "b", Date.parse("2026-03-10T02:00:00Z"));
    await addRun(db, "c", Date.parse("2026-03-10T03:00:00Z"), 1);
    await addRun(db, "old", Date.parse("2026-03-09T23:59:00Z"));
    const r = await checkBudget(db, { now, dailyCalls: 3, timeZone: "UTC" });
    expect(r).toEqual({ ok: true, used: 2, limit: 3 });
  });

  it("is not ok once the limit is reached", async () => {
    const db = await memDb();
    await addRun(db, "a", Date.parse("2026-03-10T01:00:00Z"));
    const r = await checkBudget(db, { now, dailyCalls: 1, timeZone: "UTC" });
    expect(r.ok).toBe(false);
  });

  it("respects the time zone for the day boundary", async () => {
    const db = await memDb();
    // 2026-03-10T02:00Z is still Mar 9 in Buenos Aires (UTC-3).
    await addRun(db, "a", Date.parse("2026-03-10T02:00:00Z"));
    const r = await checkBudget(db, {
      now: new Date("2026-03-10T15:00:00Z"),
      dailyCalls: 5,
      timeZone: "America/Argentina/Buenos_Aires",
    });
    expect(r.used).toBe(0);
  });
});
