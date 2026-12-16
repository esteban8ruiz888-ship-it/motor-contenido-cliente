import { describe, expect, it } from "vitest";
import { buildPalabrasClave, fitPalabrasClave, palabrasClaveHtml, PalabrasClavePiezaSchema, validatePalabrasClave } from "../../src/edit/piezas/palabras-clave.ts";
import type { PalabrasClavePieza } from "../../src/edit/piezas/palabras-clave.ts";
import { renderGraficosHtml, sinRepetir } from "../../src/edit/piezas/graficos.ts";
import { PIEZAS, PiezaSchema, PIEZAS_PENDIENTES } from "../../src/edit/piezas/registro.ts";
import type { Word } from "../../src/edit/schemas.ts";
import { buildSubtitlePlan } from "../../src/edit/subtitle-plan.ts";
import { DEFAULT_ESTILO } from "../../src/edit/style.ts";

const estilo = DEFAULT_ESTILO;
const T: [string, number, number][] = [
  ["Una", 0, 0.3], ["cabaña", 0.3, 0.8], ["espectacular", 0.9, 1.6], ["en", 1.7, 1.8], ["la", 1.8, 1.9], ["Pradera,", 1.9, 2.5], ["con", 3.0, 3.2], ["cocina", 3.3, 3.9], ["abierta", 4.0, 4.6],
];
const words: Word[] = T.map(([texto, inicio, fin], i) => ({ i, texto, inicio, fin }));
const L = (i: number, chica = false) => ({ i, chica });

describe("fitPalabrasClave", () => {
  it("una palabra de 14 letras baja de tamaño hasta caber en el 88 % del ancho", () => {
    const r = fitPalabrasClave([{ texto: "extraordinarios", chica: false }], estilo);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const px = r.px[0] as number;
    expect(px).toBeLessThan(estilo.graficos.gancho.pesadaPx.max);
    expect(15 * px * estilo.graficos.gancho.anchoEm).toBeLessThanOrEqual(estilo.lienzo.ancho * 0.88);
  });
  it("una palabra corta usa el tamaño máximo del estilo; la línea chica es más chica", () => {
    const r = fitPalabrasClave([{ texto: "la", chica: true }, { texto: "casa", chica: false }], estilo);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.px[1]).toBe(estilo.graficos.gancho.pesadaPx.max);
    expect(r.px[0]).toBeLessThan(r.px[1] as number);
  });
  it("una palabra absurda de 80 letras no cabe", () => {
    expect(fitPalabrasClave([{ texto: "a".repeat(80), chica: false }], estilo).ok).toBe(false);
  });
});

describe("buildPalabrasClave", () => {
  const build = (lineas: { i: number; chica: boolean }[], o: Partial<Parameters<typeof buildPalabrasClave>[0]> = {}) =>
    buildPalabrasClave({ words, lineas, estilo, duracionS: 10, id: "clave-1", ...o });

  it("escribe en minúsculas, entra en su palabra y sale cuando empieza la siguiente", () => {
    const r = build([L(1), L(2)]);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(PalabrasClavePiezaSchema.safeParse(r.pieza).success).toBe(true);
    expect(r.pieza.lineas.map((l) => l.texto)).toEqual(["cabaña", "espectacular"]);
    expect(r.pieza.inicio).toBe(0.27);
    expect(r.pieza.fin).toBe(1.7);
  });
  it("una palabra ancha como espectacular queda dentro del 88 % del ancho y valida", () => {
    const r = build([L(2)]);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(12 * (r.pieza.lineas[0] as { px: number }).px * estilo.graficos.gancho.anchoEm).toBeLessThanOrEqual(estilo.lienzo.ancho * 0.88);
    expect(validatePalabrasClave(r.pieza, words, 10, estilo)).toEqual({ errores: [], avisos: [] });
  });
  it("las líneas chicas llevan el color del texto y la fuerte el del estilo", () => {
    const r = build([L(4, true), L(5)], { color: estilo.graficos.acento.lujo });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.pieza.lineas[0]!.color).toBe(estilo.graficos.texto);
    expect(r.pieza.lineas[1]!.color).toBe(estilo.graficos.acento.lujo);
    expect(r.pieza.lineas[1]!.texto).toBe("pradera");
  });
  it("la última palabra termina donde termina el video, sin pasarse", () => {
    const r = build([L(8)], { duracionS: 4.8 });
    expect(r.ok && r.pieza.fin).toBeLessThanOrEqual(4.8);
  });
  it("tope de tiempo: la pieza dura como mucho lo que dice `hastaS`", () => {
    const r = build([L(1)], { hastaS: 0.8 });
    expect(r.ok && r.pieza.fin).toBe(0.8);
  });
  it("rechaza palabras que no existen, que no son seguidas o más de dos líneas", () => {
    expect(build([L(99)]).ok).toBe(false);
    expect(build([L(1), L(3)]).ok).toBe(false);
    expect(build([L(1), L(2), L(3)]).ok).toBe(false);
  });
  it("no se arma si no le queda tiempo", () => {
    expect(build([L(8)], { duracionS: 4.0 }).ok).toBe(false);
  });
});

describe("validatePalabrasClave", () => {
  const ok = (): PalabrasClavePieza => {
    const r = buildPalabrasClave({ words, lineas: [L(1), L(2)], estilo, duracionS: 10, id: "k" });
    if (!r.ok) throw new Error(r.motivo);
    return r.pieza;
  };
  it("acepta lo que arma el código", () => {
    expect(validatePalabrasClave(ok(), words, 10, estilo)).toEqual({ errores: [], avisos: [] });
  });
  it("rechaza un texto que no dijiste", () => {
    const p = ok();
    p.lineas[0]!.texto = "mansión";
    expect(validatePalabrasClave(p, words, 10, estilo).errores.join(" ")).toContain("«mansión»");
  });
  it("rechaza un tamaño que no cabe a lo ancho", () => {
    const p = ok();
    p.lineas[1]!.px = 190;
    expect(validatePalabrasClave(p, words, 10, estilo).errores.join(" ")).toMatch(/demasiado ancha/);
  });
  it("rechaza tiempos fuera del video o al revés", () => {
    const p = ok();
    expect(validatePalabrasClave({ ...p, fin: 11 }, words, 10, estilo).errores.join(" ")).toMatch(/después del final/);
    expect(validatePalabrasClave({ ...p, fin: 0.1 }, words, 10, estilo).errores.join(" ")).toMatch(/antes de empezar|no dura/);
  });
});

describe("palabrasClaveHtml", () => {
  const pieza = (): PalabrasClavePieza => {
    const r = buildPalabrasClave({ words, lineas: [L(1), L(2)], estilo, duracionS: 10, id: "k1" });
    if (!r.ok) throw new Error(r.motivo);
    return r.pieza;
  };
  const html = palabrasClaveHtml(pieza(), { estilo, acento: "principal", words });
  it("un solo clip con data-start y data-duration; entrada escalonada de 0,08 s y salida de 0,12 s al final", () => {
    expect(html.clips).toMatch(/class="clip g-clave" id="g-k1" data-start="0.270" data-duration="1.430"/);
    expect(html.clips).toContain("k-in 0.340s cubic-bezier(0.16,1,0.3,1) 0.000s both");
    expect(html.clips).toContain("k-in 0.340s cubic-bezier(0.16,1,0.3,1) 0.080s both");
    expect(html.clips).toContain("k-out 0.120s ease-in 1.310s both");
  });
  it("sin transform en el contenedor .clip: la animación va en hijos", () => {
    const clipTag = html.clips.match(/<div class="clip[^>]*>/)![0];
    expect(clipTag).not.toContain("transform");
    expect(clipTag).not.toContain("animation");
    expect(html.css.join("\n")).toContain("@keyframes k-in");
    expect(html.css.join("\n")).toContain("@keyframes k-out");
  });
  it("es determinista y pide la fuente del estilo", () => {
    expect(palabrasClaveHtml(pieza(), { estilo, acento: "principal", words })).toEqual(html);
    expect(html.fuentes[0]!.familia).toBe(estilo.graficos.gancho.pesada.familia);
  });
});

describe("registro y subtítulos", () => {
  it("la pieza está en el registro y ya no figura como pendiente", () => {
    expect(Object.keys(PIEZAS)).toContain("palabras-clave");
    expect(PIEZAS_PENDIENTES).not.toContain("cierre-marca");
    const r = buildPalabrasClave({ words, lineas: [L(1)], estilo, duracionS: 10, id: "k" });
    expect(r.ok && PiezaSchema.safeParse(r.pieza).success).toBe(true);
  });
  it("el subtítulo con el mismo texto se oculta mientras la palabra clave está en pantalla", () => {
    const r = buildPalabrasClave({ words, lineas: [L(1), L(2)], estilo, duracionS: 10, id: "k" });
    if (!r.ok) throw new Error(r.motivo);
    const ops = PIEZAS["palabras-clave"];
    const concretas = [{ pieza: r.pieza, opcion: 0, ventana: ops.ventanas(r.pieza, estilo)[0]![0]!, cubre: ops.cubre(r.pieza, 0) }];
    const eventos = [
      { id: 1, inicio: 0.3, fin: 1.6, palabras: [1, 2], texto: "cabaña espectacular" },
      { id: 2, inicio: 3.0, fin: 4.6, palabras: [6, 7, 8], texto: "con cocina abierta" },
    ];
    const out = sinRepetir(eventos as never, concretas, words);
    expect(out.ocultas).toEqual([1]);
    expect(out.eventos.map((e) => e.id)).toEqual([2]);
  });
  describe("sinRepetir: lo que queda de un subtítulo no termina en palabra funcional ni queda solo", () => {
    const W = (rows: [string, number, number][]): Word[] => rows.map(([texto, inicio, fin], i) => ({ i, texto, inicio, fin }));
    const cubre = (cubiertas: number[], inicio: number, fin: number) => [{ pieza: {}, opcion: 0, ventana: { inicio, fin }, cubre: cubiertas }] as never;
    it("«de naturaleza con»: al ocultar «naturaleza» queda «de con» solo de conectores y se oculta entero", () => {
      const w = W([["de", 0, 0.2], ["naturaleza", 0.3, 0.9], ["con", 1.0, 1.2]]);
      const ev = [{ id: 7, inicio: 0, fin: 1.3, palabras: [0, 1, 2], texto: "de naturaleza con" }];
      const out = sinRepetir(ev as never, cubre([1], 0.2, 1.0), w);
      expect(out.ocultas).toEqual([7]);
      expect(out.eventos).toEqual([]);
    });
    it("«tecnología y privacidad»: al ocultar «privacidad» queda «tecnología» sin la «y» colgada", () => {
      const w = W([["tecnología", 0, 0.5], ["y", 0.5, 0.6], ["privacidad", 0.7, 1.2]]);
      const ev = [{ id: 3, inicio: 0, fin: 1.3, palabras: [0, 1, 2], texto: "tecnología y privacidad" }];
      const out = sinRepetir(ev as never, cubre([2], 0.6, 1.3), w);
      expect(out.eventos.map((e) => e.texto)).toEqual(["tecnología"]);
      expect(out.eventos[0]!.palabras).toEqual([0]);
    });
    it("una funcional sola que queda («con») se oculta; los subtítulos intactos no se tocan", () => {
      const w = W([["con", 0, 0.2], ["presentamos", 0.3, 0.9], ["casa", 1.5, 1.9]]);
      const ev = [
        { id: 1, inicio: 0, fin: 1.0, palabras: [0, 1], texto: "con presentamos" },
        { id: 2, inicio: 1.5, fin: 2.0, palabras: [2], texto: "casa" },
      ];
      const out = sinRepetir(ev as never, cubre([1], 0.2, 1.0), w);
      expect(out.ocultas).toEqual([1]);
      expect(out.eventos.map((e) => e.texto)).toEqual(["casa"]);
    });
  });
  it("la composición dibuja la palabra clave", () => {
    const r = buildPalabrasClave({ words, lineas: [L(1), L(2)], estilo, duracionS: 10, id: "k" });
    if (!r.ok) throw new Error(r.motivo);
    const ops = PIEZAS["palabras-clave"];
    const concretas = [{ pieza: r.pieza, opcion: 0, ventana: ops.ventanas(r.pieza, estilo)[0]![0]!, cubre: ops.cubre(r.pieza, 0) }];
    const { plan } = buildSubtitlePlan({ words, duracionS: 10, estilo, estiloHuella: "e", palabrasHuella: "p" });
    const out = renderGraficosHtml({ plan, estilo, concretas, acento: "principal", videoSrc: "cortado.mp4", duracionS: 10, words });
    expect(out.html).toContain('id="g-k"');
  });
});

describe("palabras clave con frases (una línea puede juntar hasta dos palabras)", () => {
  const F: [string, number, number][] = [["el", 0, 0.1], ["club", 0.2, 0.5], ["de", 0.5, 0.6], ["golf,", 0.6, 1.0], ["abierta", 1.5, 1.9]];
  const fw: Word[] = F.map(([texto, inicio, fin], i) => ({ i, texto, inicio, fin }));
  const build = (lineas: { i: number; chica: boolean; n?: number }[]) => buildPalabrasClave({ words: fw, lineas, estilo, duracionS: 5, id: "clave-1" });

  it("«club de golf»: «club de» chico arriba y «golf» grande abajo", () => {
    const r = build([{ i: 1, n: 2, chica: true }, { i: 3, chica: false }]);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(PalabrasClavePiezaSchema.safeParse(r.pieza).success).toBe(true);
    expect(r.pieza.lineas.map((l) => l.texto)).toEqual(["club de", "golf"]);
    expect(r.pieza.lineas[0]).toMatchObject({ i: 1, n: 2, chica: true });
    expect(r.pieza.lineas[1]!.px).toBeGreaterThan(r.pieza.lineas[0]!.px);
    expect(r.pieza.inicio).toBe(0.17);
    expect(validatePalabrasClave(r.pieza, fw, 5, estilo).errores).toEqual([]);
  });
  it("una línea de dos palabras con un hueco o fuera de orden no sirve", () => {
    expect(build([{ i: 1, n: 2, chica: true }, { i: 4, chica: false }]).ok).toBe(false);
    expect(build([{ i: 3, n: 3, chica: false }]).ok).toBe(false);
  });
  it("tres palabras en total es el máximo", () => {
    expect(build([{ i: 0, n: 2, chica: true }, { i: 2, n: 2, chica: false }]).ok).toBe(false);
  });
  it("el validador comprueba el texto de una línea de varias palabras contra lo que dijiste", () => {
    const r = build([{ i: 1, n: 2, chica: true }, { i: 3, chica: false }]);
    if (!r.ok) throw new Error("no armó");
    const mala = { ...r.pieza, lineas: r.pieza.lineas.map((l, k) => (k === 0 ? { ...l, texto: "club del" } : l)) };
    expect(validatePalabrasClave(mala, fw, 5, estilo).errores.join(" ")).toMatch(/no está en lo que dijiste/);
  });
  it("sin «n» todo sigue igual (una palabra por línea)", () => {
    const r = build([{ i: 1, chica: false }]);
    if (!r.ok) throw new Error("no armó");
    expect(r.pieza.lineas[0]).not.toHaveProperty("n");
  });
});
