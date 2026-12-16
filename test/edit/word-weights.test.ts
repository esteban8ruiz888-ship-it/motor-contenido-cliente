import { describe, expect, it } from "vitest";
import { dtwPresetFor, syllables, wordWeight } from "../../src/edit/word-weights.ts";

describe("syllables", () => {
  it.each([
    ["casa", 2],
    ["y", 1],
    ["jardín", 2],
    ["país", 2],
    ["hacía", 3],
    ["poeta", 3],
    ["cuadrado", 3],
    ["ciudad", 2],
    ["leer", 2],
    ["habitaciones", 5],
    ["departamento", 5],
    ["pingüino", 3],
  ])("%s tiene %i sílabas", (w, n) => {
    expect(syllables(w)).toBe(n);
  });
  it("nunca devuelve menos de una", () => {
    expect(syllables("")).toBe(1);
    expect(syllables("—")).toBe(1);
  });
});

describe("wordWeight", () => {
  it("suma sílabas y letras", () => {
    expect(wordWeight("casa", 0.15)).toBeCloseTo(2.6, 6);
  });
  it("una cifra pesa dos por dígito", () => {
    expect(wordWeight("350")).toBe(6);
    expect(wordWeight("3,5")).toBe(4);
  });
  it("la puntuación sola pesa uno", () => {
    expect(wordWeight("—")).toBe(1);
  });
});

describe("dtwPresetFor", () => {
  it("deduce el preset del nombre del archivo", () => {
    expect(dtwPresetFor("data/models/ggml-small.bin")).toBe("small");
    expect(dtwPresetFor("C:\\modelos\\ggml-base.en.bin")).toBe("base.en");
    expect(dtwPresetFor("ggml-large-v3-turbo-q5_0.bin")).toBe("large.v3.turbo");
    expect(dtwPresetFor("ggml-medium-q5_0.bin")).toBe("medium");
    expect(dtwPresetFor("ggml-large-v3.bin")).toBe("large.v3");
  });
  it("un nombre desconocido no tiene preset", () => {
    expect(dtwPresetFor("mi-modelo.bin")).toBeNull();
    expect(dtwPresetFor("ggml-distil-large-v3.bin")).toBeNull();
  });
});
