import { describe, expect, it } from "vitest";
import type { Audience, Pillar, SalesAngle } from "../../src/brand/load.ts";
import { planSlate, type OutlierCandidate, type SlateItem } from "../../src/planner/plan.ts";
import { NEUTRAL_WEIGHTS } from "../../src/planner/weights.ts";

const pillar = (id: string, stage: Pillar["stage"] = "consideration"): Pillar => ({
  id, name: id, stage, audience: "a", promise: "p", angles: ["x"],
});
const PILLARS = [
  pillar("herramientas-ia", "awareness"),
  pillar("automatizacion"),
  pillar("ia-propiedad-horizontal"),
  pillar("software-a-la-medida", "conversion"),
  pillar("construir-con-ia", "awareness"),
];

const audience = (id: string): Audience => ({
  id,
  name: `Nombre ${id}`,
  who: "quienes",
  scenes: [1, 2, 3].map((n) => `escena ${n} de ${id}`),
  desires: ["d"],
  objections: ["o1", "o2"],
  voice: "v",
});
const AUDIENCES = [audience("pequeno-negocio"), audience("empresa"), audience("administrador-ph")];
const ANGLES: SalesAngle[] = ["dolor", "deseo", "miedo-a-quedarse-atras", "plata", "objecion", "estatus", "caso-real"].map((id) => ({ id, description: id }));

const candidate = (n: number): OutlierCandidate => ({
  postId: `post-${n}`, handle: `c${n}`, x: 2 + n, hookPattern: "number_first", format: "talking_head", angle: "tool_demo", ctaType: "follow",
});

const base = (seed: string, over: Record<string, unknown> = {}) => ({
  date: "2026-11-15",
  seed,
  slots: 5,
  pillars: PILLARS,
  candidates: [1, 2, 3, 4, 5].map(candidate),
  weights: NEUTRAL_WEIGHTS,
  recentPillarIds: [],
  pillarCountsThisWeek: {},
  audiences: AUDIENCES,
  salesAngles: ANGLES,
  ...over,
});

const seeds = (n: number) => Array.from({ length: n }, (_, i) => `mix-${i}`);
const mixes = (items: SlateItem[]) => items.map((i) => i.mix);
const TOOL = new Set(["herramientas-ia", "construir-con-ia"]);

describe("planSlate daily mix (with audiences)", () => {
  it("composes 5 slots as 2 remix + 1 tip + 2 historia in a fixed order, for every seed", () => {
    for (const s of seeds(30)) {
      const { items } = planSlate(base(s));
      expect(mixes(items)).toEqual(["historia", "remix", "tip", "remix", "historia"]);
    }
  });

  it("is deterministic for the same seed", () => {
    expect(planSlate(base("same"))).toEqual(planSlate(base("same")));
  });

  it("remix slots keep their source outlier and still carry the full audience brief", () => {
    for (const s of seeds(15)) {
      for (const it of planSlate(base(s)).items.filter((i) => i.mix === "remix")) {
        expect(it.kind).toBe("remix");
        expect(it.sourcePostId).toBeDefined();
        expect(it.awareness && it.videoStyle && it.audience && it.salesAngle && it.scene).toBeTruthy();
      }
    }
  });

  it("the tip is a tool pillar, a quick/opinion/demo piece with a light brief (no scene) and a deseo/objecion angle", () => {
    for (const s of seeds(30)) {
      const tip = planSlate(base(s)).items.find((i) => i.mix === "tip")!;
      expect(tip.kind).toBe("original");
      expect(TOOL.has(tip.pillarId)).toBe(true);
      expect(["quick", "opinion", "demo", "dialogo"]).toContain(tip.videoStyle);
      expect(tip.scene).toBeUndefined();
      expect(["deseo", "objecion"]).toContain(tip.salesAngle);
      expect(tip.audience).toBeDefined();
    }
  });

  it("historia slots are story-style originals with a scene of their audience, and the two use different audiences", () => {
    for (const s of seeds(30)) {
      const hist = planSlate(base(s)).items.filter((i) => i.mix === "historia");
      expect(hist).toHaveLength(2);
      for (const h of hist) {
        expect(h.kind).toBe("original");
        expect(h.videoStyle).toBe(h.slot === 1 ? "story" : "narrado");
        const a = AUDIENCES.find((x) => x.id === h.audience)!;
        expect(a.scenes).toContain(h.scene);
        expect(h.salesAngle).toBeDefined();
      }
      expect(hist[0]!.audience).not.toBe(hist[1]!.audience);
    }
  });

  it("the first 3 slots cover 3 different audiences and no sales angle repeats within the day", () => {
    for (const s of seeds(30)) {
      const { items } = planSlate(base(s));
      expect(new Set(items.slice(0, 3).map((i) => i.audience)).size).toBe(3);
      expect(new Set(items.map((i) => i.salesAngle)).size).toBe(5);
      expect(new Set(items.map((i) => i.scene).filter(Boolean)).size).toBe(items.filter((i) => i.scene).length);
    }
  });

  it("with fewer outliers than remix slots, the missing remixes become historia originals", () => {
    const one = planSlate(base("few", { candidates: [candidate(1)] }));
    expect(one.items.filter((i) => i.mix === "remix")).toHaveLength(1);
    expect(one.items.filter((i) => i.mix === "historia")).toHaveLength(3);
    expect(one.items.filter((i) => i.mix === "tip")).toHaveLength(1);
    const none = planSlate(base("none", { candidates: [] }));
    expect(none.items.every((i) => i.kind === "original")).toBe(true);
    expect(none.items.filter((i) => i.mix === "historia")).toHaveLength(4);
    expect(none.items.find((i) => i.mix === "historia" && i.slot === 2)?.scene).toBeDefined();
  });

  it("avoids scenes used in the last days", () => {
    const recentScenes = AUDIENCES.flatMap((a) => a.scenes.slice(0, 1));
    for (const s of seeds(20)) {
      for (const it of planSlate(base(s, { recentScenes })).items) {
        if (it.scene) expect(recentScenes).not.toContain(it.scene);
      }
    }
  });

  it("falls back to repeating a scene only when every scene of the audience was used", () => {
    const only = [audience("pequeno-negocio")];
    const recentScenes = only[0]!.scenes;
    const { items } = planSlate(base("x", { audiences: only, recentScenes, slots: 1 }));
    expect(only[0]!.scenes).toContain(items[0]!.scene);
  });

  it("pairs unaware with dolor/deseo and most_aware with caso-real/objecion more often than chance", () => {
    const all = seeds(120).flatMap((s) => planSlate(base(s)).items).filter((i) => i.mix !== "tip");
    const share = (aw: string, set: string[]) => {
      const xs = all.filter((i) => i.awareness === aw);
      return xs.filter((i) => set.includes(i.salesAngle!)).length / xs.length;
    };
    expect(share("unaware", ["dolor", "deseo"])).toBeGreaterThan(2 / 7 + 0.12);
    expect(share("most_aware", ["caso-real", "objecion"])).toBeGreaterThan(2 / 7 + 0.12);
  });

  it("a propiedad-horizontal pillar strongly prefers the administrador-ph audience", () => {
    const only = [pillar("ia-propiedad-horizontal")];
    const hits = seeds(60).filter((s) => planSlate(base(s, { pillars: only, slots: 1, explore: 0 })).items[0]!.audience === "administrador-ph");
    expect(hits.length).toBeGreaterThanOrEqual(50);
  });

  it("software-a-la-medida leans to empresa", () => {
    const only = [pillar("software-a-la-medida", "conversion")];
    const hits = seeds(60).filter((s) => planSlate(base(s, { pillars: only, slots: 1, explore: 0 })).items[0]!.audience === "empresa");
    expect(hits.length).toBeGreaterThanOrEqual(40);
  });

  it("works for other slot counts (1 to 7) without repeating the structure's guarantees", () => {
    for (const n of [1, 2, 3, 4, 6, 7]) {
      const { items } = planSlate(base("n", { slots: n }));
      expect(items).toHaveLength(n);
      expect(items.filter((i) => i.mix === "remix").length).toBeLessThanOrEqual(2);
      expect(items.every((i) => i.audience && i.salesAngle)).toBe(true);
    }
  });

  it("without audiences the slate is the legacy one: no mix, no audience fields", () => {
    const { items } = planSlate(base("legacy", { audiences: [], salesAngles: [], slots: 3 }));
    for (const it of items) {
      expect(it.mix).toBeUndefined();
      expect(it.audience).toBeUndefined();
      expect(it.salesAngle).toBeUndefined();
      expect(it.scene).toBeUndefined();
    }
  });
});
