import type { Word } from "../schemas.ts";
import type { EstiloVideo } from "../style.ts";
import { anchoLineaPx, emDeLetras, escapeHtml } from "../subtitle-text.ts";
import type { SubtitlePlan } from "../subtitle-plan.ts";

export interface SubtitleHtmlInput {
  plan: SubtitlePlan;
  estilo: EstiloVideo;
  /** Path of the base video as the composition sees it (relative to its folder). */
  videoSrc: string;
  fontFileName: string;
  duracionS: number;
  /** Ids of captions that get a stronger shadow (bright picture behind them: the contrast guard). */
  fuertes?: number[];
  /** The spoken words (`words.json`). Needed only by `subtitulos.palabraActiva`: without them the caption is drawn plain. */
  words?: readonly Word[];
}

export interface SubtitleHtml {
  html: string;
  /** True when the composition needs the GSAP file next to it. Always false: entrances are CSS keyframes. */
  usaGsap: boolean;
}

const s3 = (n: number) => n.toFixed(3);

export function rgba(hex: string, opacidad: number): string {
  const n = Number.parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${opacidad})`;
}

/**
 * What would end a CSS string, a rule or the style tag early is dropped; family names never need it.
 * (`<` and `>` so a name can never close `</style>`, `{` and `}` so it can never add a rule.)
 */
export const cssString = (text: string) => text.replace(/["\\\n\r<>{}]/g, "");

/** Entrance animations: CSS `@keyframes`, which HyperFrames seeks frame by frame (no GSAP). Their clock starts at the clip's start. */
const KEYFRAMES: Record<"aparecer" | "subir" | "pop", string> = {
  aparecer: "from{opacity:0}to{opacity:1}",
  subir: "from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:translateY(0)}",
  pop: "from{opacity:0;transform:scale(0.8)}to{opacity:1;transform:scale(1)}",
};

/** How dim a word is before it is said, in «relleno» (karaoke). */
const RELLENO_APAGADO = 0.4;
const RELLENO_S = 0.08;
/** The ink over a pill when the style names none. */
const TINTA_PASTILLA = "#141312";

export interface PalabraEnPantalla {
  texto: string;
  /** Seconds from the start of the caption. */
  ini: number;
  fin: number;
}

/**
 * The words of a caption with the moment each one is said, counted from the start of the caption. null when the caption
 * no longer matches its words one to one (a text corrected by hand, a name written as two words): it is drawn plain.
 */
export function palabrasDeEvento(e: { texto: string; palabras: number[]; inicio: number; fin: number }, words: readonly Word[] | undefined): PalabraEnPantalla[] | null {
  if (!words) return null;
  const partes = e.texto.split(" ").filter((x) => x !== "");
  if (partes.length !== e.palabras.length) return null;
  const dur = e.fin - e.inicio;
  const inicios: number[] = [];
  for (const [k, i] of e.palabras.entries()) {
    const w = words.find((x) => x.i === i);
    if (!w) return null;
    const t = k === 0 ? 0 : Math.min(dur, Math.max(0, w.inicio - e.inicio));
    inicios.push(Math.max(t, inicios[k - 1] ?? 0));
  }
  return partes.map((texto, k) => ({ texto, ini: inicios[k] as number, fin: inicios[k + 1] ?? dur }));
}

/**
 * A caption in two lines: the split that leaves both lines closest in length. The second line is `escala` times bigger,
 * never wider than the safe width, and both shrink together if they would not fit the height of the subtitle band.
 * null for a caption of one word.
 */
export function dosLineas(texto: string, fontPx: number, estilo: EstiloVideo): { l1: string; l2: string; px1: number; px2: number } | null {
  const dl = estilo.subtitulos.dobleLinea;
  const partes = texto.split(" ").filter((x) => x !== "");
  if (!dl || partes.length < 2) return null;
  let corte = 1;
  let mejor = Number.POSITIVE_INFINITY;
  for (let k = 1; k < partes.length; k++) {
    const d = Math.abs(partes.slice(0, k).join(" ").length - partes.slice(k).join(" ").length);
    if (d < mejor) [mejor, corte] = [d, k];
  }
  const l1 = partes.slice(0, corte).join(" ");
  const l2 = partes.slice(corte).join(" ");
  const ancho = anchoLineaPx(estilo);
  let px1 = fontPx;
  let px2 = Math.min(Math.round(fontPx * dl.escala), Math.floor(ancho / ([...l2].length * emDeLetras(estilo))));
  const alto = estilo.subtitulos.zona.abajoPx - estilo.subtitulos.zona.arribaPx;
  const usa = (px1 + px2) * INTERLINEA_DOBLE;
  if (usa > alto) {
    px1 = Math.floor((px1 * alto) / usa);
    px2 = Math.floor((px2 * alto) / usa);
  }
  return { l1, l2, px1, px2 };
}
const INTERLINEA_DOBLE = 1.05;

export interface SubtitulosFragmento {
  /** Every CSS rule of the page (font, canvas, base video, captions), in order. */
  css: string[];
  /** One clip per caption, joined by new lines. */
  clips: string;
  fuente: { familia: string; archivo: string; peso: number };
}

/** The pieces of the subtitle composition, so another composition (pass 4) can reuse them as they are. */
export function subtitulosFragmento(input: SubtitleHtmlInput): SubtitulosFragmento {
  const { plan, estilo, fontFileName } = input;
  const { lienzo } = estilo;
  const sub = estilo.subtitulos;
  const t = sub.tipografia;
  const familia = cssString(t.familia);
  const shadow = sub.sombra ? `text-shadow:${sub.sombra.x}px ${sub.sombra.y}px ${sub.sombra.desenfoquePx}px ${rgba(sub.sombra.color, sub.sombra.opacidad)};` : "";

  const outline = sub.contorno ? `-webkit-text-stroke:${sub.contorno.anchoPx}px ${sub.contorno.color};paint-order:stroke fill;` : "";
  const box = sub.caja ? `background:${rgba(sub.caja.color, sub.caja.opacidad)};padding:${sub.caja.padYPx}px ${sub.caja.padXPx}px;border-radius:${sub.caja.radioPx}px;` : "";
  const entrada = sub.entrada.tipo === "ninguna" ? "" : `animation:e-${sub.entrada.tipo} ${s3(sub.entrada.duracionS)}s cubic-bezier(0.2,0.8,0.2,1) both;`;

  const pa = sub.palabraActiva;
  const dl = sub.dobleLinea;
  const cssActiva: string[] = !pa
    ? []
    : pa.modo === "color"
      ? [".t .w{animation-name:pa;animation-timing-function:step-end;animation-fill-mode:none}", `@keyframes pa{from,to{color:${pa.color}}}`]
      : pa.modo === "relleno"
        ? [`.t .w{opacity:${RELLENO_APAGADO};animation:pa ${s3(RELLENO_S)}s linear both}`, `@keyframes pa{from{opacity:${RELLENO_APAGADO}}to{opacity:1;color:${pa.color}}}`]
        : [
            ".t .w{display:inline-block;padding:0.04em 0.2em;margin:0 -0.06em;border-radius:0.26em;animation-name:pa;animation-timing-function:step-end;animation-fill-mode:none}",
            `@keyframes pa{from,to{background:${pa.color};color:${pa.texto ?? TINTA_PASTILLA};text-shadow:none;-webkit-text-stroke:0px transparent}}`,
          ];
  const cssDoble = dl ? [`.t.dl{display:inline-flex;flex-direction:column;align-items:center;line-height:${INTERLINEA_DOBLE}}`, ".t.dl .l1,.t.dl .l2{display:block;white-space:nowrap}", `.t.dl .l2{color:${dl.color}}`] : [];

  const css = [
    `@font-face{font-family:"${familia}";font-weight:${t.peso};src:url("assets/fonts/${encodeURIComponent(fontFileName)}")}`,
    "html,body{margin:0;padding:0}",
    `#root{position:relative;width:${lienzo.ancho}px;height:${lienzo.alto}px;overflow:hidden}`,
    `#base{position:absolute;top:0;left:0;width:${lienzo.ancho}px;height:${lienzo.alto}px;object-fit:cover;z-index:0}`,
    `.sub{position:absolute;top:${sub.zona.arribaPx}px;height:${sub.zona.abajoPx - sub.zona.arribaPx}px;left:${sub.zonasSeguras.izquierdaPx}px;right:${sub.zonasSeguras.derechaPx}px;display:flex;align-items:center;justify-content:center;text-align:center;overflow-wrap:anywhere;white-space:normal;line-height:1.1;z-index:10}`,
    `.t{font-family:"${familia}",sans-serif;font-weight:${t.peso};color:${sub.color};${shadow}${outline}${box}${entrada}}`,
    ...(sub.acento ? [`.t.k{color:${sub.acento.color}}`] : []),
    ...cssDoble,
    ...cssActiva,
    ...(input.fuertes ?? []).map((id) => `#sub-${Math.trunc(id)} .t{text-shadow:${[...(sub.sombra ? [`${sub.sombra.x}px ${sub.sombra.y}px ${sub.sombra.desenfoquePx}px ${rgba(sub.sombra.color, sub.sombra.opacidad)}`] : []), `0px 1px 3px ${rgba("#000000", 0.7)}`, `0px 0px 14px ${rgba("#000000", 0.65)}`, `0px 2px 28px ${rgba("#000000", 0.55)}`].join(",")};}`),
    ...(sub.entrada.tipo === "ninguna" ? [] : [`@keyframes e-${sub.entrada.tipo}{${KEYFRAMES[sub.entrada.tipo]}}`]),
  ];

  const dentro = (e: SubtitlePlan["eventos"][number]): { clase: string; estilo: string; html: string } => {
    const doble = sub.modo === "frase" ? dosLineas(e.texto, e.fontPx, estilo) : null;
    if (doble) {
      return { clase: " dl", estilo: `font-size:${doble.px1}px`, html: `<span class="l1">${escapeHtml(doble.l1)}</span><span class="l2" style="font-size:${doble.px2}px">${escapeHtml(doble.l2)}</span>` };
    }
    const ws = pa ? palabrasDeEvento(e, input.words) : null;
    if (!pa || !ws) return { clase: "", estilo: `font-size:${e.fontPx}px`, html: escapeHtml(e.texto) };
    const tiempo = (w: PalabraEnPantalla) => (pa.modo === "relleno" ? `animation-delay:${s3(w.ini)}s` : `animation-delay:${s3(w.ini)}s;animation-duration:${s3(Math.max(0.04, w.fin - w.ini))}s`);
    return { clase: "", estilo: `font-size:${e.fontPx}px`, html: ws.map((w) => `<span class="w" style="${tiempo(w)}">${escapeHtml(w.texto)}</span>`).join(" ") };
  };

  const clips = plan.eventos
    .map((e) => {
      const d = dentro(e);
      return `<div class="clip sub" id="sub-${e.id}" data-start="${s3(e.inicio)}" data-duration="${s3(e.fin - e.inicio)}"><span class="${sub.acento && e.clave ? "t k" : "t"}${d.clase}" style="${d.estilo}">${d.html}</span></div>`;
    })
    .join("\n");

  return { css, clips, fuente: { familia: t.familia, archivo: fontFileName, peso: t.peso } };
}

/**
 * Data and style in, one HyperFrames composition out: the cut video underneath and one clip per caption on top.
 * Every size and colour comes from the style and the plan; nothing is measured in the browser.
 */
export function renderSubtitulosHtml(input: SubtitleHtmlInput): SubtitleHtml {
  const { estilo, videoSrc, duracionS } = input;
  const { lienzo } = estilo;
  const { css, clips } = subtitulosFragmento(input);
  const html = `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<title>subtitulos</title>
<style>
${css.join("\n")}
</style>
</head>
<body>
<div id="root" data-composition-id="subs" data-width="${lienzo.ancho}" data-height="${lienzo.alto}" data-fps="${lienzo.fps}" data-start="0" data-duration="${s3(duracionS)}">
<video id="base" class="clip" data-start="0" data-duration="${s3(duracionS)}" data-has-audio="true" src="${escapeHtml(videoSrc)}" playsinline></video>
${clips}
</div>
</body>
</html>
`;
  return { html, usaGsap: false };
}
