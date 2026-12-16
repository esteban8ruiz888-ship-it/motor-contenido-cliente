import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { WordsFileSchema } from "../../src/edit/schemas.ts";
import type { Word } from "../../src/edit/schemas.ts";
import { displayForms, findFigures, normWord, parseSpanishNumber, readFigure, UNIDADES } from "../../src/edit/spoken-numbers.ts";

const take = WordsFileSchema.parse(JSON.parse(readFileSync("test/edit/fixtures/words-prueba-corte-5.json", "utf8"))).palabras;

/** Words said one after another, 0.3 s each. */
const say = (text: string): Word[] =>
  text.split(" ").map((t, i) => ({ i, texto: t, inicio: Math.round(i * 300) / 1000, fin: Math.round((i + 1) * 300) / 1000 }));

describe("normWord", () => {
  it("quita mayúsculas, tildes y puntuación", () => {
    expect(normWord("Jardín,")).toBe("jardin");
    expect(normWord("«Año.»")).toBe("ano");
  });
});

describe("parseSpanishNumber", () => {
  it("lee números dichos en palabras, de 0 a 999", () => {
    expect(parseSpanishNumber(["tres"])).toBe(3);
    expect(parseSpanishNumber(["treinta", "y", "cinco"])).toBe(35);
    expect(parseSpanishNumber(["ciento", "veinte"])).toBe(120);
    expect(parseSpanishNumber(["trescientos", "cincuenta"])).toBe(350);
    expect(parseSpanishNumber(["cien"])).toBe(100);
    expect(parseSpanishNumber(["veintiuno"])).toBe(21);
    expect(parseSpanishNumber(["quinientos"])).toBe(500);
    expect(parseSpanishNumber(["cero"])).toBe(0);
    expect(parseSpanishNumber(["doscientos", "dieciseis"])).toBe(216);
  });
  it("no inventa: dos números seguidos, mil, palabras comunes o nada no son un número", () => {
    for (const t of [["tres", "cinco"], ["mil"], ["casa"], [], ["y"], ["treinta", "y"], ["cien", "veinte"], ["millones"]]) {
      expect(parseSpanishNumber(t), t.join(" ")).toBeNull();
    }
  });
});

describe("readFigure", () => {
  it("lee una cifra en dígitos tal como se dijo", () => {
    const i = take.findIndex((w) => w.texto === "350");
    expect(readFigure(take, i)).toEqual({ valor: "350", hasta: i, unidad: { texto: "MILLONES", palabras: [i + 1] } });
    expect(readFigure(say("vale 350.000 pesos"), 1)).toEqual({ valor: "350.000", hasta: 1 });
    expect(readFigure(say("son 350. Luego"), 1)).toEqual({ valor: "350", hasta: 1 });
  });
  it("lee la cifra más larga dicha en palabras", () => {
    const w = say("cuesta trescientos cincuenta mil pesos");
    expect(readFigure(w, 1)).toEqual({ valor: "350", hasta: 2, unidad: { texto: "MIL", palabras: [3] } });
    expect(readFigure(say("tiene treinta y cinco minutos"), 1)).toEqual({ valor: "35", hasta: 3 });
    expect(readFigure(say("tiene veinte y cinco años"), 1)).toEqual({ valor: "25", hasta: 3 });
  });
  it("una «y» suelta, «una» o una palabra común no empiezan una cifra", () => {
    const w = say("jardín y una casa");
    for (let i = 0; i < w.length; i++) expect(readFigure(w, i), w[i]!.texto).toBeNull();
    expect(readFigure(say("dos y tres"), 0)).toEqual({ valor: "2", hasta: 0 });
  });
});

describe("metros cuadrados escritos m2 / m²", () => {
  it("«370 m²» y «370 m2» son una cifra con la unidad M²", () => {
    for (const t of ["tiene 370 m²", "tiene 370 m2", "tiene 370 M²"]) {
      const f = findFigures(say(t));
      expect(f, t).toHaveLength(1);
      expect(f[0]).toMatchObject({ valor: "370", unidad: { texto: "M²", palabras: [2] } });
    }
  });
  it("«370m²» pegado también", () => {
    const f = findFigures(say("tiene 370m² de lote"));
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ valor: "370", desde: 1, hasta: 1, unidad: { texto: "M²", palabras: [1] } });
  });
});

describe("findFigures", () => {
  it("en la toma de prueba hay exactamente dos cifras con su unidad", () => {
    const c = findFigures(take);
    expect(c.map((x) => [x.n, x.valor, x.unidad.texto])).toEqual([
      [1, "3", "HABITACIONES"],
      [2, "350", "MILLONES"],
    ]);
    const [tres, millones] = c as [(typeof c)[number], (typeof c)[number]];
    expect([tres.desde, tres.hasta, tres.unidad.palabras]).toEqual([7, 7, [8]]);
    expect([tres.inicio, tres.fin]).toEqual([take[7]!.inicio, take[8]!.fin]);
    expect([millones.desde, millones.hasta, millones.unidad.palabras]).toEqual([30, 30, [31]]);
    expect([millones.inicio, millones.fin]).toEqual([take[30]!.inicio, take[31]!.fin]);
  });
  it("trescientos cincuenta mil pesos ofrece 350 / MIL", () => {
    const c = findFigures(say("cuesta trescientos cincuenta mil pesos"));
    expect(c).toHaveLength(1);
    expect([c[0]!.valor, c[0]!.unidad.texto, c[0]!.desde, c[0]!.hasta, c[0]!.unidad.palabras]).toEqual(["350", "MIL", 1, 2, [3]]);
  });
  it("treinta y cinco minutos es 35 / MINUTOS", () => {
    const c = findFigures(say("llegas en treinta y cinco minutos"));
    expect([c[0]!.valor, c[0]!.unidad.texto]).toEqual(["35", "MINUTOS"]);
  });
  it("«metros cuadrados» es una sola unidad de dos palabras", () => {
    const c = findFigures(say("tiene 120 metros cuadrados"));
    expect(c[0]!.unidad).toEqual({ texto: "M²", palabras: [2, 3] });
    expect(c[0]!.fin).toBe(1.2);
  });
  it("una cifra sin unidad no se ofrece, ni una «y» suelta", () => {
    expect(findFigures(say("son cuatro y vamos"))).toEqual([]);
    expect(findFigures(say("hay 350 casas"))).toEqual([]);
  });
  it("las unidades tienen su tilde donde el español la pide", () => {
    expect(UNIDADES["banos"]).toBe("BAÑOS");
    expect(UNIDADES["anos"]).toBe("AÑOS");
    expect(UNIDADES["dolares"]).toBe("DÓLARES");
    expect(UNIDADES["hectareas"]).toBe("HECTÁREAS");
    expect(UNIDADES["kilometros"]).toBe("KILÓMETROS");
  });
});

describe("displayForms", () => {
  it("una palabra dicha como número se puede mostrar con su numeral", () => {
    expect(displayForms("tres")).toEqual(["TRES", "3"]);
    expect(displayForms("Tres,")).toEqual(["TRES", "3"]);
    expect(displayForms("casa")).toEqual(["CASA"]);
    expect(displayForms("350")).toEqual(["350"]);
    expect(displayForms("jardín")).toEqual(["JARDÍN"]);
    expect(displayForms("una")).toEqual(["UNA"]);
  });
});

/** What `findFigures` offers, as «valor UNIDAD». */
const offered = (text: string) => findFigures(say(text)).map((c) => `${c.valor} ${c.unidad.texto}`);

describe("findFigures: cifras grandes dichas completas (nunca un pedazo)", () => {
  it("mil, millón y millones se leen como un solo número, con la unidad al final", () => {
    expect(offered("tiene mil doscientos metros cuadrados")).toEqual(["1.200 M²"]);
    expect(offered("vale un millón doscientos mil pesos")).toEqual(["1,2 MILLONES"]);
    expect(offered("son dos mil quinientos metros")).toEqual(["2.500 METROS"]);
    expect(offered("cuesta tres millones quinientos mil pesos")).toEqual(["3,5 MILLONES"]);
    expect(offered("vendimos mil doscientos millones de pesos")).toEqual(["1.200 MILLONES"]);
    expect(offered("vale un millón de pesos")).toEqual(["1 MILLÓN"]);
    expect(offered("cuesta trescientos cincuenta mil pesos")).toEqual(["350 MIL"]);
    expect(offered("cuesta mil pesos")).toEqual(["1.000 PESOS"]);
  });
  it("la cifra y la unidad cubren todas las palabras dichas del número", () => {
    const c = findFigures(say("vale un millón doscientos mil pesos"))[0]!;
    expect([c.desde, c.hasta, c.unidad.palabras]).toEqual([1, 3, [4]]);
    const d = findFigures(say("son dos mil quinientos metros"))[0]!;
    expect([d.desde, d.hasta, d.unidad.palabras]).toEqual([1, 3, [4]]);
  });
  it("«y» dentro de las decenas y «y medio»", () => {
    expect(offered("hace veinte y cinco años")).toEqual(["25 AÑOS"]);
    expect(offered("hace treinta y cinco años")).toEqual(["35 AÑOS"]);
    expect(offered("en dos y medio años")).toEqual(["2,5 AÑOS"]);
    expect(offered("cuesta dos millones y medio de pesos")).toEqual(["2,5 MILLONES"]);
  });
  it("las cifras en dígitos se muestran tal como se dijeron", () => {
    expect(offered("tiene 1.200 metros")).toEqual(["1.200 METROS"]);
    expect(offered("vale 350.000 pesos")).toEqual(["350.000 PESOS"]);
    expect(offered("vale 3,5 millones")).toEqual(["3,5 MILLONES"]);
    expect(offered("vale 350 mil pesos")).toEqual(["350 MIL"]);
  });
  it("un año solo es cifra si lo sigue una unidad", () => {
    expect(offered("desde 2024 vendemos casas")).toEqual([]);
    expect(offered("en dos mil veinticuatro vendimos")).toEqual([]);
    expect(offered("pagué 2024 pesos")).toEqual(["2024 PESOS"]);
  });
  it("un porcentaje no se ofrece como cifra ni se pega a la palabra siguiente", () => {
    expect(offered("bajó 5% mil veces")).toEqual([]);
    expect(offered("bajó 5% mil pesos")).toEqual([]);
    expect(offered("bajó el cinco por ciento")).toEqual([]);
  });
  it("red de seguridad: nunca ofrece una cifra pegada a más números que no leyó", () => {
    expect(offered("vale 350 mil quinientos pesos")).toEqual([]);
    expect(offered("tres habitaciones dos baños")).toEqual(["3 HABITACIONES", "2 BAÑOS"]);
  });
});
