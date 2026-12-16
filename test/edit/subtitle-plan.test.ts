import { describe, expect, it } from "vitest";
import type { Word } from "../../src/edit/schemas.ts";
import { DEFAULT_ESTILO } from "../../src/edit/style.ts";
import { buildSubtitlePlan, sha256Hex, SubtitlePlanSchema, validateSubtitlePlan } from "../../src/edit/subtitle-plan.ts";

const words: Word[] = [
  { i: 0, texto: "tengo", inicio: 1.0, fin: 1.4 },
  { i: 1, texto: "350", inicio: 1.5, fin: 1.9 },
  { i: 2, texto: "millones.", inicio: 2.0, fin: 2.6 },
];
const build = (w: Word[] = words, dur = 10) =>
  buildSubtitlePlan({ words: w, duracionS: dur, estilo: DEFAULT_ESTILO, estiloHuella: "e".repeat(8), palabrasHuella: "p".repeat(8) });
const fresh = () => structuredClone(build().plan) as ReturnType<typeof build>["plan"];
const check = (plan: unknown, w = words, dur = 10) => validateSubtitlePlan(plan, w, dur, DEFAULT_ESTILO);
const errors = (r: ReturnType<typeof check>) => (r.ok ? [] : r.errores).join("\n");

describe("buildSubtitlePlan", () => {
  it("devuelve un plan que cumple el esquema, con las huellas dadas", () => {
    const { plan, fusionadas } = build();
    expect(() => SubtitlePlanSchema.parse(plan)).not.toThrow();
    expect(plan.estiloHuella).toBe("e".repeat(8));
    expect(plan.palabrasHuella).toBe("p".repeat(8));
    expect(plan.duracionS).toBe(10);
    expect(plan.eventos.map((e) => e.texto)).toEqual(["tengo", "350", "millones"]);
    expect(fusionadas).toBe(0);
  });
  it("las palabras omitidas quedan en el plan", () => {
    const { plan } = build([...words.slice(0, 2), { i: 2, texto: "—", inicio: 2, fin: 2.1 }]);
    expect(plan.omitidas).toEqual([2]);
  });
});

describe("clave en el plan", () => {
  it("un estilo sin acento no escribe clave: el plan queda igual que antes", () => {
    expect(JSON.stringify(build().plan)).not.toContain("clave");
  });
  it("con acento y cifras, el subtítulo con cifra lleva clave: true y el plan es válido", () => {
    const estilo = structuredClone(DEFAULT_ESTILO);
    estilo.subtitulos.acento = { color: "#FFD400", cifras: true };
    const { plan } = buildSubtitlePlan({ words, duracionS: 10, estilo, estiloHuella: "e", palabrasHuella: "p" });
    expect(plan.eventos.map((e) => e.clave)).toEqual([undefined, true, undefined]);
    expect(validateSubtitlePlan(plan, words, 10, estilo).ok).toBe(true);
  });
  it("clave tiene que ser verdadero o falso", () => {
    const p = fresh() as unknown as { eventos: Record<string, unknown>[] };
    p.eventos[0]!.clave = "si";
    expect(check(p).ok).toBe(false);
  });
  it("en modo frase el aviso de «más larga de lo habitual» usa frase.maxS", () => {
    const estilo = structuredClone(DEFAULT_ESTILO);
    estilo.subtitulos.modo = "frase";
    const plan = structuredClone(build().plan);
    plan.eventos[0]!.fin = 1.9;
    plan.eventos[1]!.inicio = 1.9;
    const r = validateSubtitlePlan(plan, words, 10, estilo);
    expect(r.ok).toBe(true);
    expect(r.ok && r.avisos.join(" ")).not.toMatch(/más larga/);
  });
});

describe("validateSubtitlePlan", () => {
  it("un plan recién hecho es válido y sin avisos", () => {
    expect(check(fresh())).toEqual({ ok: true, avisos: [] });
  });
  it("corregir una letra a mano sigue siendo válido", () => {
    const p = fresh();
    p.eventos[0]!.texto = "tenga";
    expect(check(p).ok).toBe(true);
  });
  it("no deja mostrar una cifra que no se dijo", () => {
    const p = fresh();
    p.eventos[0]!.texto = "tengo 400";
    p.eventos[0]!.palabras = [0, 1];
    p.eventos.splice(1, 1);
    expect(errors(check(p))).toMatch(/cifra/);
  });
  it("compara solo los dígitos, sin importar el formato", () => {
    const w: Word[] = [{ i: 0, texto: "350.000,", inicio: 1, fin: 1.5 }, { i: 1, texto: "3.5", inicio: 2, fin: 2.5 }];
    const p = build(w).plan;
    p.eventos[0]!.texto = ".000";
    p.eventos[1]!.texto = "3,5";
    expect(check(p, w).ok).toBe(true);
  });
  it("una palabra cubierta dos veces", () => {
    const p = fresh();
    p.eventos[1]!.palabras = [0];
    expect(errors(check(p))).toMatch(/dos veces/);
  });
  it("una palabra que no está cubierta ni omitida (N de N)", () => {
    const p = fresh();
    p.eventos.splice(2, 1);
    expect(errors(check(p))).toMatch(/millones/);
  });
  it("subtítulos que se pisan", () => {
    const p = fresh();
    p.eventos[0]!.fin = p.eventos[1]!.inicio + 0.2;
    expect(errors(check(p))).toMatch(/se pisa/);
  });
  it("después del final del video y antes del principio", () => {
    const p = fresh();
    p.eventos[2]!.fin = 11;
    expect(errors(check(p))).toMatch(/después del final/);
    const q = fresh();
    q.eventos[0]!.inicio = -0.5;
    expect(check(q).ok).toBe(false);
  });
  it("fin antes del inicio", () => {
    const p = fresh();
    p.eventos[0]!.fin = p.eventos[0]!.inicio;
    expect(check(p).ok).toBe(false);
  });
  it("una palabra que no existe", () => {
    const p = fresh();
    p.eventos[0]!.palabras = [9];
    expect(errors(check(p))).toMatch(/no existe/);
  });
  it("texto vacío", () => {
    const p = fresh();
    p.eventos[0]!.texto = "   ";
    expect(check(p).ok).toBe(false);
  });
  it("algo que no es un plan", () => {
    expect(errors(check("hola"))).toMatch(/no es un plan válido/);
    expect(errors(check({ version: 1 }))).toMatch(/no es un plan válido/);
  });
  it("avisos: duración fuera de rango y letra más chica que el mínimo", () => {
    const spaced: Word[] = [{ i: 0, texto: "uno", inicio: 1, fin: 1.4 }, { i: 1, texto: "dos", inicio: 5, fin: 5.4 }, { i: 2, texto: "tres", inicio: 9, fin: 9.4 }];
    const p = build(spaced).plan;
    p.eventos[0]!.fin = p.eventos[0]!.inicio + 1.2;
    const r = check(p, spaced);
    expect(r.ok).toBe(true);
    expect(r.ok && r.avisos.join("\n")).toMatch(/dura/);
    const q = build(spaced).plan;
    q.eventos[1]!.fontPx = 30;
    const r2 = check(q, spaced);
    expect(r2.ok && r2.avisos.join("\n")).toMatch(/letra/);
  });
});

describe("sha256Hex", () => {
  it("coincide con el valor conocido", () => {
    expect(sha256Hex("a")).toBe("ca978112ca1bbdcafac231b39a23dc4da786eff8147c4e72b9807785afee48bb");
  });
});
