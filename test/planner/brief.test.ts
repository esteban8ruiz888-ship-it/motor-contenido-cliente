import { describe, expect, it } from "vitest";
import type { Pillar } from "../../src/brand/load.ts";
import { AWARENESS_LEVELS, briefLabel, briefOf, VIDEO_STYLES, STYLE_DURATION_S } from "../../src/planner/brief.ts";
import { planSlate, type OutlierCandidate } from "../../src/planner/plan.ts";
import { NEUTRAL_WEIGHTS } from "../../src/planner/weights.ts";

const pillar = (id: string, stage: Pillar["stage"]): Pillar => ({ id, name: id, stage, audience: "a", promise: "p", angles: ["x"] });
const PILLARS = [pillar("alpha", "awareness"), pillar("beta", "consideration"), pillar("gamma", "conversion")];
const cand = (n: number): OutlierCandidate => ({
  postId: `p${n}`, handle: `h${n}`, x: 3, hookPattern: "story", format: "talking_head", angle: "case_study", ctaType: "follow",
});
const base = (seed: string, over: Record<string, unknown> = {}) => ({
  date: "2026-11-15", seed, pillars: PILLARS, candidates: [1, 2, 3, 4].map(cand), weights: NEUTRAL_WEIGHTS,
  recentPillarIds: [], pillarCountsThisWeek: {}, ...over,
});
const seeds = Array.from({ length: 40 }, (_, i) => `seed-${i}`);

describe("planner brief dimensions", () => {
  it("assigns awareness and videoStyle to every item, remix included, keeping the remix hook/format/angle", () => {
    for (const s of seeds) {
      for (const item of planSlate(base(s)).items) {
        expect(AWARENESS_LEVELS).toContain(item.awareness);
        expect(VIDEO_STYLES).toContain(item.videoStyle);
        if (item.kind === "remix") expect([item.hookPattern, item.format, item.angle]).toEqual(["story", "talking_head", "case_study"]);
      }
    }
  });

  it("never repeats a videoStyle or an awareness level across the 3 slots", () => {
    for (const s of seeds) {
      const items = planSlate(base(s)).items;
      expect(new Set(items.map((i) => i.videoStyle)).size).toBe(items.length);
      expect(new Set(items.map((i) => i.awareness)).size).toBe(items.length);
    }
  });

  it("is deterministic and varies across seeds", () => {
    expect(planSlate(base("x"))).toEqual(planSlate(base("x")));
    expect(new Set(seeds.map((s) => planSlate(base(s)).items.map((i) => i.videoStyle).join())).size).toBeGreaterThan(3);
  });

  it("leans unaware/problem_aware for awareness pillars and solution/product/most for conversion pillars", () => {
    const early = new Set(["unaware", "problem_aware"]);
    let awEarly = 0, awTotal = 0, cvEarly = 0, cvTotal = 0;
    for (let i = 0; i < 300; i++) {
      for (const item of planSlate(base(`b${i}`, { slots: 1, candidates: [] })).items) {
        const stage = PILLARS.find((p) => p.id === item.pillarId)!.stage;
        if (stage === "awareness") { awTotal++; if (early.has(item.awareness!)) awEarly++; }
        if (stage === "conversion") { cvTotal++; if (early.has(item.awareness!)) cvEarly++; }
      }
    }
    expect(awEarly / awTotal).toBeGreaterThan(0.55);
    expect(cvEarly / cvTotal).toBeLessThan(0.4);
  });

  it("still allows every awareness level somewhere (variety)", () => {
    const seen = new Set(seeds.flatMap((s) => planSlate(base(s)).items.map((i) => i.awareness)));
    expect(seen.size).toBe(AWARENESS_LEVELS.length);
  });
});

describe("brief helpers", () => {
  it("has a duration range per style", () => {
    expect(STYLE_DURATION_S.quick).toEqual({ minS: 15, maxS: 30 });
    expect(STYLE_DURATION_S.story).toEqual({ minS: 30, maxS: 50 });
    expect(STYLE_DURATION_S.demo).toEqual({ minS: 25, maxS: 45 });
    expect(STYLE_DURATION_S.opinion).toEqual({ minS: 20, maxS: 40 });
  });

  it("briefLabel is Spanish and null for old items", () => {
    expect(briefLabel({ videoStyle: "quick", awareness: "unaware" })).toBe("Video rápido · para quien aún no sabe que tiene el problema");
    expect(briefLabel({ videoStyle: "story", awareness: "most_aware" })).toBe("Historia · para quien está listo para comprar");
    expect(briefLabel({})).toBeNull();
  });

  it("briefOf copies the slate fields", () => {
    expect(briefOf({ hookPattern: "list", format: "talking_head", angle: "tutorial", awareness: "unaware", videoStyle: "demo" })).toEqual({
      hookPattern: "list", format: "talking_head", angle: "tutorial", awareness: "unaware", videoStyle: "demo",
    });
  });

  it("briefLabel adds the mix, the audience name and the sales angle", () => {
    expect(
      briefLabel({ videoStyle: "story", awareness: "problem_aware", audienceName: "Dueños de negocios pequeños", salesAngle: "dolor" }),
    ).toBe("Historia · para quien ya siente el problema · Dueños de negocios pequeños · ángulo: dolor");
    expect(briefLabel({ mix: "remix", videoStyle: "quick" })).toBe("Basado en lo que funciona · Video rápido");
    expect(briefLabel({ mix: "tip" })).toBe("Tip");
    expect(briefLabel({ mix: "historia" })).toBe("Historia de cliente");
  });

  it("briefOf copies audience, sales angle, scene and mix", () => {
    const item = { hookPattern: "list", format: "talking_head", angle: "tutorial", audience: "empresa", salesAngle: "plata", scene: "una escena", mix: "historia" as const };
    expect(briefOf(item)).toEqual(item);
  });
});
