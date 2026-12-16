import { describe, expect, it } from "vitest";
import { computeKeepSegments } from "../../src/edit/cuts.ts";
import { buildTramos, remapWords, restoreWords, verifyWords } from "../../src/edit/remap.ts";
import type { Word } from "../../src/edit/schemas.ts";

const iv = (inicio: number, fin: number) => ({ inicio, fin });
const w = (i: number, inicio: number, fin: number, texto = `p${i}`): Word => ({ i, texto, inicio, fin });
const KEEP = [iv(0, 2), iv(3, 5)];
const TRAMOS = buildTramos(KEEP);

describe("buildTramos", () => {
  it("calcula dónde empieza cada tramo en la línea cortada", () => {
    expect(TRAMOS).toEqual([
      { inicio: 0, fin: 2, corteInicio: 0 },
      { inicio: 3, fin: 5, corteInicio: 2 },
    ]);
  });
});

describe("remapWords", () => {
  const remap = (words: Word[]) => remapWords(words, TRAMOS);

  it("una palabra dentro de un tramo se desplaza y guarda su origen", () => {
    const r = remap([w(0, 3.25, 3.75, "hola")]);
    expect(r.perdidas).toEqual([]);
    expect(r.palabras[0]).toEqual({ i: 0, texto: "hola", inicio: 2.25, fin: 2.75, origen: { i: 0, inicio: 3.25, fin: 3.75 } });
  });
  it("una palabra que se pasa del tramo se recorta", () => {
    const r = remap([w(0, 1.5, 2.25)]);
    expect(r.palabras[0]).toMatchObject({ inicio: 1.5, fin: 2 });
  });
  it("partida en partes iguales va al tramo anterior", () => {
    const r = remap([w(0, 1.75, 3.25)]);
    expect(r.perdidas).toEqual([]);
    expect(r.palabras[0]).toMatchObject({ inicio: 1.75, fin: 2 });
  });
  it("la que casi no pisa ningún tramo se pierde", () => {
    const r = remap([w(0, 1.95, 3.05)]);
    expect(r.perdidas).toEqual([0]);
    expect(r.palabras).toEqual([]);
  });
  it("en una palabra corta la regla usa el 50 %", () => {
    const r = remap([w(0, 1.875, 2.125)]);
    expect(r.perdidas).toEqual([]);
    expect(r.palabras[0]).toMatchObject({ inicio: 1.875, fin: 2 });
  });
  it("una palabra de largo cero va al tramo que la contiene, o se pierde", () => {
    expect(remap([w(0, 4, 4)]).palabras[0]).toMatchObject({ inicio: 3, fin: 3 });
    expect(remap([w(0, 2.5, 2.5)]).perdidas).toEqual([0]);
  });
  it("renumera las que quedan y conserva el índice original en origen", () => {
    const words = [w(0, 0.25, 0.75), w(1, 1, 1.5), w(2, 2.4, 2.6), w(3, 3.25, 3.75), w(4, 4, 4.5)];
    const r = remap(words);
    expect(r.perdidas).toEqual([2]);
    expect(r.palabras.map((p) => p.i)).toEqual([0, 1, 2, 3]);
    expect(r.palabras[2]!.origen!.i).toBe(3);
  });
});

describe("remapWords con palabras quitadas", () => {
  it("una palabra que el plan quita no aparece aunque le quede un pedazo en un tramo conservado", () => {
    const words = [w(0, 0, 1.9, "hola"), w(1, 2, 2.2, "eh"), w(2, 2.3, 3, "mundo")];
    const tramos = buildTramos([iv(0, 2.1), iv(2.2, 3)]);
    expect(remapWords(words, tramos).palabras.map((p) => p.texto)).toContain("eh");
    const r = remapWords(words, tramos, undefined, new Set([1]));
    expect(r.palabras.map((p) => p.texto)).toEqual(["hola", "mundo"]);
    expect(r.palabras.map((p) => p.i)).toEqual([0, 1]);
    expect(r.perdidas).toEqual([]);
  });
});

describe("verifyWords", () => {
  const five = [0, 1, 2, 3, 4].map((i) => w(i, i, i + 0.5, `w${i}`));
  it("ok cuando solo se perdió lo que se quitó a propósito", () => {
    expect(verifyWords(five, new Set([1]), [1])).toEqual({ ok: true, esperadas: 4, conservadas: 4, faltantes: [], mensaje: "Conservé 4 de 4 palabras." });
  });
  it("detecta las palabras que se perdieron sin querer", () => {
    const v = verifyWords(five, new Set([1]), [1, 3]);
    expect(v.ok).toBe(false);
    expect(v.faltantes).toEqual([3]);
    expect(v.mensaje).toMatch(/Se perdieron 1 de 4 palabras al cortar: «w3»/);
  });
  it("sin nada quitado ni perdido conserva todas", () => {
    expect(verifyWords(five, new Set(), []).mensaje).toBe("Conservé 5 de 5 palabras.");
  });
});

describe("restoreWords", () => {
  it("devuelve el tramo entero cuando el corte vivía dentro de la palabra", () => {
    expect(restoreWords([iv(2.05, 2.95)], [w(0, 1.95, 3.05)], [0])).toEqual([]);
  });
  it("parte el corte alrededor de la palabra", () => {
    expect(restoreWords([iv(2, 4)], [w(0, 3, 3.25)], [0])).toEqual([iv(2, 3), iv(3.25, 4)]);
  });
  it("después de restaurar, la palabra sobrevive al remapeo", () => {
    const words = [w(0, 1.95, 3.05)];
    const removals = restoreWords([iv(2.05, 2.95)], words, [0]);
    const keep = computeKeepSegments(10, removals);
    expect(remapWords(words, buildTramos(keep)).perdidas).toEqual([]);
  });
});
