import { describe, expect, it } from "vitest";
import { acentoDe, cifraComoPieza, estiloParaCarrusel, palabrasDeEntrada, tituloComoGancho } from "../../../src/carousel/animado/adaptadores.ts";
import { agruparTitulo, planLamina, splitStat } from "../../../src/carousel/animado/plan.ts";
import { cifraHtml, validateCifra } from "../../../src/edit/piezas/cifra-gigante.ts";
import { fitGancho, ganchoHtml, validateGanchoOpcion } from "../../../src/edit/piezas/gancho-apilado.ts";
import { DEFAULT_ESTILO, type EstiloVideo } from "../../../src/edit/style.ts";
import { slides } from "../helpers.ts";

const video: EstiloVideo = { ...structuredClone(DEFAULT_ESTILO), lienzo: { ancho: 1080, alto: 1920, fps: 60 } };
const base = { estilo: DEFAULT_ESTILO, conSonido: false, handle: "@marca", tienePng: true };

describe("estiloParaCarrusel", () => {
  it("lienzo de carrusel, mismo look del video, sin tocar la entrada", () => {
    const copia = structuredClone(video);
    const d = estiloParaCarrusel(video);
    expect(d.lienzo).toEqual({ ancho: 1080, alto: 1350, fps: 30 });
    expect(d.graficos.gancho.pesada).toEqual(video.graficos.gancho.pesada);
    expect(d.graficos.texto).toBe(video.graficos.texto);
    expect(d.graficos.acento).toEqual(video.graficos.acento);
    expect(d.graficos.entrada).toEqual(video.graficos.entrada);
    expect(d.subtitulos.tipografia).toEqual(video.subtitulos.tipografia);
    expect(d.graficos.gancho.zona).toEqual(video.carrusel.zonas.titulo);
    expect(d.graficos.gancho.pesadaPx).toEqual(video.carrusel.tituloPx);
    expect(d.graficos.salida).toEqual({ tipo: "barrido", duracionS: video.carrusel.salidaS });
    expect(video).toEqual(copia);
  });
  it("con otro acento y otra zona de título", () => {
    const d = estiloParaCarrusel(video, { acento: "#123456", zonaTitulo: { arribaPx: 240, abajoPx: 500 } });
    expect(d.graficos.acento.principal).toBe("#123456");
    expect(d.graficos.gancho.zona).toEqual({ arribaPx: 240, abajoPx: 500 });
  });
  it("con fitGancho: 35 caracteres caben, 70 no (foco 1)", () => {
    const d = estiloParaCarrusel(video);
    const g = d.graficos.gancho;
    const maxChars = Math.floor(800 / (g.pesadaPx.min * g.anchoEm));
    const corto = agruparTitulo("El error que *te cuesta* cada día", { maxChars, maxLineas: 5, letras: g.letras })!;
    const r = fitGancho(corto, d);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.pesadaPx).toBeGreaterThanOrEqual(d.carrusel.tituloPx.min);
    const largo = "Respondes siempre lo mismo a cada cliente que pregunta por *precios* cada día";
    const l = agruparTitulo(largo, { maxChars, maxLineas: 8, letras: g.letras });
    expect(l === null || !fitGancho(l, d).ok).toBe(true);
  });
});

describe("palabrasDeEntrada + ganchoHtml (foco 3)", () => {
  it("cada línea entra a su tiempo y el barrido termina en el último cuadro", () => {
    const p = planLamina(slides.cover(), 0, base);
    const d = estiloParaCarrusel(DEFAULT_ESTILO);
    const t = p.bloques.find((b) => b.tipo === "titulo")!;
    const pieza = tituloComoGancho(p, p.tituloPx!, "t1");
    const words = palabrasDeEntrada(t.filasS!, d.graficos.entrada.adelantoS);
    const h = ganchoHtml(pieza, 0, { estilo: d, acento: "principal", words });
    const delays = [...h.clips.matchAll(/g-pop [\d.]+s cubic-bezier\([^)]*\) ([\d.]+)s/g)].map((m) => Number(m[1]));
    expect(delays).toHaveLength(p.titulo!.length);
    delays.forEach((dl, j) => expect(dl + t.entradaS).toBeCloseTo(t.filasS![j]!, 3));
    const start = Number(/data-start="([\d.]+)"/.exec(h.clips)![1]);
    const dur = Number(/data-duration="([\d.]+)"/.exec(h.clips)![1]);
    expect(start + dur).toBeCloseTo(p.finS, 3);
    const [, wdur, wdelay] = /g-wipe ([\d.]+)s linear ([\d.]+)s/.exec(h.clips)!.map(Number);
    expect(start + wdelay! + wdur!).toBeCloseTo(p.finS, 3);
    expect(h.clips).toContain(`color:${d.graficos.acento.principal}`);
  });
  it("tituloComoGancho pasa validateGanchoOpcion salvo las reglas de la voz", () => {
    const p = planLamina(slides.problem(), 1, base);
    const d = estiloParaCarrusel(DEFAULT_ESTILO);
    const t = p.bloques.find((b) => b.tipo === "titulo")!;
    const pieza = tituloComoGancho(p, p.tituloPx!, "t1");
    const words = palabrasDeEntrada(t.filasS!, d.graficos.entrada.adelantoS, t.textos);
    const { errores } = validateGanchoOpcion(pieza.opciones[0]!, words, p.duracionS, d);
    const deTamano = errores.filter((e) => /mide|no cabe|ancha|termina|empieza antes/.test(e));
    expect(deTamano).toEqual([]);
  });
});

describe("cifraComoPieza", () => {
  it("pasa los chequeos de tamaño y tiempo de validateCifra", () => {
    const p = planLamina(slides.proof({ stat: { value: "8 años", label: "como odontóloga" } }), 4, base);
    const d = estiloParaCarrusel(DEFAULT_ESTILO);
    const pieza = cifraComoPieza(splitStat({ value: "8 años", label: "" })!, p, d, "c1");
    expect("error" in pieza).toBe(false);
    if ("error" in pieza) return;
    const b = p.bloques.find((x) => x.tipo === "cifra")!;
    expect(pieza.inicio).toBeCloseTo(b.entradaS, 3);
    expect(pieza.fin).toBeCloseTo(p.finS, 3);
    const words = palabrasDeEntrada([b.entradaS, b.entradaS], d.graficos.entrada.adelantoS, ["8", "años"]);
    const { errores } = validateCifra(pieza, words, p.duracionS, d);
    expect(errores.filter((e) => /mide|no cabe|termina|empieza antes/.test(e))).toEqual([]);
    const h = cifraHtml(pieza, { estilo: d, acento: "principal", words });
    expect(h.clips).toContain(">8<");
    expect(h.clips).toContain(">años<");
  });
  it("sin unidad no dibuja la línea de la unidad", () => {
    const p = planLamina(slides.proof({ stat: { value: "40%", label: "menos tiempo" } }), 4, base);
    const d = estiloParaCarrusel(DEFAULT_ESTILO);
    const pieza = cifraComoPieza({ valor: "40%", unidad: null }, p, d, "c1");
    if ("error" in pieza) throw new Error(pieza.error);
    const h = cifraHtml(pieza, { estilo: d, acento: "principal", words: palabrasDeEntrada([0.3, 0.3], 0.03), sinUnidad: true });
    expect(h.clips).not.toContain('class="cu"');
  });
  it("una cifra de 10 caracteres da error", () => {
    const p = planLamina(slides.proof(), 4, base);
    expect(cifraComoPieza({ valor: "1234567890", unidad: null }, p, estiloParaCarrusel(DEFAULT_ESTILO), "c1")).toHaveProperty("error");
  });
});

describe("acentoDe", () => {
  it("el del estilo, o el del pilar si el estilo lo pide", () => {
    expect(acentoDe(DEFAULT_ESTILO, "pilar-uno", { "pilar-uno": "#2563EB" })).toEqual({ principal: DEFAULT_ESTILO.graficos.acento.principal });
    const pilar = structuredClone(DEFAULT_ESTILO);
    pilar.carrusel.acento = "pilar";
    expect(acentoDe(pilar, "pilar-uno", { "pilar-uno": "#2563EB" })).toEqual({ principal: "#2563EB" });
    expect(acentoDe(pilar, null, {})).toEqual({ principal: DEFAULT_ESTILO.graficos.acento.principal });
  });
});
