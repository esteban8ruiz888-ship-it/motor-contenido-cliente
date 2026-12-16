import { describe, expect, it } from "vitest";
import { buildChunkWhisperArgs, parseWhisperTokenJson } from "../../src/transcribe/local-words.ts";

describe("buildChunkWhisperArgs", () => {
  it("pide DTW con -nfa, JSON completo y todos los archivos en orden", () => {
    expect(buildChunkWhisperArgs({ modelPath: "m.bin", files: ["a.wav", "b.wav"], language: "es", dtwPreset: "small" })).toEqual([
      "-m", "m.bin", "-l", "es", "-dtw", "small", "-nfa", "-ojf", "-np", "a.wav", "b.wav",
    ]);
  });
  it("sin preset no pasa -dtw ni -nfa", () => {
    const args = buildChunkWhisperArgs({ modelPath: "m.bin", files: ["a.wav"], language: "es", dtwPreset: null });
    expect(args).not.toContain("-dtw");
    expect(args).not.toContain("-nfa");
    expect(args).toContain("-ojf");
  });
});

const tok = (text: string, from: number, to: number, t_dtw: number) => ({ text, offsets: { from, to }, t_dtw });
const seg = (text: string, tokens: unknown[]) => ({ text, offsets: { from: 0, to: 3000 }, tokens });

describe("parseWhisperTokenJson", () => {
  const J2 = {
    transcription: [
      seg(" Esta casa habitaciones.", [
        tok("[_BEG_]", 0, 0, -1),
        tok(" Esta", 0, 300, 28),
        tok(" casa", 300, 500, 58),
        tok(" habit", 1270, 1600, 166),
        tok("aciones", 1700, 2150, 208),
        tok(".", 2150, 2150, 215),
        tok("[_TT_185]", 2150, 2150, -1),
      ]),
    ],
  };
  it("une los tokens en palabras y promedia el DTW de cada una", () => {
    const w = parseWhisperTokenJson(J2);
    expect(w.map((x) => x.texto)).toEqual(["Esta", "casa", "habitaciones."]);
    expect(w[0]?.ancla).toBeCloseTo(0.28, 6);
    expect(w[2]?.ancla).toBeCloseTo(1.87, 6);
    expect(w[2]?.inicio).toBeCloseTo(1.27, 6);
    expect(w[2]?.fin).toBeCloseTo(2.15, 6);
  });
  it("con t_dtw -1 en todo no hay anclas pero sí textos y tiempos", () => {
    const j = { transcription: [seg(" hola amigo", [tok(" hola", 0, 400, -1), tok(" amigo", 400, 900, -1)])] };
    const w = parseWhisperTokenJson(j);
    expect(w.map((x) => x.texto)).toEqual(["hola", "amigo"]);
    expect(w.every((x) => x.ancla === undefined)).toBe(true);
    expect(w[1]?.inicio).toBeCloseTo(0.4, 6);
  });
  it("omite marcadores de silencio y de música", () => {
    const j = { transcription: [seg(" [BLANK_AUDIO]", [tok(" [", 0, 10, -1), tok("BLANK", 10, 20, -1), tok("]", 20, 30, -1)]), seg(" (música)", [tok(" (música)", 0, 500, 3)]), seg(" ok", [tok(" ok", 0, 200, 10)])] };
    expect(parseWhisperTokenJson(j).map((x) => x.texto)).toEqual(["ok"]);
  });
  it("la puntuación suelta se pega a la palabra anterior y la de apertura a la siguiente", () => {
    const j = { transcription: [seg(" ¿Cuánto cuesta?", [tok(" ¿", 0, 10, -1), tok("Cuánto", 10, 400, 20), tok(" cuesta", 400, 800, 60), tok("?", 800, 800, 80)])] };
    expect(parseWhisperTokenJson(j).map((x) => x.texto)).toEqual(["¿Cuánto", "cuesta?"]);
  });
  it("un símbolo de apertura con su propio espacio (moneda, comillas, paréntesis) va con la palabra SIGUIENTE", () => {
    const money = { transcription: [seg(" cuesta $350", [tok(" cuesta", 0, 400, 10), tok(" $", 400, 450, 20), tok("350", 450, 900, 30)])] };
    expect(parseWhisperTokenJson(money).map((x) => x.texto)).toEqual(["cuesta", "$350"]);
    const quote = { transcription: [seg(' dijo "hola"', [tok(" dijo", 0, 300, 10), tok(' "', 300, 350, 20), tok("hola", 350, 700, 30), tok('"', 700, 720, 40)])] };
    expect(parseWhisperTokenJson(quote).map((x) => x.texto)).toEqual(["dijo", '"hola"']);
    const paren = { transcription: [seg(" ok (bien) «sí»", [tok(" ok", 0, 200, 10), tok(" (", 200, 220, 20), tok("bien", 220, 500, 30), tok(")", 500, 520, 40), tok(" «", 520, 540, 50), tok("sí", 540, 800, 60), tok("»", 800, 810, 70)])] };
    expect(parseWhisperTokenJson(paren).map((x) => x.texto)).toEqual(["ok", "(bien)", "«sí»"]);
  });
  it("la puntuación de cierre sin espacio sigue yendo con la palabra anterior", () => {
    const j = { transcription: [seg(" hola, mundo.", [tok(" hola", 0, 300, 10), tok(",", 300, 300, 20), tok(" mundo", 300, 700, 30), tok(".", 700, 700, 40)])] };
    expect(parseWhisperTokenJson(j).map((x) => x.texto)).toEqual(["hola,", "mundo."]);
  });
  it("una forma inesperada lanza un error claro", () => {
    expect(() => parseWhisperTokenJson({})).toThrow(/formato inesperado/);
  });
});
