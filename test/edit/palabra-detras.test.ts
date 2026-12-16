import { describe, expect, it } from "vitest";
import type { Cabeza } from "../../src/edit/matte.ts";
import { PalabraDetrasPiezaSchema, fitPalabraDetras, palabraRect, validatePalabraDetras, visibleFraction, type PalabraDetrasPieza } from "../../src/edit/piezas/palabra-detras.ts";
import { PIEZAS, PiezaSchema, splitByLayer, type PiezaOps } from "../../src/edit/piezas/registro.ts";
import { DEFAULT_ESTILO, RECORTE_DEFECTO, type EstiloVideo } from "../../src/edit/style.ts";

const W = (texto: string, inicio: number, fin: number) => ({ texto, inicio, fin });
const words = [W("vivo", 0.5, 0.9), W("de", 1.0, 1.1), W("noche,", 1.2, 1.6), W("en", 1.7, 1.8), W("miami", 1.9, 2.4)].map((w, i) => ({ i, ...w }));
const ON: EstiloVideo = { ...DEFAULT_ESTILO, recorte: { ...RECORTE_DEFECTO, activo: true } };
const DUR = 10;

const fit = fitPalabraDetras("NOCHE", ON);
const pieza = (o: Partial<PalabraDetrasPieza> = {}): PalabraDetrasPieza => ({
  id: "detras-1",
  tipo: "palabra-detras",
  capa: "detras",
  palabras: [2],
  texto: "NOCHE",
  px: fit.ok ? fit.px : 100,
  inicio: 1.2,
  fin: 3.2,
  ...o,
});
/** A head box that leaves the word fully visible (a narrow person off to the side, below the word). */
const lejos: Cabeza[] = [0, 1, 2, 3].map((t) => ({ t, x0: 0.45, x1: 0.55, y0: 0.6, y1: 0.8 }));
const mate = (cabezas: Cabeza[] = lejos) => ({ disponible: true, cabezas });
const ctx = (o: { estilo?: EstiloVideo; mate?: { disponible: boolean; cabezas: Cabeza[] }; zoomMax?: number } = {}) => ({
  words,
  duracionS: DUR,
  estilo: o.estilo ?? ON,
  mate: o.mate ?? mate(),
  zoomMax: o.zoomMax ?? 0,
});

describe("PalabraDetrasPiezaSchema", () => {
  it("acepta la pieza y rechaza capa delante o tres palabras", () => {
    expect(PalabraDetrasPiezaSchema.safeParse(pieza()).success).toBe(true);
    expect(PiezaSchema.safeParse(pieza()).success).toBe(true);
    expect(PalabraDetrasPiezaSchema.safeParse({ ...pieza(), capa: "delante" }).success).toBe(false);
    expect(PalabraDetrasPiezaSchema.safeParse({ ...pieza(), palabras: [1, 2, 3] }).success).toBe(false);
    expect(PalabraDetrasPiezaSchema.safeParse({ ...pieza(), texto: "UNAPALABRALARGUISIMA" }).success).toBe(false);
  });
});

describe("fitPalabraDetras", () => {
  it("NIGHT queda gigante y una palabra de 14 letras más chica, siempre dentro del ancho", () => {
    const a = fitPalabraDetras("NIGHT", ON);
    const b = fitPalabraDetras("INMOBILIARIASS", ON);
    expect(a.ok && b.ok).toBe(true);
    if (!a.ok || !b.ok) return;
    expect(a.px).toBeGreaterThan(b.px);
    expect(a.px).toBeLessThanOrEqual(ON.graficos.palabraDetras.pxMax);
    for (const [t, f] of [["NIGHT", a], ["INMOBILIARIASS", b]] as const) {
      const r = palabraRect({ texto: t, px: f.px }, ON);
      expect(r.x0).toBeGreaterThanOrEqual(0);
      expect(r.x1).toBeLessThanOrEqual(1080);
    }
  });
});

describe("validatePalabraDetras", () => {
  it("una palabra dicha, en su zona, con cabeza lejos: sin errores", () => {
    expect(validatePalabraDetras(pieza(), ctx()).errores).toEqual([]);
  });
  it("sin recorte: el error claro", () => {
    expect(validatePalabraDetras(pieza(), ctx({ mate: { disponible: false, cabezas: [] } })).errores).toContain(
      "El texto detrás de la cabeza necesita el recorte de la persona, y este video no lo tiene.",
    );
  });
  it("estilo sin recorte: error", () => {
    expect(validatePalabraDetras(pieza(), ctx({ estilo: DEFAULT_ESTILO })).errores.join(" ")).toMatch(/este estilo no usa texto detrás/);
  });
  it("un texto que no es lo que dijiste, o que no se dice al empezar", () => {
    expect(validatePalabraDetras(pieza({ texto: "DIA" }), ctx()).errores.join(" ")).toMatch(/no es lo que dijiste/);
    expect(validatePalabraDetras(pieza({ inicio: 4, fin: 5 }), ctx()).errores.join(" ")).toMatch(/no se dice cuando aparece/);
    expect(validatePalabraDetras(pieza({ palabras: [9] }), ctx()).errores.join(" ")).toMatch(/no existe/);
  });
  it("dos palabras seguidas valen", () => {
    const f = fitPalabraDetras("EN MIAMI", ON);
    expect(validatePalabraDetras(pieza({ palabras: [3, 4], texto: "EN MIAMI", px: f.ok ? f.px : 1, inicio: 1.7, fin: 3 }), ctx()).errores).toEqual([]);
  });
  it("ventana fuera del video o de más de 3 s", () => {
    expect(validatePalabraDetras(pieza({ fin: 4.5 }), ctx()).errores.join(" ")).toMatch(/más de 3 s/);
    expect(validatePalabraDetras(pieza({ fin: 11 }), ctx()).errores.join(" ")).toMatch(/después del final/);
  });
  it("más grande de lo que cabe: error de zona", () => {
    expect(validatePalabraDetras(pieza({ px: 900 }), ctx()).errores.join(" ")).toMatch(/no cabe en la zona/);
  });
  it("una cabeza que tapa el 80 % de la palabra en el segundo 2: error que nombra el segundo", () => {
    const r = palabraRect(pieza(), ON);
    const w = (r.x1 - r.x0) / 1080;
    const tapa: Cabeza = { t: 2, x0: r.x0 / 1080, x1: r.x0 / 1080 + 0.8 * w, y0: 0, y1: 0.9 };
    const cabezas = [...lejos.filter((c) => c.t !== 2), tapa];
    const errores = validatePalabraDetras(pieza(), ctx({ mate: mate(cabezas) })).errores;
    expect(errores.join(" ")).toMatch(/en el segundo 2/);
    expect(errores.join(" ")).toMatch(/se ve solo el 20 %/);
  });
  it("justo en el 35 % pasa; con el zoom máximo encima del umbral, no", () => {
    const r = palabraRect(pieza(), ON);
    const w = (r.x1 - r.x0) / 1080;
    const cx = 0.5;
    // A head centred on the frame that hides exactly 65 % of the word's width (full height).
    const half = (0.65 * w) / 2;
    const justo: Cabeza[] = [0, 1, 2, 3].map((t) => ({ t, x0: cx - half, x1: cx + half, y0: 0, y1: 1 }));
    expect(visibleFraction(r, justo[0]!, ON, 0)).toBeCloseTo(0.35, 3);
    expect(validatePalabraDetras(pieza(), ctx({ mate: mate(justo) })).errores).toEqual([]);
    const zoom = validatePalabraDetras(pieza(), ctx({ mate: mate(justo), zoomMax: 0.06 })).errores;
    expect(zoom.join(" ")).toMatch(/con el zoom/);
  });
  it("un segundo sin persona no tapa nada", () => {
    expect(validatePalabraDetras(pieza(), ctx({ mate: mate([]) })).errores).toEqual([]);
  });
});

describe("registro", () => {
  it("la pieza está registrada, no suena y cubre sus palabras", () => {
    const ops = PIEZAS["palabra-detras"];
    expect(ops.eventosSonido(pieza(), 0, ON)).toEqual([]);
    expect(ops.cubre(pieza(), 0)).toEqual([2]);
    expect(ops.ventanas(pieza(), ON)).toEqual([[{ inicio: 1.2, fin: 3.2 }]]);
    expect(ops.zona(pieza(), ON)).toEqual(ON.graficos.palabraDetras.zona);
  });
  it("splitByLayer separa las capas", () => {
    const delante = { id: "c", capa: "delante" as const };
    const detras = { id: "d", capa: "detras" as const };
    expect(splitByLayer([delante, detras])).toEqual({ detras: [detras], delante: [delante] });
  });
  it("un registro sin la pieza no compila", () => {
    const ops = PIEZAS["cifra-gigante"];
    // @ts-expect-error: «palabra-detras» is missing
    const _incompleto: typeof PIEZAS = { "gancho-apilado": PIEZAS["gancho-apilado"], "cifra-gigante": ops };
    const _tipo: PiezaOps<PalabraDetrasPieza> = PIEZAS["palabra-detras"];
    // At run time: exactly the three kinds, and the incomplete record above really lacks the new one.
    expect(Object.keys(PIEZAS).sort()).toEqual(["cierre", "cifra-gigante", "gancho-apilado", "palabra-detras", "palabras-clave"]);
    expect(Object.keys(_incompleto)).not.toContain("palabra-detras");
    expect(_tipo.zona(pieza(), ON)).toEqual(ON.graficos.palabraDetras.zona);
  });
});
