import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { renderSubtitulosHtml, subtitulosFragmento } from "../../src/edit/piezas/subtitulos-palabra.ts";
import { DEFAULT_ESTILO, loadEstilo } from "../../src/edit/style.ts";
import type { EstiloVideo } from "../../src/edit/style.ts";
import type { SubtitlePlan } from "../../src/edit/subtitle-plan.ts";

const estilo = (patch: (e: EstiloVideo) => void = () => {}): EstiloVideo => {
  const e = structuredClone(DEFAULT_ESTILO);
  e.subtitulos.tipografia.familia = "Poppins";
  e.subtitulos.tipografia.archivo = "Poppins-SemiBold.ttf";
  patch(e);
  return e;
};
const plan = (eventos: SubtitlePlan["eventos"]): SubtitlePlan => ({ version: 1, estiloHuella: "e", palabrasHuella: "p", duracionS: 4, omitidas: [], eventos });
const three = plan([
  { id: 0, texto: "tengo", palabras: [0], inicio: 0.97, fin: 1.47, fontPx: 56 },
  { id: 1, texto: "una", palabras: [1], inicio: 1.47, fin: 1.97, fontPx: 56 },
  { id: 2, texto: "casa", palabras: [2], inicio: 1.97, fin: 2.57, fontPx: 56 },
]);
const render = (p = three, e = estilo()) => renderSubtitulosHtml({ plan: p, estilo: e, videoSrc: "../cortado.mp4", fontFileName: "Poppins-SemiBold.ttf", duracionS: 4 });
/** Body of every CSS rule whose selector is .sub or .t */
const rules = (html: string) => [...html.matchAll(/^(\.sub|\.t)\{([^}]*)\}/gm)].map((m) => m[2]).join("\n");

describe("renderSubtitulosHtml", () => {
  it("lienzo, video base y un clip por subtítulo", () => {
    const { html } = render();
    for (const s of ['data-width="1080"', 'data-height="1920"', 'data-fps="30"', 'data-duration="4.000"', 'data-composition-id="subs"']) expect(html).toContain(s);
    expect(html).toContain('src="../cortado.mp4"');
    expect(html).toContain('data-has-audio="true"');
    expect(html.match(/class="clip sub"/g)).toHaveLength(3);
    expect(html).toContain('data-start="0.970" data-duration="0.500"');
    expect(html.indexOf("<video")).toBeLessThan(html.indexOf('class="clip sub"'));
  });

  it("zona, letra, color y sombra salen del estilo", () => {
    const { html } = render();
    for (const s of ["top:1056px", "height:192px", "left:140px", "right:140px", "font-size:56px", "font-weight:600", 'font-family:"Poppins"', "text-shadow:0px 4px 24px rgba(0,0,0,0.35)", "color:#FFFFFF", 'url("assets/fonts/Poppins-SemiBold.ttf")']) {
      expect(html).toContain(s);
    }
  });

  it("sin caja, sin borde, sin sombra de caja y solo el color del estilo", () => {
    const { html } = render();
    expect(rules(html)).toContain("text-shadow");
    expect(rules(html)).not.toMatch(/background|border|box-shadow/);
    const textColors = [...rules(html).matchAll(/#[0-9A-Fa-f]{6}/g)].map((m) => m[0].toUpperCase());
    expect(new Set(textColors)).toEqual(new Set(["#FFFFFF"]));
  });

  it("nada escrito a mano: otro estilo cambia el resultado", () => {
    const e = estilo((x) => {
      x.subtitulos.zona = { arribaPx: 1000, abajoPx: 1200 };
      x.subtitulos.color = "#FFEE00";
      x.subtitulos.sombra = null;
      x.subtitulos.zonasSeguras.izquierdaPx = 100;
    });
    const p = plan([{ id: 0, texto: "hola", palabras: [0], inicio: 1, fin: 1.5, fontPx: 60 }]);
    const { html } = render(p, e);
    for (const s of ["top:1000px", "height:200px", "left:100px", "font-size:60px", "color:#FFEE00"]) expect(html).toContain(s);
    expect(html).not.toContain("text-shadow");
    expect(html).not.toContain("#FFFFFF");
  });

  it("foco 3: una palabra larguísima se parte dentro de la zona segura", () => {
    const p = plan([{ id: 0, texto: "a".repeat(40), palabras: [0], inicio: 1, fin: 1.5, fontPx: 36 }]);
    const { html } = render(p);
    expect(html).toContain("overflow-wrap:anywhere");
    expect(html).toContain("left:140px");
    expect(html).toContain("right:140px");
    expect(html).toContain("font-size:36px");
  });

  it("foco 4: el texto se escapa y no rompe la página", () => {
    const p = plan([{ id: 0, texto: "at&t <b>", palabras: [0], inicio: 1, fin: 1.5, fontPx: 56 }]);
    const { html } = render(p);
    expect(html).toContain("at&amp;t &lt;b&gt;");
    expect(html).not.toContain("<b>");
  });

  it("foco 2: el clip dura lo que dura el subtítulo, no la palabra", () => {
    const p = plan([{ id: 0, texto: "habitaciones", palabras: [0], inicio: 0.97, fin: 1.57, fontPx: 56 }]);
    expect(render(p).html).toContain('data-start="0.970" data-duration="0.600"');
  });

  it("sin animación: ni scripts ni GSAP", () => {
    const r = render();
    expect(r.html).not.toContain("<script");
    expect(r.html).not.toMatch(/gsap/i);
    expect(r.usaGsap).toBe(false);
  });

  it("es determinista y no usa azar ni reloj", () => {
    expect(render().html).toBe(render().html);
    expect(readFileSync("src/edit/piezas/subtitulos-palabra.ts", "utf8")).not.toMatch(/Math\.random|Date\.now/);
  });

  it("foco 3: el estilo del primer cliente se dibuja idéntico a como se dibujaba antes (byte por byte)", async () => {
    const { estilo } = await loadEstilo("brand/estilo-video.json");
    const p = plan([
      { id: 0, texto: "tengo", palabras: [0], inicio: 0.97, fin: 1.47, fontPx: 56 },
      { id: 1, texto: "una", palabras: [1], inicio: 1.47, fin: 1.97, fontPx: 56 },
      { id: 2, texto: "at&t <b>", palabras: [2], inicio: 1.97, fin: 2.57, fontPx: 40 },
    ]);
    expect(render(p, estilo).html).toBe(readFileSync("test/edit/golden/subtitulos-estilo-actual.html", "utf8"));
  });

  describe("caja, contorno, color de palabra clave y entradas", () => {
    const CAJA = { color: "#000000", opacidad: 0.6, padXPx: 24, padYPx: 12, radioPx: 16 };
    const clave = plan([
      { id: 0, texto: "tengo", palabras: [0], inicio: 0.97, fin: 1.47, fontPx: 56 },
      { id: 1, texto: "350", palabras: [1], inicio: 1.47, fin: 1.97, fontPx: 56, clave: true },
    ]);

    it("la caja va solo en la regla del texto", () => {
      const { html } = render(three, estilo((e) => (e.subtitulos.caja = CAJA)));
      for (const s of ["background:rgba(0,0,0,0.6)", "padding:12px 24px", "border-radius:16px"]) expect(rules(html)).toContain(s);
      const plain = render().html;
      for (const s of ["background", "padding:", "border-radius"]) expect(rules(plain)).not.toContain(s);
    });

    it("el contorno se dibuja por fuera de la letra", () => {
      const { html } = render(three, estilo((e) => (e.subtitulos.contorno = { color: "#000000", anchoPx: 6 })));
      expect(html).toContain("-webkit-text-stroke:6px #000000");
      expect(html).toContain("paint-order:stroke fill");
      expect(render().html).not.toContain("stroke");
    });

    it("el color de palabra clave solo se usa en los subtítulos marcados", () => {
      const e = estilo((x) => (x.subtitulos.acento = { color: "#FFD400", cifras: true }));
      const { html } = render(clave, e);
      expect(html).toContain(".t.k{color:#FFD400}");
      expect(html).toMatch(/id="sub-0"[^>]*><span class="t" /);
      expect(html).toMatch(/id="sub-1"[^>]*><span class="t k" /);
    });

    it("sin acento en el estilo, clave no hace nada", () => {
      const { html } = render(clave);
      expect(html).not.toContain(".k{");
      expect(html).not.toContain("t k");
    });

    it.each([
      ["aparecer", "opacity:0"],
      ["subir", "translateY(8px)"],
      ["pop", "scale(0.8)"],
    ])("entrada %s: un @keyframes, sin retraso y sin GSAP", (tipo, frame) => {
      const r = render(three, estilo((e) => (e.subtitulos.entrada = { tipo: tipo as "pop", duracionS: 0.15 })));
      expect(r.html.match(/@keyframes/g)).toHaveLength(1);
      expect(r.html).toContain(`@keyframes e-${tipo}{from{`);
      expect(r.html).toContain(frame);
      expect(rules(r.html)).toContain(`animation:e-${tipo} 0.150s cubic-bezier(0.2,0.8,0.2,1) both`);
      expect(r.html).not.toContain("animation-delay");
      expect(r.html).not.toContain("<script");
      expect(r.usaGsap).toBe(false);
    });

    it("la entrada «ninguna» no agrega animación", () => {
      expect(render().html).not.toMatch(/@keyframes|animation/);
    });

    it("un subtítulo más corto que su entrada es un clip normal (la animación se corta con el clip)", () => {
      const p = plan([{ id: 0, texto: "sí", palabras: [0], inicio: 1, fin: 1.04, fontPx: 56 }]);
      const r = render(p, estilo((e) => (e.subtitulos.entrada = { tipo: "pop", duracionS: 0.15 })));
      expect(r.html).toContain('data-start="1.000" data-duration="0.040"');
      expect(rules(r.html)).toContain("animation:e-pop 0.150s");
    });
  });

  it("foco 2: una familia con etiquetas o llaves no puede cerrar el estilo ni agregar reglas", () => {
    const e = estilo((x) => (x.subtitulos.tipografia.familia = 'Poppins</style><script>alert(1)</script>{color:red}'));
    const { html } = render(three, e);
    expect(html.match(/<\/style>/g)).toHaveLength(1);
    expect(html).not.toContain("<script");
    expect(html).not.toContain("{color:red}");
    expect(html).toContain('font-family:"Poppins/stylescriptalert(1)/scriptcolor:red"');
  });

  it("foco 2: una comilla en el nombre del archivo de la letra no rompe el url()", () => {
    const { html } = renderSubtitulosHtml({ plan: three, estilo: estilo(), videoSrc: "../cortado.mp4", fontFileName: 'a"b).ttf', duracionS: 4 });
    expect(html).not.toContain('url("assets/fonts/a"b)');
    expect(html).toContain("assets/fonts/a%22b).ttf");
  });
});

describe("subtitulosFragmento", () => {
  it("las piezas del fragmento arman la misma página, byte por byte (estilo por defecto y del primer cliente)", async () => {
    const { estilo: cliente } = await loadEstilo("brand/estilo-video.json");
    for (const e of [estilo(), cliente]) {
      const input = { plan: three, estilo: e, videoSrc: "../cortado.mp4", fontFileName: e.subtitulos.tipografia.archivo, duracionS: 4 };
      const f = subtitulosFragmento(input);
      const { html } = renderSubtitulosHtml(input);
      expect(html).toContain(`<style>\n${f.css.join("\n")}\n</style>`);
      expect(html).toContain(`playsinline></video>\n${f.clips}\n</div>`);
      expect(f.fuente).toEqual({ familia: e.subtitulos.tipografia.familia, archivo: e.subtitulos.tipografia.archivo, peso: e.subtitulos.tipografia.peso });
    }
  });
});

describe("subtitulosFragmento: subtítulos con sombra reforzada", () => {
  it("solo los ids marcados llevan su regla, con más capas de sombra que la base; sin fuertes no hay reglas extra", () => {
    const base = subtitulosFragmento({ plan: three, estilo: estilo(), videoSrc: "../c.mp4", fontFileName: "Poppins-SemiBold.ttf", duracionS: 4 });
    const f = subtitulosFragmento({ plan: three, estilo: estilo(), videoSrc: "../c.mp4", fontFileName: "Poppins-SemiBold.ttf", duracionS: 4, fuertes: [1] });
    expect(base.css.join("")).not.toContain("#sub-1 .t");
    const regla = f.css.find((c) => c.startsWith("#sub-1 .t"))!;
    expect(regla).toContain("text-shadow:");
    expect(regla.split("rgba").length).toBeGreaterThan(3);
    expect(f.css.some((c) => c.startsWith("#sub-0 .t"))).toBe(false);
    expect(regla).not.toContain("radial-gradient");
  });
});
