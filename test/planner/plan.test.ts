import { describe, expect, it } from "vitest";
import type { Pillar } from "../../src/brand/load.ts";
import { planSlate, type OutlierCandidate } from "../../src/planner/plan.ts";
import { NEUTRAL_WEIGHTS, weightOf, type FeatureWeights } from "../../src/planner/weights.ts";

const pillar = (id: string): Pillar => ({
  id,
  name: id,
  stage: "awareness",
  audience: "a",
  promise: "p",
  angles: ["x"],
});
const PILLARS = [pillar("alpha"), pillar("beta"), pillar("gamma")];

const candidate = (n: number, over: Partial<OutlierCandidate> = {}): OutlierCandidate => ({
  postId: `post-${n}`,
  handle: `creator${n}`,
  x: 2 + n,
  hookPattern: "number_first",
  format: "talking_head",
  angle: "tool_demo",
  ctaType: "follow",
  ...over,
});

const base = (seed: string, over: Record<string, unknown> = {}) => ({
  date: "2026-11-15",
  seed,
  pillars: PILLARS,
  candidates: [1, 2, 3, 4, 5].map((n) => candidate(n)),
  weights: NEUTRAL_WEIGHTS,
  recentPillarIds: [],
  pillarCountsThisWeek: {},
  ...over,
});

const seeds = (n: number) => Array.from({ length: n }, (_, i) => `seed-${i}`);

describe("weightOf", () => {
  it("returns 1 for unknown dimensions and values", () => {
    expect(weightOf(NEUTRAL_WEIGHTS, "pillar", "alpha")).toBe(1);
    expect(weightOf({ pillar: { alpha: 2 } }, "pillar", "alpha")).toBe(2);
    expect(weightOf({ pillar: { alpha: 2 } }, "pillar", "beta")).toBe(1);
    expect(weightOf({ pillar: { alpha: 2 } }, "format", "alpha")).toBe(1);
  });
});

describe("planSlate", () => {
  it("is deterministic for the same input and seed", () => {
    expect(planSlate(base("s"))).toEqual(planSlate(base("s")));
  });

  it("produces more than one distinct slate across 20 seeds", () => {
    const distinct = new Set(seeds(20).map((s) => JSON.stringify(planSlate(base(s)).items)));
    expect(distinct.size).toBeGreaterThanOrEqual(2);
  });

  it("defaults to 3 slots, numbered from 1, echoing date and seed", () => {
    const slate = planSlate(base("s"));
    expect(slate.date).toBe("2026-11-15");
    expect(slate.seed).toBe("s");
    expect(slate.items.map((i) => i.slot)).toEqual([1, 2, 3]);
    for (const i of slate.items) expect(i.why.length).toBeGreaterThan(0);
  });

  it("never repeats a pillar in consecutive slots when at least two pillars exist", () => {
    for (const seed of seeds(100)) {
      const items = planSlate(base(seed, { slots: 6, pillars: PILLARS.slice(0, 2), explore: 0.5 })).items;
      for (let i = 1; i < items.length; i++) expect(items[i]?.pillarId).not.toBe(items[i - 1]?.pillarId);
    }
  });

  it("does not open with the most recent pillar of the previous plan when another exists", () => {
    for (const seed of seeds(50)) {
      const items = planSlate(base(seed, { recentPillarIds: ["alpha"], explore: 0.5 })).items;
      expect(items[0]?.pillarId).not.toBe("alpha");
    }
  });

  it("still fills every slot with a single pillar", () => {
    const items = planSlate(base("s", { pillars: [pillar("solo")] })).items;
    expect(items.map((i) => i.pillarId)).toEqual(["solo", "solo", "solo"]);
  });

  it("respects the remix cap", () => {
    for (const seed of seeds(30)) {
      const items = planSlate(base(seed, { slots: 3, maxRemixShare: 0.34 })).items;
      expect(items.filter((i) => i.kind === "remix").length).toBeLessThanOrEqual(2);
      const one = planSlate(base(seed, { slots: 4, maxRemixShare: 0.25 })).items;
      expect(one.filter((i) => i.kind === "remix").length).toBeLessThanOrEqual(1);
    }
  });

  it("never reuses a candidate in the same slate", () => {
    for (const seed of seeds(50)) {
      const ids = planSlate(base(seed, { slots: 5, maxRemixShare: 1 })).items
        .filter((i) => i.kind === "remix")
        .map((i) => i.sourcePostId);
      expect(new Set(ids).size).toBe(ids.length);
    }
  });

  it("falls back to originals with a note when there are no candidates", () => {
    const slate = planSlate(base("s", { candidates: [] }));
    expect(slate.items.every((i) => i.kind === "original")).toBe(true);
    expect(slate.items.every((i) => i.sourcePostId === undefined)).toBe(true);
    expect(slate.notes.length).toBeGreaterThan(0);
  });

  it("falls back to originals with a note when candidates run out", () => {
    const slate = planSlate(base("s", { candidates: [candidate(1)], maxRemixShare: 1 }));
    expect(slate.items.filter((i) => i.kind === "remix")).toHaveLength(1);
    expect(slate.items.filter((i) => i.kind === "original")).toHaveLength(2);
    expect(slate.notes.length).toBeGreaterThan(0);
  });

  it("describes a remix with its source", () => {
    const slate = planSlate(
      base("s", { slots: 1, maxRemixShare: 1, explore: 0, candidates: [candidate(1, { x: 4.1 })] }),
    );
    const item = slate.items[0];
    expect(item?.kind).toBe("remix");
    expect(item?.sourcePostId).toBe("post-1");
    expect(item?.why).toContain("@creator1");
    expect(item?.why).toContain("x4.1");
    expect(item?.hookPattern).toBe("number_first");
  });

  it("prefers the pillar with weight 2 over the one with weight 0.5 when explore is 0", () => {
    const weights: FeatureWeights = { pillar: { alpha: 2, beta: 0.5 } };
    let alpha = 0;
    let beta = 0;
    for (const seed of seeds(200)) {
      const id = planSlate(
        base(seed, { slots: 1, pillars: PILLARS.slice(0, 2), weights, explore: 0, candidates: [] }),
      ).items[0]?.pillarId;
      if (id === "alpha") alpha++;
      if (id === "beta") beta++;
    }
    expect(alpha).toBeGreaterThan(beta);
  });

  it("lowers the odds of a pillar already used this week", () => {
    let alpha = 0;
    for (const seed of seeds(200)) {
      const id = planSlate(
        base(seed, {
          slots: 1,
          pillars: PILLARS.slice(0, 2),
          explore: 0,
          candidates: [],
          pillarCountsThisWeek: { alpha: 3 },
        }),
      ).items[0]?.pillarId;
      if (id === "alpha") alpha++;
    }
    expect(alpha).toBeLessThan(100);
  });

  it("reaches every pillar with explore 1, even one with weight 0", () => {
    const weights: FeatureWeights = { pillar: { alpha: 0 } };
    const seen = new Set<string>();
    for (const seed of seeds(200)) {
      for (const i of planSlate(base(seed, { slots: 1, weights, explore: 1, candidates: [] })).items) {
        seen.add(i.pillarId);
      }
    }
    expect([...seen].sort()).toEqual(["alpha", "beta", "gamma"]);
  });

  it("never picks other or meme for originals", () => {
    for (const seed of seeds(200)) {
      const slate = planSlate(base(seed, { slots: 3, explore: 1, candidates: [] }));
      for (const i of slate.items) {
        expect(i.kind).toBe("original");
        expect(["other", "meme"]).not.toContain(i.hookPattern);
        expect(["other", "meme"]).not.toContain(i.format);
        expect(["other", "meme"]).not.toContain(i.angle);
      }
    }
  });
});
