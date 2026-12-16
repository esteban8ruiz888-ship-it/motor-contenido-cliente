import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { WordsFileSchema } from "../../src/edit/schemas.ts";
import type { Word } from "../../src/edit/schemas.ts";
import { buildCifra, CifraPiezaSchema, fitCifra, normalizarCifra, validateCifra } from "../../src/edit/piezas/cifra-gigante.ts";
import type { CifraPieza } from "../../src/edit/piezas/cifra-gigante.ts";
import { findFigures } from "../../src/edit/spoken-numbers.ts";
import { DEFAULT_ESTILO } from "../../src/edit/style.ts";

const take = WordsFileSchema.parse(JSON.parse(readFileSync("test/edit/fixtures/words-prueba-corte-5.json", "utf8"))).palabras;
const say = (text: string, start = 0): Word[] =>
  text.split(" ").map((t, i) => ({ i, texto: t, inicio: Math.round((start + i * 0.4) * 1000) / 1000, fin: Math.round((start + (i + 1) * 0.4) * 1000) / 1000 }));
const estilo = DEFAULT_ESTILO;

describe("fitCifra", () => {
  it("«3 / HABITACIONES» entra a 388 px, con la unidad a 78 px", () => {
    expect(fitCifra("3", "HABITACIONES", estilo)).toEqual({ ok: true, px: 388, unidadPx: 78 });
  });
  it("«350 / MILLONES» entra a 350 px", () => {
    expect(fitCifra("350", "MILLONES", estilo)).toMatchObject({ ok: true, px: 350 });
  });
  it("«350.000» baja a 150 px y todavía vale; «1.350.000» ya no es gigante", () => {
    expect(fitCifra("350.000", "MILLONES", estilo)).toMatchObject({ ok: true, px: 150 });
    expect(fitCifra("1.350.000", "MILLONES", estilo)).toEqual({ ok: false, motivo: "la cifra «1.350.000» no cabe a tamaño gigante" });
  });
});

describe("buildCifra", () => {
  const [tres, millones] = findFigures(take) as [ReturnType<typeof findFigures>[number], ReturnType<typeof findFigures>[number]];
  it("350 / MILLONES: empieza un poco antes y dura entre 1 y 2 s", () => {
    const r = buildCifra({ words: take, candidato: millones, estilo, duracionS: 11.58, id: "c1" });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const p = r.pieza;
    expect(CifraPiezaSchema.safeParse(p).success).toBe(true);
    expect(p).toMatchObject({ id: "c1", tipo: "cifra-gigante", capa: "delante", palabras: [30], valor: "350", unidad: { texto: "MILLONES", palabras: [31] }, px: 350, unidadPx: 70 });
    expect(p.inicio).toBe(Math.round((take[30]!.inicio - 0.03) * 1000) / 1000);
    expect(p.fin - p.inicio).toBeGreaterThanOrEqual(1);
    expect(p.fin - p.inicio).toBeLessThanOrEqual(2);
  });
  it("una cifra al final del video nunca termina después del video", () => {
    const w = say("el precio es 350 millones", 7);
    const c = findFigures(w)[0]!;
    const r = buildCifra({ words: w, candidato: c, estilo, duracionS: 9.5, id: "c2" });
    expect(r.ok && r.pieza.fin).toBeLessThanOrEqual(9.5);
  });
  it("3 / HABITACIONES se arma con los dígitos de lo que dijiste", () => {
    const r = buildCifra({ words: take, candidato: tres, estilo, duracionS: 11.58, id: "c3" });
    expect(r.ok && r.pieza.valor).toBe("3");
    expect(r.ok && r.pieza.px).toBe(388);
  });
});

describe("validateCifra", () => {
  const w = say("tengo tres habitaciones y trescientos cincuenta millones");
  const piece = (o: Partial<CifraPieza> = {}): CifraPieza => ({
    id: "c1", tipo: "cifra-gigante", capa: "delante", palabras: [1], valor: "3", unidad: { texto: "HABITACIONES", palabras: [2] }, px: 388, unidadPx: 78, inicio: 0.37, fin: 1.9, ...o,
  });
  const check = (p: CifraPieza, words = w, dur = 10) => validateCifra(p, words, dur, estilo);

  it("«tres habitaciones» es 3 / HABITACIONES", () => {
    expect(check(piece())).toEqual({ errores: [], avisos: [] });
  });
  it("foco 2: un valor que no dijiste se rechaza nombrándolo", () => {
    const r = check(piece({ valor: "4" }));
    expect(r.errores).toHaveLength(1);
    expect(r.errores[0]).toContain("«4»");
    expect(r.errores[0]).toContain("«tres»");
  });
  it("«trescientos cincuenta» se puede escribir 350, pero «trescientos cuarenta» no", () => {
    const ok = piece({ palabras: [4, 5], valor: "350", unidad: { texto: "MILLONES", palabras: [6] }, px: 350, unidadPx: 70, inicio: 1.57, fin: 3.2 });
    expect(check(ok).errores).toEqual([]);
    const w2 = say("trescientos cuarenta millones");
    const bad = piece({ palabras: [0, 1], valor: "350", unidad: { texto: "MILLONES", palabras: [2] }, px: 350, unidadPx: 70, inicio: 0, fin: 1.5 });
    expect(check(bad, w2).errores.join(" ")).toContain("«350»");
  });
  it("usa el mismo lector: «mil doscientos metros cuadrados» es 1.200 / M², no 200", () => {
    const w3 = say("tiene mil doscientos metros cuadrados");
    const bad = piece({ palabras: [2], valor: "200", unidad: { texto: "M²", palabras: [3, 4] }, px: 300, unidadPx: 60, inicio: 0.7, fin: 2 });
    expect(check(bad, w3).errores.join(" ")).toContain("1.200");
    const good = piece({ palabras: [1, 2], valor: "1.200", unidad: { texto: "M²", palabras: [3, 4] }, px: 200, unidadPx: 40, inicio: 0.37, fin: 2 });
    expect(check(good, w3).errores.filter((e) => !e.includes("cabe"))).toEqual([]);
    const w4 = say("vale un millón doscientos mil pesos");
    const bad2 = piece({ palabras: [3], valor: "200", unidad: { texto: "MIL", palabras: [4] }, px: 300, unidadPx: 60, inicio: 1.17, fin: 2.5 });
    expect(check(bad2, w4).errores.length).toBeGreaterThan(0);
  });
  it("una unidad que no es la dicha o que no está pegada a la cifra es un error", () => {
    expect(check(piece({ unidad: { texto: "BAÑOS", palabras: [2] } })).errores.join(" ")).toContain("BAÑOS");
    expect(check(piece({ unidad: { texto: "MILLONES", palabras: [6] } })).errores.join(" ")).toMatch(/justo después/);
  });
  it("palabras que no existen o que no son seguidas son errores", () => {
    expect(check(piece({ palabras: [99] })).errores.join(" ")).toContain("99");
    expect(check(piece({ palabras: [1, 3] })).errores.join(" ")).toMatch(/seguidas/);
  });
  it("una cifra que cubre solo una parte de lo dicho es un error", () => {
    const p = piece({ palabras: [4], valor: "300", unidad: { texto: "MILLONES", palabras: [5] } });
    expect(check(p).errores.join(" ")).toMatch(/no cubre|no es la que dijiste|justo después/);
  });
  it("un tamaño que no cabe es un error", () => {
    const p = piece({ palabras: [4, 5], valor: "350", unidad: { texto: "MILLONES", palabras: [6] }, px: 420, unidadPx: 84 });
    expect(check(p).errores.join(" ")).toMatch(/no cabe/);
    expect(check(piece({ px: 100, unidadPx: 20 })).errores.join(" ")).toMatch(/entre 150 y 420/);
  });
  it("tiempos al revés o fuera del video son errores; una duración rara es solo aviso", () => {
    expect(check(piece({ fin: 0.2 })).errores.join(" ")).toMatch(/no dura nada|antes de empezar/);
    expect(check(piece({ fin: 12 })).errores.join(" ")).toMatch(/después del final/);
    const r = check(piece({ inicio: 0.4, fin: 3.0 }));
    expect(r.errores).toEqual([]);
    expect(r.avisos.join(" ")).toContain("dura 2,6 s, más de lo habitual (1–2 s)");
  });
});

describe("cifras con punto de miles y símbolo", () => {
  const w = say("cuesta 3500 millones y mide 370 metros cuadrados");
  const piece = (o: Partial<CifraPieza> = {}): CifraPieza => ({
    id: "c1", tipo: "cifra-gigante", capa: "delante", palabras: [1], valor: "3.500", unidad: { texto: "MILLONES", palabras: [2] }, px: 200, unidadPx: 40, inicio: 0.37, fin: 1.9, ...o,
  });
  it("normalizarCifra quita símbolo, espacios y puntos de miles, y deja la coma decimal", () => {
    expect(normalizarCifra("$3.500")).toBe("3500");
    expect(normalizarCifra(" 3.500 ")).toBe("3500");
    expect(normalizarCifra("350.000")).toBe("350000");
    expect(normalizarCifra("1,2")).toBe("1,2");
    expect(normalizarCifra("370")).toBe("370");
  });
  it("«3.500» y «$3.500» valen cuando dijiste 3500 millones", () => {
    expect(validateCifra(piece(), w, 10, estilo).errores).toEqual([]);
    expect(validateCifra(piece({ valor: "$3.500", px: 170, unidadPx: 34 }), w, 10, estilo).errores).toEqual([]);
  });
  it("un número distinto sigue rechazado aunque tenga punto de miles", () => {
    const r = validateCifra(piece({ valor: "3.600" }), w, 10, estilo);
    expect(r.errores.join(" ")).toContain("no es la que dijiste");
  });
  it("«$3.500» cabe a lo ancho sin errores de tamaño", () => {
    const fit = fitCifra("$3.500", "MILLONES", estilo);
    expect(fit.ok).toBe(true);
    if (!fit.ok) return;
    const r = validateCifra(piece({ valor: "$3.500", px: fit.px, unidadPx: fit.unidadPx }), w, 10, estilo);
    expect(r.errores).toEqual([]);
  });
  it("al armarla, un número de 4 cifras con unidad sale con punto de miles", () => {
    const c = findFigures(w)[0]!;
    const r = buildCifra({ words: w, candidato: c, estilo, duracionS: 10, id: "c1" });
    expect(r.ok && r.pieza.valor).toBe("3.500");
    if (r.ok) expect(validateCifra(r.pieza, w, 10, estilo).errores).toEqual([]);
  });
  it("«370 / m²» (metros cuadrados) se arma y valida", () => {
    const c = findFigures(w).find((f) => f.valor === "370")!;
    expect(c).toBeDefined();
    const r = buildCifra({ words: w, candidato: c, estilo, duracionS: 10, id: "c2" });
    expect(r.ok).toBe(true);
    if (r.ok) expect(validateCifra(r.pieza, w, 10, estilo).errores).toEqual([]);
  });
});
