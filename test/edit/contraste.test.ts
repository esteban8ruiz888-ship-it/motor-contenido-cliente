import { describe, expect, it } from "vitest";
import { contrasteCss } from "../../src/edit/piezas/contraste.ts";
import { ganchoHtml } from "../../src/edit/piezas/gancho-apilado.ts";
import { palabrasClaveHtml } from "../../src/edit/piezas/palabras-clave.ts";
import { cifraHtml } from "../../src/edit/piezas/cifra-gigante.ts";
import type { Word } from "../../src/edit/schemas.ts";
import { DEFAULT_ESTILO, huellaGraficos, parseEstilo } from "../../src/edit/style.ts";
import type { EstiloVideo } from "../../src/edit/style.ts";

const con = (contraste?: "sombra" | "contorno" | "fondo" | "suave"): EstiloVideo => {
  const e = structuredClone(DEFAULT_ESTILO);
  if (contraste) e.graficos.contraste = contraste;
  return e;
};
const words: Word[] = [{ i: 0, texto: "cocina", inicio: 0.2, fin: 0.6 }, { i: 1, texto: "integral", inicio: 0.6, fin: 1.1 }];
const clave = { id: "clave-1", tipo: "palabras-clave" as const, capa: "delante" as const, lineas: [{ i: 0, texto: "cocina", chica: false, px: 150, color: "#F2F56A" }], inicio: 0.17, fin: 1.5 };
const gancho = { id: "g", tipo: "gancho-apilado" as const, capa: "delante" as const, opciones: [{ lineas: [{ i: 0, texto: "COCINA", chica: false, px: 150 }, { i: 1, texto: "INTEGRAL", chica: false, px: 120 }], inicio: 0.1, fin: 2, salida: "barrido" as const }] };
const cifra = { id: "cifra-1", tipo: "cifra-gigante" as const, capa: "delante" as const, valor: "370", palabras: [0], unidad: { texto: "M²", palabras: [1] }, px: 300, unidadPx: 60, inicio: 0.1, fin: 1.5 };
const ctx = (estilo: EstiloVideo) => ({ estilo, acento: "principal", words });

describe("contraste del texto de los gráficos", () => {
  it("por defecto es «contorno»: el estilo por defecto lo trae y un estilo sin el campo lo recibe", () => {
    expect(DEFAULT_ESTILO.graficos.contraste).toBe("contorno");
    const json = JSON.parse(JSON.stringify(DEFAULT_ESTILO)) as { graficos: Record<string, unknown> };
    delete json.graficos.contraste;
    expect(parseEstilo(json).graficos.contraste).toBe("contorno");
  });
  it("solo acepta sombra, contorno o fondo", () => {
    const json = JSON.parse(JSON.stringify(DEFAULT_ESTILO)) as { graficos: Record<string, unknown> };
    json.graficos.contraste = "neon";
    expect(() => parseEstilo(json)).toThrow(/contraste/);
  });
  it("«sombra» refuerza la sombra: la del estilo más una corta y una ancha, sin contorno ni fondo", () => {
    const r = contrasteCss(con("sombra").graficos);
    expect(r.texto).toMatch(/text-shadow:[^;]*rgba\(0,0,0,0\.35\)[^;]*,[^;]*,/);
    expect(r.texto).not.toContain("text-stroke");
    expect(r.fondo).toBe("");
  });
  it("«suave» deja solo la sombra del estilo: sin sombras extra, sin contorno ni fondo (la del reel de referencia)", () => {
    const r = contrasteCss(con("suave").graficos);
    expect(r.texto).toBe("text-shadow:0px 4px 24px rgba(0,0,0,0.35);");
    expect(r.fondo).toBe("");
    const e = parseEstilo(JSON.parse(JSON.stringify(con("suave"))));
    expect(e.graficos.contraste).toBe("suave");
  });
  it("«contorno» suma un borde oscuro fino que se pinta detrás del relleno (paint-order)", () => {
    const r = contrasteCss(con("contorno").graficos);
    expect(r.texto).toContain("paint-order:stroke fill");
    expect(r.texto).toMatch(/-webkit-text-stroke:0\.\d+em rgba\(0,0,0,/);
    expect(r.texto).toContain("text-shadow:");
    expect(r.fondo).toBe("");
  });
  it("«fondo» deja un resplandor oscuro suave detrás del bloque y no dibuja contorno", () => {
    const r = contrasteCss(con("fondo").graficos);
    expect(r.fondo).toMatch(/background:radial-gradient\(.*rgba\(0,0,0,/);
    expect(r.texto).not.toContain("text-stroke");
  });
  it("sin sombra de estilo igual hay contraste", () => {
    const e = con("sombra");
    e.graficos.sombra = null;
    expect(contrasteCss(e.graficos).texto).toContain("text-shadow:");
  });
  it("lo emiten el gancho, las palabras clave y la cifra", () => {
    for (const modo of ["sombra", "contorno", "fondo"] as const) {
      const e = con(modo);
      const esperado = contrasteCss(e.graficos);
      const hojas = [ganchoHtml(gancho, 0, ctx(e)).css.join("\n"), palabrasClaveHtml(clave, ctx(e)).css.join("\n"), cifraHtml(cifra, ctx(e)).css.join("\n")];
      for (const css of hojas) {
        expect(css).toContain(esperado.texto);
        if (esperado.fondo) expect(css).toContain(esperado.fondo);
      }
    }
  });
  it("cambiar el contraste a algo distinto del defecto cambia la huella; el defecto no la cambia", () => {
    const base = huellaGraficos(con());
    expect(huellaGraficos(con("contorno"))).toBe(base);
    expect(huellaGraficos(con("fondo"))).not.toBe(base);
  });
});
