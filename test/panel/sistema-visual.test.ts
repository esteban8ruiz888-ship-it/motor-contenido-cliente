import { describe, expect, it } from "vitest";
import { BIBLIOTECA_CSS } from "../../src/panel/editor-biblioteca.ts";
import { editorArchivadosView, editorListView, editorPage, editorTableroView } from "../../src/panel/editor-views.ts";
import { misEstilosHtml } from "../../src/panel/estilos-guardados-vista.ts";
import { html, layout } from "../../src/panel/html.ts";
import { marcaView } from "../../src/panel/marca-views.ts";
import { referenciaNuevoView, referenciasListView } from "../../src/panel/referencias-views.ts";

// One design system: the editor section is drawn with the same tokens as Hoy / Grabar / Leads (html.ts), not with a theme of its own.

const paginas: Record<string, string> = {
  "/editor": editorListView({ csrf: "t", proyectos: [{ id: "casa", nombre: "Casa", estado: "Listo" }], ocupado: "Casa", archivados: 1 }),
  "/editor/tablero": editorTableroView({ csrf: "t", columnas: { "por-editar": [], editando: [], "para-revisar": [], terminados: [] } }),
  "/editor/_archivados": editorArchivadosView({ csrf: "t", proyectos: [] }),
  "/marca": marcaView({ csrf: "t", colores: [], fuente: null, nombres: [], cierre: { activo: false, nombre: "", telefono: "", instagram: "", lema: "" }, hayLogo: false, guardado: true, aviso: "x", logoMaxKb: 500, nonce: "n" }),
  "/editor/referencias": referenciasListView({ referencias: [], ocupado: false }),
  "/editor/referencias/nuevo": referenciaNuevoView({ csrf: "t", enlace: true, ocupado: false, maxBytes: 1000, nonce: "n" }),
  biblioteca: editorPage("x", html`<style>${BIBLIOTECA_CSS}</style>`),
  "mis estilos": misEstilosHtml([]),
};

const barra = (doc: string): string => /<nav class="tabs"[\s\S]*?<\/nav>/.exec(doc)?.[0] ?? "";
/** Every stylesheet of a page after the shared one: what the screen adds on top of the design system. */
const cssPropio = (doc: string): string => [...doc.matchAll(/<style>([\s\S]*?)<\/style>/g)].slice(doc.startsWith("<!doctype") ? 1 : 0).map((m) => m[1]).join("\n");

describe("barra de abajo", () => {
  it("lleva Hoy, Grabar, Leads y Editor en todas las pantallas", () => {
    const hoy = layout({ title: "Hoy", nav: html``, body: html``, active: "hoy" });
    for (const doc of [hoy, paginas["/editor"]!, paginas["/marca"]!, paginas["/editor/referencias"]!]) {
      for (const [href, label] of [["/", "Hoy"], ["/grabar", "Grabar"], ["/leads", "Leads"], ["/editor", "Editor"]] as const) {
        expect(barra(doc)).toMatch(new RegExp(`<a href="${href}" class="tab( on)?"[^>]*>[\\s\\S]*?${label}</a>`));
      }
    }
    expect(hoy).toMatch(/\.tabs\s*\{[^}]*grid-template-columns:\s*repeat\(4, 1fr\)/);
  });

  it("marca Editor como la pantalla actual en la sección del editor, y no en Hoy", () => {
    for (const ruta of ["/editor", "/editor/tablero", "/marca", "/editor/referencias"]) {
      expect(barra(paginas[ruta]!), ruta).toContain('<a href="/editor" class="tab on" aria-current="page">');
    }
    expect(barra(layout({ title: "Hoy", nav: html``, body: html``, active: "hoy" }))).toContain('<a href="/editor" class="tab">');
  });

  it("el editor está en la barra lateral del computador, una sola vez", () => {
    const side = /<aside class="side"[\s\S]*?<\/aside>/.exec(paginas["/editor"]!)?.[0] ?? "";
    expect(side).toContain('<a href="/editor" class="side-link on" aria-current="page">');
    expect(side.match(/href="\/editor"/g)).toHaveLength(1);
  });

  it("ninguna pantalla del editor repinta los enlaces en general: eso dejaba la barra negra sin letras", () => {
    for (const [ruta, doc] of Object.entries(paginas)) {
      expect(cssPropio(doc), ruta).not.toMatch(/(^|[},])\s*(body\S*\s+)?a(:[\w-]+)?\s*[,{]/m);
    }
  });
});

describe("un solo sistema visual", () => {
  it("las pantallas del editor no traen un tema propio ni cambian los colores de la página", () => {
    for (const [ruta, doc] of Object.entries(paginas)) {
      expect(doc, ruta).not.toContain("tema-editor");
      expect(cssPropio(doc), ruta).not.toMatch(/--(paper|card|ink|muted|faint|line|ph|a|body|display)\s*:/);
    }
  });

  it("no quedan la serifa, el papel crema, el ámbar, el vidrio ni la mancha rosada", () => {
    const viejo = /--(serif|mono|ambar|crema|vino|vidrio|sombra)\b|Iowan|Palatino|Avenir|#F3EDE3|#FBF8F2|#E89A4A|#F0A55A|#F1E4CF|#F6EED2|#EADFB4|#682E3B|#F6E2D4|#F4E1E3|#EDE3D6|#D9CDBF|radial-gradient/i;
    for (const [ruta, doc] of Object.entries(paginas)) {
      const hallado = viejo.exec(cssPropio(doc))?.[0];
      expect(hallado, ruta).toBeUndefined();
    }
    expect(BIBLIOTECA_CSS).not.toMatch(viejo);
  });

  it("los títulos usan la letra y el azul de la página de inicio", () => {
    const doc = paginas["/editor"]!;
    expect(doc).toContain('<h1>Tus <em class="hl">videos.</em></h1>');
    expect(cssPropio(doc)).not.toMatch(/\.hl\s*\{/);
    expect(cssPropio(doc)).not.toMatch(/(^|[},])\s*(body\S*\s+)?h[123]\s*[,{]/m);
    expect(cssPropio(doc)).toContain("var(--display)");
  });
});
