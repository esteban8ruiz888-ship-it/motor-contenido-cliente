import { describe, expect, it } from "vitest";
import type { Audience, Pillar, SalesAngle } from "../../src/brand/load.ts";
import { briefLabel, briefOf, GROWTH_CTA_LABELS_ES } from "../../src/planner/brief.ts";
import { growthCtasFor } from "../../src/planner/mix.ts";
import { planSlate } from "../../src/planner/plan.ts";
import { NEUTRAL_WEIGHTS } from "../../src/planner/weights.ts";

const pillar = (id: string): Pillar => ({ id, name: id, stage: "consideration", audience: "a", promise: "p", angles: ["x"] });
const audience = (id: string): Audience => ({ id, name: id, who: "w", scenes: ["e1", "e2", "e3"], desires: ["d"], objections: ["o"], voice: "v" });
const ANGLES: SalesAngle[] = ["dolor", "deseo", "plata", "objecion", "estatus", "caso-real"].map((id) => ({ id, description: id }));

const plan = (seed: string, slots: number) =>
  planSlate({
    date: "2026-11-15",
    seed,
    slots,
    pillars: ["herramientas-ia", "automatizacion", "ia-propiedad-horizontal", "construir-con-ia", "software-a-la-medida"].map(pillar),
    candidates: [1, 2, 3].map((n) => ({ postId: `p${n}`, handle: `h${n}`, x: 3, hookPattern: "list", format: "talking_head", angle: "tool_demo", ctaType: "follow" })),
    weights: NEUTRAL_WEIGHTS,
    recentPillarIds: [],
    pillarCountsThisWeek: {},
    audiences: [audience("pequeno-negocio"), audience("empresa"), audience("administrador-ph")],
    salesAngles: ANGLES,
  });

describe("growthCtasFor", () => {
  it("historia asks for a comment, tip asks to send, remixes split send and follow", () => {
    for (const seed of ["a", "b", "c", "d", "e", "f"]) {
      const ctas = growthCtasFor(["historia", "remix", "tip", "remix", "historia"], () => 0.3 + seed.length / 100);
      expect(ctas[0]).toBe("comment_keyword");
      expect(ctas[4]).toBe("comment_keyword");
      expect(ctas[2]).toBe("send");
      expect(new Set([ctas[1], ctas[3]])).toEqual(new Set(["send", "follow"]));
    }
  });

  it("is seeded: a different random source can flip which remix follows", () => {
    const seen = new Set<string>();
    for (const r of [0.1, 0.9]) seen.add(growthCtasFor(["historia", "remix", "tip", "remix"], () => r)[1]!);
    expect(seen.size).toBe(2);
  });

  it("a lone remix gets one of the two non-keyword goals", () => {
    expect(["send", "follow"]).toContain(growthCtasFor(["historia", "remix"], () => 0.5)[1]);
  });
});

describe("planSlate growthCta", () => {
  it("stores a growthCta on every item of a mixed day, deterministically", () => {
    const a = plan("seed-1", 5);
    expect(plan("seed-1", 5)).toEqual(a);
    expect(a.items.map((i) => i.mix)).toEqual(["historia", "remix", "tip", "remix", "historia"]);
    for (const i of a.items) {
      if (i.mix === "historia") expect(i.growthCta).toBe("comment_keyword");
      if (i.mix === "tip") expect(i.growthCta).toBe("send");
      if (i.mix === "remix") expect(["send", "follow"]).toContain(i.growthCta);
    }
  });
});

describe("brief and label", () => {
  it("briefOf carries growthCta and briefLabel shows the goal", () => {
    const item = { hookPattern: "list", format: "talking_head", angle: "tutorial", growthCta: "send" as const };
    expect(briefOf(item).growthCta).toBe("send");
    expect(briefOf({ hookPattern: "x", format: "y", angle: "z" })).not.toHaveProperty("growthCta");
    expect(briefLabel({ growthCta: "send" })).toContain("Meta: que lo envíen");
    expect(GROWTH_CTA_LABELS_ES).toEqual({ comment_keyword: "Meta: comentarios", send: "Meta: que lo envíen", follow: "Meta: seguidores" });
  });
});
