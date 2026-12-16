import { describe, expect, it } from "vitest";
import type { Audience, Offer, Pillar, SalesAngle } from "../../src/brand/load.ts";
import { clientCases, preferredOfferKeyword } from "../../src/planner/mix.ts";
import { planSlate, type OutlierCandidate } from "../../src/planner/plan.ts";
import { NEUTRAL_WEIGHTS } from "../../src/planner/weights.ts";

const pillar = (id: string, stage: Pillar["stage"] = "consideration"): Pillar => ({ id, name: id, stage, audience: "a", promise: "p", angles: ["x"] });
const PILLARS = [pillar("herramientas-ia", "awareness"), pillar("automatizacion"), pillar("ia-propiedad-horizontal"), pillar("software-a-la-medida", "conversion"), pillar("construir-con-ia", "awareness")];
const audience = (id: string): Audience => ({ id, name: id, who: "q", scenes: [1, 2, 3].map((n) => `escena ${n} de ${id}`), desires: ["d"], objections: ["o1", "o2"], voice: "v" });
const AUDIENCES = [audience("pequeno-negocio"), audience("empresa"), audience("administrador-ph")];
const ANGLES: SalesAngle[] = ["dolor", "deseo", "miedo-a-quedarse-atras", "plata", "objecion", "estatus", "caso-real"].map((id) => ({ id, description: id }));
const candidate = (n: number, over: Partial<OutlierCandidate> = {}): OutlierCandidate => ({
  postId: `post-${n}`, handle: `c${n}`, x: 2 + n, hookPattern: "number_first", format: "talking_head", angle: "tool_demo", ctaType: "follow", ...over,
});
const base = (seed: string, over: Record<string, unknown> = {}) => ({
  date: "2026-11-15", seed, slots: 5, pillars: PILLARS, candidates: [1, 2, 3, 4, 5].map((n) => candidate(n)), weights: NEUTRAL_WEIGHTS,
  recentPillarIds: [], pillarCountsThisWeek: {}, audiences: AUDIENCES, salesAngles: ANGLES, ...over,
});
const seeds = (n: number) => Array.from({ length: n }, (_, i) => `audit-${i}`);

const PROOF = [
  "Caso pañalera: un agente que compara 15 proveedores.",
  "5 años desarrollando software y más de 40 proyectos entregados a clientes.",
  "Agente de IA para administradores de propiedad horizontal, en uso por clientes: 15 administradores.",
  "Caso empresa de cloro para piscinas: dos agentes de IA.",
  "Cuenta de Instagram empezando desde cero.",
];

describe("B10 tips and weak remix sources", () => {
  it("a tip slot is never unaware (problem_aware or solution_aware)", () => {
    for (const s of seeds(300)) {
      for (const tip of planSlate(base(s)).items.filter((i) => i.mix === "tip")) expect(["problem_aware", "solution_aware"]).toContain(tip.awareness);
    }
  });

  it("skips remix sources labelled hook other AND (format meme OR angle other) while better candidates exist", () => {
    const weak = [candidate(90, { hookPattern: "other", format: "meme", x: 50 }), candidate(91, { hookPattern: "other", angle: "other", x: 50 })];
    for (const s of seeds(60)) {
      const items = planSlate(base(s, { candidates: [...weak, candidate(1), candidate(2)] })).items;
      expect(items.map((i) => i.sourcePostId).filter((id) => id === "post-90" || id === "post-91")).toEqual([]);
    }
    // Only weak ones: still used rather than nothing.
    const only = planSlate(base("w", { candidates: weak })).items;
    expect(only.some((i) => i.sourcePostId === "post-90" || i.sourcePostId === "post-91")).toBe(true);
  });
});

describe("B11 proof focus", () => {
  it("clientCases picks the client case lines of proof.md (not years/projects or the account)", () => {
    expect(clientCases(PROOF).map((c) => c.index)).toEqual([0, 2, 3]);
  });

  it("rotates ONE case per slot with no repeats while cases remain; the rest and tips get no case; deterministic", () => {
    for (const s of seeds(100)) {
      const items = planSlate(base(s, { proof: PROOF })).items;
      const withCase = items.filter((i) => i.proofFocus && "index" in i.proofFocus).map((i) => (i.proofFocus as { index: number }).index);
      expect(new Set(withCase).size).toBe(withCase.length);
      // A case only goes to a slot whose audience it speaks to (or to anyone when it is neutral), so some days use fewer than 3.
      expect(withCase.length).toBeGreaterThanOrEqual(1);
      expect(withCase.length).toBeLessThanOrEqual(3);
      for (const t of items.filter((i) => i.mix === "tip")) expect(t.proofFocus).toEqual({ none: true });
      expect(items.every((i) => i.proofFocus !== undefined)).toBe(true);
    }
    expect(planSlate(base("same", { proof: PROOF }))).toEqual(planSlate(base("same", { proof: PROOF })));
    expect(planSlate(base("old")).items.every((i) => i.proofFocus === undefined)).toBe(true);
  });
});

describe("B16 preferred offer keyword", () => {
  const offer = (id: string, keyword: string): Offer => ({ id, name: id, type: "servicio", cta: "comment_keyword", keyword, link: "" });
  const OFFERS = [offer("agente-ph", "PH"), offer("software-a-la-medida", "SOFTWARE"), offer("agentes-a-la-medida", "AGENTE")];
  const BY_PILLAR = { "ia-propiedad-horizontal": "agente-ph", "software-a-la-medida": "software-a-la-medida", automatizacion: "agentes-a-la-medida", "construir-con-ia": "agentes-a-la-medida" };

  it("follows the pillar mapping, but an empresa or negocio slot never gets PH, and an administrador always does", () => {
    expect(preferredOfferKeyword(OFFERS, BY_PILLAR, "automatizacion", "pequeno-negocio")).toBe("AGENTE");
    expect(preferredOfferKeyword(OFFERS, BY_PILLAR, "ia-propiedad-horizontal", "empresa")).not.toBe("PH");
    expect(preferredOfferKeyword(OFFERS, BY_PILLAR, "ia-propiedad-horizontal", "administrador-ph")).toBe("PH");
    expect(preferredOfferKeyword(OFFERS, BY_PILLAR, "herramientas-ia", "administrador-ph")).toBe("PH");
    expect(preferredOfferKeyword(OFFERS, BY_PILLAR, "herramientas-ia", "empresa")).toBe("SOFTWARE");
  });

  it("the slate carries it per slot when offers are given", () => {
    const items = planSlate(base("k", { offers: OFFERS, offerByPillar: BY_PILLAR })).items;
    for (const i of items) expect(i.offerKeyword).toBe(preferredOfferKeyword(OFFERS, BY_PILLAR, i.pillarId, i.audience));
  });
});
