import { describe, expect, it } from "vitest";
import { detectPauses } from "../../src/edit/pauses.ts";
import { energyFrom } from "./helpers.ts";

const iv = (inicio: number, fin: number) => ({ inicio, fin });
const base = { durationS: 10, words: [] as { inicio: number; fin: number }[] };

describe("detectPauses", () => {
  it("una pausa donde silencedetect y la energía coinciden", () => {
    expect(detectPauses({ ...base, silences: [iv(2, 2.5)], energy: energyFrom(10, [iv(0, 2), iv(2.5, 10)]) })).toEqual([iv(2, 2.5)]);
  });
  it("0,4 s justos no es pausa; 0,41 s sí", () => {
    const energy = energyFrom(10, []);
    expect(detectPauses({ ...base, silences: [iv(1, 1.4)], energy })).toEqual([]);
    expect(detectPauses({ ...base, silences: [iv(1, 1.41)], energy })).toEqual([iv(1, 1.41)]);
  });
  it("la energía manda sobre silencedetect", () => {
    expect(detectPauses({ ...base, silences: [iv(3, 4)], energy: energyFrom(10, [iv(3, 3.5)]) })).toEqual([iv(3.5, 4)]);
  });
  it("si no coinciden, no hay pausa", () => {
    expect(detectPauses({ ...base, silences: [iv(3, 4)], energy: energyFrom(10, [iv(0, 10)]) })).toEqual([]);
  });
  it("una palabra entera dentro del silencio lo parte", () => {
    const energy = energyFrom(10, []);
    expect(detectPauses({ ...base, silences: [iv(5, 6.2)], energy, words: [iv(5.5, 5.7)] })).toEqual([iv(5, 5.5), iv(5.7, 6.2)]);
  });
  it("una palabra que solo roza el borde (alargada) no parte", () => {
    const energy = energyFrom(10, []);
    expect(detectPauses({ ...base, silences: [iv(5, 6.2)], energy, words: [iv(4.8, 5.9)] })).toEqual([iv(5, 6.2)]);
  });
  it("sin silencios no hay pausas", () => {
    expect(detectPauses({ ...base, silences: [], energy: energyFrom(10, [iv(0, 10)]) })).toEqual([]);
  });
  it("la pausa inicial se devuelve como cualquier otra", () => {
    expect(detectPauses({ ...base, silences: [iv(0, 0.8)], energy: energyFrom(10, [iv(0.8, 10)]) })).toEqual([iv(0, 0.8)]);
  });
});
