import { describe, expect, it } from "vitest";
import type { Audience, Pillar, SalesAngle } from "../../src/brand/load.ts";
import {
  PICKABLE_VIDEO_STYLES,
  STYLE_DURATION_S,
  VIDEO_STYLES,
  VIDEO_STYLE_LABELS_ES,
  VIDEO_STYLE_GUIDE,
} from "../../src/planner/brief.ts";
import { planSlate } from "../../src/planner/plan.ts";
import { NEUTRAL_WEIGHTS } from "../../src/planner/weights.ts";

const pillar = (id: string): Pillar => ({ id, name: id, stage: "consideration", audience: "a", promise: "p", angles: ["x"] });
const PILLARS = ["herramientas-ia", "automatizacion", "ia-propiedad-horizontal", "software-a-la-medida", "construir-con-ia"].map(pillar);
const audience = (id: string): Audience => ({ id, name: id, who: "q", scenes: ["a", "b", "c"].map((n) => `${n} ${id}`), desires: ["d"], objections: ["o1", "o2"], voice: "v" });
const AUDIENCES = ["pequeno-negocio", "empresa", "administrador-ph"].map(audience);
const ANGLES: SalesAngle[] = ["dolor", "deseo", "miedo-a-quedarse-atras", "plata", "objecion", "estatus", "caso-real"].map((id) => ({ id, description: id }));
const cand = (n: number) => ({ postId: `p${n}`, handle: `c${n}`, x: 3, hookPattern: "list", format: "talking_head", angle: "tool_demo", ctaType: "follow" });
const base = (seed: string, over: Record<string, unknown> = {}) => ({
  date: "2026-11-15", seed, slots: 5, pillars: PILLARS, candidates: [1, 2, 3, 4, 5].map(cand), weights: NEUTRAL_WEIGHTS,
  recentPillarIds: [], pillarCountsThisWeek: {}, audiences: AUDIENCES, salesAngles: ANGLES, ...over,
});
const seeds = (n: number) => Array.from({ length: n }, (_, i) => `ns-${i}`);

describe("new video styles: constants", () => {
  it("narrado and dialogo exist with their durations, labels and guides", () => {
    expect(VIDEO_STYLES).toContain("narrado");
    expect(VIDEO_STYLES).toContain("dialogo");
    expect(STYLE_DURATION_S.narrado).toEqual({ minS: 30, maxS: 50 });
    expect(STYLE_DURATION_S.dialogo).toEqual({ minS: 25, maxS: 45 });
    expect(VIDEO_STYLE_LABELS_ES.narrado).toBe("Narrado (voz sobre imágenes)");
    expect(VIDEO_STYLE_LABELS_ES.dialogo).toBe("Diálogo entre dos");
    expect(VIDEO_STYLE_GUIDE.narrado).toMatch(/\S/);
    expect(VIDEO_STYLE_GUIDE.dialogo).toMatch(/\S/);
  });
  it("the free picks never include the two scheduled styles", () => {
    expect([...PICKABLE_VIDEO_STYLES]).toEqual(["quick", "story", "demo", "opinion"]);
  });
});

describe("daily mix with narrado / dialogo", () => {
  it("has exactly one narrado per 5-slot day, always on a historia slot after the first", () => {
    for (const s of seeds(40)) {
      const items = planSlate(base(s)).items;
      const narr = items.filter((i) => i.videoStyle === "narrado");
      expect(narr).toHaveLength(1);
      expect(narr[0]!.mix).toBe("historia");
      expect(narr[0]!.slot).toBeGreaterThan(1);
      expect(items[0]!.videoStyle).toBe("story");
    }
  });
  it("has at most one dialogo, only on a remix or tip slot, and roughly every other day", () => {
    let days = 0;
    for (const s of seeds(80)) {
      const dia = planSlate(base(s)).items.filter((i) => i.videoStyle === "dialogo");
      expect(dia.length).toBeLessThanOrEqual(1);
      if (dia.length === 1) {
        days++;
        expect(["remix", "tip"]).toContain(dia[0]!.mix);
      }
    }
    expect(days).toBeGreaterThan(20);
    expect(days).toBeLessThan(60);
  });
  it("is deterministic and the free styles of the other slots stay classic", () => {
    expect(planSlate(base("same"))).toEqual(planSlate(base("same")));
    for (const s of seeds(30)) {
      for (const it of planSlate(base(s)).items) {
        if (it.videoStyle !== "narrado" && it.videoStyle !== "dialogo") expect(PICKABLE_VIDEO_STYLES).toContain(it.videoStyle);
      }
    }
  });
  it("a remix that fell back to an original never becomes a dialogo (only the tip can)", () => {
    for (const s of seeds(40)) {
      for (const it of planSlate(base(s, { candidates: [] })).items) {
        if (it.videoStyle === "dialogo") expect(it.mix).toBe("tip");
      }
    }
  });
  it("without audiences (legacy) neither style appears", () => {
    for (const s of seeds(20)) {
      for (const it of planSlate(base(s, { audiences: [], salesAngles: [] })).items) {
        expect(["narrado", "dialogo"]).not.toContain(it.videoStyle);
      }
    }
  });
});
