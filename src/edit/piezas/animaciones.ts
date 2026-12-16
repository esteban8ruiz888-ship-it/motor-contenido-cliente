import { escapeHtml } from "../subtitle-text.ts";

/**
 * Catalogue of text entrances and exits. Pure CSS `@keyframes` (HyperFrames seeks them frame by frame), deterministic,
 * and always on a child of the `.clip`, never on the clip itself. `suave-abajo` is the look every piece already had: the
 * pieces keep drawing it their own way, so a style without `animacionTexto` renders exactly as before.
 */
export const ANIMACIONES_TEXTO = ["suave-abajo", "golpe-rebote", "letra-por-letra", "barrido-texto", "maquina-escribir", "resaltado"] as const;
export type AnimacionTexto = (typeof ANIMACIONES_TEXTO)[number];
export const ANIMACION_DEFECTO: AnimacionTexto = "suave-abajo";

export const esAnimacionTexto = (s: unknown): s is AnimacionTexto => typeof s === "string" && (ANIMACIONES_TEXTO as readonly string[]).includes(s);

/** The message of a style that names a preset that does not exist. */
export const mensajeAnimacionDesconocida = (nombre: string): string => `la animación de texto «${nombre}» no existe; elige una de: ${ANIMACIONES_TEXTO.join(", ")}`;

const s3 = (n: number) => n.toFixed(3);
const ms = (n: number) => Math.round(n * 1000) / 1000;
/** Rounded down to the millisecond, so a sum of rounded parts never passes its limit. */
const abajo = (n: number) => Math.floor(n * 1000 + 1e-6) / 1000;

/** The visible characters of a text (a letter and its accent, even decomposed, are one); spaces are kept. */
/** Wraps the letters of each word in a nowrap span (so a line never breaks inside a word); spaces stay between the wrappers. */
function porPalabras(letras: string[], letra: (l: string) => string): string {
  let out = "";
  let palabra = "";
  const cerrar = () => {
    if (palabra !== "") out += `<span style="white-space:nowrap">${palabra}</span>`;
    palabra = "";
  };
  for (const l of letras) {
    if (l.trim() === "") {
      cerrar();
      out += " ";
    } else palabra += letra(l);
  }
  cerrar();
  return out;
}

export function dividirLetras(texto: string): string[] {
  const seg = new Intl.Segmenter("es", { granularity: "grapheme" });
  return [...seg.segment(texto)].map((x) => x.segment);
}

export interface AnimarLineaOpciones {
  /** Class of the line's `div` (it carries the piece's font). */
  clase: string;
  /** Inline CSS of the line (size, colour), ending in `;` or empty. */
  estilo: string;
  /** Plain text: it is escaped here. */
  texto: string;
  /** Seconds, relative to the clip's start, when this line starts to enter. */
  delayS: number;
  entradaS: number;
  salidaS: number;
  /** The clip's `data-duration`: nothing animates past it. */
  durS: number;
  /** Colour of the highlight pill. */
  acento: string;
  /** Colour of the line's text, to keep it readable over a pill of its own colour. */
  color?: string;
}

export interface LineaAnimada {
  css: string[];
  html: string;
  /** When the last animation of the line ends, in seconds from the clip's start (never past `durS`). */
  finS: number;
}

interface Ventana {
  /** Start of the entrance. */
  d: number;
  /** Length of the entrance. */
  e: number;
  /** Length of the exit and when it starts. */
  sal: number;
  salIni: number;
}

const CURVA_SUAVE = "cubic-bezier(0.16,1,0.3,1)";

function ventana(o: AnimarLineaOpciones): Ventana {
  const sal = abajo(Math.min(Math.max(0, o.salidaS), Math.max(0, o.durS) * 0.25));
  const fin = ms(Math.max(0, o.durS - sal));
  const d = abajo(Math.min(Math.max(0, o.delayS), Math.max(0, fin - 0.05)));
  const e = abajo(Math.max(0, Math.min(o.entradaS, fin - d)));
  return { d, e, sal, salIni: fin };
}

const kf = (nombre: string, cuerpo: string) => `@keyframes ${nombre}{${cuerpo}}`;
const anim = (nombre: string, dur: number, curva: string, delay: number) => `${nombre} ${s3(dur)}s ${curva} ${s3(delay)}s both`;

const FADE_OUT = "from{opacity:1}to{opacity:0}";

export function animarLinea(preset: AnimacionTexto, o: AnimarLineaOpciones): LineaAnimada {
  const w = ventana(o);
  const salida = (nombre: string) => anim(nombre, w.sal, "ease-in", w.salIni);
  const linea = (animaciones: string[], contenido: string, extraEstilo = "") =>
    `<div class="${escapeHtml(o.clase)}" style="${o.estilo}${extraEstilo}animation:${animaciones.join(",")}">${contenido}</div>`;
  const texto = escapeHtml(o.texto);
  const fin = ms(Math.max(w.d + w.e, w.salIni + w.sal));

  switch (preset) {
    case "suave-abajo":
      return {
        css: [kf("an-suave-in", "from{opacity:0;transform:translateY(24px)}to{opacity:1;transform:none}"), kf("an-suave-out", FADE_OUT)],
        html: linea([anim("an-suave-in", w.e, CURVA_SUAVE, w.d), salida("an-suave-out")], texto),
        finS: fin,
      };
    case "golpe-rebote":
      return {
        css: [
          kf("an-golpe-in", "0%{opacity:0;transform:scale(0)}60%{opacity:1;transform:scale(1.1)}100%{opacity:1;transform:scale(1)}"),
          kf("an-golpe-out", "from{opacity:1;transform:scale(1)}to{opacity:0;transform:scale(0.85)}"),
        ],
        html: linea([anim("an-golpe-in", w.e, "cubic-bezier(0.34,1.56,0.64,1)", w.d), salida("an-golpe-out")], texto),
        finS: fin,
      };
    case "barrido-texto":
      return {
        css: [
          // The inset is wider than the line (-50 % / -10 %) so shadows and descenders are not cut at the end.
          kf("an-barrido-in", "from{clip-path:inset(-50% 100% -50% -10%)}to{clip-path:inset(-50% -10% -50% -10%)}"),
          kf("an-barrido-out", "from{clip-path:inset(-50% -10% -50% -10%)}to{clip-path:inset(-50% -10% -50% 100%)}"),
        ],
        html: linea([anim("an-barrido-in", w.e, "cubic-bezier(0.65,0,0.35,1)", w.d), salida("an-barrido-out")], texto),
        finS: fin,
      };
    case "letra-por-letra": {
      const letras = dividirLetras(o.texto);
      const visibles = letras.filter((l) => l.trim() !== "").length;
      const dur = abajo(Math.min(0.2, Math.max(0, w.salIni - w.d)));
      const paso = visibles > 1 ? abajo(Math.max(0, Math.min(0.05, (w.salIni - w.d - dur) / (visibles - 1)))) : 0;
      let k = 0;
      const spans = porPalabras(letras, (l) => {
        const delay = ms(w.d + k * paso);
        k += 1;
        return `<span class="an-ch" style="animation:${anim("an-letra-in", dur, "cubic-bezier(0.16,1,0.3,1)", delay)}">${escapeHtml(l)}</span>`;
      });
      return {
        css: [
          ".an-ch{display:inline-block}",
          kf("an-letra-in", "from{opacity:0;transform:translateY(-0.4em)}to{opacity:1;transform:none}"),
          kf("an-letra-out", FADE_OUT),
        ],
        html: linea([salida("an-letra-out")], spans),
        finS: ms(Math.max(w.d + (visibles - 1) * paso + dur, w.salIni + w.sal)),
      };
    }
    case "maquina-escribir": {
      const letras = dividirLetras(o.texto);
      const visibles = letras.filter((l) => l.trim() !== "").length;
      const tecla = 0.01;
      const paso = visibles > 1 ? abajo(Math.max(0, Math.min(0.06, (w.salIni - w.d - 0.3 - tecla) / (visibles - 1)))) : 0;
      let k = 0;
      const spans = porPalabras(letras, (l) => {
        const delay = ms(w.d + k * paso);
        k += 1;
        return `<span class="an-ch" style="animation:${anim("an-tecla", tecla, "steps(1,end)", delay)}">${escapeHtml(l)}</span>`;
      });
      const escrito = ms(w.d + Math.max(0, visibles - 1) * paso + tecla);
      // The caret shows from the start, blinks while it types and for a moment after, and is gone before the exit.
      const cursorDur = abajo(Math.max(0.05, Math.min(escrito - w.d + 0.4, w.salIni - w.d)));
      const cursor = `<span class="an-cursor" style="animation:${anim("an-cursor", cursorDur, "steps(1,end)", w.d)}"></span>`;
      return {
        css: [
          ".an-ch{display:inline-block}",
          ".an-cursor{display:inline-block;width:0;height:0.9em;margin-left:0.06em;border-left:0.06em solid currentColor;vertical-align:-0.05em;opacity:0}",
          kf("an-tecla", "from{opacity:0}to{opacity:1}"),
          kf("an-cursor", "0%{opacity:1}20%{opacity:0}40%{opacity:1}60%{opacity:0}80%{opacity:1}99%{opacity:0}100%{opacity:0}"),
          kf("an-maquina-out", FADE_OUT),
        ],
        html: linea([salida("an-maquina-out")], spans + cursor),
        finS: ms(Math.max(escrito, w.d + cursorDur, w.salIni + w.sal)),
      };
    }
    case "resaltado": {
      const palabras = o.texto.split(/\s+/).filter((p) => p.length > 0);
      const n = Math.max(1, palabras.length);
      const slot = abajo(Math.min(0.45, Math.max(0, (w.salIni - w.d) / n)));
      const mismoColor = o.color !== undefined && o.color.toLowerCase() === o.acento.toLowerCase();
      const spans = palabras
        .map((p, k) => {
          const ultima = k === palabras.length - 1;
          const pastilla = `<span class="an-pastilla" style="animation:${anim(ultima ? "an-pastilla-ultima" : "an-pastilla", slot, "ease-out", ms(w.d + k * slot))}"></span>`;
          return `<span class="an-w">${pastilla}${escapeHtml(p)}</span>`;
        })
        .join(" ");
      return {
        css: [
          ".an-w{position:relative;display:inline-block;z-index:0}",
          `.an-pastilla{position:absolute;top:0.08em;bottom:0.02em;left:-0.12em;right:-0.12em;z-index:-1;border-radius:0.18em;background:${o.acento};transform-origin:left center;opacity:0}`,
          kf("an-resaltado-in", "from{opacity:0}to{opacity:1}"),
          kf("an-pastilla", "0%{opacity:1;transform:scaleX(0)}25%{opacity:1;transform:scaleX(1)}85%{opacity:1;transform:scaleX(1)}100%{opacity:0;transform:scaleX(1)}"),
          kf("an-pastilla-ultima", "0%{opacity:1;transform:scaleX(0)}40%{opacity:1;transform:scaleX(1)}100%{opacity:1;transform:scaleX(1)}"),
          kf("an-resaltado-out", FADE_OUT),
        ],
        html: linea([anim("an-resaltado-in", Math.min(w.e, 0.1), "ease-out", w.d), salida("an-resaltado-out")], spans, mismoColor ? "color:#111111;" : ""),
        finS: ms(Math.max(w.d + n * slot, w.salIni + w.sal)),
      };
    }
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Soft zoom of the base video on the talking spans.
// ---------------------------------------------------------------------------------------------------------------------

/** A talking span must be longer than this to get the zoom. */
export const ZOOM_MIN_S = 3;
export const ZOOM_ESCALA_FIN = 1.06;

/** The stretches of the video that are the person talking (everything but the support spans) longer than 3 s. */
export function tramosZoom(duracionS: number, apoyos: { ini: number; fin: number }[]): { ini: number; fin: number }[] {
  const orden = apoyos.filter((a) => a.fin > a.ini).sort((a, b) => a.ini - b.ini);
  const tramos: { ini: number; fin: number }[] = [];
  let cursor = 0;
  for (const a of orden) {
    if (a.ini > cursor) tramos.push({ ini: cursor, fin: Math.min(a.ini, duracionS) });
    cursor = Math.max(cursor, a.fin);
  }
  if (cursor < duracionS) tramos.push({ ini: cursor, fin: duracionS });
  return tramos.filter((t) => t.fin - t.ini > ZOOM_MIN_S + 1e-9).map((t) => ({ ini: ms(t.ini), fin: ms(t.fin) }));
}

/**
 * The base video inside a wrapper that scales 1.00 → 1.06 over each talking span (the video stays the clip; the transform
 * lives on its parent). With no spans the video is returned as it was.
 */
export function zoomBase(a: { videoHtml: string; tramos: { ini: number; fin: number }[]; lienzo: { ancho: number; alto: number } }): { css: string[]; html: string } {
  if (a.tramos.length === 0) return { css: [], html: a.videoHtml };
  const lista = a.tramos.map((t) => `an-zoom ${s3(t.fin - t.ini)}s linear ${s3(t.ini)}s`).join(",");
  return {
    css: [
      `.zoom-base{position:absolute;top:0;left:0;width:${a.lienzo.ancho}px;height:${a.lienzo.alto}px;z-index:0;transform-origin:50% 50%}`,
      kf("an-zoom", `from{transform:scale(1)}to{transform:scale(${ZOOM_ESCALA_FIN})}`),
    ],
    html: `<div class="zoom-base" style="animation:${lista}">${a.videoHtml}</div>`,
  };
}
