import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { aplicarSubtitulo, BIBLIOTECA_SUBTITULOS, FILTROS_SUBTITULOS, subtituloActual, subtituloPreset } from "../../src/edit/biblioteca-subtitulos.ts";
import { cargarEstiloBase, ESTILOS_BASE, huellasDe } from "../../src/edit/estilos.ts";
import { dosLineas, palabrasDeEvento, renderSubtitulosHtml, subtitulosFragmento } from "../../src/edit/piezas/subtitulos-palabra.ts";
import { DEFAULT_ESTILO, huellaOf, parseEstilo } from "../../src/edit/style.ts";
import type { EstiloVideo } from "../../src/edit/style.ts";
import { buildSubtitlePlan } from "../../src/edit/subtitle-plan.ts";

const FRASE = "cocina integral con isla y una vista que enamora";
const words = FRASE.split(" ").map((texto, i) => ({ i, texto, inicio: 0.2 + i * 0.4, fin: 0.2 + i * 0.4 + 0.32 }));
const DUR = 5;

const con = (id: string, base: EstiloVideo = DEFAULT_ESTILO): EstiloVideo => parseEstilo(aplicarSubtitulo(base, subtituloPreset(id)!), id);
const dibujar = (estilo: EstiloVideo) => {
  const { plan } = buildSubtitlePlan({ words, duracionS: DUR, estilo, estiloHuella: "e", palabrasHuella: "p" });
  const f = subtitulosFragmento({ plan, estilo, videoSrc: "../cortado.mp4", fontFileName: estilo.subtitulos.tipografia.archivo, duracionS: DUR, words });
  return { plan, css: f.css.join("\n"), clips: f.clips };
};

describe("estilo: palabra activa y doble línea", () => {
  it("vienen apagadas y un estilo de antes conserva su huella", () => {
    expect(DEFAULT_ESTILO.subtitulos.palabraActiva).toBeNull();
    expect(DEFAULT_ESTILO.subtitulos.dobleLinea).toBeNull();
    const { contorno: _c, frase: _f, palabraActiva: _p, dobleLinea: _d, ...resto } = DEFAULT_ESTILO.subtitulos;
    const antes = createHash("sha256").update(JSON.stringify({ lienzo: DEFAULT_ESTILO.lienzo, subtitulos: resto })).digest("hex");
    expect(huellaOf(DEFAULT_ESTILO)).toBe(antes);
  });
  it("encenderlas cambia la huella de los subtítulos", () => {
    const a = structuredClone(DEFAULT_ESTILO);
    a.subtitulos.palabraActiva = { modo: "color", color: "#FFE44D", texto: null };
    const b = structuredClone(DEFAULT_ESTILO);
    b.subtitulos.dobleLinea = { color: "#F2F56A", escala: 1.5 };
    expect(huellaOf(a)).not.toBe(huellaOf(DEFAULT_ESTILO));
    expect(huellaOf(b)).not.toBe(huellaOf(DEFAULT_ESTILO));
  });
  it("rechaza un modo que no existe y una escala fuera de rango", () => {
    const malo = (patch: object) => () => parseEstilo({ ...DEFAULT_ESTILO, subtitulos: { ...DEFAULT_ESTILO.subtitulos, ...patch } });
    expect(malo({ palabraActiva: { modo: "arcoiris", color: "#FFFFFF" } })).toThrow(/palabraActiva/);
    expect(malo({ dobleLinea: { color: "#FFFFFF", escala: 3 } })).toThrow(/dobleLinea/);
  });
});

describe("dibujo de la palabra activa", () => {
  it("color: cada palabra va en su trozo y se pinta solo mientras se dice", () => {
    const { css, clips, plan } = dibujar(con("resaltado-amarillo"));
    expect(plan.eventos[0]!.texto).toBe("cocina integral");
    expect(css).toContain("@keyframes pa{from,to{color:#FFE44D}}");
    expect(css).toMatch(/\.t \.w\{[^}]*animation-fill-mode:none/);
    expect(clips).toContain('<span class="w" style="animation-delay:0.000s;animation-duration:0.430s">cocina</span> <span class="w" style="animation-delay:0.430s;animation-duration:');
  });
  it("relleno (karaoke): las palabras empiezan apagadas y se quedan llenas", () => {
    const { css, clips } = dibujar(con("karaoke"));
    expect(css).toMatch(/\.t \.w\{opacity:0\.4;animation:pa 0\.080s linear both\}/);
    expect(css).toContain("to{opacity:1;color:#8DF0A0}");
    expect(clips).toMatch(/<span class="w" style="animation-delay:0\.430s">INTEGRAL<\/span>/);
  });
  it("pastilla: un fondo de color detrás de la palabra que se dice, con su tinta", () => {
    const { css } = dibujar(con("pastilla-color"));
    expect(css).toMatch(/@keyframes pa\{from,to\{background:#F2A99C;color:#141312;/);
    expect(css).toMatch(/\.t \.w\{display:inline-block;[^}]*border-radius/);
  });
  it("sin las palabras, o con un texto corregido a mano, el subtítulo sale liso", () => {
    const estilo = con("resaltado-amarillo");
    const { plan } = buildSubtitlePlan({ words, duracionS: DUR, estilo, estiloHuella: "e", palabrasHuella: "p" });
    const sin = renderSubtitulosHtml({ plan, estilo, videoSrc: "v.mp4", fontFileName: "Poppins-SemiBold.ttf", duracionS: DUR }).html;
    expect(sin).not.toContain('class="w"');
    expect(palabrasDeEvento({ texto: "cocina muy integral", palabras: [0, 1], inicio: 0, fin: 1 }, words)).toBeNull();
    expect(palabrasDeEvento({ texto: "cocina integral", palabras: [0, 99], inicio: 0, fin: 1 }, words)).toBeNull();
  });
  it("los tiempos de las palabras nunca salen del subtítulo ni retroceden", () => {
    const ws = palabrasDeEvento({ texto: "a b c", palabras: [0, 1, 2], inicio: 1, fin: 1.5 }, [
      { i: 0, texto: "a", inicio: 1.1, fin: 1.2 },
      { i: 1, texto: "b", inicio: 0.5, fin: 0.6 },
      { i: 2, texto: "c", inicio: 9, fin: 9.5 },
    ])!;
    expect(ws.map((w) => [w.ini, w.fin])).toEqual([[0, 0], [0, 0.5], [0.5, 0.5]]);
  });
  it("el texto se escapa también palabra por palabra", () => {
    const estilo = con("resaltado-amarillo");
    const plan = { version: 1 as const, estiloHuella: "e", palabrasHuella: "p", duracionS: 2, omitidas: [], eventos: [{ id: 0, texto: "<b> y", palabras: [0, 1], inicio: 0, fin: 1, fontPx: 50 }] };
    const { html } = renderSubtitulosHtml({ plan, estilo, videoSrc: "v.mp4", fontFileName: "x.ttf", duracionS: 2, words: [{ i: 0, texto: "<b>", inicio: 0, fin: 0.4 }, { i: 1, texto: "y", inicio: 0.5, fin: 0.9 }] });
    expect(html).toContain("&lt;b&gt;</span>");
    expect(html).not.toContain("<b>");
  });
});

describe("dibujo de la doble línea", () => {
  const estilo = con("doble-linea-clave");
  it("parte la frase en dos líneas parejas y la de abajo es más grande y de color", () => {
    const d = dosLineas("cocina integral con isla", 46, estilo)!;
    expect([d.l1, d.l2]).toEqual(["cocina integral", "con isla"]);
    expect(d.px2).toBe(Math.round(46 * 1.6));
    const { css, clips } = dibujar(estilo);
    expect(css).toContain(".t.dl .l2{color:#F2F56A}");
    expect(clips).toMatch(/<span class="t dl" style="font-size:46px"><span class="l1">cocina integral<\/span><span class="l2" style="font-size:74px">con isla<\/span><\/span>/);
  });
  it("las dos líneas caben en el alto de la banda y en el ancho seguro", () => {
    const d = dosLineas("electrodomésticos empotrados", 46, estilo)!;
    const { zona, zonasSeguras: z } = estilo.subtitulos;
    expect((d.px1 + d.px2) * 1.05).toBeLessThanOrEqual(zona.abajoPx - zona.arribaPx);
    expect([...d.l2].length * 0.7 * d.px2).toBeLessThanOrEqual(1080 - z.izquierdaPx - z.derechaPx);
    const apretado = structuredClone(estilo);
    apretado.subtitulos.zona = { arribaPx: 1200, abajoPx: 1280 };
    const a = dosLineas("cocina integral con isla", 46, apretado)!;
    expect((a.px1 + a.px2) * 1.05).toBeLessThanOrEqual(80);
  });
  it("una sola palabra, o un estilo sin doble línea, se dibuja como siempre", () => {
    expect(dosLineas("cocina", 46, estilo)).toBeNull();
    expect(dosLineas("cocina integral", 46, DEFAULT_ESTILO)).toBeNull();
  });
});

describe("biblioteca de subtítulos", () => {
  it("trae doce estilos con nombre, uso y al menos un filtro que existe", () => {
    expect(BIBLIOTECA_SUBTITULOS).toHaveLength(12);
    expect(new Set(BIBLIOTECA_SUBTITULOS.map((p) => p.id)).size).toBe(12);
    expect(new Set(BIBLIOTECA_SUBTITULOS.map((p) => p.nombre)).size).toBe(12);
    const filtros = FILTROS_SUBTITULOS.map((f) => f.id) as readonly string[];
    for (const p of BIBLIOTECA_SUBTITULOS) {
      expect(p.id).toMatch(/^[a-z][a-z-]+$/);
      expect(p.uso.length).toBeGreaterThan(10);
      expect(p.filtros.length).toBeGreaterThan(0);
      for (const f of p.filtros) expect(filtros).toContain(f);
    }
    for (const f of filtros) expect(BIBLIOTECA_SUBTITULOS.some((p) => (p.filtros as readonly string[]).includes(f)), f).toBe(true);
  });
  it("cada uno es un estilo válido sobre el estilo de siempre y sobre cada estilo completo", async () => {
    const bases = [DEFAULT_ESTILO, ...(await Promise.all(ESTILOS_BASE.map((b) => cargarEstiloBase(b.id))))];
    for (const base of bases) for (const p of BIBLIOTECA_SUBTITULOS) expect(() => con(p.id, base), p.id).not.toThrow();
  });
  it("cada letra es un archivo que ya viene con la herramienta", () => {
    for (const p of BIBLIOTECA_SUBTITULOS) {
      const a = p.subtitulos.tipografia.archivo;
      expect(existsSync(join("brand/recursos/fuentes", a)) || existsSync(join("assets/fonts", a)), a).toBe(true);
    }
  });
  it("no hay dos que se dibujen igual", () => {
    const dibujos = BIBLIOTECA_SUBTITULOS.map((p) => {
      const d = dibujar(con(p.id));
      return `${d.css}\n${d.clips}`;
    });
    expect(new Set(dibujos).size).toBe(12);
    expect(new Set(BIBLIOTECA_SUBTITULOS.map((p) => huellaOf(con(p.id)))).size).toBe(12);
  });
  it("solo toca los subtítulos: el resto del estilo y el color de las cifras quedan igual", () => {
    const base = structuredClone(DEFAULT_ESTILO);
    base.subtitulos.acento = { color: "#D4AF6A", cifras: true };
    const e = con("caja-negra", base);
    expect(e.graficos).toEqual(base.graficos);
    expect(e.sonido).toEqual(base.sonido);
    expect(e.subtitulos.acento).toEqual(base.subtitulos.acento);
    expect(e.subtitulos.zonasSeguras).toEqual(base.subtitulos.zonasSeguras);
    expect(e.subtitulos.caja?.color).toBe("#000000");
    expect(base.subtitulos.caja).toBeNull();
  });
  it("reconoce cuál tiene puesto un estilo", async () => {
    for (const p of BIBLIOTECA_SUBTITULOS) expect(subtituloActual(con(p.id))).toBe(p.id);
    expect(subtituloActual(DEFAULT_ESTILO)).toBeNull();
    expect(subtituloActual(await cargarEstiloBase("inmobiliaria-claro"))).toBe("inmobiliaria-pradera");
  });
  it("«Grande al centro» va de a una o dos palabras, enormes y en el centro", () => {
    const e = con("grande-centro");
    const { plan } = dibujar(e);
    expect(Math.max(...plan.eventos.map((x) => x.palabras.length))).toBeLessThanOrEqual(2);
    expect(e.subtitulos.tipografia.tamanoPx).toBeGreaterThanOrEqual(100);
    const centro = (e.subtitulos.zona.arribaPx + e.subtitulos.zona.abajoPx) / 2;
    expect(Math.abs(centro - 960)).toBeLessThan(60);
  });
  it("«Caja negra» lleva caja y «Mayúsculas impacto» contorno y mayúsculas", () => {
    expect(dibujar(con("caja-negra")).css).toContain("background:rgba(0,0,0,0.82)");
    const m = dibujar(con("mayusculas-impacto"));
    expect(m.css).toContain("-webkit-text-stroke:6px #000000");
    expect(m.clips).toContain("COCINA INTEGRAL");
  });
});

describe("estilos completos", () => {
  it("son cuatro: el de La Pradera y tres más, cada uno válido y con sus letras en el proyecto", async () => {
    expect(ESTILOS_BASE.map((b) => b.id)).toEqual(["inmobiliaria-claro", "lujo-dorado", "fresco-rapido", "minimal-blanco-negro"]);
    for (const b of ESTILOS_BASE) {
      const e = parseEstilo(JSON.parse(readFileSync(b.ruta, "utf8")), b.ruta);
      expect(b.nombre.length).toBeGreaterThan(5);
      expect(b.desc.length).toBeGreaterThan(20);
      const g = e.graficos;
      for (const a of [e.subtitulos.tipografia.archivo, g.gancho.pesada.archivo, g.gancho.chica.archivo, g.cifra.pesada.archivo]) {
        expect(existsSync(join("brand/recursos/fuentes", a)) || existsSync(join("assets/fonts", a)), `${b.id}: ${a}`).toBe(true);
      }
    }
  });
  it("no hay dos iguales: cambian los subtítulos, los gráficos y el cambio entre tomas", async () => {
    const estilos = await Promise.all(ESTILOS_BASE.map((b) => cargarEstiloBase(b.id)));
    const h = estilos.map((e) => huellasDe(e));
    expect(new Set(h.map((x) => x.subtitulos)).size).toBe(4);
    expect(new Set(h.map((x) => x.graficos)).size).toBe(4);
    expect(new Set(estilos.map((e) => e.transiciones.tipo)).size).toBe(4);
    expect(new Set(estilos.map((e) => e.graficos.animacionTexto)).size).toBe(4);
  });
  it("cada uno usa unos subtítulos de la biblioteca", async () => {
    const ids = await Promise.all(ESTILOS_BASE.map(async (b) => subtituloActual(await cargarEstiloBase(b.id))));
    expect(ids).toEqual(["inmobiliaria-pradera", "editorial-serif", "resaltado-amarillo", "minimal-abajo"]);
  });
});
