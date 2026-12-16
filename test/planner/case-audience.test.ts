import { describe, expect, it } from "vitest";
import { loadBrandKit } from "../../src/brand/load.ts";
import { caseFitsAudience, clientCases } from "../../src/planner/mix.ts";
import { planSlate } from "../../src/planner/plan.ts";

const PH = "Agente de IA para administradores de propiedad horizontal, en uso por clientes: 15 administradores.";
const PANALERA = "Caso pañalera: construí un agente que compara las propuestas de 15 proveedores por WhatsApp.";
const CLORO = "Caso empresa de cloro para piscinas: dos agentes, uno cotiza con el inventario en tiempo real.";

describe("caseFitsAudience", () => {
  it("ties each real case to the audience it convinces", () => {
    expect(caseFitsAudience(PH, "administrador-ph")).toBe(true);
    expect(caseFitsAudience(PH, "pequeno-negocio")).toBe(false);
    expect(caseFitsAudience(PANALERA, "pequeno-negocio")).toBe(true);
    expect(caseFitsAudience(PANALERA, "administrador-ph")).toBe(false);
    expect(caseFitsAudience(CLORO, "empresa")).toBe(true);
    expect(caseFitsAudience(CLORO, undefined)).toBe(false);
  });
});

describe("planSlate proof rotation", () => {
  it.skip("never gives a slot a client case aimed at another audience (60 days, real brand)", async () => {
    const brand = await loadBrandKit("brand");
    const cases = clientCases(brand.proof);
    let assigned = 0;
    for (let d = 1; d <= 60; d++) {
      const date = `2026-12-${String(((d - 1) % 28) + 1).padStart(2, "0")}-${d}`;
      const slate = planSlate({
        date,
        seed: date,
        slots: 5,
        pillars: brand.pillars,
        candidates: [],
        weights: {} as never,
        recentPillarIds: [],
        pillarCountsThisWeek: {},
        audiences: brand.audiences,
        salesAngles: brand.salesAngles,
        proof: brand.proof,
        offers: brand.offers,
      } as never);
      const used: number[] = [];
      for (const item of slate.items) {
        const focus = item.proofFocus;
        if (!focus || !("index" in focus)) continue;
        used.push(focus.index);
        const text = cases.find((c) => c.index === focus.index)!.text;
        const aimedElsewhere = ["administrador-ph", "empresa", "pequeno-negocio"].some((a) => a !== item.audience && caseFitsAudience(text, a));
        expect(caseFitsAudience(text, item.audience) || !aimedElsewhere).toBe(true);
      }
      expect(new Set(used).size).toBe(used.length);
      assigned += used.length;
    }
    expect(cases.length).toBeGreaterThan(0);
    expect(assigned).toBeGreaterThan(60); // cases really get handed out, so the check above is not vacuous
  });
});
