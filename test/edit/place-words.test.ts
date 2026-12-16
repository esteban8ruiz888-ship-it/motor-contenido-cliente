import { describe, expect, it } from "vitest";
import { placeWordsInRun } from "../../src/edit/place-words.ts";
import type { FineEnvelope } from "../../src/edit/voice-runs.ts";
import { wordWeight } from "../../src/edit/word-weights.ts";

const W = 0.01;

/** A fine envelope: -20 dB everywhere in [0, durationS) except `dips` (-60 dB), smoothed as the real one is. */
function envWith(durationS: number, dips: [number, number][]): FineEnvelope {
  const n = Math.round(durationS / W);
  const db = Array.from({ length: n }, (_, k) => (dips.some(([a, b]) => k * W >= a - 1e-9 && k * W < b - 1e-9) ? -60 : -20));
  const smooth = db.map((_, k) => {
    const from = Math.max(0, k - 1);
    const to = Math.min(n - 1, k + 1);
    let s = 0;
    for (let j = from; j <= to; j++) s += db[j] as number;
    return s / (to - from + 1);
  });
  return { windowS: W, db, smooth, floorDb: -60 };
}
const flat = (d: number) => envWith(d, []);

describe("placeWordsInRun", () => {
  it("lleva cada inicio al borde de subida de energía más cercano", () => {
    // Without anchors the proportional starts are 1.37 and 1.76; the real valleys end at 1.44 and 1.81.
    const env = envWith(3, [
      [1.38, 1.44],
      [1.75, 1.81],
    ]);
    const out = placeWordsInRun([{ texto: "una" }, { texto: "casa" }, { texto: "grande" }], { inicio: 1, fin: 2.2 }, env);
    expect(out.map((w) => w.texto)).toEqual(["una", "casa", "grande"]);
    expect(out[0]?.inicio).toBe(1);
    expect(Math.abs((out[1]?.inicio as number) - 1.44)).toBeLessThan(0.03);
    expect(Math.abs((out[2]?.inicio as number) - 1.81)).toBeLessThan(0.03);
    expect(out[2]?.fin).toBe(2.2);
    expect(out[0]?.fin).toBe(out[1]?.inicio);
    expect(out[1]?.fin).toBe(out[2]?.inicio);
  });

  it("las anclas mandan sobre la posición proporcional", () => {
    const words = [{ texto: "aa", ancla: 1.2 }, { texto: "bb", ancla: 1.9 }, { texto: "cc", ancla: 2.5 }];
    const out = placeWordsInRun(words, { inicio: 1, fin: 3 }, flat(4));
    const ws = words.map((w) => wordWeight(w.texto));
    const sum = ws.reduce((a, b) => a + b, 0);
    expect(out[0]?.inicio).toBe(1);
    expect(out[1]?.inicio).toBeCloseTo(1.9 - 0.45 * ((2 * (ws[1] as number)) / sum), 6);
    expect(out[2]?.inicio).toBeCloseTo(2.5 - 0.45 * ((2 * (ws[2] as number)) / sum), 6);
  });

  it("sin anclas reparte por peso", () => {
    const out = placeWordsInRun([{ texto: "aa" }, { texto: "bbbb" }], { inicio: 1, fin: 3 }, flat(4));
    const w0 = wordWeight("aa");
    const w1 = wordWeight("bbbb");
    expect(out[1]?.inicio).toBeCloseTo(1 + (2 * w0) / (w0 + w1), 6);
  });

  it("una palabra ocupa toda la zona y cero palabras no dan nada", () => {
    expect(placeWordsInRun([{ texto: "hola" }], { inicio: 1, fin: 2 }, flat(3))).toEqual([{ texto: "hola", inicio: 1, fin: 2 }]);
    expect(placeWordsInRun([], { inicio: 1, fin: 2 }, flat(3))).toEqual([]);
  });

  it("dos palabras con la misma ancla quedan separadas por al menos 0,06 s y la última llega al final", () => {
    const out = placeWordsInRun([{ texto: "aa", ancla: 2 }, { texto: "bb", ancla: 2 }, { texto: "cc", ancla: 2 }], { inicio: 1, fin: 3 }, flat(4));
    expect((out[1]?.inicio as number) - (out[0]?.inicio as number)).toBeGreaterThanOrEqual(0.06 - 1e-9);
    expect((out[2]?.inicio as number) - (out[1]?.inicio as number)).toBeGreaterThanOrEqual(0.06 - 1e-9);
    expect(out[2]?.fin).toBe(3);
  });

  it("seis palabras en 0,4 s (imposible) siguen en orden, dentro de la zona", () => {
    const words = ["a", "b", "c", "d", "e", "f"].map((texto) => ({ texto }));
    const out = placeWordsInRun(words, { inicio: 1, fin: 1.4 }, flat(2));
    expect(out).toHaveLength(6);
    for (let k = 0; k < 6; k++) {
      expect(out[k]?.inicio).toBeGreaterThanOrEqual(1);
      expect(out[k]?.fin).toBeLessThanOrEqual(1.4 + 1e-9);
      expect(out[k]?.fin as number).toBeGreaterThan(out[k]?.inicio as number);
      if (k > 0) expect(out[k]?.inicio as number).toBeGreaterThan(out[k - 1]?.inicio as number);
    }
  });

  it("un ancla NaN o fuera de la zona se trata como si no hubiera ancla", () => {
    const run = { inicio: 1, fin: 3 };
    const sinAncla = placeWordsInRun([{ texto: "aa" }, { texto: "bb" }, { texto: "cc" }], run, flat(4));
    const raras = placeWordsInRun([{ texto: "aa", ancla: Number.NaN }, { texto: "bb", ancla: 99 }, { texto: "cc", ancla: -5 }], run, flat(4));
    expect(raras).toEqual(sinAncla);
    for (const w of raras) expect(Number.isFinite(w.inicio) && Number.isFinite(w.fin)).toBe(true);
  });
});
