import { describe, expect, it } from "vitest";
import { displayText, escapeHtml, fitFontPx } from "../../src/edit/subtitle-text.ts";
import type { EstiloVideo } from "../../src/edit/style.ts";
import { DEFAULT_ESTILO } from "../../src/edit/style.ts";

describe("displayText", () => {
  it.each([
    ["ciudad.", "ciudad"],
    ["¿Cuánto?", "cuánto"],
    ["350", "350"],
    ["3,5", "3,5"],
    ["$350.000,", "$350.000"],
    ["10%", "10%"],
    ["AT&T", "at&t"],
    ["ÁRBOL", "árbol"],
    ["«Sí»", "sí"],
    ["—", ""],
    ["...", ""],
  ])("minúsculas: %s → %s", (raw, expected) => {
    expect(displayText(raw, "minusculas")).toBe(expected);
  });
  it("mayúsculas y original", () => {
    expect(displayText("hola", "mayusculas")).toBe("HOLA");
    expect(displayText("Hola.", "original")).toBe("Hola");
  });
});

describe("fitFontPx", () => {
  const e = DEFAULT_ESTILO;
  it("encoge hasta minPx y no más (salvo una palabra que no cabe entera)", () => {
    expect(fitFontPx("a".repeat(12), e)).toBe(56);
    expect(fitFontPx("a".repeat(21), e)).toBe(54);
    expect(fitFontPx("a".repeat(24), e)).toBe(47);
    expect(fitFontPx("a ".repeat(19) + "a", e)).toBe(36);
    expect(fitFontPx("a".repeat(40), e)).toBe(28);
  });
  it("cuenta puntos de código, no unidades UTF-16", () => {
    expect(fitFontPx("🏠".repeat(3), e)).toBe(56);
  });
});

describe("fitFontPx con caja, mayúsculas y frases", () => {
  const con = (patch: (e: EstiloVideo) => void) => {
    const e = structuredClone(DEFAULT_ESTILO);
    patch(e);
    return e;
  };
  it("la caja le quita ancho al texto", () => {
    const boxed = con((e) => (e.subtitulos.caja = { color: "#000000", opacidad: 0.6, padXPx: 40, padYPx: 10, radioPx: 8 }));
    expect(fitFontPx("a".repeat(21), boxed)).toBeLessThan(fitFontPx("a".repeat(21), DEFAULT_ESTILO));
  });
  it("las mayúsculas son más anchas que las minúsculas", () => {
    const upper = con((e) => (e.subtitulos.tipografia.letras = "mayusculas"));
    expect(fitFontPx("A".repeat(18), upper)).toBeLessThan(fitFontPx("a".repeat(18), DEFAULT_ESTILO));
    expect(fitFontPx("A".repeat(10), upper)).toBe(56);
  });
  it("una frase también va en una sola línea: la letra se achica igual que en una palabra", () => {
    const phrase = con((e) => (e.subtitulos.modo = "frase"));
    expect(fitFontPx("aaaaa ".repeat(5) + "aaaaa", phrase)).toBe(fitFontPx("aaaaa ".repeat(5) + "aaaaa", DEFAULT_ESTILO));
    expect(fitFontPx("aaaaa ".repeat(5) + "aaaaa", phrase)).toBeLessThan(56);
  });
});

describe("fitFontPx: una palabra larga nunca se parte", () => {
  const frase = (letras: "mayusculas" | "minusculas") => {
    const e = structuredClone(DEFAULT_ESTILO);
    e.subtitulos.modo = "frase";
    e.subtitulos.tipografia.letras = letras;
    e.subtitulos.tipografia.tamanoPx = 80;
    e.subtitulos.tipografia.minPx = 48;
    return e;
  };
  it("la palabra más larga cabe en una línea, aunque sea menos que minPx", () => {
    const e = frase("mayusculas");
    const { izquierdaPx, derechaPx } = e.subtitulos.zonasSeguras;
    const ancho = e.lienzo.ancho - izquierdaPx - derechaPx;
    const px = fitFontPx("EXTRAORDINARIAMENTE", e);
    expect(19 * 0.8 * px).toBeLessThanOrEqual(ancho);
    expect(px).toBeLessThan(80);
  });
  it("en una frase manda la palabra más larga, no el largo total", () => {
    const e = frase("minusculas");
    const px = fitFontPx("hola extraordinariamente grande", e);
    const { izquierdaPx, derechaPx } = e.subtitulos.zonasSeguras;
    expect(18 * 0.7 * px).toBeLessThanOrEqual(e.lienzo.ancho - izquierdaPx - derechaPx);
  });
  it("una frase de palabras cortas también va en una sola línea (la letra se achica)", () => {
    expect(fitFontPx("a b c d e f g h i j", frase("minusculas"))).toBe(60);
  });
});

describe("escapeHtml", () => {
  it("escapa lo que rompe una página", () => {
    expect(escapeHtml(`<b>"AT&T"</b>'`)).toBe("&lt;b&gt;&quot;AT&amp;T&quot;&lt;/b&gt;&#39;");
  });
});
