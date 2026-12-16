import { describe, expect, it } from "vitest";
import { computeSilencios, protegerSilencios, cortarVoz, silenciarVoz, vaciosDeVoz } from "../../src/edit/silencios.ts";
import type { Word } from "../../src/edit/schemas.ts";
import { SAMPLE_RATE } from "../../src/edit/sound-dsp.ts";

const SIN_MARGEN = { silenciarHuecoDesdeS: 0.15, silencioMargenS: 0 };
const iv = (inicio: number, fin: number) => ({ inicio, fin });
const word = (i: number, inicio: number, fin: number): Word => ({ i, texto: `p${i}`, inicio, fin });
const at = (s: number) => Math.round(s * SAMPLE_RATE);
/** Constant-amplitude "voice" (plus background chatter) for `s` seconds. */
const voz = (s: number, amp = 0.1) => new Float32Array(at(s)).fill(amp);

describe("computeSilencios", () => {
  const words = [word(0, 0.2, 0.6), word(1, 0.8, 1.2), word(2, 1.28, 1.6), word(3, 2.4, 2.8)];
  it("todo hueco entre palabras de más de 0,15 s es un silencio; uno de 0,08 s no", () => {
    const s = computeSilencios({ words, removedIdx: new Set(), keep: [iv(0, 10)], params: SIN_MARGEN });
    expect(s).toEqual([iv(0.6, 0.8), iv(1.6, 2.4)]);
  });
  it("solo cuenta lo que queda dentro de los tramos conservados", () => {
    // 1.7–2.3 is removed: only the pieces of the gap that stay in the video are silenced
    const s = computeSilencios({ words, removedIdx: new Set(), keep: [iv(0, 1.7), iv(2.3, 10)], params: SIN_MARGEN });
    expect(s).toEqual([iv(0.6, 0.8), iv(1.6, 1.7), iv(2.3, 2.4)]);
  });
  it("las palabras que el plan quita no cuentan: el hueco se mide entre las que se quedan", () => {
    const s = computeSilencios({ words, removedIdx: new Set([2]), keep: [iv(0, 10)], params: SIN_MARGEN });
    expect(s).toEqual([iv(0.6, 0.8), iv(1.2, 2.4)]);
  });
  it("el umbral es un parámetro", () => {
    expect(computeSilencios({ words, removedIdx: new Set(), keep: [iv(0, 10)], params: { silenciarHuecoDesdeS: 0.05, silencioMargenS: 0 } })).toHaveLength(3);
  });
});

describe("silenciarVoz", () => {
  it("un hueco de 0,3 s con ruido de fondo queda en silencio digital, con rampas de 10 ms", () => {
    const y = silenciarVoz(voz(1), [iv(0.4, 0.7)]);
    expect(y.length).toBe(at(1));
    for (let i = at(0.4) + at(0.01); i < at(0.7) - at(0.01); i++) expect(y[i]).toBe(0);
    expect(y[at(0.4) - 1]).toBeCloseTo(0.1, 6);
    expect(y[at(0.7)]).toBeCloseTo(0.1, 6);
    // the ramps go down and up monotonically and never leave the gap
    for (let i = at(0.4); i < at(0.4) + at(0.01) - 1; i++) expect(y[i + 1]!).toBeLessThanOrEqual(y[i]!);
    for (let i = at(0.7) - at(0.01); i < at(0.7) - 1; i++) expect(y[i + 1]!).toBeGreaterThanOrEqual(y[i]!);
  });
  it("un silencio más corto que dos rampas igual queda sin saltos", () => {
    const y = silenciarVoz(voz(0.1), [iv(0.04, 0.05)]);
    expect(y[at(0.045)]).toBeLessThan(0.1);
  });
  it("no modifica la señal de entrada", () => {
    const x = voz(0.5);
    silenciarVoz(x, [iv(0.1, 0.4)]);
    expect(x[at(0.2)]).toBeCloseTo(0.1, 6);
  });
});

describe("cortarVoz", () => {
  it("une los tramos con fundidos de 12 ms y deja la longitud del video cortado", () => {
    const y = cortarVoz(voz(10), [iv(0, 2), iv(3, 10)]);
    expect(y.length).toBe(at(2) + at(7));
    expect(y[0]).toBeCloseTo(0, 3);
    expect(y[at(1)]).toBeCloseTo(0.1, 6);
    expect(y[at(2) - 1]).toBeLessThan(0.01);
    expect(y[at(2) + at(1)]).toBeCloseTo(0.1, 6);
  });
  it("lo que cae fuera de la voz es silencio", () => {
    const y = cortarVoz(voz(1), [iv(0.5, 1.5)]);
    expect(y.length).toBe(at(1));
    expect(y[at(0.9)]).toBe(0);
  });
});

describe("vaciosDeVoz", () => {
  const con = (huecoS: number) => {
    const x = new Float32Array(at(1 + huecoS + 1)).fill(0.1);
    x.fill(0, at(1), at(1 + huecoS));
    return x;
  };
  it("un tramo sin voz de más de 0,45 s se reporta con su segundo", () => {
    const v = vaciosDeVoz(con(0.7));
    expect(v).toHaveLength(1);
    expect(v[0]!.inicio).toBeCloseTo(1, 1);
    expect(v[0]!.fin - v[0]!.inicio).toBeGreaterThan(0.6);
  });
  it("0,3 s sin voz está bien", () => {
    expect(vaciosDeVoz(con(0.3))).toEqual([]);
  });
  it("también cuenta el silencio del principio y del final", () => {
    const x = new Float32Array(at(2)).fill(0.1);
    x.fill(0, at(1.2), at(2));
    expect(vaciosDeVoz(x)).toHaveLength(1);
  });
});

describe("margen alrededor de los silencios", () => {
  const words = [word(0, 0.2, 0.6), word(1, 0.8, 1.2), word(2, 1.28, 1.6)];
  it("cada hueco se achica 0,07 s por lado: la cola real de una palabra no se corta", () => {
    const s = computeSilencios({ words, removedIdx: new Set(), keep: [iv(0, 10)] });
    expect(s).toHaveLength(1);
    expect(s[0]!.inicio).toBeCloseTo(0.67, 6);
    expect(s[0]!.fin).toBeCloseTo(0.73, 6);
  });
  it("un hueco que queda de menos de 0,05 s se salta", () => {
    expect(computeSilencios({ words: [word(0, 0, 1), word(1, 1.18, 2)], removedIdx: new Set(), keep: [iv(0, 10)] })).toEqual([]);
  });
  it("una palabra cuyo audio real pasa 60 ms de su fin conserva la cola al silenciar", () => {
    const y = silenciarVoz(voz(1.5), computeSilencios({ words, removedIdx: new Set(), keep: [iv(0, 10)] }));
    for (let i = at(0.6); i < at(0.66); i++) expect(y[i]).toBeCloseTo(0.1, 6);
  });
  it("los silencios escritos a mano que pisan palabras que se quedan se recortan igual", () => {
    const s = protegerSilencios([iv(0.5, 0.9)], words, new Set());
    expect(s).toHaveLength(1);
    expect(s[0]!.inicio).toBeCloseTo(0.67, 6);
    expect(s[0]!.fin).toBeCloseTo(0.73, 6);
    const t = protegerSilencios([iv(0.5, 1.0)], words, new Set([1]));
    expect(t).toHaveLength(1);
    expect(t[0]!.inicio).toBeCloseTo(0.67, 6);
    expect(t[0]!.fin).toBe(1.0);
  });
});
