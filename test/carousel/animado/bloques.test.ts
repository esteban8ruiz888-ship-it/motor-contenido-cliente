import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { estiloParaCarrusel } from "../../../src/carousel/animado/adaptadores.ts";
import { chipHtml, compararHtml, cuerpoHtml, fijaHtml, listaHtml, marcaHtml, pieHtml, type BloqueCtx } from "../../../src/carousel/animado/bloques.ts";
import { zonasDe, type Bloque } from "../../../src/carousel/animado/plan.ts";
import { DEFAULT_ESTILO } from "../../../src/edit/style.ts";

const estilo = estiloParaCarrusel(DEFAULT_ESTILO);
const ctx: BloqueCtx = { estilo, acento: "#F2A99C", zonas: zonasDe("titulo-cuerpo", DEFAULT_ESTILO) };
const b: Bloque = { id: "l1-x", tipo: "cuerpo", entradaS: 0.5, salidaInicioS: 3.667, salidaFinS: 3.967, textos: [] };
const sub = { ...ctx, inicioClip: 0.5 };
const hostil = `<img onerror="x"> & 'algo'`;

const todos = () => [
  chipHtml(hostil, b, ctx),
  cuerpoHtml([hostil], b, sub),
  listaHtml([hostil, "dos"], { ...b, filasS: [0.5, 0.64] }, sub),
  compararHtml({ antesEtiqueta: "Antes", antes: hostil, despuesEtiqueta: "Después", despues: "x" }, { ...b, filasS: [0.5, 0.5, 0.64, 0.64] }, sub),
  pieHtml(hostil, b, ctx),
  marcaHtml(hostil, { ...ctx, duracionS: 4 }),
];

describe("bloques", () => {
  it("escapan el texto", () => {
    for (const p of todos()) {
      expect(p.clips).not.toContain("<img onerror");
      expect(p.clips).toContain("&lt;img onerror=&quot;x&quot;&gt; &amp; &#39;algo&#39;");
    }
  });
  it("usan las letras del estilo, nunca un nombre fijo en el módulo", () => {
    const src = readFileSync("src/carousel/animado/bloques.ts", "utf8") + readFileSync("src/carousel/animado/html.ts", "utf8");
    expect(src).not.toMatch(/"Montserrat"|"Poppins"|'Montserrat'|'Poppins'/);
    for (const p of todos()) expect(p.fuentes).toEqual([{ familia: DEFAULT_ESTILO.subtitulos.tipografia.familia, archivo: DEFAULT_ESTILO.subtitulos.tipografia.archivo, peso: DEFAULT_ESTILO.subtitulos.tipografia.peso, cursiva: false }]);
  });
  it("solo animan con los keyframes de util.ts", () => {
    for (const p of [...todos(), fijaHtml("assets/slide-01.png", { ...b, tipo: "fija" }, ctx)]) {
      const kfs = p.css.join("\n").match(/@keyframes [\w-]+/g) ?? [];
      for (const k of kfs) expect(["@keyframes g-pop", "@keyframes g-fade", "@keyframes g-wipe"]).toContain(k);
    }
  });
  it("las filas de la lista entran a su tiempo", () => {
    const h = listaHtml(["uno", "dos", "tres"], { ...b, filasS: [0.5, 0.64, 0.78] }, sub);
    const delays = [...h.clips.matchAll(/cubic-bezier\([^)]*\) ([\d.]+)s/g)].map((m) => Number(m[1]));
    expect(delays).toEqual([0, 0.14, 0.28]);
  });
  it("la marca no se anima y dura toda la lámina", () => {
    const m = marcaHtml("@marca", { ...ctx, duracionS: 4 });
    expect(m.clips).not.toContain("animation");
    expect(m.clips).toContain('data-start="0.000" data-duration="4.000"');
  });
  it("las salidas terminan en salidaFinS", () => {
    const p = pieHtml("hola", b, ctx);
    const start = Number(/data-start="([\d.]+)"/.exec(p.clips)![1]);
    const dur = Number(/data-duration="([\d.]+)"/.exec(p.clips)![1]);
    const [, fd, fdl] = /g-fade ([\d.]+)s linear ([\d.]+)s/.exec(p.clips)!.map(Number);
    expect(start + dur).toBeCloseTo(b.salidaFinS, 3);
    expect(start + fdl! + fd!).toBeCloseTo(b.salidaFinS, 3);
  });
});
