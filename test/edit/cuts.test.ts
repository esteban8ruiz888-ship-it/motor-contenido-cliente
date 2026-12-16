import { describe, expect, it } from "vitest";
import { ajustarPalabrasAVacios, tramosDeVacios, computeJoinRemovals, computeKeepSegments, computeRemovals, protectWords, shrinkPause, snapToQuiet } from "../../src/edit/cuts.ts";
import { buildCutPlan } from "../../src/edit/cut-plan.ts";
import type { Word } from "../../src/edit/schemas.ts";
import { energyFrom } from "./helpers.ts";

const iv = (inicio: number, fin: number) => ({ inicio, fin });
const word = (i: number, inicio: number, fin: number): Word => ({ i, texto: `p${i}`, inicio, fin });

function expectIv(got: { inicio: number; fin: number }, want: { inicio: number; fin: number }) {
  expect(got.inicio).toBeCloseTo(want.inicio, 6);
  expect(got.fin).toBeCloseTo(want.fin, 6);
}

describe("shrinkPause", () => {
  it("una pausa interior deja 0,05 s de respiración por lado", () => {
    expectIv(shrinkPause(iv(2, 2.5), 10), iv(2.05, 2.45));
  });
  it("una pausa al inicio deja la respiración solo del lado del habla", () => {
    expectIv(shrinkPause(iv(0, 1), 10), iv(0, 0.9));
  });
  it("una pausa al final deja la respiración solo del lado del habla", () => {
    expectIv(shrinkPause(iv(9.2, 10), 10), iv(9.3, 10));
  });
  it("si no queda nada devuelve un tramo de largo cero, nunca negativo", () => {
    const r = shrinkPause(iv(2, 2.08), 10);
    expect(r.fin - r.inicio).toBe(0);
  });
});

describe("snapToQuiet", () => {
  it("se mueve al centro de la ventana más silenciosa cercana", () => {
    expect(snapToQuiet(1.0, energyFrom(3, [iv(0, 0.95), iv(1, 3)]))).toBeCloseTo(0.975, 6);
  });
  it("con energía plana no cambia nada", () => {
    expect(snapToQuiet(1.0, energyFrom(3, [iv(0, 3)]))).toBe(1.0);
  });
  it("sin ventanas cercanas no cambia nada", () => {
    expect(snapToQuiet(1.0, { windowMs: 50, db: [] })).toBe(1.0);
  });
});

describe("protectWords", () => {
  const WORDS_ABC = [word(0, 0, 0.98), word(1, 1, 2), word(2, 1.99, 3)];
  it("recorta el tramo para no comerse palabras que se conservan", () => {
    expectIv(protectWords(iv(0.95, 2.05), WORDS_ABC, new Set([1])), iv(0.98, 1.99));
  });
  it("no toca las palabras que sí se quitan", () => {
    expect(protectWords(iv(1.1, 1.9), WORDS_ABC, new Set([1]))).toEqual(iv(1.1, 1.9));
  });
});

describe("computeRemovals", () => {
  const words = Array.from({ length: 8 }, (_, i) => word(i, i, i + 0.5));
  const energy = energyFrom(10, [iv(0, 10)]);
  const plan = (pausas: { inicio: number; fin: number }[], quitar: { desde: number; hasta: number }[]) =>
    buildCutPlan({ toma: { archivo: "t.mov", duracionS: 10 }, pausas, quitar: quitar.map((q) => ({ ...q, tipo: "toma-repetida" as const, motivo: "x" })) });

  it("junta pausas y rangos de palabras, ordenados", () => {
    const r = computeRemovals({ plan: plan([iv(4, 4.6)], [{ desde: 2, hasta: 3 }]), words, energy, durationS: 10 });
    expect(r).toHaveLength(2);
    expectIv(r[0]!, iv(2, 3.5));
    expectIv(r[1]!, iv(4.05, 4.55));
  });
  it("el ajuste al silencio nunca deja entrar una palabra quitada: cubre el rango entero", () => {
    const ws = [word(0, 0, 1.9), word(1, 2.0, 2.2), word(2, 2.3, 3)];
    // quiet just inside both edges of word 1, so the snap would pull each edge toward the middle of the word
    const e = energyFrom(4, [iv(0, 1.98), iv(2.1, 2.15), iv(2.25, 4)]);
    const r = computeRemovals({ plan: plan([], [{ desde: 1, hasta: 1 }]), words: ws, energy: e, durationS: 4 });
    expect(r).toHaveLength(1);
    expect(r[0]!.inicio).toBeLessThanOrEqual(2.0 + 1e-9);
    expect(r[0]!.fin).toBeGreaterThanOrEqual(2.2 - 1e-9);
  });
  it("sin pausas ni rangos no quita nada", () => {
    expect(computeRemovals({ plan: plan([], []), words, energy, durationS: 10 })).toEqual([]);
  });
});

describe("computeKeepSegments", () => {
  it("parte la toma alrededor de lo que se quita", () => {
    expect(computeKeepSegments(10, [iv(2.05, 2.45)])).toEqual([iv(0, 2.05), iv(2.45, 10)]);
  });
  it("una frase sin pausas queda como un solo tramo", () => {
    expect(computeKeepSegments(10, [])).toEqual([iv(0, 10)]);
  });
  it("si se quita todo no queda nada", () => {
    expect(computeKeepSegments(10, [iv(0, 10)])).toEqual([]);
  });
  it("descarta tramos de menos de 0,05 s", () => {
    expect(computeKeepSegments(10, [iv(1, 2), iv(2.03, 3)])).toEqual([iv(0, 1), iv(3, 10)]);
  });
});

describe("computeJoinRemovals", () => {
  const tomas = [{ ini: 0, fin: 10 }, { ini: 10, fin: 20 }, { ini: 20, fin: 30 }];
  const words = [word(0, 0.5, 1), word(1, 8, 9), word(2, 11.5, 12), word(3, 18, 19), word(4, 21, 22), word(5, 27, 28)];
  it("lo anterior a la primera palabra y lo posterior a la última de cada toma se quita, dejando 0,05 s por lado", () => {
    const r = computeJoinRemovals(tomas, words);
    expect(r).toHaveLength(4);
    expectIv(r[0]!, iv(9.05, 10));
    expectIv(r[1]!, iv(10, 11.45));
    expectIv(r[2]!, iv(19.05, 20));
    expectIv(r[3]!, iv(20, 20.95));
  });
  it("el principio de la primera toma y el final de la última no son uniones: no se tocan", () => {
    const r = computeJoinRemovals(tomas, words);
    expect(r.every((x) => x.inicio >= 9 && x.fin <= 21)).toBe(true);
  });
  it("una sola toma no tiene uniones", () => {
    expect(computeJoinRemovals([{ ini: 0, fin: 10 }], words)).toEqual([]);
  });
  it("una toma sin palabras no se toca", () => {
    const r = computeJoinRemovals(tomas, [word(0, 0.5, 1), word(1, 21, 22)]);
    expect(r).toHaveLength(2);
    expectIv(r[0]!, iv(1.05, 10));
    expectIv(r[1]!, iv(20, 20.95));
  });
  it("una palabra que cruza la unión no deja un corte negativo", () => {
    const r = computeJoinRemovals([{ ini: 0, fin: 10 }, { ini: 10, fin: 20 }], [word(0, 1, 2), word(1, 9.9, 10.2), word(2, 13, 14)]);
    expect(r.every((x) => x.fin > x.inicio)).toBe(true);
  });
});

describe("computeRemovals con uniones", () => {
  it("suma los cortes de unión a los demás y los junta", () => {
    const words = [word(0, 0.5, 1), word(1, 8, 9), word(2, 11.5, 12)];
    const uniones = computeJoinRemovals([{ ini: 0, fin: 10 }, { ini: 10, fin: 20 }], words);
    const r = computeRemovals({ plan: buildCutPlan({ toma: { archivo: "t", duracionS: 20 }, pausas: [], quitar: [] }), words, energy: energyFrom(20, [iv(0, 20)]), durationS: 20, uniones });
    expect(r).toHaveLength(1);
    expectIv(r[0]!, iv(9.05, 11.45));
  });
});

describe("computeKeepSegments: rejilla de cuadros (A/V sin deriva)", () => {
  const FPS = 30000 / 1001;
  it("40 tramos con bordes arbitrarios: las muestras de la voz igualan los cuadros del video (±1 por tramo) y las palabras siguen la línea alineada", async () => {
    const { buildTramos, remapWords } = await import("../../src/edit/remap.ts");
    const { cortarVoz } = await import("../../src/edit/silencios.ts");
    const removals: { inicio: number; fin: number }[] = [];
    let t = 0.1337;
    for (let k = 0; k < 40; k++) {
      removals.push(iv(t, t + 0.2113 + (k % 7) * 0.0171));
      t += 0.9417 + (k % 5) * 0.0293;
    }
    const dur = t + 1;
    const keep = computeKeepSegments(dur, removals, undefined, FPS);
    expect(keep.length).toBeGreaterThanOrEqual(40);
    let frames = 0;
    for (const s of keep) {
      const a = s.inicio * FPS;
      const b = s.fin * FPS;
      expect(Math.abs(a - Math.round(a))).toBeLessThan(1e-6);
      expect(Math.abs(b - Math.round(b))).toBeLessThan(1e-6);
      frames += Math.round(b) - Math.round(a);
    }
    const voz = new Float32Array(Math.round(dur * 48000)).fill(0.1);
    const pcm = cortarVoz(voz, keep).length;
    expect(Math.abs(pcm - Math.round((frames * 48000) / FPS))).toBeLessThanOrEqual(keep.length);
    // words follow the snapped timeline
    const tramos = buildTramos(keep);
    const w = word(0, keep[3]!.inicio + 0.01, keep[3]!.inicio + 0.1);
    const r = remapWords([w], tramos);
    const antes = keep.slice(0, 3).reduce((n, s) => n + s.fin - s.inicio, 0);
    expect(r.palabras[0]!.inicio).toBeCloseTo(antes + 0.01, 6);
  });
  it("sin fps no cambia nada", () => {
    expect(computeKeepSegments(10, [iv(2.0123, 3.0456)])).toEqual([iv(0, 2.0123), iv(3.0456, 10)]);
  });
});

/** Energy windows that start at `desdeS` seconds of the take (the test builds them from 0 s of the stretch it looks at). */
const energiaDesde = (desdeS: number, e: { windowMs: number; db: number[] }) => ({ windowMs: e.windowMs, db: [...Array(Math.round((desdeS * 1000) / e.windowMs)).fill(-100), ...e.db] });

describe("tramosDeVacios y ajustarPalabrasAVacios", () => {
  it("un vacío de la voz cortada vuelve a ser un tramo de la toma", () => {
    // kept: 0-10 and 20-30; the stretch 9-12 of the cut voice is 9-10 and 20-22 of the take
    expect(tramosDeVacios([iv(9, 12)], [iv(0, 10), iv(20, 30)])).toEqual([iv(9, 10), iv(20, 22)]);
  });
  it("una palabra con la cola dentro de un tramo sin voz se acorta hasta donde empieza el tramo", () => {
    const [w] = ajustarPalabrasAVacios([word(0, 24.33, 25.03)], new Set(), [iv(24.55, 25.03)]);
    expect(w!.inicio).toBeCloseTo(24.33, 3);
    expect(w!.fin).toBeCloseTo(24.55, 3);
  });
  it("una palabra con la cabeza dentro del tramo se acorta desde donde termina el tramo", () => {
    const [w] = ajustarPalabrasAVacios([word(0, 19.4, 20.2)], new Set(), [iv(19.3, 20.0)]);
    expect(w!.inicio).toBeCloseTo(20.0, 3);
    expect(w!.fin).toBeCloseTo(20.2, 3);
  });
  it("una última sílaba suave pero real (sobre el ruido) NO se corta; con solo ruido debajo sí", () => {
    // windows of 20 ms from 20,0 s: the word is 20,0–21,0 and the stretch 20,6–21,0
    const energia = (dbCola: number) => ({ windowMs: 20, db: Array.from({ length: 50 }, (_, k) => (k * 0.02 >= 0.6 ? dbCola : -20)) });
    const palabra = [word(0, 20, 21)];
    const tramo = [iv(20.6, 21.0)];
    const suave = ajustarPalabrasAVacios(palabra, new Set(), tramo, { energy: energiaDesde(20, energia(-30)) });
    expect(suave).toEqual(palabra);
    const ruido = ajustarPalabrasAVacios(palabra, new Set(), tramo, { energy: energiaDesde(20, energia(-50)) });
    expect(ruido[0]!.fin).toBeCloseTo(20.6, 3);
  });
  it("un tramo en el medio de la palabra, una palabra entera dentro del tramo o una quitada no se tocan", () => {
    expect(ajustarPalabrasAVacios([word(0, 20, 21)], new Set(), [iv(20.3, 20.7)])).toEqual([word(0, 20, 21)]);
    expect(ajustarPalabrasAVacios([word(0, 20.2, 20.5)], new Set(), [iv(20, 21)])).toEqual([word(0, 20.2, 20.5)]);
    expect(ajustarPalabrasAVacios([word(0, 20, 20.9)], new Set([0]), [iv(20.3, 21)])).toEqual([word(0, 20, 20.9)]);
  });
});
