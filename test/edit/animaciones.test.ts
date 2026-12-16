import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildGraphicsPlan, resolvePieces } from "../../src/edit/graphics-plan.ts";
import { ANIMACIONES_TEXTO, animarLinea, dividirLetras, tramosZoom, zoomBase } from "../../src/edit/piezas/animaciones.ts";
import type { AnimacionTexto } from "../../src/edit/piezas/animaciones.ts";
import { renderGraficosHtml } from "../../src/edit/piezas/graficos.ts";
import { WordsFileSchema } from "../../src/edit/schemas.ts";
import { findFigures } from "../../src/edit/spoken-numbers.ts";
import { DEFAULT_ESTILO, parseEstilo } from "../../src/edit/style.ts";
import type { EstiloVideo } from "../../src/edit/style.ts";
import type { SubtitlePlan } from "../../src/edit/subtitle-plan.ts";

const base = { clase: "kl", estilo: "font-size:100px;color:#F2A99C;", texto: "Año ñandú así", delayS: 0.08, entradaS: 0.34, salidaS: 0.12, durS: 0.5, acento: "#F2A99C" };

const animaciones = (html: string) => [...html.matchAll(/(an-[\w-]+) (\d+\.\d{3})s [^ ;"]+ (\d+\.\d{3})s (?:both|backwards)/g)].map((m) => ({ nombre: m[1] as string, dur: Number(m[2]), delay: Number(m[3]) }));

describe("catálogo de animaciones de texto", () => {
  it("trae los seis presets", () => {
    expect([...ANIMACIONES_TEXTO]).toEqual(["suave-abajo", "golpe-rebote", "letra-por-letra", "barrido-texto", "maquina-escribir", "resaltado"]);
  });

  for (const preset of ANIMACIONES_TEXTO) {
    describe(preset, () => {
      const r = animarLinea(preset as AnimacionTexto, base);
      it("define cada @keyframes que usa, con llaves balanceadas", () => {
        const css = r.css.join("\n");
        for (const a of animaciones(r.html)) expect(css, a.nombre).toContain(`@keyframes ${a.nombre}{`);
        for (const k of r.css.filter((c) => c.startsWith("@keyframes"))) expect(k.split("{").length).toBe(k.split("}").length);
      });
      it("todo termina dentro de un elemento de 0,5 s (entrada y salida)", () => {
        const todas = animaciones(r.html);
        expect(todas.length).toBeGreaterThan(1);
        for (const a of todas) expect(a.delay + a.dur).toBeLessThanOrEqual(0.5 + 1e-6);
        expect(r.finS).toBeLessThanOrEqual(0.5 + 1e-6);
        expect(todas.some((a) => a.nombre.endsWith("-out"))).toBe(true);
      });
      it("es determinista y no anima `.clip`", () => {
        expect(animarLinea(preset as AnimacionTexto, base).html).toBe(r.html);
        expect(r.html).not.toContain("clip");
        expect(r.css.join("")).not.toContain(".clip");
      });
      it("el texto no pierde ni una letra", () => {
        const plano = r.html.replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ");
        expect(plano.replace(/\s+/g, "")).toContain("Añoñandúasí".replace(/\s+/g, ""));
      });
    });
  }

  it("ningún preset deja la entrada fuera del tramo aunque el retraso sea grande", () => {
    for (const p of ANIMACIONES_TEXTO) {
      const r = animarLinea(p, { ...base, delayS: 3, durS: 1 });
      for (const a of animaciones(r.html)) expect(a.delay + a.dur).toBeLessThanOrEqual(1 + 1e-6);
    }
  });

  it("dividirLetras conserva ñ, vocales con tilde (también descompuestas) y espacios", () => {
    expect(dividirLetras("ñandú así")).toEqual(["ñ", "a", "n", "d", "ú", " ", "a", "s", "í"]);
    expect(dividirLetras("ñá")).toEqual(["ñ", "á"]);
  });

  it("letra-por-letra envuelve cada letra y deja los espacios fuera de los span", () => {
    const r = animarLinea("letra-por-letra", { ...base, texto: "ñu así" });
    expect(r.html).toContain(">ñ</span>");
    expect(r.html).toContain(">í</span>");
    expect((r.html.match(/class="an-ch"/g) ?? []).length).toBe(5);
    expect(r.html).toContain("</span> <span");
  });

  for (const preset of ["letra-por-letra", "maquina-escribir"] as const) {
    it(`${preset} no parte una palabra entre líneas: las letras de cada palabra van en un contenedor nowrap`, () => {
      const r = animarLinea(preset, { ...base, texto: "casa lujo" });
      const palabras = [...r.html.matchAll(/<span style="white-space:nowrap">((?:<span class="an-ch"[^>]*>[^<]*<\/span>)+)<\/span>/g)];
      expect(palabras).toHaveLength(2);
      expect((palabras[0]![1]!.match(/class="an-ch"/g) ?? []).length).toBe(4);
      expect((palabras[1]![1]!.match(/class="an-ch"/g) ?? []).length).toBe(4);
      expect(r.html).toContain("</span> <span style=\"white-space:nowrap\">");
    });
  }

  it("máquina de escribir muestra un cursor que parpadea y desaparece", () => {
    const r = animarLinea("maquina-escribir", { ...base, durS: 1.5 });
    expect(r.html).toContain("an-cursor");
    const k = r.css.find((c) => c.startsWith("@keyframes an-cursor"));
    expect(k).toBeDefined();
    expect(k).toMatch(/100%\{opacity:0\}/);
  });

  it("resaltado pone una pastilla del color de acento detrás de cada palabra y cambia el texto si es del mismo color", () => {
    const r = animarLinea("resaltado", { ...base, color: "#F2A99C", texto: "una casa", durS: 2 });
    expect((r.html.match(/class="an-pastilla"/g) ?? []).length).toBe(2);
    expect(r.css.join("")).toContain("background:#F2A99C");
    expect(r.html).toContain("color:#111111");
  });

  it("los otros presets arman la línea con la clase y el estilo recibidos", () => {
    const r = animarLinea("golpe-rebote", base);
    expect(r.html.startsWith('<div class="kl" style="font-size:100px;color:#F2A99C;animation:an-golpe-in')).toBe(true);
  });

  it("escapa el texto", () => {
    expect(animarLinea("barrido-texto", { ...base, texto: "<b>&" }).html).toContain("&lt;b&gt;&amp;");
  });
});

describe("zoom suave", () => {
  it("sin apoyos, el video entero es un tramo hablado", () => {
    expect(tramosZoom(10, [])).toEqual([{ ini: 0, fin: 10 }]);
  });
  it("solo los tramos hablados de más de 3 s, nunca los de apoyo", () => {
    const t = tramosZoom(20, [
      { ini: 4, fin: 6 },
      { ini: 8, fin: 9 },
    ]);
    expect(t).toEqual([{ ini: 0, fin: 4 }, { ini: 9, fin: 20 }]);
    for (const x of t) for (const a of [{ ini: 4, fin: 6 }, { ini: 8, fin: 9 }]) expect(x.ini < a.fin && a.ini < x.fin).toBe(false);
  });
  it("un tramo de 3 s justos o menos no se acerca", () => {
    expect(tramosZoom(3, [])).toEqual([]);
    expect(tramosZoom(10, [{ ini: 3, fin: 8 }])).toEqual([]);
  });
  it("el envoltorio anima de 1,00 a 1,06 solo en esos tramos y deja el video como clip", () => {
    const z = zoomBase({ videoHtml: '<video id="base" class="clip"></video>', tramos: [{ ini: 0, fin: 4 }, { ini: 9, fin: 20 }], lienzo: { ancho: 1080, alto: 1920 } });
    expect(z.css.join("")).toContain("@keyframes an-zoom{from{transform:scale(1)}to{transform:scale(1.06)}}");
    expect(z.html).toContain('class="zoom-base"');
    expect(z.html).toContain("an-zoom 4.000s linear 0.000s");
    expect(z.html).toContain("an-zoom 11.000s linear 9.000s");
    expect(z.html).toContain('<video id="base" class="clip"></video>');
    expect(z.html).not.toMatch(/class="clip[^"]*"[^>]*animation/);
  });
  it("sin tramos devuelve el video tal cual", () => {
    const z = zoomBase({ videoHtml: "<video></video>", tramos: [], lienzo: { ancho: 1080, alto: 1920 } });
    expect(z.html).toBe("<video></video>");
    expect(z.css).toEqual([]);
  });
});

describe("estilo: animacionTexto y zoomSuave", () => {
  const con = (g: Record<string, unknown>) => parseEstilo({ ...structuredClone(DEFAULT_ESTILO), graficos: { ...structuredClone(DEFAULT_ESTILO.graficos), ...g } });
  it("por defecto: suave-abajo y sin zoom", () => {
    expect(DEFAULT_ESTILO.graficos.animacionTexto).toBe("suave-abajo");
    expect(DEFAULT_ESTILO.graficos.zoomSuave).toBe(false);
  });
  it("acepta cada preset", () => {
    for (const p of ANIMACIONES_TEXTO) expect(con({ animacionTexto: p }).graficos.animacionTexto).toBe(p);
  });
  it("rechaza un nombre desconocido con un mensaje claro en español", () => {
    expect(() => con({ animacionTexto: "rebota-mucho" })).toThrow(/animación de texto «rebota-mucho».*suave-abajo.*golpe-rebote/s);
  });
  it("zoomSuave tiene que ser verdadero o falso", () => {
    expect(con({ zoomSuave: true }).graficos.zoomSuave).toBe(true);
    expect(() => con({ zoomSuave: "sí" })).toThrow();
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// Wiring: the pieces and the composition.
// ---------------------------------------------------------------------------------------------------------------------

describe("animaciones en las piezas y zoom en la composición", () => {
  const words = WordsFileSchema.parse(JSON.parse(readFileSync("test/edit/fixtures/words-prueba-corte-5.json", "utf8"))).palabras;
  const DUR = 11.58;
  const estilo = (patch: (e: EstiloVideo) => void = () => {}): EstiloVideo => {
    const e = structuredClone(DEFAULT_ESTILO);
    e.subtitulos.tipografia.familia = "Poppins";
    e.subtitulos.tipografia.archivo = "Poppins-SemiBold.ttf";
    patch(e);
    return e;
  };
  const subs: SubtitlePlan = { version: 1, estiloHuella: "e", palabrasHuella: "p", duracionS: DUR, omitidas: [], eventos: [{ id: 0, texto: "la casa", palabras: [15, 16], inicio: 4.22, fin: 4.8, fontPx: 56 }] };
  const HOOK = [
    { i: 5, chica: false },
    { i: 6, chica: true },
    { i: 7, chica: false },
  ];
  const html = (e: EstiloVideo, apoyos?: { ini: number; fin: number }[]) => {
    const plan = buildGraphicsPlan({ words, duracionS: DUR, estilo: e, huellas: { palabras: "hp", subtitulos: "hs" }, acento: "principal", ganchos: [HOOK, HOOK], candidatos: findFigures(words) }).plan;
    const concretas = resolvePieces(plan, { gancho: 0 }, e);
    return renderGraficosHtml({ plan: subs, estilo: e, concretas, acento: "principal", videoSrc: "../cortado.mp4", duracionS: DUR, words, ...(apoyos ? { apoyos } : {}) }).html;
  };

  it("suave-abajo explícito da exactamente lo mismo que el estilo sin el campo", () => {
    expect(html(estilo((e) => (e.graficos.animacionTexto = "suave-abajo")))).toBe(html(estilo()));
    expect(html(estilo())).toContain("animation:g-pop");
    expect(html(estilo())).not.toContain("an-zoom");
    expect(html(estilo())).toContain('<video id="base" class="clip"');
  });
  it("otro preset cambia las líneas del gancho y de la cifra y deja los clips sin transform", () => {
    const h = html(estilo((e) => (e.graficos.animacionTexto = "golpe-rebote")));
    expect(h).toContain("an-golpe-in");
    expect(h).toContain("@keyframes an-golpe-in");
    expect(h).not.toMatch(/class="clip[^"]*"[^>]*transform/);
  });
  it("con zoomSuave los tramos hablados se acercan y los de apoyo no", () => {
    const h = html(estilo((e) => (e.graficos.zoomSuave = true)), [{ ini: 4, fin: 6 }]);
    expect(h).toContain('class="zoom-base"');
    expect(h).toContain("an-zoom 4.000s linear 0.000s");
    expect(h).toContain("an-zoom 5.580s linear 6.000s");
    expect(h).not.toMatch(/an-zoom [\d.]+s linear 4\.000s/);
  });
});
