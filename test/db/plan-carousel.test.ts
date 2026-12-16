import { describe, expect, it } from "vitest";
import { getCarouselByPlan, getPlanByDate, saveCarousel, savePlan } from "../../src/db/repo.ts";
import { memDb } from "../runner/helpers.ts";

describe("plan carousels", () => {
  it("saves a carousel for a plan and finds it by plan id", async () => {
    const db = await memDb();
    await savePlan(db, {
      date: "2026-11-01",
      seed: "s",
      createdAt: 1,
      notes: [],
      items: [{ slot: 1, pillarId: "p", kind: "original", hookPattern: "list", format: "talking_head", angle: "tutorial", why: "x" }],
    });
    const plan = (await getPlanByDate(db, "2026-11-01"))!;
    expect(await getCarouselByPlan(db, plan.id)).toBeNull();
    const id = await saveCarousel(db, { title: "T", slidesJson: "[]", planId: plan.id, createdAt: 2 });
    const found = await getCarouselByPlan(db, plan.id);
    expect(found?.id).toBe(id);
    expect(found?.planId).toBe(plan.id);
    await expect(saveCarousel(db, { title: "T2", slidesJson: "[]", planId: plan.id, createdAt: 3 })).rejects.toThrow(/UNIQUE/i);
  });
});
