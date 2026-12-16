import { describe, expect, it } from "vitest";
import { buildGancho, cajasGancho, fitGancho, ganchoHtml, GanchoOpcionSchema, GanchoPiezaSchema, validateGanchoOpcion } from "../../src/edit/piezas/gancho-apilado.ts";
import type { GanchoOpcion } from "../../src/edit/piezas/gancho-apilado.ts";
import type { Word } from "../../src/edit/schemas.ts";
import { DEFAULT_ESTILO } from "../../src/edit/style.ts";
import type { EstiloVideo } from "../../src/edit/style.ts";

const T: [string, number, number][] = [
  ["tengo", 0, 0.3], ["a", 0.3, 0.5], ["la", 0.5, 0.7], ["venta", 0.7, 1.1], ["una", 1.1, 1.3], ["casa", 1.3, 1.7], ["de", 1.7, 2.0],
  ["tres", 2.0, 2.3], ["habitaciones", 2.3, 3.0], ["en", 3.0, 3.2], ["el", 3.2, 3.4], ["norte", 3.4, 3.9], ["de", 3.9, 4.1], ["la", 4.1, 4.3], ["ciudad", 4.3, 4.9],
];
const words: Word[] = T.map(([texto, inicio, fin], i) => ({ i, texto, inicio, fin }));
const estilo = DEFAULT_ESTILO;
const con = (patch: (e: EstiloVideo) => void): EstiloVideo => {
  const e = structuredClone(DEFAULT_ESTILO);
  patch(e);
  return e;
};
const L = (texto: string, chica = false) => ({ texto, chica });

describe("fitGancho", () => {
  it("tres palabras fuertes de cinco letras: 168 px y 478,8 px de alto", () => {
    const r = fitGancho([L("CASAS"), L("CASAS"), L("CASAS")], estilo);
    expect(r).toEqual({ ok: true, pesadaPx: 168, chicaPx: 92, alturaPx: 478.8 });
  });
  it("tres fuertes y dos chicas: 117 px y 64 px (con el aire alrededor de las chicas)", () => {
    const r = fitGancho([L("CASAS"), L("DE", true), L("CASAS"), L("DE", true), L("CASAS")], estilo);
    expect(r).toMatchObject({ ok: true, pesadaPx: 117, chicaPx: 64 });
  });
  it("cinco palabras fuertes no caben en la zona", () => {
    const r = fitGancho(Array.from({ length: 5 }, () => L("CASAS")), estilo);
    expect(r).toEqual({ ok: false, motivo: "el gancho no cabe en la zona (192–672 px): usa menos palabras" });
  });
  it("una palabra de 12 letras (ESPECTACULAR) baja sola hasta caber en el 88 % del ancho", () => {
    const r = fitGancho([L("CASA"), L("ESPECTACULAR"), L("NORTE")], estilo);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.pesadaPx).toBeLessThan(estilo.graficos.gancho.pesadaPx.min);
    expect(12 * r.pesadaPx * estilo.graficos.gancho.anchoEm).toBeLessThanOrEqual(estilo.lienzo.ancho * 0.88);
  });
  it("el gancho con una palabra ancha pasa su propia validación", () => {
    const w: Word[] = ["la", "casa", "espectacular", "del", "norte"].map((texto, i) => ({ i, texto, inicio: i * 0.3, fin: i * 0.3 + 0.3 }));
    const r = buildGancho({ words: w, lineas: [1, 2, 3, 4].map((i) => ({ i, chica: i === 3 })), estilo, duracionS: 8 });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(validateGanchoOpcion(r.opcion, w, 8, estilo).errores).toEqual([]);
  });
  it("una palabra de 60 letras es absurda y no cabe", () => {
    const r = fitGancho([L("CASA"), L("A".repeat(60))], estilo);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.motivo).toBe(`la palabra «${"A".repeat(60)}» es demasiado ancha para la pantalla`);
  });
  it("con pocas palabras cortas no pasa de 190 px", () => {
    const r = fitGancho([L("A"), L("B")], estilo);
    expect(r).toMatchObject({ ok: true, pesadaPx: 190 });
  });
});

describe("buildGancho", () => {
  const lineas = [{ i: 3, chica: false }, { i: 4, chica: true }, { i: 5, chica: false }, { i: 6, chica: true }, { i: 7, chica: false }];
  const build = (o: Partial<Parameters<typeof buildGancho>[0]> = {}) => buildGancho({ words, lineas, estilo, duracionS: 10, ...o });

  it("escribe las palabras dichas (un número dicho sale con su numeral) y calcula los tiempos", () => {
    const r = build();
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.opcion.lineas.map((l) => [l.i, l.texto, l.chica])).toEqual([[3, "VENTA", false], [4, "UNA", true], [5, "CASA", false], [6, "DE", true], [7, "3", false]]);
    expect(r.opcion.inicio).toBe(0.67);
    expect(r.opcion.fin).toBe(3.17);
    expect(r.opcion.salida).toBe("barrido");
    expect(GanchoOpcionSchema.safeParse(r.opcion).success).toBe(true);
  });
  it("con salida de destello, el final deja lugar a la mitad del destello", () => {
    const e = con((x) => (x.graficos.salida.tipo = "destello"));
    const r = build({ estilo: e, duracionS: 3.2 });
    expect(r.ok && r.opcion.fin).toBe(3.075);
    expect(r.ok && r.opcion.salida).toBe("destello");
  });
  it("rechaza índices que no suben o que no existen", () => {
    expect(build({ lineas: [{ i: 5, chica: false }, { i: 4, chica: false }, { i: 6, chica: false }] }).ok).toBe(false);
    expect(build({ lineas: [{ i: 5, chica: false }, { i: 6, chica: false }, { i: 99, chica: false }] }).ok).toBe(false);
  });
  it("cuenta las palabras: 2 y 6 no valen", () => {
    const dos = build({ lineas: [{ i: 5, chica: false }, { i: 7, chica: false }] });
    expect(dos).toEqual({ ok: false, motivo: "el gancho tiene 2 palabras; tiene que tener entre 3 y 5" });
    const seis = build({ lineas: [0, 1, 2, 3, 4, 5].map((i) => ({ i, chica: false })) });
    expect(seis).toEqual({ ok: false, motivo: "el gancho tiene 6 palabras; tiene que tener entre 3 y 5" });
  });
  it("tiene que empezar en los primeros 3 s", () => {
    const r = build({ lineas: [11, 12, 13, 14].map((i) => ({ i, chica: false })) });
    expect(r).toEqual({ ok: false, motivo: "el gancho tiene que empezar en los primeros 3 s" });
  });
  it("una palabra ancha (HABITACIONES) ya no tumba el gancho: baja el tamaño hasta caber", () => {
    const r = build({ lineas: [{ i: 5, chica: false }, { i: 6, chica: true }, { i: 7, chica: false }, { i: 8, chica: false }] });
    expect(r.ok).toBe(true);
    if (r.ok) expect(Math.max(...r.opcion.lineas.map((l) => l.px))).toBeLessThanOrEqual(104);
  });
});

describe("buildGancho: palabras seguidas, sin conectores en los bordes y dichas a tiempo", () => {
  const build = (lineas: number[], w = words, duracionS = 10) =>
    buildGancho({ words: w, lineas: lineas.map((i) => ({ i, chica: false })), estilo, duracionS });
  const sayW = (text: string, step = 0.3): Word[] => text.split(" ").map((t, i) => ({ i, texto: t, inicio: Math.round(i * step * 1000) / 1000, fin: Math.round((i + 1) * step * 1000) / 1000 }));

  it("las palabras tienen que ser seguidas", () => {
    expect(build([3, 5, 7])).toEqual({ ok: false, motivo: "las palabras del gancho tienen que ser seguidas, sin saltarse ninguna" });
  });
  it("quita los conectores del comienzo y del final si quedan 3 a 5 palabras", () => {
    const r = build([2, 3, 4, 5, 6]);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.opcion.lineas.map((l) => l.texto)).toEqual(["VENTA", "UNA", "CASA"]);
    expect(r.recorte).toBe("le quité «LA» y «DE» de las puntas");
  });
  it("«LA VENTA UNA CASA DE» (saltándose palabras) ya no es posible", () => {
    const w = sayW("la venta de una casa de tres");
    const r = build([0, 1, 3, 4, 5], w);
    expect(r.ok).toBe(false);
    const r2 = build([0, 1, 2, 3, 4, 5], w);
    expect(r2.ok && r2.opcion.lineas.map((l) => l.texto).join(" ")).toBe("VENTA DE UNA CASA");
  });
  it("si al quitar los conectores quedan menos de 3 palabras, la opción no sirve", () => {
    expect(build([1, 2, 3])).toEqual({ ok: false, motivo: "empieza o termina con «A», «LA»: sin esas palabras quedan menos de 3" });
  });
  it("la última palabra tiene que decirse (y aparecer entera) antes de que el gancho se vaya", () => {
    const w = sayW("casa con jardín grande", 0.3).map((x, k) => (k === 3 ? { ...x, inicio: 6.97, fin: 7.3 } : x));
    expect(build([0, 1, 2, 3], w)).toEqual({ ok: false, motivo: "la palabra «GRANDE» se dice cuando el gancho ya se fue" });
  });
});

describe("validateGanchoOpcion", () => {
  const base = (): GanchoOpcion => {
    const r = buildGancho({ words, lineas: [{ i: 3, chica: false }, { i: 4, chica: true }, { i: 5, chica: false }, { i: 6, chica: true }, { i: 7, chica: false }], estilo, duracionS: 10 });
    if (!r.ok) throw new Error(r.motivo);
    return r.opcion;
  };
  const check = (op: GanchoOpcion, e: EstiloVideo = estilo, dur = 10) => validateGanchoOpcion(op, words, dur, e);
  const edit = (f: (op: GanchoOpcion) => void) => {
    const op = structuredClone(base());
    f(op);
    return op;
  };

  it("una opción armada por el código es válida", () => {
    expect(check(base()).errores).toEqual([]);
  });
  it("foco 1: una palabra que no dijiste se rechaza nombrándola", () => {
    const r = check(edit((op) => (op.lineas[4]!.texto = "CUATRO")));
    expect(r.errores).toHaveLength(1);
    expect(r.errores[0]).toContain("«CUATRO»");
    expect(r.errores[0]).toContain("«tres»");
  });
  it("el numeral de un número dicho vale, y las mayúsculas no importan", () => {
    expect(check(edit((op) => (op.lineas[4]!.texto = "TRES"))).errores).toEqual([]);
    expect(check(edit((op) => (op.lineas[2]!.texto = "casa"))).errores).toEqual([]);
  });
  it("un índice que no existe es un error", () => {
    const r = check(edit((op) => (op.lineas[4]!.i = 99)));
    expect(r.errores.join(" ")).toContain("99");
  });
  it("índices que no suben, pocas o muchas palabras y un comienzo tardío son errores", () => {
    expect(check(edit((op) => (op.lineas[0]!.i = 6))).errores.join(" ")).toMatch(/orden/);
    expect(check(edit((op) => op.lineas.splice(3, 2))).errores.join(" ")).toBe("");
    expect(check(edit((op) => (op.lineas = op.lineas.slice(0, 2)))).errores.join(" ")).toMatch(/entre 3 y 5/);
    const tarde = edit((op) => (op.lineas = [11, 12, 13].map((i, k) => ({ i, texto: words[i]!.texto.toUpperCase(), chica: false, px: 168 }) )));
    expect(check(tarde).errores.join(" ")).toMatch(/primeros 3 s/);
  });
  it("palabras salteadas, un conector en una punta o una palabra dicha cuando el gancho ya se fue son errores", () => {
    expect(check(edit((op) => op.lineas.splice(1, 1))).errores.join(" ")).toMatch(/seguidas/);
    expect(check(edit((op) => op.lineas.pop())).errores.join(" ")).toMatch(/«DE».*conector|conector.*«DE»/);
    expect(check(edit((op) => (op.fin = 2.05))).errores.join(" ")).toMatch(/«3» se dice cuando el gancho ya se fue/);
  });
  it("tiempos fuera del video o al revés son errores", () => {
    expect(check(edit((op) => (op.fin = 11))).errores.join(" ")).toMatch(/después del final/);
    expect(check(edit((op) => (op.inicio = -1))).errores.join(" ")).toMatch(/antes de que empiece el video/);
    expect(check(edit((op) => (op.fin = op.inicio))).errores.join(" ")).toMatch(/no dura nada|termina antes/);
  });
  it("tamaños fuera de lo permitido son errores", () => {
    expect(check(edit((op) => op.lineas.forEach((l) => !l.chica && (l.px = 250)))).errores.length).toBeGreaterThan(0);
    expect(check(edit((op) => op.lineas.forEach((l) => l.chica && (l.px = 200)))).errores.join(" ")).toMatch(/chica/);
  });
  it("foco 5: si la zona del estilo se achicó después, la pila ya no cabe", () => {
    const e = con((x) => (x.graficos.gancho.zona.abajoPx = 400));
    expect(check(base(), e).errores.join(" ")).toMatch(/no cabe en la zona \(192–400 px\)/);
  });
  it("un armado largo o una duración fuera de lo habitual son avisos, no errores", () => {
    const op = edit((o) => {
      o.inicio = 0.07;
      o.fin = 3.47;
    });
    const r = check(op);
    expect(r.errores).toEqual([]);
    expect(r.avisos.join(" ")).toContain("armado del gancho dura 2,1 s");
    expect(r.avisos.join(" ")).toContain("dura 3,4 s, más de lo habitual (1,5–3 s)");
  });
  it("el esquema de la pieza pide capa «delante»", () => {
    const pieza = { id: "g1", tipo: "gancho-apilado", capa: "delante", opciones: [base()] };
    expect(GanchoPiezaSchema.safeParse(pieza).success).toBe(true);
    expect(GanchoPiezaSchema.safeParse({ ...pieza, capa: "detras" }).success).toBe(false);
  });
});

describe("ganchoHtml: acento opcional de una línea", () => {
  const ws: Word[] = [
    { i: 0, texto: "tengo", inicio: 0.2, fin: 0.5 },
    { i: 1, texto: "una", inicio: 0.5, fin: 0.7 },
    { i: 2, texto: "casa", inicio: 0.7, fin: 1.1 },
  ];
  const pieza = (acento?: boolean) => ({
    id: "g1",
    tipo: "gancho-apilado" as const,
    capa: "delante" as const,
    opciones: [
      {
        lineas: [
          { i: 0, texto: "TENGO", chica: false, px: 150 },
          { i: 1, texto: "una", chica: true, px: 80 },
          { i: 2, texto: "CASA", chica: false, px: 150, ...(acento === undefined ? {} : { acento }) },
        ],
        inicio: 0.17,
        fin: 2.5,
        salida: "barrido" as const,
      },
    ],
  });
  /** The HTML before lines could carry an accent: a plan without it must keep producing exactly this. */
  const ANTES = {"css":[".g-gancho{position:absolute;top:0;left:0;width:1080px;height:1920px;z-index:20}",".g-pila{position:absolute;top:192px;height:480px;left:140px;right:140px;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center}",".gl{font-family:\"Montserrat\",sans-serif;font-weight:900;font-style:normal;color:#FFFFFF;letter-spacing:-0.01em;line-height:0.95;white-space:nowrap;text-shadow:0px 4px 24px rgba(0,0,0,0.35);}",".gl.c{font-family:\"EB Garamond\",serif;font-weight:500;font-style:italic}","@keyframes g-pop{from{opacity:0;transform:scale(0.8)}to{opacity:1;transform:scale(1)}}","@keyframes g-wipe{from{clip-path:inset(0 0 0 0)}to{clip-path:inset(0 0 0 100%)}}"],"clips":"<div class=\"clip g-gancho\" id=\"g-g1\" data-start=\"0.170\" data-duration=\"2.330\" style=\"animation:g-wipe 0.250s linear 2.080s both\"><div class=\"g-pila\"><div class=\"gl\" style=\"font-size:150px;animation:g-pop 0.200s cubic-bezier(0.2,0.8,0.2,1) 0.000s both\">TENGO</div><div class=\"gl c\" style=\"font-size:80px;animation:g-pop 0.200s cubic-bezier(0.2,0.8,0.2,1) 0.300s both\">una</div><div class=\"gl\" style=\"font-size:150px;animation:g-pop 0.200s cubic-bezier(0.2,0.8,0.2,1) 0.500s both\">CASA</div></div></div>","fuentes":[{"familia":"Montserrat","archivo":"Montserrat[wght].ttf","peso":900,"cursiva":false},{"familia":"EB Garamond","archivo":"EBGaramond-Italic[wght].ttf","peso":500,"cursiva":true}]};
  it("sin acento el HTML es idéntico al de antes", () => {
    // The CSS rules evolve (contrast, air around the small lines); the lines themselves and the fonts stay as they were.
    const h = ganchoHtml(pieza(), 0, { estilo, acento: "principal", words: ws });
    expect(h.clips).toEqual(ANTES.clips);
    expect(h.fuentes).toEqual(ANTES.fuentes);
  });
  it("con banda propia, el HTML la usa en vez de la del estilo", () => {
    const h = ganchoHtml({ ...pieza(), zona: { arribaPx: 900, abajoPx: 1150 } }, 0, { estilo, acento: "principal", words: ws });
    expect(h.css.join("")).toContain(".g-pila{position:absolute;top:900px;height:250px;");
    expect(GanchoPiezaSchema.parse({ ...pieza(), zona: { arribaPx: 900, abajoPx: 1150 } }).zona).toEqual({ arribaPx: 900, abajoPx: 1150 });
  });
  it("una línea con acento va en el color de acento", () => {
    const h = ganchoHtml(pieza(true), 0, { estilo, acento: "principal", words: ws });
    expect(h.clips).toContain(`color:${estilo.graficos.acento.principal};animation:g-pop`);
    expect(h.clips.match(/color:#/g)).toHaveLength(1);
    expect(GanchoOpcionSchema.parse(pieza(true).opciones[0]).lineas[2]!.acento).toBe(true);
  });
});

describe("cajasGancho: las líneas apiladas nunca se pisan", () => {
  const op = (lineas: { texto: string; chica: boolean; px: number }[]): GanchoOpcion => ({
    lineas: lineas.map((l, i) => ({ i, ...l })),
    inicio: 0,
    fin: 2,
    salida: "barrido",
  });
  const sinPisarse = (cajas: { arriba: number; abajo: number }[]) => cajas.every((c, k) => k === 0 || c.arriba >= (cajas[k - 1] as { abajo: number }).abajo - 0.001);

  it("el caso de La Pradera (PRESENTAMOS / esta / ESPECTACULAR / CABAÑA a 104 px) no se pisa y queda dentro de la zona", () => {
    const cajas = cajasGancho(op([{ texto: "PRESENTAMOS", chica: false, px: 104 }, { texto: "ESTA", chica: true, px: 57 }, { texto: "ESPECTACULAR", chica: false, px: 104 }, { texto: "CABAÑA", chica: false, px: 104 }]), estilo);
    expect(cajas).toHaveLength(4);
    expect(sinPisarse(cajas)).toBe(true);
    const z = estilo.graficos.gancho.zona;
    expect(cajas[0]!.arriba).toBeGreaterThanOrEqual(z.arribaPx);
    expect(cajas[3]!.abajo).toBeLessThanOrEqual(z.abajoPx);
  });
  it("lo que arma buildGancho con una palabra ancha que achica todo tampoco se pisa", () => {
    const w: Word[] = ["presentamos", "esta", "espectacular", "cabaña"].map((texto, i) => ({ i, texto, inicio: i * 0.3, fin: i * 0.3 + 0.3 }));
    const r = buildGancho({ words: w, lineas: [0, 1, 2, 3].map((i) => ({ i, chica: i === 1 })), estilo, duracionS: 8 });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(sinPisarse(cajasGancho(r.opcion, estilo))).toBe(true);
  });
  it("una línea chica deja un hueco visible a cada lado de la fuerte (la cursiva fina no se besa con las mayúsculas)", () => {
    const cajas = cajasGancho(op([{ texto: "CASA", chica: false, px: 100 }, { texto: "DE", chica: true, px: 55 }, { texto: "TRES", chica: false, px: 100 }]), estilo);
    const g = estilo.graficos.gancho;
    expect(cajas[1]!.abajo - cajas[1]!.arriba).toBeGreaterThan(55 * g.interlineaEm);
    expect(sinPisarse(cajas)).toBe(true);
  });
});
