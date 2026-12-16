import { z } from "zod";
import type { Word } from "../schemas.ts";
import { displayForms, normWord } from "../spoken-numbers.ts";
import type { EstiloVideo } from "../style.ts";
import { escapeHtml } from "../subtitle-text.ts";
import { ANIMACION_DEFECTO, animarLinea } from "./animaciones.ts";
import { contrasteCss, sombraReforzada } from "./contraste.ts";
import { cssString } from "./subtitulos-palabra.ts";
import { anchoTextoPx, ms, PX_PISO_TEXTO, pxQueCabe, s3, seg } from "./util.ts";
import type { PiezaHtml } from "./util.ts";

const HEX = /^#[0-9a-fA-F]{6}$/;

export const ClaveLineaSchema = z.object({
  /** Index of the spoken word (`words.json`) this line shows. */
  i: z.number().int().min(0),
  /** How many spoken words in a row this line shows (2 or 3); absent means one. */
  n: z.number().int().min(2).max(3).optional(),
  texto: z.string().min(1).max(40),
  /** The small line above the big one (a connector or the lead-in word). */
  chica: z.boolean(),
  px: z.number().gt(0),
  color: z.string().regex(HEX),
});
export type ClaveLinea = z.infer<typeof ClaveLineaSchema>;

/** One keyword block: a small line and a big line, lowercase, on screen from its word until the next one. */
export const PalabrasClavePiezaSchema = z.object({
  id: z.string().min(1),
  tipo: z.literal("palabras-clave"),
  capa: z.literal("delante"),
  lineas: z.array(ClaveLineaSchema).min(1).max(2),
  inicio: z.number().min(0),
  fin: z.number(),
  /** Set by the contrast guard when the picture behind the block is bright: `fuerte` a stronger soft shadow, `halo` a soft dark glow hugging the glyphs (never a box). */
  contraste: z.enum(["fuerte", "halo"]).optional(),
});
export type PalabrasClavePieza = z.infer<typeof PalabrasClavePiezaSchema>;

/** Entrance of each line, the gap between lines, and the exit of the whole block (fixed by the reference reel). */
export const CLAVE_ENTRADA_S = 0.34;
export const CLAVE_ESCALON_S = 0.08;
export const CLAVE_SALIDA_S = 0.12;
export const CLAVE_CURVA = "0.16,1,0.3,1";
/** How long a block may stay, and the least that is worth drawing. */
export const CLAVE_DURACION_S = { min: 0.3, max: 2.5 };
/** After the last word of the screen's last block, how long it lingers when no word follows. */
const COLA_S = 0.4;

const strip = (s: string) => s.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");
const relOf = (e: EstiloVideo) => (e.graficos.gancho.chicaRel.min + e.graficos.gancho.chicaRel.max) / 2;
const bandOf = (e: EstiloVideo) => e.graficos.gancho.zona.abajoPx - e.graficos.gancho.zona.arribaPx;

/** How many spoken words a line shows, and the most a whole block shows. */
export const nPalabras = (l: { n?: number | undefined }): number => l.n ?? 1;
export const CLAVE_PALABRAS_MAX = 3;
/** The spoken word indices a keyword block repeats on screen. */
export const palabrasDeClave = (lineas: { i: number; n?: number | undefined }[]): number[] => lineas.flatMap((l) => Array.from({ length: nPalabras(l) }, (_, k) => l.i + k));

/** What a keyword shows for a spoken word: its numeral when it is a number word, else the word in lowercase without punctuation. */
function shown(word: Word): string {
  const forms = displayForms(word.texto);
  return forms.length > 1 ? (forms[1] as string) : strip(word.texto).toLocaleLowerCase("es");
}

/**
 * The size of each line: the heavy ones the biggest the style allows, then smaller until the widest fits 88 % of the
 * canvas width (and the stack fits the band). The small line is `chicaRel` of the heavy one.
 */
export function fitPalabrasClave(lineas: { texto: string; chica: boolean }[], estilo: EstiloVideo): { ok: true; px: number[] } | { ok: false; motivo: string } {
  const g = estilo.graficos.gancho;
  const rel = relOf(estilo);
  const weight = (l: { chica: boolean }) => (l.chica ? rel : 1);
  const sumW = lineas.reduce((a, l) => a + weight(l), 0);
  const heightLimit = bandOf(estilo) / (g.interlineaEm * sumW);
  let widest: { texto: string; limit: number } | null = null;
  for (const l of lineas) {
    const limit = pxQueCabe(l.texto, g.anchoEm, estilo) / weight(l);
    if (!widest || limit < widest.limit) widest = { texto: l.texto, limit };
  }
  const heavy = Math.floor(Math.min(g.pesadaPx.max, heightLimit, widest?.limit ?? Infinity));
  if (heavy < PX_PISO_TEXTO) {
    return { ok: false, motivo: widest && Math.floor(widest.limit) < PX_PISO_TEXTO ? `la palabra «${widest.texto}» es demasiado ancha para la pantalla` : "las palabras clave no caben en la zona" };
  }
  return { ok: true, px: lineas.map((l) => (l.chica ? Math.round(heavy * rel) : heavy)) };
}

/**
 * A keyword block from spoken words (one or two, in a row; `chica` marks the small line). It enters at its first word and
 * leaves when `hastaS` (the next word, by default) arrives, never longer than `CLAVE_DURACION_S.max`.
 */
export function buildPalabrasClave(a: {
  words: Word[];
  lineas: { i: number; chica: boolean; n?: number }[];
  estilo: EstiloVideo;
  duracionS: number;
  id: string;
  /** Colour of the heavy line (the style's accent by default). */
  color?: string;
  /** The block is gone by then (the next keyword, the end of the B-roll…). */
  hastaS?: number;
}): { ok: true; pieza: PalabrasClavePieza } | { ok: false; motivo: string } {
  const { words, estilo } = a;
  const g = estilo.graficos;
  const fail = (motivo: string) => ({ ok: false as const, motivo });
  if (a.lineas.length < 1 || a.lineas.length > 2) return fail("una palabra clave tiene una o dos líneas");
  for (const [k, l] of a.lineas.entries()) {
    const n = nPalabras(l);
    if (!Number.isInteger(l.i) || !Number.isInteger(n) || n < 1) return fail(`la palabra ${l.i} no existe en lo que dijiste`);
    for (let j = 0; j < n; j++) if (!words[l.i + j]) return fail(`la palabra ${l.i + j} no existe en lo que dijiste`);
    if (k > 0) {
      const prev = a.lineas[k - 1] as { i: number; n?: number };
      if (l.i !== prev.i + nPalabras(prev)) return fail("las palabras de la palabra clave tienen que ser seguidas");
    }
  }
  if (palabrasDeClave(a.lineas).length > CLAVE_PALABRAS_MAX) return fail(`una palabra clave lleva ${CLAVE_PALABRAS_MAX} palabras como máximo`);
  // With no heavy line, every line is heavy: a block of only small words would be a block of nothing.
  const todasChicas = a.lineas.every((l) => l.chica);
  const textos = a.lineas.map((l) => ({
    i: l.i,
    n: nPalabras(l),
    chica: todasChicas ? false : l.chica,
    texto: Array.from({ length: nPalabras(l) }, (_, j) => shown(words[l.i + j] as Word)).join(" "),
  }));
  if (textos.some((l) => l.texto === "")) return fail("la palabra clave no tiene texto");
  const fit = fitPalabrasClave(textos, estilo);
  if (!fit.ok) return fail(fit.motivo);

  const lastLine = textos[textos.length - 1] as { i: number; n: number };
  const first = words[(textos[0] as { i: number }).i] as Word;
  const last = words[lastLine.i + lastLine.n - 1] as Word;
  const inicio = Math.max(0, first.inicio - g.entrada.adelantoS);
  const siguiente = words[last.i + 1];
  const natural = siguiente ? siguiente.inicio : last.fin + COLA_S;
  const fin = Math.min(natural, inicio + CLAVE_DURACION_S.max, a.duracionS, a.hastaS ?? Infinity);
  if (fin - inicio < CLAVE_DURACION_S.min - 1e-9) return fail("la palabra clave no tiene tiempo de verse antes de que termine el video o la siguiente palabra");
  const color = a.color ?? g.acento.principal;
  return {
    ok: true,
    pieza: {
      id: a.id,
      tipo: "palabras-clave",
      capa: "delante",
      lineas: textos.map((l, k) => ({ i: l.i, ...(l.n > 1 ? { n: l.n } : {}), texto: l.texto, chica: l.chica, px: fit.px[k] as number, color: l.chica ? g.texto : color })),
      inicio: ms(inicio),
      fin: ms(fin),
    },
  };
}

export function validatePalabrasClave(p: PalabrasClavePieza, words: Word[], duracionS: number, estilo: EstiloVideo): { errores: string[]; avisos: string[] } {
  const g = estilo.graficos.gancho;
  const errores: string[] = [];
  const avisos: string[] = [];
  const nombre = `La palabra clave «${p.lineas.map((l) => l.texto).join(" ")}»`;

  let existen = true;
  p.lineas.forEach((l, k) => {
    const n = nPalabras(l);
    const dichasW = Array.from({ length: n }, (_, j) => words[l.i + j]);
    const w = dichasW[0];
    if (dichasW.some((x) => !x)) {
      errores.push(`${nombre} usa la palabra ${l.i}, que no existe en lo que dijiste.`);
      existen = false;
      return;
    }
    const reales = dichasW as Word[];
    const dichas = n === 1 ? [normWord((w as Word).texto), ...displayForms((w as Word).texto).map(normWord)] : [normWord(reales.map((x) => x.texto).join(" ")), normWord(reales.map((x) => shown(x)).join(" "))];
    if (!dichas.includes(normWord(l.texto))) errores.push(`La palabra «${l.texto}» de la palabra clave no está en lo que dijiste (en esa posición dices «${reales.map((x) => strip(x.texto)).join(" ")}»).`);
    if (k > 0) {
      const prev = p.lineas[k - 1] as ClaveLinea;
      if (l.i !== prev.i + nPalabras(prev)) errores.push(`${nombre}: las palabras tienen que ser seguidas.`);
    }
    if (!HEX.test(l.color)) errores.push(`${nombre}: el color «${l.color}» no es un color válido (#RRGGBB).`);
  });

  const ancho = anchoTextoPx(estilo);
  for (const l of p.lineas) {
    if (l.px < PX_PISO_TEXTO || l.px > g.pesadaPx.max) errores.push(`La palabra «${l.texto}» de la palabra clave mide ${l.px} px; tiene que medir entre ${PX_PISO_TEXTO} y ${g.pesadaPx.max} px.`);
    if ([...l.texto].length * l.px * g.anchoEm > ancho + 0.01) errores.push(`La palabra «${l.texto}» es demasiado ancha para la pantalla.`);
  }
  const heavy = p.lineas.filter((l) => !l.chica);
  const ref = heavy.length > 0 ? Math.max(...heavy.map((l) => l.px)) : null;
  if (ref !== null) {
    for (const l of p.lineas.filter((x) => x.chica)) {
      if (l.px > ref) errores.push(`La línea chica «${l.texto}» no puede ser más grande que la fuerte.`);
    }
  }
  const altura = p.lineas.reduce((a, l) => a + l.px * g.interlineaEm, 0);
  if (altura > bandOf(estilo) + 0.01) errores.push(`${nombre} no cabe en la zona (${g.zona.arribaPx}–${g.zona.abajoPx} px).`);

  if (p.inicio < 0) errores.push(`${nombre} empieza antes de que empiece el video.`);
  if (p.fin > duracionS + 0.001) errores.push(`${nombre} termina después del final del video.`);
  if (p.fin <= p.inicio) errores.push(`${nombre} termina antes de empezar o no dura nada.`);
  else if (existen) {
    const dur = p.fin - p.inicio;
    if (dur > CLAVE_DURACION_S.max + 0.001) avisos.push(`${nombre} dura ${seg(dur)} s, más de lo habitual (hasta ${seg(CLAVE_DURACION_S.max)} s).`);
    const primera = words[(p.lineas[0] as ClaveLinea).i];
    if (primera && p.inicio > primera.inicio + 0.001) errores.push(`${nombre} entra después de que dices la palabra.`);
  }
  return { errores, avisos };
}

/**
 * The block as HTML: one clip in the hook zone; each line enters (blur and rise) when the clip starts, 0,08 s after the
 * one before; the whole block leaves 0,12 s before its end. Every animation is on a child, never on the `.clip`.
 */
export function palabrasClaveHtml(p: PalabrasClavePieza, ctx: { estilo: EstiloVideo; acento: string; words: Word[] }): PiezaHtml {
  const { estilo } = ctx;
  const g = estilo.graficos;
  const gs = g.gancho;
  const dur = p.fin - p.inicio;
  const lado = Math.max(0, Math.floor((estilo.lienzo.ancho - anchoTextoPx(estilo)) / 2));
  const { texto: sombra, fondo } = contrasteCss(g);
  const id = escapeHtml(p.id);
  const css = [
    `.g-clave{position:absolute;top:${gs.zona.arribaPx}px;height:${gs.zona.abajoPx - gs.zona.arribaPx}px;left:${lado}px;right:${lado}px;z-index:20}`,
    `.kw-in{width:100%;height:100%;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;${fondo}}`,
    `.kl{font-family:"${cssString(gs.pesada.familia)}",sans-serif;font-weight:${gs.pesada.peso};font-style:${gs.pesada.cursiva ? "italic" : "normal"};letter-spacing:${gs.espaciadoEm}em;line-height:${gs.interlineaEm};white-space:nowrap;${sombra}}`,
    "@keyframes k-in{0%{opacity:0;transform:translateY(24px) scale(1.12);filter:blur(18px)}100%{opacity:1;transform:none;filter:blur(0)}}",
    "@keyframes k-out{0%{opacity:1;filter:blur(0)}100%{opacity:0;filter:blur(14px)}}",
  ];
  // `suave-abajo` is the look the reference reel fixed (blur and rise); any other preset comes from the catalogue.
  const preset = g.animacionTexto;
  const lineas = p.lineas
    .map((l, j) => {
      if (preset === ANIMACION_DEFECTO) {
        return `<div class="kl" style="font-size:${l.px}px;color:${l.color};animation:k-in ${s3(CLAVE_ENTRADA_S)}s cubic-bezier(${CLAVE_CURVA}) ${s3(j * CLAVE_ESCALON_S)}s both">${escapeHtml(l.texto)}</div>`;
      }
      const a = animarLinea(preset, { clase: "kl", estilo: `font-size:${l.px}px;color:${l.color};`, texto: l.texto, delayS: j * CLAVE_ESCALON_S, entradaS: CLAVE_ENTRADA_S, salidaS: CLAVE_SALIDA_S, durS: dur, acento: g.acento.principal, color: l.color });
      css.push(...a.css);
      return a.html;
    })
    .join("");
  // On a bright picture (see `contraste-fondo.ts`) this block alone gets a stronger shadow (or a soft glow hugging the glyphs).
  if (p.contraste) css.push(`#g-${id} .kl{text-shadow:${sombraReforzada(p.contraste, g.sombra)};}`);
  const clips =
    `<div class="clip g-clave" id="g-${id}" data-start="${s3(p.inicio)}" data-duration="${s3(dur)}">` +
    `<div class="kw-in" style="animation:k-out ${s3(CLAVE_SALIDA_S)}s ease-in ${s3(Math.max(0, dur - CLAVE_SALIDA_S))}s both">${lineas}</div></div>`;
  return { css, clips, fuentes: [{ familia: gs.pesada.familia, archivo: gs.pesada.archivo, peso: gs.pesada.peso, cursiva: gs.pesada.cursiva }] };
}
