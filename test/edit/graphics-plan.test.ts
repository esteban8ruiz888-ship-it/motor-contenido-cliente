import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildGraphicsPlan, coveredWords, resolvePieces, validateGraphicsPlan } from "../../src/edit/graphics-plan.ts";
import type { GraphicsPlan } from "../../src/edit/graphics-plan.ts";
import type { CifraPieza } from "../../src/edit/piezas/cifra-gigante.ts";
import type { GanchoPieza } from "../../src/edit/piezas/gancho-apilado.ts";
import { PIEZAS, splitByLayer } from "../../src/edit/piezas/registro.ts";
import { WordsFileSchema } from "../../src/edit/schemas.ts";
import { findFigures } from "../../src/edit/spoken-numbers.ts";
import { DEFAULT_ESTILO } from "../../src/edit/style.ts";
import type { EstiloVideo } from "../../src/edit/style.ts";

const words = WordsFileSchema.parse(JSON.parse(readFileSync("test/edit/fixtures/words-prueba-corte-5.json", "utf8"))).palabras;
const DUR = 11.58;
const estilo = DEFAULT_ESTILO;
const huellas = { palabras: "hp", subtitulos: "hs" };
const con = (patch: (e: EstiloVideo) => void): EstiloVideo => {
  const e = structuredClone(DEFAULT_ESTILO);
  patch(e);
  return e;
};

// "una casa de 3": una(4, chica) casa(5) de(6, chica) tres(7)
const HOOK_A = [
  { i: 5, chica: false },
  { i: 6, chica: true },
  { i: 7, chica: false },
];
// "la casa tiene un jardín": la(15 chica) casa(16) tiene(17) ... starts after 3 s -> invalid; use early words instead
const HOOK_B = [
  { i: 0, chica: false },
  { i: 1, chica: true },
  { i: 2, chica: true },
  { i: 3, chica: false },
];

const build = (ganchos = [HOOK_A, HOOK_B], estiloX = estilo) =>
  buildGraphicsPlan({ words, duracionS: DUR, estilo: estiloX, huellas, acento: "principal", ganchos, candidatos: findFigures(words) });

const gancho = (plan: GraphicsPlan) => plan.piezas.find((p) => p.tipo === "gancho-apilado") as GanchoPieza;
const cifras = (plan: GraphicsPlan) => plan.piezas.filter((p) => p.tipo === "cifra-gigante") as CifraPieza[];

describe("buildGraphicsPlan", () => {
  it("arma el gancho con dos opciones y quita la cifra que cae encima", () => {
    const { plan, avisos } = build();
    expect(gancho(plan).opciones).toHaveLength(2);
    expect(cifras(plan).map((c) => c.valor)).toEqual(["350"]);
    expect(avisos.join(" ")).toContain("La cifra «3 HABITACIONES» caía sobre el gancho; la quité.");
    expect(validateGraphicsPlan(plan, words, DUR, estilo)).toMatchObject({ ok: true });
  });
  it("un conector en las puntas se quita y se avisa; «LA VENTA UNA CASA DE» salteado se descarta", () => {
    const L = (...is: number[]) => is.map((i) => ({ i, chica: false }));
    const { plan, avisos } = build([L(4, 5, 6, 7), L(2, 3, 5, 6)]);
    expect(gancho(plan).opciones.map((o) => o.lineas.map((l) => l.texto).join(" "))).toEqual(["CASA DE 3"]);
    expect(avisos).toContain("Al gancho 1 le quité «UNA» de las puntas.");
    expect(avisos.join(" ")).toContain("La propuesta de gancho 2 no sirve");
  });
  it("una opción inválida se descarta y se avisa", () => {
    const { plan, avisos } = build([HOOK_A, [{ i: 99, chica: false }, { i: 100, chica: false }, { i: 101, chica: false }]]);
    expect(gancho(plan).opciones).toHaveLength(1);
    expect(avisos).toContain("Solo pude armar 1 opción de gancho.");
  });
  it("sin ningún gancho válido no hay pieza de gancho y se explica", () => {
    const { plan, avisos } = build([]);
    expect(plan.piezas.some((p) => p.tipo === "gancho-apilado")).toBe(false);
    expect(avisos).toContain("No pude armar un gancho: puedes escribirlo en plan-graficos.json.");
    expect(cifras(plan).map((c) => c.valor).sort()).toEqual(["3", "350"]);
  });
  it("copia las huellas y es estable", () => {
    const a = build();
    const b = build();
    expect(JSON.stringify(a.plan)).toBe(JSON.stringify(b.plan));
    expect(a.plan).toMatchObject({ version: 1, palabrasHuella: "hp", subtitulosHuella: "hs", duracionS: DUR, acento: "principal" });
    expect(a.plan.estiloHuella).toMatch(/^[0-9a-f]{64}$/);
  });
  it("dos cifras que se pisan: se queda la primera", () => {
    const w = words.map((x) => ({ ...x }));
    const cands = findFigures(w);
    const first = cands[1]!;
    const dup = { ...first, n: 3 };
    const { plan, avisos } = buildGraphicsPlan({ words: w, duracionS: DUR, estilo, huellas, acento: "lujo", ganchos: [], candidatos: [first, dup] });
    expect(cifras(plan)).toHaveLength(1);
    expect(avisos.join(" ")).toContain("caía sobre otra cifra");
    expect(plan.acento).toBe("lujo");
  });
  it("respeta el máximo de cifras por video", () => {
    const e = con((x) => {
      x.graficos.cifra.maxPorVideo = 1;
    });
    const { plan } = build([], e);
    expect(cifras(plan)).toHaveLength(1);
  });
});

describe("validateGraphicsPlan", () => {
  const base = () => structuredClone(build().plan);
  const check = (plan: unknown, e = estilo) => validateGraphicsPlan(plan, words, DUR, e);
  const errs = (plan: unknown, e = estilo) => {
    const r = check(plan, e);
    return r.ok ? [] : r.errores;
  };

  it("un plan armado por el código es válido", () => {
    expect(check(base())).toMatchObject({ ok: true });
  });
  it("mensajes claros antes de zod", () => {
    const p = base() as any;
    p.piezas[0].tipo = "titulo-calma";
    expect(errs(p)).toEqual(["La pieza «titulo-calma» todavía no existe. Las que hay: gancho-apilado, cifra-gigante, palabra-detras, palabras-clave, cierre."]);
    const q = base() as any;
    q.piezas[0].capa = "detras";
    expect(errs(q)).toEqual(["Solo la pieza «palabra-detras» puede ir detrás de la persona; las demás van delante."]);
    const r = check("hola");
    expect(r.ok).toBe(false);
    expect(errs("hola")[0]).toMatch(/^plan-graficos\.json no es un plan válido \(/);
    expect(errs(null)[0]).toMatch(/^plan-graficos\.json no es un plan válido/);
  });
  it("foco 1: una opción mala del gancho falla el plan y se nombra", () => {
    const p = base() as any;
    const g = p.piezas.find((x: any) => x.tipo === "gancho-apilado");
    g.opciones[1].lineas[0].texto = "CUATRO";
    const e = errs(p);
    expect(e.some((m) => m.startsWith("El gancho, opción 2: ") && m.includes("«CUATRO»"))).toBe(true);
    expect(e.some((m) => m.startsWith("El gancho, opción 1"))).toBe(false);
  });
  it("una cifra mala se nombra", () => {
    const p = base() as any;
    const c = p.piezas.find((x: any) => x.tipo === "cifra-gigante");
    c.valor = "4";
    expect(errs(p).join(" ")).toContain("La cifra «4»");
  });
  it("foco 3: gancho y cifra que se pisan", () => {
    const p = base() as any;
    const g = p.piezas.find((x: any) => x.tipo === "gancho-apilado") as GanchoPieza;
    const c = p.piezas.find((x: any) => x.tipo === "cifra-gigante") as CifraPieza;
    g.opciones[0]!.inicio = 1.07;
    g.opciones[0]!.fin = 3.17;
    c.inicio = 3.0;
    c.fin = 4.2;
    const e = errs(p).filter((m) => m.includes("se pisan"));
    expect(e).toContain("El gancho y la cifra «350» se pisan (3,00–3,17 s).");
  });
  it("una cifra que empieza justo cuando termina el gancho no se pisa", () => {
    const p = base() as any;
    const g = p.piezas.find((x: any) => x.tipo === "gancho-apilado") as GanchoPieza;
    const c = p.piezas.find((x: any) => x.tipo === "cifra-gigante") as CifraPieza;
    g.opciones.forEach((o) => (o.salida = "barrido"));
    const fin = Math.max(...g.opciones.map((o) => o.fin));
    c.inicio = fin;
    c.fin = fin + 1.2;
    expect(errs(p).filter((m) => m.includes("se pisan"))).toEqual([]);
  });
  it("la cola del destello cuenta como tiempo en pantalla", () => {
    const p = base() as any;
    const g = p.piezas.find((x: any) => x.tipo === "gancho-apilado") as GanchoPieza;
    const c = p.piezas.find((x: any) => x.tipo === "cifra-gigante") as CifraPieza;
    g.opciones.forEach((o) => {
      o.salida = "destello";
      o.fin = 3.0;
      o.inicio = 1.0;
    });
    c.inicio = 3.05;
    c.fin = 4.2;
    expect(errs(p).filter((m) => m.includes("se pisan"))).toHaveLength(1);
    c.inicio = 3.2;
    expect(errs(p).filter((m) => m.includes("se pisan"))).toEqual([]);
  });
  it("se pisa con cualquier opción, aunque la 1 esté libre", () => {
    const p = base() as any;
    const g = p.piezas.find((x: any) => x.tipo === "gancho-apilado") as GanchoPieza;
    const c = p.piezas.find((x: any) => x.tipo === "cifra-gigante") as CifraPieza;
    g.opciones[0]!.inicio = 0.1;
    g.opciones[0]!.fin = 2.0;
    g.opciones[1]!.inicio = 9.0;
    g.opciones[1]!.fin = 10.5;
    c.inicio = 9.45;
    c.fin = 10.9;
    expect(errs(p).filter((m) => m.includes("se pisan"))).toHaveLength(1);
  });
  it("dos cifras que se pisan son un error", () => {
    const p = base() as any;
    const c = p.piezas.find((x: any) => x.tipo === "cifra-gigante") as CifraPieza;
    p.piezas.push({ ...structuredClone(c), id: "cifra-9" });
    expect(errs(p).join(" ")).toMatch(/La cifra «350» y la cifra «350» se pisan/);
  });
  it("foco 4: la zona se compara con el estilo vigente", () => {
    const p = base();
    const e = con((x) => {
      x.graficos.gancho.zona.abajoPx = 1100;
    });
    expect(errs(p, e).join(" ")).toContain("El gancho invade la zona de los subtítulos");
    const e2 = con((x) => {
      x.subtitulos.zona = { arribaPx: 600, abajoPx: 800 };
    });
    expect(errs(p, e2).join(" ")).toContain("El gancho invade la zona de los subtítulos");
  });
  it("una zona fuera de las zonas seguras es un error", () => {
    const p = base();
    const e = con((x) => {
      x.graficos.cifra.zona = { arribaPx: 100, abajoPx: 400 };
    });
    expect(errs(p, e).join(" ")).toMatch(/cifra.*zona segura de arriba/);
  });
  it("la cara: solo se revisa si el estilo la define", () => {
    const p = base();
    expect(errs(p).filter((m) => m.includes("cara"))).toEqual([]);
    const e = con((x) => {
      x.graficos.caraLibre = { arribaPx: 400, abajoPx: 900 };
    });
    expect(errs(p, e).join(" ")).toContain("cara");
  });
  it("más cifras que el máximo es un aviso; sin piezas es válido con aviso; ids repetidos son error", () => {
    const p = base() as any;
    const e = con((x) => {
      x.graficos.cifra.maxPorVideo = 0;
    });
    const r = check(p, e);
    expect(r.ok && r.avisos.join(" ")).toContain("máximo");
    const empty = { ...base(), piezas: [] };
    const r2 = check(empty);
    expect(r2.ok && r2.avisos).toContain("No hay gráficos en este plan.");
    const dup = base() as any;
    dup.piezas.push(structuredClone(dup.piezas[1]));
    expect(errs(dup).join(" ")).toMatch(/repetido|repite/);
  });
});

describe("validateGraphicsPlan: avisos de las opciones del gancho", () => {
  /** Option 2 lasts longer than usual: a warning, not an error. */
  const conAvisoEn2 = () => {
    const plan = structuredClone(build().plan);
    const g = gancho(plan);
    g.opciones[1]!.fin = Math.min(g.opciones[1]!.inicio + 3.4, 9);
    return plan;
  };
  it("antes de elegir, avisa por cada opción", () => {
    const r = validateGraphicsPlan(conAvisoEn2(), words, DUR, estilo);
    expect(r.ok && r.avisos.join(" ")).toContain("El gancho, opción 2: ");
  });
  it("después de elegir, solo los avisos de la opción elegida", () => {
    const r1 = validateGraphicsPlan(conAvisoEn2(), words, DUR, estilo, { gancho: 1 });
    expect(r1.ok && r1.avisos.join(" ")).not.toContain("opción 2");
    const r2 = validateGraphicsPlan(conAvisoEn2(), words, DUR, estilo, { gancho: 2 });
    expect(r2.ok && r2.avisos.join(" ")).toContain("El gancho: ");
  });
});

describe("validateGraphicsPlan con palabra detrás", () => {
  const ON = con((e) => (e.recorte.activo = true));
  const w = words[20]!;
  const detras = (id: string, o: Record<string, unknown> = {}) => ({ id, tipo: "palabra-detras", capa: "detras", palabras: [w.i], texto: w.texto.toUpperCase().replace(/[^\p{L}\p{N}]/gu, ""), px: 100, inicio: w.inicio, fin: w.inicio + 1, ...o });
  const plan = (piezas: unknown[]) => ({ ...structuredClone(build().plan), piezas });
  const errs = (p: unknown, e: EstiloVideo, mate?: { disponible: boolean; cabezas: [] }) => {
    const r = validateGraphicsPlan(p, words, DUR, e, mate ? { mate } : {});
    return r.ok ? [] : r.errores;
  };
  const MATE = { disponible: true, cabezas: [] as [] };

  it("una palabra dicha con recorte aprobado vale", () => {
    expect(errs(plan([detras("d1")]), ON, MATE)).toEqual([]);
  });
  it("sin recorte o con el estilo apagado, no", () => {
    expect(errs(plan([detras("d1")]), ON)).toContain("El texto detrás de la cabeza necesita el recorte de la persona, y este video no lo tiene.");
    expect(errs(plan([detras("d1")]), estilo, MATE).join(" ")).toMatch(/este estilo no usa texto detrás/);
  });
  it("dos palabras detrás en un plan: error", () => {
    const later = words.find((x) => x.inicio > w.inicio + 2)!;
    const second = detras("d2", { palabras: [later.i], texto: later.texto.toUpperCase().replace(/[^\p{L}\p{N}]/gu, ""), inicio: later.inicio, fin: later.inicio + 1 });
    expect(errs(plan([detras("d1"), second]), ON, MATE)).toContain("Hay más de una palabra detrás de la cabeza: deja una sola.");
  });
  it("la cara libre del estilo no aplica a la palabra de detrás (va detrás de la cara a propósito)", () => {
    const e = con((x) => {
      x.recorte.activo = true;
      x.graficos.caraLibre = { arribaPx: 300, abajoPx: 500 };
    });
    expect(errs(plan([detras("d1")]), e, MATE).join(" ")).not.toMatch(/cae sobre la cara/);
  });
});

describe("resolvePieces / coveredWords / registro", () => {
  const plan = build().plan;
  it("elige la opción del gancho y calcula lo que cubre", () => {
    const r = resolvePieces(plan, { gancho: 2 });
    const g = r.find((x) => x.pieza.tipo === "gancho-apilado")!;
    expect(g.opcion).toBe(1);
    expect(g.cubre).toEqual([0, 1, 2, 3]);
    expect(g.ventana).toEqual({ inicio: gancho(plan).opciones[1]!.inicio, fin: gancho(plan).opciones[1]!.fin });
    const c = r.find((x) => x.pieza.tipo === "cifra-gigante")!;
    expect(c.cubre).toEqual([30, 31]);
    expect(coveredWords(r)).toEqual(new Set([0, 1, 2, 3, 30, 31]));
  });
  it("sin elección, la opción 1", () => {
    const g = resolvePieces(plan, { gancho: null }).find((x) => x.pieza.tipo === "gancho-apilado")!;
    expect(g.opcion).toBe(0);
    expect(g.cubre).toEqual([5, 6, 7]);
  });
  it("splitByLayer: un plan solo con piezas de delante deja detras vacío", () => {
    expect(splitByLayer(plan.piezas).detras).toEqual([]);
    expect(splitByLayer(plan.piezas).delante).toHaveLength(plan.piezas.length);
  });
  it("PIEZAS tiene una entrada por cada tipo (no compila si falta)", () => {
    // @ts-expect-error a registry missing a kind does not compile
    const incompleto: typeof PIEZAS = { "gancho-apilado": PIEZAS["gancho-apilado"] };
    expect(Object.keys(incompleto)).toHaveLength(1);
    expect(Object.keys(PIEZAS).sort()).toEqual(["cierre", "cifra-gigante", "gancho-apilado", "palabra-detras", "palabras-clave"]);
  });
  it("cada pieza dice cómo suena (eventosSonido)", () => {
    for (const ops of Object.values(PIEZAS)) expect(typeof ops.eventosSonido).toBe("function");
  });
});

describe("el gancho lejos de la cara", () => {
  const estiloBajo = con((e) => {
    e.subtitulos.zona = { arribaPx: 1200, abajoPx: 1320 };
  });
  const lejos = (apoyos?: { ini: number; fin: number }[], activo = true, e = estiloBajo) =>
    buildGraphicsPlan({ words, duracionS: DUR, estilo: e, huellas, acento: "principal", ganchos: [HOOK_B], candidatos: [], ganchoLejosDeLaCara: activo, ...(apoyos ? { apoyos } : {}) });

  it("con la persona hablando a cámara, el gancho baja a la franja media (nunca en el 45 % de arriba) y encima de los subtítulos", () => {
    const { plan } = lejos();
    const z = gancho(plan).zona!;
    expect(z.arribaPx).toBeGreaterThanOrEqual(Math.round(estiloBajo.lienzo.alto * 0.45));
    expect(z.abajoPx).toBeLessThanOrEqual(estiloBajo.subtitulos.zona.arribaPx);
    expect(validateGraphicsPlan(plan, words, DUR, estiloBajo)).toMatchObject({ ok: true });
  });
  it("el tamaño del gancho se calcula sobre la franja nueva y cabe en ella", () => {
    const { plan } = lejos();
    const z = gancho(plan).zona!;
    const op = gancho(plan).opciones[0]!;
    const alto = op.lineas.reduce((a, l) => a + l.px * (estilo.graficos.gancho.interlineaEm + (l.chica ? 0.16 : 0)), 0);
    expect(alto).toBeLessThanOrEqual(z.abajoPx - z.arribaPx + 0.01);
  });
  it("si en ese momento se ve una toma de apoyo (sin cara), el gancho se queda en su zona de siempre", () => {
    const { plan } = lejos([{ ini: 0, fin: 3 }]);
    expect(gancho(plan).zona).toBeUndefined();
  });
  it("si los subtítulos están tan arriba que no queda franja, el gancho se queda en su zona de siempre", () => {
    expect(gancho(lejos(undefined, true, estilo).plan).zona).toBeUndefined();
  });
  it("apagado, no cambia nada", () => {
    expect(gancho(lejos(undefined, false).plan).zona).toBeUndefined();
  });
});
