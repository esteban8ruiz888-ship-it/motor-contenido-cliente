import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { Word } from "../../src/edit/schemas.ts";
import { cargarVocabularioProyecto, cargarVocabulario, CORRECCIONES_GENERALES, corregirConVocabulario, corregirTexto, parseVocabulario, promptWhisper, VOCABULARIO_VACIO } from "../../src/edit/vocabulario.ts";
import { displayText } from "../../src/edit/subtitle-text.ts";

const mk = (texts: string[]): Word[] => texts.map((texto, i) => ({ i, texto, inicio: i * 0.5, fin: i * 0.5 + 0.4 }));
const vocab = parseVocabulario({
  correcciones: { prahera: "pradera", ruitoke: "ruitoque", eriston: "ariston", "empiede cuesta": "piedecuesta" },
  nombres: ["La Pradera", "Ruitoque Golf Club"],
});

describe("corregirConVocabulario", () => {
  it("«Prahera» se corrige a «Pradera» sin perder mayúscula ni puntuación", () => {
    const out = corregirConVocabulario(mk(["en", "La", "Prahera,", "casa"]), vocab);
    expect(out.map((w) => w.texto)).toEqual(["en", "La", "Pradera,", "casa"]);
  });
  it("no toca los tiempos y devuelve palabras nuevas", () => {
    const palabras = mk(["la", "prahera"]);
    const out = corregirConVocabulario(palabras, vocab);
    expect(out[1]).toMatchObject({ i: 1, texto: "pradera", inicio: 0.5, fin: 0.9 });
    expect(palabras[1]!.texto).toBe("prahera");
  });
  it("ignora mayúsculas al buscar y una palabra en mayúsculas sigue en mayúsculas", () => {
    expect(corregirConVocabulario(mk(["RUITOKE"]), vocab)[0]!.texto).toBe("RUITOQUE");
    expect(corregirConVocabulario(mk(["Ruitoke"]), vocab)[0]!.texto).toBe("Ruitoque");
  });
  it("una corrección de dos palabras las junta en una con el tiempo de ambas y reindexa", () => {
    const palabras: Word[] = [
      { i: 0, texto: "en", inicio: 0, fin: 0.2 },
      { i: 1, texto: "Empiede", inicio: 0.2, fin: 0.5 },
      { i: 2, texto: "cuesta.", inicio: 0.5, fin: 0.9 },
      { i: 3, texto: "hoy", inicio: 1, fin: 1.2 },
    ];
    const out = corregirConVocabulario(palabras, vocab);
    expect(out).toEqual([
      { i: 0, texto: "en", inicio: 0, fin: 0.2 },
      { i: 1, texto: "Piedecuesta.", inicio: 0.2, fin: 0.9 },
      { i: 2, texto: "hoy", inicio: 1, fin: 1.2 },
    ]);
  });
  it("«con dominio» se junta en «condominio» con el tiempo de las dos, aunque «con» sea un conector y venga con mayúscula o puntuación", () => {
    const v = parseVocabulario({ correcciones: { "con dominio": "condominio" } });
    const palabras: Word[] = [
      { i: 0, texto: "en", inicio: 0, fin: 0.2, origen: { i: 10, inicio: 5, fin: 5.2 } },
      { i: 1, texto: "Con", inicio: 0.2, fin: 0.4, origen: { i: 11, inicio: 5.2, fin: 5.4 } },
      { i: 2, texto: "dominio,", inicio: 0.4, fin: 1, origen: { i: 12, inicio: 5.4, fin: 6 } },
      { i: 3, texto: "con", inicio: 1.1, fin: 1.3 },
      { i: 4, texto: "seguridad", inicio: 1.3, fin: 1.9 },
    ];
    expect(corregirConVocabulario(palabras, v)).toEqual([
      { i: 0, texto: "en", inicio: 0, fin: 0.2, origen: { i: 10, inicio: 5, fin: 5.2 } },
      { i: 1, texto: "Condominio,", inicio: 0.2, fin: 1, origen: { i: 11, inicio: 5.2, fin: 6 } },
      { i: 2, texto: "con", inicio: 1.1, fin: 1.3 },
      { i: 3, texto: "seguridad", inicio: 1.3, fin: 1.9 },
    ]);
    expect(corregirTexto("un con dominio cerrado", v)).toBe("un condominio cerrado");
  });
  it("una corrección de tres palabras también junta (y la más larga gana a una más corta que empiece igual)", () => {
    const v = parseVocabulario({ correcciones: { "pie de cuesta": "Piedecuesta", "pie de": "pie" } });
    const out = corregirConVocabulario(mk(["en", "pie", "de", "cuesta"]), v);
    expect(out.map((w) => w.texto)).toEqual(["en", "Piedecuesta"]);
    expect(out[1]).toMatchObject({ i: 1, inicio: 0.5, fin: 1.9 });
  });
  it("sin vocabulario devuelve las palabras como están", () => {
    const palabras = mk(["prahera"]);
    expect(corregirConVocabulario(palabras, VOCABULARIO_VACIO)).toEqual(palabras);
  });
});

describe("corregirTexto y subtítulos", () => {
  it("corrige un texto suelto", () => {
    expect(corregirTexto("vivo en la Prahera", vocab)).toBe("vivo en la Pradera");
  });
  it("displayText aplica el vocabulario si se le da", () => {
    expect(displayText("Prahera,", "minusculas", vocab)).toBe("pradera");
    expect(displayText("Prahera,", "mayusculas", vocab)).toBe("PRADERA");
    expect(displayText("Prahera,", "minusculas")).toBe("prahera");
  });
});

describe("parseVocabulario, cargarVocabulario y promptWhisper", () => {
  it("rechaza lo que no es un vocabulario con un mensaje claro", () => {
    expect(() => parseVocabulario({ correcciones: [] })).toThrow(/vocabulario/);
    expect(() => parseVocabulario({ nombres: "La Pradera" })).toThrow(/vocabulario/);
  });
  it("un archivo que no existe es un vocabulario vacío; uno roto da un error claro", () => {
    const dir = mkdtempSync(join(tmpdir(), "voc-"));
    expect(cargarVocabulario(join(dir, "no-esta.json"))).toEqual(VOCABULARIO_VACIO);
    writeFileSync(join(dir, "roto.json"), "{");
    expect(() => cargarVocabulario(join(dir, "roto.json"))).toThrow(/vocabulario/);
    writeFileSync(join(dir, "ok.json"), JSON.stringify({ correcciones: { a: "b" }, nombres: ["X"] }));
    expect(cargarVocabulario(join(dir, "ok.json"))).toEqual({ correcciones: { a: "b" }, nombres: ["X"] });
  });
  it("el prompt para Whisper lista los nombres y las formas correctas, sin repetir y con tope", () => {
    expect(promptWhisper(VOCABULARIO_VACIO)).toBe("");
    const p = promptWhisper(vocab);
    expect(p).toContain("La Pradera");
    expect(p).toContain("pradera");
    expect(promptWhisper(parseVocabulario({ nombres: Array.from({ length: 200 }, (_, i) => `Nombre${i}`) })).length).toBeLessThanOrEqual(600);
  });
});

describe("nombres propios: corrección aproximada y conservadora", () => {
  const nombres = parseVocabulario({ nombres: ["La Pradera", "Ruitoque Golf Club", "Ariston", "Girón"] });
  const fix = (...t: string[]) => corregirConVocabulario(mk(t), nombres).map((w) => w.texto);

  it("lo que Whisper oyó mal se lleva al nombre: prahera→Pradera, ruitoke→Ruitoque, eriston→Ariston", () => {
    expect(fix("la", "prahera")).toEqual(["la", "Pradera"]);
    expect(fix("ruitoke", "golf")).toEqual(["Ruitoque", "golf"]);
    expect(fix("eriston")).toEqual(["Ariston"]);
  });
  it("conserva puntuación y mayúsculas del original", () => {
    expect(fix("Prahera,")).toEqual(["Pradera,"]);
    expect(fix("RUITOKE")).toEqual(["RUITOQUE"]);
  });
  it("las palabras comunes no se tocan", () => {
    const comunes = ["casa", "cocina", "precio", "metros", "terreno", "lotes", "proyecto", "pradera", "grande", "arista", "gironda", "estación", "entrada", "golf", "club", "de", "la"];
    expect(fix(...comunes).map((t) => t.toLowerCase())).toEqual(comunes.map((t) => t.toLowerCase()));
  });
  it("una palabra de menos de 5 letras nunca se corrige por aproximación", () => {
    expect(fix("pradi", "gol")).toEqual(["pradi", "gol"]);
  });
  it("las correcciones exactas siguen mandando sobre la aproximada", () => {
    const v = parseVocabulario({ correcciones: { prahera: "praderita" }, nombres: ["Pradera"] });
    expect(corregirConVocabulario(mk(["prahera"]), v)[0]!.texto).toBe("praderita");
  });
  it("sin nombres no cambia nada, y corregirTexto también la usa", () => {
    expect(corregirConVocabulario(mk(["prahera"]), VOCABULARIO_VACIO)[0]!.texto).toBe("prahera");
    expect(corregirTexto("en la prahera", nombres)).toBe("en la Pradera");
  });
});

describe("cargarVocabularioProyecto", () => {
  it("suma los nombres del proyecto a los de la marca (la marca queda de respaldo)", () => {
    const d = mkdtempSync(join(tmpdir(), "vp-"));
    writeFileSync(join(d, "marca.json"), JSON.stringify({ correcciones: { a: "b" }, nombres: ["Marca"] }));
    writeFileSync(join(d, "vocabulario.json"), JSON.stringify({ nombres: ["Pradera", "marca"] }));
    expect(cargarVocabularioProyecto(d, join(d, "marca.json"))).toEqual({ correcciones: { a: "b" }, nombres: ["Marca", "Pradera"] });
  });
  it("sin archivo del proyecto devuelve solo la marca; uno roto del proyecto se ignora sin romper", () => {
    const d = mkdtempSync(join(tmpdir(), "vp-"));
    writeFileSync(join(d, "marca.json"), JSON.stringify({ nombres: ["Marca"] }));
    expect(cargarVocabularioProyecto(d, join(d, "marca.json")).nombres).toEqual(["Marca"]);
    writeFileSync(join(d, "vocabulario.json"), "{");
    expect(cargarVocabularioProyecto(d, join(d, "marca.json")).nombres).toEqual(["Marca"]);
  });
});

describe("correcciones generales del español (vienen con la herramienta, no con la marca)", () => {
  const W = (textos: string[]): Word[] => textos.map((texto, i) => ({ i, texto, inicio: i * 0.3, fin: i * 0.3 + 0.25 }));
  it("Whisper oye «los seguntos necesidades» donde se dijo «según tus necesidades»: se corrige sin vocabulario de la marca", () => {
    const r = corregirConVocabulario(W(["ideal", "para", "adaptar", "los", "seguntos", "necesidades"]), VOCABULARIO_VACIO);
    expect(r.map((w) => w.texto).join(" ")).toBe("ideal para adaptar según tus necesidades");
    expect(r.map((w) => w.i)).toEqual([0, 1, 2, 3, 4]);
    expect(corregirTexto("Seguntos gustos", VOCABULARIO_VACIO)).toBe("Según tus gustos");
  });
  it("la marca manda: su propia corrección de la misma palabra gana, y las generales no van al prompt de Whisper", () => {
    const v = { correcciones: { seguntos: "segundos" }, nombres: [] };
    expect(corregirTexto("faltan seguntos", v)).toBe("faltan segundos");
    expect(promptWhisper(VOCABULARIO_VACIO)).toBe("");
    expect(Object.keys(CORRECCIONES_GENERALES)).toContain("seguntos");
  });
  it("un texto sin nada que corregir vuelve igual", () => {
    const p = W(["hola", "mira", "esta", "casa"]);
    expect(corregirConVocabulario(p, VOCABULARIO_VACIO)).toEqual(p);
  });
});
