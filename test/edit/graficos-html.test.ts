import { readFileSync, writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildGraphicsPlan, resolvePieces } from "../../src/edit/graphics-plan.ts";
import type { GraphicsPlan, PiezaConcreta } from "../../src/edit/graphics-plan.ts";
import type { CifraPieza } from "../../src/edit/piezas/cifra-gigante.ts";
import { cifraHtml } from "../../src/edit/piezas/cifra-gigante.ts";
import type { GanchoPieza } from "../../src/edit/piezas/gancho-apilado.ts";
import { ganchoHtml } from "../../src/edit/piezas/gancho-apilado.ts";
import { renderGraficosHtml } from "../../src/edit/piezas/graficos.ts";
import { renderSubtitulosHtml } from "../../src/edit/piezas/subtitulos-palabra.ts";
import { WordsFileSchema } from "../../src/edit/schemas.ts";
import { findFigures } from "../../src/edit/spoken-numbers.ts";
import { DEFAULT_ESTILO } from "../../src/edit/style.ts";
import type { EstiloVideo } from "../../src/edit/style.ts";
import type { SubtitlePlan } from "../../src/edit/subtitle-plan.ts";

const words = WordsFileSchema.parse(JSON.parse(readFileSync("test/edit/fixtures/words-prueba-corte-5.json", "utf8"))).palabras;
const DUR = 11.58;
const estilo = (patch: (e: EstiloVideo) => void = () => {}): EstiloVideo => {
  const e = structuredClone(DEFAULT_ESTILO);
  e.subtitulos.tipografia.familia = "Poppins";
  e.subtitulos.tipografia.archivo = "Poppins-SemiBold.ttf";
  patch(e);
  return e;
};
const destello = estilo((e) => (e.graficos.salida.tipo = "destello"));

// «una casa de tres»: una (chica) CASA de (chica) 3
const HOOK = [
  { i: 5, chica: false },
  { i: 6, chica: true },
  { i: 7, chica: false },
];
const HOOK_2 = [
  { i: 0, chica: false },
  { i: 1, chica: true },
  { i: 2, chica: true },
  { i: 3, chica: false },
];

const buildPlan = (e: EstiloVideo, acento: "principal" | "lujo" = "principal", ganchos = [HOOK, HOOK_2]): GraphicsPlan =>
  buildGraphicsPlan({ words, duracionS: DUR, estilo: e, huellas: { palabras: "hp", subtitulos: "hs" }, acento, ganchos, candidatos: findFigures(words) }).plan;

const gancho = (plan: GraphicsPlan) => plan.piezas.find((p) => p.tipo === "gancho-apilado") as GanchoPieza;
const cifra = (plan: GraphicsPlan) => plan.piezas.find((p) => p.tipo === "cifra-gigante") as CifraPieza;

const subs: SubtitlePlan = {
  version: 1,
  estiloHuella: "e",
  palabrasHuella: "p",
  duracionS: DUR,
  omitidas: [],
  eventos: [
    { id: 0, texto: "la casa", palabras: [15, 16], inicio: 4.22, fin: 4.8, fontPx: 56 },
    { id: 1, texto: "350", palabras: [30], inicio: 9.42, fin: 10.34, fontPx: 56 },
    { id: 2, texto: "millones", palabras: [31], inicio: 10.34, fin: 10.84, fontPx: 56 },
    { id: 3, texto: "de pesos", palabras: [32, 33], inicio: 10.84, fin: 11.56, fontPx: 56 },
  ],
};

const render = (concretas: PiezaConcreta[], e: EstiloVideo = estilo(), acento: "principal" | "lujo" = "principal", plan = subs) =>
  renderGraficosHtml({ plan, estilo: e, concretas, acento, videoSrc: "../cortado.mp4", duracionS: DUR, words });

const s3 = (n: number) => n.toFixed(3);
const delay = (i: number, start: number) => s3(Math.max(0, Math.round(((words[i]?.inicio ?? 0) - 0.03 - start) * 1000) / 1000));

describe("ganchoHtml", () => {
  const e = estilo();
  const p = gancho(buildPlan(e));
  const op = p.opciones[0]!;
  const h = ganchoHtml(p, 0, { estilo: e, acento: "principal", words });
  const all = h.css.join("\n") + h.clips;

  it("un clip con los tiempos de la opción y tres entradas a tiempo con cada palabra", () => {
    expect(h.clips).toContain(`id="g-gancho" data-start="${s3(op.inicio)}" data-duration="${s3(op.fin - op.inicio)}"`);
    expect(h.clips).toContain('class="clip g-gancho"');
    const anims = [...h.clips.matchAll(/animation:g-pop 0\.200s cubic-bezier\(0\.2,0\.8,0\.2,1\) ([\d.]+)s both/g)].map((m) => m[1]);
    expect(anims).toEqual(HOOK.map((l) => delay(l.i, op.inicio)));
    const nums = anims.map(Number);
    expect([...nums].sort((x, y) => x - y)).toEqual(nums);
    expect(new Set(nums).size).toBe(3);
    expect(all.match(/@keyframes g-pop\{/g)).toHaveLength(1);
  });

  it("chicas en cursiva con su letra; fuertes en 900; sin rebote, sin transition ni scripts", () => {
    expect(h.clips.match(/class="gl c"/g)).toHaveLength(1);
    expect(h.clips.match(/class="gl"/g)).toHaveLength(2);
    expect(all).toContain('font-family:"EB Garamond"');
    expect(all).toContain("font-style:italic");
    expect(all).toContain("font-weight:900");
    expect(all).toContain("letter-spacing:-0.01em");
    expect(all).toContain(`font-size:${op.lineas[1]!.px}px`);
    expect(all).toContain(`font-size:${op.lineas[0]!.px}px`);
    expect(all).not.toMatch(/bounce|transition|<script|gsap/i);
    for (const m of all.matchAll(/cubic-bezier\(([^)]*)\)/g)) {
      const [, y1, , y2] = (m[1] as string).split(",").map(Number);
      expect(y1).toBeLessThanOrEqual(1);
      expect(y2).toBeLessThanOrEqual(1);
    }
    expect(h.fuentes.map((f) => f.archivo)).toEqual(["Montserrat[wght].ttf", "EBGaramond-Italic[wght].ttf"]);
  });

  it("salida barrido: un barrido al final del clip y ningún destello", () => {
    const dur = op.fin - op.inicio;
    expect(h.clips).toContain(`animation:g-wipe 0.250s linear ${s3(dur - 0.25)}s both`);
    expect(all.match(/@keyframes g-wipe\{/g)).toHaveLength(1);
    expect(all).toContain("clip-path:inset(0 0 0 100%)");
    expect(all).not.toContain("g-flash");
  });

  it("salida destello: un clip blanco centrado en el final del gancho y ningún barrido", () => {
    const pd = gancho(buildPlan(destello));
    const od = pd.opciones[0]!;
    const hd = ganchoHtml(pd, 0, { estilo: destello, acento: "principal", words });
    const allD = hd.css.join("\n") + hd.clips;
    expect(hd.clips).toContain(`id="g-gancho-flash" data-start="${s3(od.fin - 0.125)}" data-duration="0.250"`);
    expect(allD).toContain("@keyframes g-flash{0%{opacity:0}50%{opacity:1}100%{opacity:0}}");
    expect(allD).not.toContain("g-wipe");
  });
});

describe("cifraHtml", () => {
  it("cifra blanca, unidad en el acento debajo, con los tamaños guardados", () => {
    const e = estilo();
    for (const [acento, color] of [
      ["principal", "#F2A99C"],
      ["lujo", "#E8C77A"],
    ] as const) {
      const c = cifra(buildPlan(e, acento, []));
      const h = ganchoOr(c, e, acento);
      const all = h.css.join("\n") + h.clips;
      expect(all).toMatch(/\.cf\{[^}]*color:#FFFFFF/);
      expect(all).toMatch(new RegExp(`\\.cu\\{[^}]*color:${color}`));
      expect(h.clips.indexOf('class="cf"')).toBeLessThan(h.clips.indexOf('class="cu"'));
      expect(h.clips).toContain(`font-size:${c.px}px`);
      expect(h.clips).toContain(`font-size:${c.unidadPx}px`);
      expect(h.clips).toContain(`animation:g-fade 0.120s linear ${s3(c.fin - c.inicio - 0.12)}s both`);
      expect(h.clips).toContain(`animation:g-pop 0.200s cubic-bezier(0.2,0.8,0.2,1) ${delay(c.unidad.palabras[0]!, c.inicio)}s both`);
    }
  });
});
const ganchoOr = (c: CifraPieza, e: EstiloVideo, acento: string) => cifraHtml(c, { estilo: e, acento, words });

describe("renderGraficosHtml", () => {
  const e = estilo();
  const plan = buildPlan(e);
  const concretas = resolvePieces(plan, { gancho: 1 }, e);

  it("oculta solo los subtítulos que un gráfico repite enteros", () => {
    const r = render(concretas);
    expect(r.ocultas).toEqual([1, 2]);
    expect(r.html).not.toContain('id="sub-1"');
    expect(r.html).not.toContain('id="sub-2"');
    expect(r.html).toContain('id="sub-3"');
    expect(r.html).toContain('id="sub-0"');
  });

  it("una palabra repetida por un gráfico que no está en pantalla en ese momento no cambia nada", () => {
    const fake: PiezaConcreta = { ...concretas[0]!, cubre: [16], ventana: { inicio: 0, fin: 2 } };
    const r = render([fake]);
    expect(r.ocultas).toEqual([]);
    expect(r.html).toContain('<span class="t" style="font-size:56px">la casa</span>');
  });

  it("un subtítulo que repite en parte lo que muestra el gráfico deja solo las palabras que el gráfico no muestra", () => {
    const fake: PiezaConcreta = { ...concretas[0]!, cubre: [15], ventana: { inicio: 4, fin: 5 } };
    const r = render([fake]);
    expect(r.ocultas).toEqual([]);
    expect(r.html).toContain('id="sub-0" data-start="4.220" data-duration="0.580"><span class="t" style="font-size:56px">casa</span>');
    expect(r.html).not.toContain(">la casa<");
  });

  it("si el texto del subtítulo se editó a mano y ya no tiene una palabra por palabra, usa las palabras dichas", () => {
    const editado = { ...subs, eventos: [{ ...subs.eventos[0]!, texto: "lacasa" }, ...subs.eventos.slice(1)] };
    const fake: PiezaConcreta = { ...concretas[0]!, cubre: [15], ventana: { inicio: 4, fin: 5 } };
    const r = render([fake], estilo(), "principal", editado);
    expect(r.html).toContain(`<span class="t" style="font-size:56px">${words[16]!.texto.replace(/[^\p{L}]+$/u, "")}</span>`);
  });

  it("ninguna palabra con contenido se pierde, un conector «la» que queda solo se oculta y ningún subtítulo se pisa", () => {
    const fake: PiezaConcreta = { ...concretas[0]!, cubre: [16, 32], ventana: { inicio: 4, fin: 11.6 } };
    const r = render([fake]);
    const shown = [...r.html.matchAll(/id="sub-(\d+)" data-start="([\d.]+)" data-duration="([\d.]+)"><span[^>]*>([^<]*)</g)].map((m) => ({ id: Number(m[1]), t: m[4] }));
    expect(shown).toEqual([
      { id: 1, t: "350" },
      { id: 2, t: "millones" },
      { id: 3, t: "pesos" },
    ]);
  });

  it("sin piezas da los mismos clips que la pasada 3 y nada más", () => {
    const r = render([]);
    const p3 = renderSubtitulosHtml({ plan: subs, estilo: e, videoSrc: "../cortado.mp4", fontFileName: "Poppins-SemiBold.ttf", duracionS: DUR }).html;
    const clips = (h: string) => [...h.matchAll(/<div class="clip[^"]*"[^>]*>/g)].map((m) => m[0]);
    expect(clips(r.html)).toEqual(clips(p3));
    expect(r.ocultas).toEqual([]);
    expect(r.fuentes).toEqual([{ archivo: "Poppins-SemiBold.ttf" }]);
  });

  it("los gráficos van encima de los subtítulos y el video sigue primero", () => {
    const r = render(concretas);
    expect(r.html).toMatch(/\.sub\{[^}]*z-index:10/);
    expect(r.html).toMatch(/\.g-gancho\{[^}]*z-index:20/);
    expect(r.html).toMatch(/\.g-cifra\{[^}]*z-index:20/);
    expect(r.html.indexOf("<video")).toBeLessThan(r.html.indexOf('class="clip'));
    expect(r.html).not.toContain("<script");
  });

  it("una @font-face por archivo y la lista de letras para copiar", () => {
    const r = render(concretas);
    expect(r.html.match(/@font-face/g)).toHaveLength(3);
    expect(r.html).toContain('url("assets/fonts/Montserrat%5Bwght%5D.ttf")');
    expect(r.fuentes.map((f) => f.archivo).sort()).toEqual(["EBGaramond-Italic[wght].ttf", "Montserrat[wght].ttf", "Poppins-SemiBold.ttf"]);
  });

  it("el destello va encima de todo", () => {
    const pd = buildPlan(destello);
    const r = render(resolvePieces(pd, { gancho: 1 }, destello), destello);
    expect(r.html).toMatch(/\.g-flash\{[^}]*z-index:30/);
  });

  it("foco: un texto editado a mano se escapa y una familia no puede cerrar el estilo", () => {
    const p = structuredClone(gancho(plan));
    p.opciones[0]!.lineas[1]!.texto = "<img src=x onerror=1>";
    const ev = estilo((x) => (x.graficos.gancho.pesada.familia = "Evil</style><script>"));
    const c: PiezaConcreta = { pieza: p, opcion: 0, ventana: concretas[0]!.ventana, cubre: [] };
    const r = render([c], ev);
    expect(r.html).toContain("&lt;img src=x onerror=1&gt;");
    expect(r.html).not.toContain("<img");
    expect(r.html.match(/<\/style>/g)).toHaveLength(1);
    expect(r.html).not.toContain("<script");
  });

  it("es determinista", () => {
    expect(render(concretas).html).toBe(render(concretas).html);
  });

  it("una palabra de detrás solo se dibuja sobre con-recorte.mp4, y en esta composición no aparece", () => {
    const pieza = { id: "detras-1", tipo: "palabra-detras", capa: "detras", palabras: [16], texto: "CASA", px: 200, inicio: 4.4, fin: 5.4 } as const;
    const atras: PiezaConcreta = { pieza: { ...pieza, palabras: [16] }, opcion: 0, ventana: { inicio: 4.4, fin: 5.4 }, cubre: [16] };
    expect(() => render([atras])).toThrow("La palabra de detrás necesita el video con el recorte (con-recorte.mp4) como fondo.");
    const r = renderGraficosHtml({ plan: subs, estilo: estilo(), concretas: [...concretas, atras], acento: "principal", videoSrc: "../con-recorte.mp4", duracionS: DUR, words });
    expect(r.html).toContain('src="../con-recorte.mp4"');
    expect(r.html).not.toContain("g-detras");
    expect(r.html).toContain("g-gancho");
  });

  it("golden: gancho de 4 líneas con destello y una cifra de lujo", () => {
    const pd = buildPlan(destello, "lujo", [HOOK_2]);
    const r = render(resolvePieces(pd, { gancho: null }, destello), destello, "lujo");
    if (process.env.UPDATE_GOLDEN) writeFileSync("test/edit/golden/graficos-ejemplo.html", r.html);
    expect(r.html).toBe(readFileSync("test/edit/golden/graficos-ejemplo.html", "utf8"));
  });
});
