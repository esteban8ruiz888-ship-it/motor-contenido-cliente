import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { buildCutPlan, buildCutPrompt, normalizeRemovals, proposeCuts, validateCutPlan } from "../../src/edit/cut-plan.ts";
import { CutProposalSchema } from "../../src/edit/schemas.ts";
import type { Removal, Word } from "../../src/edit/schemas.ts";

const WORDS: Word[] = ["uno", "dos", "tres", "cuatro", "cinco", "seis", "siete", "ocho", "nueve", "diez"].map((texto, i) => ({
  i,
  texto,
  inicio: i,
  fin: i + 0.5,
}));
const R: Removal = { desde: 2, hasta: 3, tipo: "toma-repetida", motivo: "repite la frase" };
const PLAN_OK = { version: 1, toma: { archivo: "toma.mov", duracionS: 10 }, pausas: [{ inicio: 4, fin: 4.6 }], quitar: [R] };

describe("validateCutPlan", () => {
  it("acepta un plan correcto", () => {
    expect(validateCutPlan(PLAN_OK, WORDS, 10)).toEqual({ ok: true, avisos: [] });
  });
  it("rechaza índices fuera de rango", () => {
    const r = validateCutPlan({ ...PLAN_OK, quitar: [{ ...R, desde: 8, hasta: 12 }] }, WORDS, 10);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errores[0]).toMatch(/palabra 12/);
  });
  it("rechaza rangos que se pisan", () => {
    const r = validateCutPlan({ ...PLAN_OK, quitar: [{ ...R, desde: 2, hasta: 5 }, { ...R, desde: 4, hasta: 6 }] }, WORDS, 10);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errores.join(" ")).toMatch(/se pisan/);
  });
  it("rechaza una pausa que no es más larga que 0,4 s", () => {
    expect(validateCutPlan({ ...PLAN_OK, pausas: [{ inicio: 4, fin: 4.3 }] }, WORDS, 10).ok).toBe(false);
  });
  it("rechaza una pausa fuera de la toma", () => {
    expect(validateCutPlan({ ...PLAN_OK, pausas: [{ inicio: 9.5, fin: 10.5 }] }, WORDS, 10).ok).toBe(false);
  });
  it("rechaza pausas desordenadas o que se pisan", () => {
    const pausas = [{ inicio: 5, fin: 5.6 }, { inicio: 4, fin: 4.6 }];
    expect(validateCutPlan({ ...PLAN_OK, pausas }, WORDS, 10).ok).toBe(false);
  });
  it("rechaza un plan que quita todas las palabras", () => {
    const r = validateCutPlan({ ...PLAN_OK, quitar: [{ ...R, desde: 0, hasta: 9 }] }, WORDS, 10);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errores.join(" ")).toMatch(/ninguna palabra/);
  });
  it("rechaza algo que no es un plan, con errores en español", () => {
    const r = validateCutPlan({ nonsense: true }, WORDS, 10);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errores.length).toBeGreaterThan(0);
  });
  it("avisa cuando se quita más del 40 %", () => {
    const r = validateCutPlan({ ...PLAN_OK, quitar: [{ ...R, desde: 0, hasta: 4 }] }, WORDS, 10);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.avisos).toHaveLength(1), expect(r.avisos[0]).toMatch(/40 %/);
  });
  it("avisa cuando el video final pasa de 90 s", () => {
    const plan = { ...PLAN_OK, toma: { archivo: "t.mov", duracionS: 95 }, pausas: [], quitar: [] };
    const r = validateCutPlan(plan, WORDS, 95);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.avisos.join(" ")).toMatch(/90 s/);
  });
});

describe("buildCutPlan", () => {
  it("ordena quitar por desde y fija la versión 1", () => {
    const plan = buildCutPlan({ toma: { archivo: "t.mov", duracionS: 10 }, pausas: [], quitar: [{ ...R, desde: 6, hasta: 7 }, R] });
    expect(plan.version).toBe(1);
    expect(plan.quitar.map((q) => q.desde)).toEqual([2, 6]);
  });
});

describe("buildCutPrompt", () => {
  it("lista las palabras con su índice y no le pide quitar pausas", () => {
    const { prompt } = buildCutPrompt({ words: WORDS, pausas: [] });
    for (const w of WORDS) expect(prompt).toContain(`[${w.i}] ${w.texto}`);
    expect(prompt).toMatch(/"quitar"/);
    expect(prompt).toMatch(/ya las quita el programa/i);
  });

  it("le pide quitar la voz que no es de quien habla a la cámara: charla de fondo, otro tema, indicaciones y conteos", () => {
    const { system, prompt } = buildCutPrompt({ words: WORDS, pausas: [] });
    expect(system).toContain("le habla a la cámara");
    expect(prompt).toContain("- voz-de-fondo:");
    expect(prompt).toMatch(/conversación de fondo o de otro tema/);
    expect(prompt).toMatch(/conteo/);
    expect(prompt).toContain('"toma-repetida"|"muletilla"|"error"|"voz-de-fondo"');
  });

  it("le avisa qué palabras ya se quitan por oírse muy por debajo de la voz principal", () => {
    const sin = buildCutPrompt({ words: WORDS, pausas: [] }).prompt;
    const con = buildCutPrompt({ words: WORDS, pausas: [], fondo: [{ desde: 2, hasta: 3, tipo: "voz-de-fondo", motivo: "bajo" }] }).prompt;
    expect(sin).not.toContain("mucho más bajo que la voz principal");
    expect(con).toContain("mucho más bajo que la voz principal");
    expect(con).toContain("[2–3]");
  });
});

describe("proposeCuts", () => {
  it("pide la tarea plan_cortes con el esquema de propuesta y devuelve quitar", async () => {
    let seen: { task?: string; schema?: unknown } = {};
    const runner = {
      runJson: async (a: { task: string; schema: unknown }) => {
        seen = a;
        return { quitar: [R] };
      },
    };
    const out = await proposeCuts({ runner: runner as never, words: WORDS, pausas: [] });
    expect(seen.task).toBe("plan_cortes");
    expect(seen.schema).toBe(CutProposalSchema);
    expect(out).toEqual([R]);
  });
});

describe("normalizeRemovals", () => {
  const r = (desde: number, hasta: number): Removal => ({ desde, hasta, tipo: "error", motivo: "x" });
  it("ordena, junta rangos que se pisan o se tocan y descarta los que caen fuera", () => {
    const out = normalizeRemovals([r(6, 7), r(2, 4), r(3, 5), r(20, 21), r(8, 15)], 10);
    expect(out.quitar.map((q) => [q.desde, q.hasta])).toEqual([[2, 7]]);
    expect(out.avisos.join(" ")).toMatch(/fuera/);
  });
  it("un plan normalizado siempre pasa la validación de índices y orden", () => {
    const out = normalizeRemovals([r(5, 6), r(1, 2), r(2, 3)], 10);
    const plan = buildCutPlan({ toma: { archivo: "t", duracionS: 10 }, pausas: [], quitar: out.quitar });
    expect(validateCutPlan(plan, WORDS, 10).ok).toBe(true);
  });
  it("sin cambios no avisa nada", () => {
    expect(normalizeRemovals([r(1, 2), r(5, 6)], 10)).toEqual({ quitar: [r(1, 2), r(5, 6)], avisos: [] });
  });
});

describe("notas en el plan de cortes", () => {
  const sha = (s: string) => createHash("sha256").update(s).digest("hex");
  it("sin notas el prompt es el de siempre, byte por byte", () => {
    const { system, prompt } = buildCutPrompt({ words: WORDS, pausas: [] });
    expect(sha(`${system}\n---\n${prompt}`)).toBe("8df4c1ec110de56c8233e9defa5d26e7ce60cb5c3e0da78eafc294163a100176");
  });
  it("con notas agrega su bloque antes del JSON y deja arriba la regla de no tocar números", () => {
    const sin = buildCutPrompt({ words: WORDS, pausas: [] }).prompt;
    const con = buildCutPrompt({ words: WORDS, pausas: [], notas: "- quita el «este» del principio" }).prompt;
    expect(con).toContain("Notas de la persona:\n- quita el «este» del principio");
    expect(con.indexOf("Nunca toques números")).toBeLessThan(con.indexOf("Notas de la persona:"));
    expect(con.indexOf("Notas de la persona:")).toBeLessThan(con.indexOf("Responde únicamente"));
    expect(con).toMatch(/la regla de no tocar números.*manda/);
    expect(con.replace(/\nNotas de la persona:[\s\S]*?\n\n/, "\n")).toBe(sin);
  });
  it("proposeCuts manda las notas en el prompt (así la caché cambia) sin tocar cacheKeyParts", async () => {
    const seen: { prompt: string; cacheKeyParts?: string[] }[] = [];
    const runner = { runJson: async (a: { prompt: string; cacheKeyParts?: string[] }) => (seen.push(a), { quitar: [] }) };
    await proposeCuts({ runner: runner as never, words: WORDS, pausas: [] });
    await proposeCuts({ runner: runner as never, words: WORDS, pausas: [], notas: "- algo" });
    expect(seen[0]?.prompt).not.toBe(seen[1]?.prompt);
    expect(seen[0]?.cacheKeyParts).toEqual(seen[1]?.cacheKeyParts);
  });
});
