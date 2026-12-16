import type { EstiloVideo } from "./style.ts";
import { corregirTexto } from "./vocabulario.ts";
import type { Vocabulario } from "./vocabulario.ts";

const LEADING = /^[¿¡"“”‘’'«»(\[{…—–\s]+/u;
const TRAILING = /[.,;:!?…"“”‘’'»)\]}—–\s]+$/u;

/** The text a viewer reads for one spoken word: sentence punctuation dropped, digits and other symbols kept. */
export function displayText(raw: string, letras: "minusculas" | "mayusculas" | "original", vocab?: Vocabulario): string {
  const limpio = raw.trim().replace(TRAILING, "").replace(LEADING, "");
  const t = vocab ? corregirTexto(limpio, vocab) : limpio;
  if (letras === "minusculas") return t.toLocaleLowerCase("es");
  if (letras === "mayusculas") return t.toLocaleUpperCase("es");
  return t;
}

/** The width of one line of captions, in px: the safe width of the canvas minus the box padding. */
export function anchoLineaPx(estilo: EstiloVideo): number {
  const { izquierdaPx, derechaPx } = estilo.subtitulos.zonasSeguras;
  return estilo.lienzo.ancho - izquierdaPx - derechaPx - 2 * (estilo.subtitulos.caja?.padXPx ?? 0);
}

/** Average glyph width in em (the estimate used everywhere to fit captions): capitals are wider than lowercase. */
export const emDeLetras = (estilo: EstiloVideo): number => (estilo.subtitulos.tipografia.letras === "mayusculas" ? 0.8 : 0.7);

/** The text fits one line at the style's smallest size (a lone word never counts as too wide: it is shrunk instead). */
export function cabeEnUnaLinea(texto: string, estilo: EstiloVideo): boolean {
  const palabras = texto.split(/\s+/).filter((w) => w !== "");
  if (palabras.length <= 1) return true;
  return [...texto].length * emDeLetras(estilo) * estilo.subtitulos.tipografia.minPx <= anchoLineaPx(estilo);
}

/** Font size that keeps `text` on ONE line inside the safe width (a phrase never wraps), never below the style's minimum. */
export function fitFontPx(text: string, estilo: EstiloVideo): number {
  const { tipografia } = estilo.subtitulos;
  const oneLine = anchoLineaPx(estilo);
  const em = emDeLetras(estilo);
  const n = [...text].length;
  const total = n * em * tipografia.tamanoPx <= oneLine ? tipografia.tamanoPx : Math.max(tipografia.minPx, Math.floor(oneLine / (n * em)));
  // The longest word must fit one line whole, even below the style's minimum: the page never breaks a word in two.
  const longest = Math.max(1, ...text.split(/\s+/).map((w) => [...w].length));
  return Math.min(total, Math.max(12, Math.floor(oneLine / (longest * em))));
}

export function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}
