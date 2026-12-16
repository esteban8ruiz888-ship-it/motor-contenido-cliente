import type { PiezaConcreta } from "../graphics-plan.ts";
import { esPalabraFuncional } from "../subtitles.ts";
import type { Word } from "../schemas.ts";
import type { EstiloVideo } from "../style.ts";
import { escapeHtml } from "../subtitle-text.ts";
import type { SubtitlePlan } from "../subtitle-plan.ts";
import { tramosZoom, zoomBase } from "./animaciones.ts";
import { cierreHtml } from "./cierre.ts";
import { cifraHtml } from "./cifra-gigante.ts";
import { ganchoHtml } from "./gancho-apilado.ts";
import { palabraDetrasHtml } from "./palabra-detras.ts";
import { palabrasClaveHtml } from "./palabras-clave.ts";
import { splitByLayer } from "./registro.ts";
import type { Pieza } from "./registro.ts";
import { cssString, subtitulosFragmento } from "./subtitulos-palabra.ts";
import { s3 } from "./util.ts";
import type { PiezaHtml } from "./util.ts";

interface PiezaCtx {
  estilo: EstiloVideo;
  acento: string;
  words: Word[];
}

/** How each kind of piece is drawn. A new `tipo` in `PiezaSchema` without its entry here does not compile. */
const RENDER: { [K in Pieza["tipo"]]: (p: Extract<Pieza, { tipo: K }>, opcion: number, ctx: PiezaCtx) => PiezaHtml } = {
  "gancho-apilado": ganchoHtml,
  "cifra-gigante": (p, _opcion, ctx) => cifraHtml(p, ctx),
  "palabra-detras": (p, _opcion, ctx) => palabraDetrasHtml(p, ctx),
  "palabras-clave": (p, _opcion, ctx) => palabrasClaveHtml(p, ctx),
  cierre: (p, _opcion, ctx) => cierreHtml(p, ctx),
};

const renderPieza = (c: PiezaConcreta, ctx: PiezaCtx): PiezaHtml =>
  (RENDER[c.pieza.tipo] as (p: Pieza, opcion: number, ctx: PiezaCtx) => PiezaHtml)(c.pieza, c.opcion, ctx);

type Evento = SubtitlePlan["eventos"][number];

/**
 * The captions minus what a graphic on screen at that moment already shows. A caption whose words are all on a graphic
 * is hidden (`ocultas`); one that repeats only some keeps, in its same time, just the words no graphic shows.
 * Only connectors (de, con, y…) left hanging after the trim are dropped (a caption never ends on one or is only them); the times do not change, so nothing overlaps.
 */
export function sinRepetir(eventos: Evento[], concretas: PiezaConcreta[], words: Word[]): { eventos: Evento[]; ocultas: number[] } {
  const dicho = (i: number) => (words.find((w) => w.i === i)?.texto ?? "").replace(/[^\p{L}\p{N}]+$/u, "");
  const out: Evento[] = [];
  const ocultas: number[] = [];
  for (const e of eventos) {
    const enPantalla = concretas.filter((c) => c.ventana.inicio < e.fin && e.inicio < c.ventana.fin);
    const cubiertas = new Set(enPantalla.flatMap((c) => c.cubre));
    const quedan = e.palabras.map((i, k) => ({ i, k })).filter(({ i }) => !cubiertas.has(i));
    if (quedan.length === e.palabras.length) out.push(e);
    else if (quedan.length === 0) ocultas.push(e.id);
    else {
      // The caption text has one token per word unless it was edited by hand; then the spoken words are used.
      const tokens = e.texto.split(/\s+/).filter((t) => t.length > 0);
      const porPalabra = tokens.length === e.palabras.length;
      const textoDe = (q: { i: number; k: number }) => (porPalabra ? (tokens[q.k] as string) : dicho(q.i));
      // What is left must not end on a connector (de, con, y…) nor be only connectors: that hangs in the air once the graphic took its word.
      const q = [...quedan];
      while (q.length > 0 && esPalabraFuncional(textoDe(q[q.length - 1] as { i: number; k: number }))) q.pop();
      if (q.length === 0) {
        ocultas.push(e.id);
        continue;
      }
      out.push({ ...e, palabras: q.map(({ i }) => i), texto: q.map(textoDe).join(" ") });
    }
  }
  return { eventos: out, ocultas };
}

/** The captions never show under the closing card: one that starts in it is left out, one that runs into it ends where the card starts. */
export function sinCierre(eventos: Evento[], concretas: PiezaConcreta[]): Evento[] {
  const cierre = concretas.find((c) => c.pieza.tipo === "cierre");
  if (!cierre) return eventos;
  const t = cierre.ventana.inicio;
  return eventos.filter((e) => e.inicio < t - 1e-9).map((e) => (e.fin > t ? { ...e, fin: t } : e));
}

/**
 * One HyperFrames composition for pass 4: the cut video, the approved subtitles (minus the captions a graphic repeats
 * word for word) and the graphics on top. Pure: data and style in, HTML out.
 */
export function renderGraficosHtml(input: {
  plan: SubtitlePlan;
  estilo: EstiloVideo;
  concretas: PiezaConcreta[];
  acento: "principal" | "lujo";
  videoSrc: string;
  duracionS: number;
  /** The spoken words, so each graphic pops when its word is said. */
  words: Word[];
  /** The B-roll spans of the cut (`apoyos.json`): the soft zoom never touches them. */
  apoyos?: { ini: number; fin: number }[];
  /** Ids of captions with the stronger shadow (bright picture behind them). */
  subtitulosFuertes?: number[];
}): { html: string; fuentes: { archivo: string }[]; ocultas: number[] } {
  const { plan, estilo, concretas, videoSrc, duracionS } = input;
  const { lienzo } = estilo;
  // The behind words were already drawn in stage A, inside `con-recorte.mp4`: this composition only draws the front.
  const { detras } = splitByLayer(concretas.map((c) => c.pieza));
  if (detras.length > 0 && !/(^|\/)con-recorte\.mp4$/.test(videoSrc)) {
    throw new Error("La palabra de detrás necesita el video con el recorte (con-recorte.mp4) como fondo.");
  }
  const delante = concretas.filter((c) => c.pieza.capa === "delante");

  const { eventos, ocultas } = sinRepetir(sinCierre(plan.eventos, concretas), concretas, input.words);
  const subs = subtitulosFragmento({
    plan: { ...plan, eventos },
    estilo,
    videoSrc,
    fontFileName: estilo.subtitulos.tipografia.archivo,
    duracionS,
    words: input.words,
    ...(input.subtitulosFuertes ? { fuertes: input.subtitulosFuertes } : {}),
  });

  const ctx: PiezaCtx = { estilo, acento: input.acento, words: input.words };
  const piezas = delante.map((c) => renderPieza(c, ctx));

  const archivos = new Set<string>([subs.fuente.archivo]);
  const caras: string[] = [];
  for (const f of piezas.flatMap((p) => p.fuentes)) {
    if (archivos.has(f.archivo)) continue;
    archivos.add(f.archivo);
    caras.push(
      `@font-face{font-family:"${cssString(f.familia)}";font-weight:${f.peso};font-style:${f.cursiva ? "italic" : "normal"};src:url("assets/fonts/${encodeURIComponent(f.archivo)}")}`,
    );
  }
  const base = `<video id="base" class="clip" data-start="0" data-duration="${s3(duracionS)}" data-has-audio="true" src="${escapeHtml(videoSrc)}" playsinline></video>`;
  const zoom = zoomBase({ videoHtml: base, tramos: estilo.graficos.zoomSuave ? tramosZoom(duracionS, input.apoyos ?? []) : [], lienzo });
  const css = [...new Set([...subs.css, ...caras, ...zoom.css, ...piezas.flatMap((p) => p.css)])];
  const clips = [subs.clips, ...piezas.map((p) => p.clips)].filter((c) => c.length > 0).join("\n");

  const html = `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<title>graficos</title>
<style>
${css.join("\n")}
</style>
</head>
<body>
<div id="root" data-composition-id="graficos" data-width="${lienzo.ancho}" data-height="${lienzo.alto}" data-fps="${lienzo.fps}" data-start="0" data-duration="${s3(duracionS)}">
${zoom.html}
${clips}
</div>
</body>
</html>
`;
  return { html, fuentes: [...archivos].map((archivo) => ({ archivo })), ocultas };
}

/**
 * Stage A of the cutout render: only the `detras` pieces, over a transparent page (no video), so HyperFrames can render
 * them as a WebM with alpha. Pure: data and style in, HTML out.
 */
export function renderDetrasHtml(input: { piezas: PiezaConcreta[]; estilo: EstiloVideo; duracionS: number; words: Word[] }): { html: string; fuentes: { archivo: string }[] } {
  const { estilo, duracionS } = input;
  const { lienzo } = estilo;
  const detras = input.piezas.filter((c) => c.pieza.capa === "detras");
  const ctx: PiezaCtx = { estilo, acento: "principal", words: input.words };
  const piezas = detras.map((c) => renderPieza(c, ctx));
  const archivos = new Set<string>();
  const caras: string[] = [];
  for (const f of piezas.flatMap((p) => p.fuentes)) {
    if (archivos.has(f.archivo)) continue;
    archivos.add(f.archivo);
    caras.push(
      `@font-face{font-family:"${cssString(f.familia)}";font-weight:${f.peso};font-style:${f.cursiva ? "italic" : "normal"};src:url("assets/fonts/${encodeURIComponent(f.archivo)}")}`,
    );
  }
  const css = [
    "html,body{margin:0;padding:0;background:transparent}",
    `#root{position:relative;width:${lienzo.ancho}px;height:${lienzo.alto}px;overflow:hidden;background:transparent}`,
    ...new Set([...caras, ...piezas.flatMap((p) => p.css)]),
  ];
  const html = `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<title>detras</title>
<style>
${css.join("\n")}
</style>
</head>
<body>
<div id="root" data-composition-id="detras" data-width="${lienzo.ancho}" data-height="${lienzo.alto}" data-fps="${lienzo.fps}" data-start="0" data-duration="${s3(duracionS)}">
${piezas.map((p) => p.clips).join("\n")}
</div>
</body>
</html>
`;
  return { html, fuentes: [...archivos].map((archivo) => ({ archivo })) };
}
