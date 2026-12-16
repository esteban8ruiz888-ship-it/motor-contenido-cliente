import { describe, expect, it } from "vitest";
import type { Audience, Pillar, SalesAngle } from "../../src/brand/load.ts";
import { briefLabel, briefOf, CONTENT_TYPES, CONTENT_TYPE_GUIDE, CONTENT_TYPE_LABELS_ES } from "../../src/planner/brief.ts";
import { assignContentTypes, isMentalidadDay } from "../../src/planner/mix.ts";
import { planSlate, type OutlierCandidate, type SlateItem } from "../../src/planner/plan.ts";
import { NEUTRAL_WEIGHTS } from "../../src/planner/weights.ts";

const pillar = (id: string, stage: Pillar["stage"] = "consideration"): Pillar => ({ id, name: id, stage, audience: "a", promise: "p", angles: ["x"] });
const PILLARS = [pillar("herramientas-ia", "awareness"), pillar("automatizacion"), pillar("ia-propiedad-horizontal"), pillar("software-a-la-medida", "conversion"), pillar("construir-con-ia", "awareness")];
const audience = (id: string): Audience => ({ id, name: id, who: "q", scenes: [1, 2, 3].map((n) => `escena ${n} de ${id}`), desires: ["d"], objections: ["o1", "o2"], voice: "v" });
const AUDIENCES = [audience("pequeno-negocio"), audience("empresa"), audience("administrador-ph")];
const ANGLES: SalesAngle[] = ["dolor", "deseo", "plata", "objecion", "caso-real"].map((id) => ({ id, description: id }));
const candidate = (n: number): OutlierCandidate => ({ postId: `p${n}`, handle: `c${n}`, x: 2 + n, hookPattern: "number_first", format: "talking_head", angle: "tool_demo", ctaType: "follow" });
const PROOF = ["Caso Ferretería: agente de WhatsApp", "Caso Conjunto: agente de PH", "Llevo 10 años construyendo software"];

const input = (date: string, seed: string, over: Record<string, unknown> = {}) => ({
  date,
  seed,
  slots: 5,
  pillars: PILLARS,
  candidates: [1, 2, 3, 4, 5].map(candidate),
  weights: NEUTRAL_WEIGHTS,
  recentPillarIds: [],
  pillarCountsThisWeek: {},
  audiences: AUDIENCES,
  salesAngles: ANGLES,
  proof: PROOF,
  ...over,
});

const types = (items: SlateItem[]) => items.map((i) => i.contentType);
const WEEK = ["2026-11-16", "2026-11-17", "2026-11-18", "2026-11-19", "2026-11-20", "2026-11-21", "2026-11-22"];

describe("content type per slot", () => {
  it("has four types with a Spanish label and a writing guide", () => {
    expect(CONTENT_TYPES).toEqual(["problema", "solucion", "caso_exito", "mentalidad"]);
    expect(CONTENT_TYPE_LABELS_ES).toEqual({ problema: "Problema", solucion: "Solución", caso_exito: "Caso de éxito", mentalidad: "Mentalidad" });
    for (const t of CONTENT_TYPES) expect(CONTENT_TYPE_GUIDE[t].length).toBeGreaterThan(20);
  });

  it("maps the mix: historia with a client case → caso_exito, without → problema; tip → solucion; remix → problema | mentalidad", () => {
    for (const seed of ["a", "b", "c", "d", "e", "f"]) {
      const { items } = planSlate(input("2026-11-17", seed));
      for (const it of items) {
        if (it.mix === "historia") expect(it.contentType).toBe(it.proofFocus && "index" in it.proofFocus ? "caso_exito" : "problema");
        if (it.mix === "tip") expect(it.contentType).toBe("solucion");
        if (it.mix === "remix") expect(["problema", "mentalidad"]).toContain(it.contentType);
      }
    }
  });

  it("every day has at least one problema and one solucion or caso_exito", () => {
    for (const date of WEEK) {
      for (const seed of ["x", "y", "z"]) {
        for (const slots of [2, 3, 4, 5]) {
          const t = types(planSlate(input(date, `${seed}${slots}`, { slots })).items);
          expect(t).toContain("problema");
          expect(t.some((x) => x === "solucion" || x === "caso_exito")).toBe(true);
        }
      }
    }
  });

  it("mentalidad appears on at least 3 days of every week", () => {
    for (const seed of ["s1", "s2", "s3", "s4"]) {
      const days = WEEK.filter((date) => types(planSlate(input(date, `${seed}-${date}`)).items).includes("mentalidad"));
      expect(days.length).toBeGreaterThanOrEqual(3);
    }
    expect(WEEK.filter(isMentalidadDay)).toHaveLength(3);
  });

  it("works without audiences (no mix) and is deterministic", () => {
    const a = planSlate(input("2026-11-18", "q", { audiences: undefined, salesAngles: undefined }));
    expect(a.items.every((i) => i.contentType !== undefined)).toBe(true);
    expect(planSlate(input("2026-11-18", "q"))).toEqual(planSlate(input("2026-11-18", "q")));
  });

  it("assignContentTypes is pure and fills only what it is given", () => {
    const t = assignContentTypes([{ mix: "historia", hasCase: true }, { mix: "tip", hasCase: false }], "2026-11-17", () => 0.9);
    expect(t).toEqual(["problema", "solucion"]);
    expect(assignContentTypes([{ mix: "historia", hasCase: true }, { mix: "remix", hasCase: false }], "2026-11-18", () => 0.9)).toEqual(["caso_exito", "problema"]);
    const only = assignContentTypes([{ mix: "historia", hasCase: true }], "2026-11-17", () => 0.9);
    expect(only).toHaveLength(1);
  });

  it("travels in the brief and shows in the panel label", () => {
    const brief = briefOf({ hookPattern: "h", format: "f", angle: "a", contentType: "caso_exito" });
    expect(brief.contentType).toBe("caso_exito");
    expect(briefLabel({ contentType: "mentalidad" })).toBe("Tipo: Mentalidad");
    expect(briefLabel({ contentType: "solucion", mix: "tip" })).toMatch(/^Tipo: Solución · Tip/);
  });
});
