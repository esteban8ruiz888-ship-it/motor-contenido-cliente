import { describe, expect, it } from "vitest";
import { buildGraphicsPlan, validateGraphicsPlan } from "../../src/edit/graphics-plan.ts";
import { buildGraphicsPrompt, GraficosPropuestosSchema, proposeGraphics } from "../../src/edit/graphics-propose.ts";
import type { PalabrasClavePieza } from "../../src/edit/piezas/palabras-clave.ts";
import type { Word } from "../../src/edit/schemas.ts";
import { DEFAULT_ESTILO } from "../../src/edit/style.ts";
import type { RunJsonArgs } from "../../src/runner/runner.ts";

const estilo = DEFAULT_ESTILO;
const huellas = { palabras: "hp", subtitulos: "hs" };
// 7 support spans of 3 s; each holds a short function-word phrase and one content noun, one word every 0.4 s.
const FRASES = [
  "aquí tienes la sala amplia con mucha luz",
  "y también la cocina integral de la casa",
  "una piscina para que disfrutes en familia",
  "con un jardín muy grande para los niños",
  "espectacularmente ubicada en Girón muy cerca",
  "tiene cuatro habitaciones con closet y baño",
  "todo en un condominio con total seguridad",
];
const PUNTOS: Word[] = [];
const apoyos: { ini: number; fin: number }[] = [];
FRASES.forEach((f, s) => {
  apoyos.push({ ini: s * 4, fin: s * 4 + 3.4 });
  f.split(" ").forEach((texto, k) => {
    const inicio = Math.round((s * 4 + k * 0.4) * 1000) / 1000;
    PUNTOS.push({ i: PUNTOS.length, texto, inicio, fin: Math.round((inicio + 0.3) * 1000) / 1000 });
  });
});
const DUR = 7 * 4 + 1;
const base = { words: PUNTOS, duracionS: DUR, estilo, huellas, acento: "principal" as const, ganchos: [], candidatos: [], apoyos };
const claves = (plan: { piezas: { tipo: string }[] }) => plan.piezas.filter((p) => p.tipo === "palabras-clave") as PalabrasClavePieza[];
const dentro = (k: PalabrasClavePieza, t: { ini: number; fin: number }) => k.inicio < t.fin && k.fin > t.ini;

describe("palabras clave automáticas: una por tramo de apoyo", () => {
  it("con 7 tramos y ninguna propuesta de Claude, el código arma al menos 6 bloques", () => {
    const { plan } = buildGraphicsPlan({ ...base, claves: [], autoClaves: true });
    expect(claves(plan).length).toBeGreaterThanOrEqual(6);
    expect(validateGraphicsPlan(plan, PUNTOS, DUR, estilo)).toMatchObject({ ok: true });
  });
  it("elige la palabra de contenido más larga del tramo, nunca un conector", () => {
    const { plan } = buildGraphicsPlan({ ...base, claves: [], autoClaves: true });
    const textos = claves(plan).flatMap((k) => k.lineas.map((l) => l.texto));
    expect(textos).toContain("amplia");
    expect(textos).toContain("integral");
    expect(textos).toContain("disfrutes");
    for (const t of textos) expect(["aquí", "tienes", "para", "muy", "con", "también"]).not.toContain(t);
  });
  it("prefiere un nombre propio (un lugar) a la palabra más larga", () => {
    const { plan } = buildGraphicsPlan({ ...base, claves: [], autoClaves: true });
    expect(claves(plan).flatMap((k) => k.lineas.map((l) => l.texto))).toContain("girón");
  });
  it("cada tramo tiene al menos un bloque, los largos hasta tres, y todos caen dentro de su tramo", () => {
    const { plan } = buildGraphicsPlan({ ...base, claves: [], autoClaves: true });
    for (const t of apoyos) {
      const n = claves(plan).filter((k) => dentro(k, t)).length;
      expect(n).toBeGreaterThanOrEqual(1);
      expect(n).toBeLessThanOrEqual(3);
    }
    expect(claves(plan).length).toBeGreaterThan(apoyos.length);
    for (const k of claves(plan)) expect(apoyos.some((t) => k.inicio >= t.ini - 0.04 && k.fin <= t.fin + 0.001)).toBe(true);
  });
  it("respeta lo que Claude ya eligió: su palabra se queda y el código solo completa", () => {
    const sala = PUNTOS.findIndex((w) => w.texto === "sala");
    const { plan } = buildGraphicsPlan({ ...base, claves: [{ lineas: [{ i: sala, chica: false }] }], autoClaves: true });
    expect(claves(plan).filter((k) => dentro(k, apoyos[0]!)).flatMap((k) => k.lineas.map((l) => l.texto))).toContain("sala");
    expect(claves(plan).length).toBeGreaterThanOrEqual(6);
  });
  it("un tramo corto (menos de 2,2 s) lleva un solo bloque", () => {
    const corto = apoyos.map((t) => ({ ini: t.ini, fin: t.ini + 1.8 }));
    const { plan } = buildGraphicsPlan({ ...base, apoyos: corto, claves: [], autoClaves: true });
    for (const t of corto) expect(claves(plan).filter((k) => dentro(k, t)).length).toBeLessThanOrEqual(1);
  });
  it("no pisa el gancho ni una cifra: salta a otra palabra del tramo o deja el tramo sin bloque", () => {
    const frase = PUNTOS.filter((w) => w.inicio < 3.4);
    const gancho = frase.slice(0, 4).map((w, k) => ({ i: w.i, chica: k === 1 }));
    const { plan } = buildGraphicsPlan({ ...base, ganchos: [gancho], claves: [], autoClaves: true });
    expect(validateGraphicsPlan(plan, PUNTOS, DUR, estilo)).toMatchObject({ ok: true });
  });
  it("los bloques en orden de tiempo alternan los dos colores de acento", () => {
    const { plan } = buildGraphicsPlan({ ...base, claves: [], autoClaves: true });
    const col = claves(plan).map((k) => k.lineas.at(-1)!.color);
    col.forEach((c, k) => expect(c).toBe(k % 2 === 0 ? estilo.graficos.acento.principal : estilo.graficos.acento.lujo));
    expect(claves(plan).map((k) => k.id)).toEqual(claves(plan).map((_, k) => `clave-${k + 1}`));
  });
  it("sin autoClaves no suma nada (lo de siempre)", () => {
    const { plan } = buildGraphicsPlan({ ...base, claves: [] });
    expect(claves(plan)).toHaveLength(0);
  });
});

describe("proposeGraphics completa las palabras clave que Claude no propuso", () => {
  const fake = (answer: unknown) => ({
    async runJson<T>(a: RunJsonArgs<T>): Promise<T> {
      return a.schema.parse(answer) as T;
    },
  });
  it("Claude propone una sola y igual salen al menos 6", async () => {
    const sala = PUNTOS.findIndex((w) => w.texto === "sala");
    const r = await proposeGraphics({ runner: fake({ acento: "principal", ganchos: [], cifras: [], claves: [{ lineas: [{ i: sala, chica: false }] }] }), words: PUNTOS, duracionS: DUR, estilo, huellas, apoyos });
    expect(claves(r.plan).length).toBeGreaterThanOrEqual(6);
  });
  it("si Claude no responde, igual hay palabras clave por tramo", async () => {
    const roto = { async runJson(): Promise<never> { throw new Error("sin red"); } };
    const r = await proposeGraphics({ runner: roto, words: PUNTOS, duracionS: DUR, estilo, huellas, apoyos });
    expect(r.claude).toBe(false);
    expect(claves(r.plan).length).toBeGreaterThanOrEqual(6);
  });
  it("sin tramos de apoyo no hay palabras clave", async () => {
    const r = await proposeGraphics({ runner: fake({ acento: "principal", ganchos: [], cifras: [] }), words: PUNTOS, duracionS: DUR, estilo, huellas });
    expect(claves(r.plan)).toHaveLength(0);
  });
  it("el prompt pide una palabra por tramo y los nombres de lugares, y el esquema admite hasta 16", () => {
    const p = buildGraphicsPrompt({ words: PUNTOS, estilo, candidatos: [], apoyos }).prompt;
    expect(p).toMatch(/uno por cada tramo/);
    expect(p).toMatch(/lugares/);
    const muchas = Array.from({ length: 16 }, (_, i) => ({ lineas: [{ i, chica: false }] }));
    expect(GraficosPropuestosSchema.safeParse({ acento: "principal", ganchos: [], cifras: [], claves: muchas }).success).toBe(true);
  });
});
