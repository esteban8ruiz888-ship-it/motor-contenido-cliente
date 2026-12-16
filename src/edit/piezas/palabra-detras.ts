import { z } from "zod";
import type { Cabeza } from "../matte.ts";
import type { Word } from "../schemas.ts";
import type { EstiloVideo } from "../style.ts";
import { escapeHtml } from "../subtitle-text.ts";
import { cssString } from "./subtitulos-palabra.ts";
import { delayFor, KF_FADE, KF_POP, ms, s3, seg } from "./util.ts";
import type { PiezaHtml } from "./util.ts";

/**
 * A giant word drawn BETWEEN the background and the person (needs the matte of pass 2). One spoken word or two, in
 * the sky band of the style; the person walks in front of it.
 */
export const PalabraDetrasPiezaSchema = z.object({
  id: z.string().min(1),
  tipo: z.literal("palabra-detras"),
  capa: z.literal("detras"),
  /** The spoken words it repeats (indices in `words.json`), in a row. */
  palabras: z.array(z.number().int().min(0)).min(1).max(2),
  texto: z.string().min(1).max(14),
  px: z.number().gt(0),
  inicio: z.number().min(0),
  fin: z.number(),
});
export type PalabraDetrasPieza = z.infer<typeof PalabraDetrasPiezaSchema>;

/** The smallest a behind word may be: below this it stops reading as a giant word. */
export const PALABRA_DETRAS_MIN_PX = 72;
export const PALABRA_DETRAS_MAX_S = 3;
/** How far before the word is said the behind word may appear (it may also appear while it is being said). */
const ANTES_S = 0.5;

const safeWidth = (e: EstiloVideo) => e.lienzo.ancho - e.subtitulos.zonasSeguras.izquierdaPx - e.subtitulos.zonasSeguras.derechaPx;
const letras = (t: string) => [...t.toUpperCase()].length;

/** The biggest size that fits the safe width and the zone, capped by the style's `pxMax`. */
export function fitPalabraDetras(texto: string, estilo: EstiloVideo): { ok: true; px: number } | { ok: false; motivo: string } {
  const d = estilo.graficos.palabraDetras;
  const c = estilo.graficos.cifra;
  const px = Math.floor(Math.min(d.pxMax, (d.zona.abajoPx - d.zona.arribaPx) / c.interlineaEm, safeWidth(estilo) / (letras(texto) * c.anchoEm)));
  if (px < PALABRA_DETRAS_MIN_PX) return { ok: false, motivo: `«${texto}» es muy larga para ir gigante detrás de la cabeza` };
  return { ok: true, px };
}

export interface Rect {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}

/** Where the word sits on the canvas (pixels): centred across, centred in the zone. Same numbers as its HTML. */
export function palabraRect(p: { texto: string; px: number }, estilo: EstiloVideo): Rect {
  const d = estilo.graficos.palabraDetras;
  const c = estilo.graficos.cifra;
  const w = letras(p.texto) * p.px * c.anchoEm;
  const h = p.px * c.interlineaEm;
  const cx = estilo.lienzo.ancho / 2;
  const cy = (d.zona.arribaPx + d.zona.abajoPx) / 2;
  return { x0: cx - w / 2, x1: cx + w / 2, y0: cy - h / 2, y1: cy + h / 2 };
}

/**
 * The part of the word's rectangle outside the head box. With `zoomMax` > 0 the head box is grown around the centre of
 * the frame by that much: the worst case of a zoom, so the check holds at every zoom the style allows.
 */
export function visibleFraction(r: Rect, cabeza: Cabeza, estilo: EstiloVideo, zoomMax: number): number {
  const W = estilo.lienzo.ancho;
  const H = estilo.lienzo.alto;
  const k = 1 + zoomMax;
  const sx = (x: number) => W / 2 + (x * W - W / 2) * k;
  const sy = (y: number) => H / 2 + (y * H - H / 2) * k;
  const ix = Math.max(0, Math.min(r.x1, sx(cabeza.x1)) - Math.max(r.x0, sx(cabeza.x0)));
  const iy = Math.max(0, Math.min(r.y1, sy(cabeza.y1)) - Math.max(r.y0, sy(cabeza.y0)));
  const area = (r.x1 - r.x0) * (r.y1 - r.y0);
  return area > 0 ? 1 - (ix * iy) / area : 0;
}

const norm = (s: string) =>
  s
    .toUpperCase()
    .replace(/[^\p{L}\p{N} ]/gu, "")
    .replace(/\s+/g, " ")
    .trim();
const consecutive = (xs: number[]) => xs.every((x, k) => k === 0 || x === (xs[k - 1] as number) + 1);
const pct = (n: number) => Math.floor(n * 100 + 1e-6);

export interface PalabraDetrasCtx {
  words: Word[];
  duracionS: number;
  estilo: EstiloVideo;
  mate: { disponible: boolean; cabezas: Cabeza[] };
  zoomMax: number;
}

export function validatePalabraDetras(p: PalabraDetrasPieza, ctx: PalabraDetrasCtx): { errores: string[]; avisos: string[] } {
  const { words, estilo } = ctx;
  const errores: string[] = [];
  const name = `La palabra de detrás «${p.texto}»`;
  if (!estilo.recorte.activo) errores.push(`${name} no puede ir: este estilo no usa texto detrás de la cabeza (recorte.activo).`);
  if (!ctx.mate.disponible) errores.push("El texto detrás de la cabeza necesita el recorte de la persona, y este video no lo tiene.");

  const missing = p.palabras.filter((i) => !words[i]);
  for (const i of missing) errores.push(`${name} usa la palabra ${i}, que no existe en lo que dijiste.`);
  if (!consecutive(p.palabras)) errores.push(`${name}: sus palabras tienen que ser seguidas.`);
  if (missing.length === 0) {
    const dicho = p.palabras.map((i) => words[i]!.texto).join(" ");
    if (norm(dicho) !== norm(p.texto)) errores.push(`${name} no es lo que dijiste (en esa posición dices «${dicho}»).`);
    const first = words[p.palabras[0]!]!;
    if (p.inicio < first.inicio - ANTES_S || p.inicio > first.fin) errores.push(`${name} no se dice cuando aparece (se dice en el segundo ${seg(first.inicio)}).`);
  }

  if (p.inicio < 0) errores.push(`${name} empieza antes de que empiece el video.`);
  if (p.fin > ctx.duracionS + 0.001) errores.push(`${name} termina después del final del video.`);
  if (p.fin <= p.inicio) errores.push(`${name} termina antes de empezar o no dura nada.`);
  if (p.fin - p.inicio > PALABRA_DETRAS_MAX_S + 0.001) errores.push(`${name} dura ${seg(p.fin - p.inicio)} s: no puede durar más de ${PALABRA_DETRAS_MAX_S} s.`);

  const fit = fitPalabraDetras(p.texto, estilo);
  const z0 = estilo.graficos.palabraDetras.zona;
  const r = palabraRect(p, estilo);
  if (!fit.ok || p.px > fit.px + 0.5 || r.y0 < z0.arribaPx - 0.5 || r.y1 > z0.abajoPx + 0.5 || r.x0 < 0 || r.x1 > estilo.lienzo.ancho) {
    errores.push(`${name} no cabe en la zona (${z0.arribaPx}–${z0.abajoPx} px) a ${p.px} px.`);
  }

  // Readable: in every second of its window, enough of the word stays outside the person (also at the maximum zoom).
  if (ctx.mate.disponible && p.fin > p.inicio) {
    const min = estilo.recorte.visibleMinimo;
    for (let s = Math.floor(p.inicio); s < Math.ceil(p.fin); s++) {
      const cabeza = ctx.mate.cabezas.find((c) => c.t === s);
      if (!cabeza) continue;
      const base = visibleFraction(r, cabeza, estilo, 0);
      if (base < min - 1e-9) {
        errores.push(`${name} queda tapada por la persona en el segundo ${s}: se ve solo el ${pct(base)} % (mínimo ${pct(min)} %).`);
        continue;
      }
      const zoom = visibleFraction(r, cabeza, estilo, ctx.zoomMax);
      if (ctx.zoomMax > 0 && zoom < min - 1e-9) errores.push(`${name} queda tapada por la persona en el segundo ${s} con el zoom máximo: se ve solo el ${pct(zoom)} % (mínimo ${pct(min)} %).`);
    }
  }
  return { errores, avisos: [] };
}

/**
 * The behind word as HTML, for the transparent layer of stage A: one clip at `palabraRect`, in the style's colour. It
 * pops when the word is said and fades at its end.
 */
export function palabraDetrasHtml(p: PalabraDetrasPieza, ctx: { estilo: EstiloVideo; words: Word[] }): PiezaHtml {
  const g = ctx.estilo.graficos;
  const d = g.palabraDetras;
  const f = g.cifra.pesada;
  const r = palabraRect(p, ctx.estilo);
  const dur = p.fin - p.inicio;
  const curva = g.entrada.curva.join(",");
  const first = ctx.words[p.palabras[0] ?? -1];
  const css = [
    `.g-detras{position:absolute;left:0;right:0;top:${ms(r.y0)}px;height:${ms(r.y1 - r.y0)}px;display:flex;align-items:center;justify-content:center;text-align:center}`,
    `.pd{font-family:"${cssString(f.familia)}",sans-serif;font-weight:${f.peso};font-style:${f.cursiva ? "italic" : "normal"};line-height:${g.cifra.interlineaEm};white-space:nowrap;color:${d.color};opacity:${d.opacidad}}`,
    KF_POP,
    KF_FADE,
  ];
  const pop = `animation:g-pop ${s3(g.entrada.popS)}s cubic-bezier(${curva}) ${s3(delayFor(first?.inicio ?? p.inicio, g.entrada.adelantoS, p.inicio))}s both`;
  const clips =
    `<div class="clip g-detras" id="g-${escapeHtml(p.id)}" data-start="${s3(p.inicio)}" data-duration="${s3(dur)}" style="animation:g-fade ${s3(g.cifra.salidaS)}s linear ${s3(Math.max(0, dur - g.cifra.salidaS))}s both">` +
    `<div class="pd" style="font-size:${p.px}px;${pop}">${escapeHtml(p.texto.toUpperCase())}</div></div>`;
  return { css, clips, fuentes: [{ familia: f.familia, archivo: f.archivo, peso: f.peso, cursiva: f.cursiva }] };
}

/** Builds the piece from the spoken words: the text is what was said, the size the biggest that fits. Nothing invented. */
export function buildPalabraDetras(a: {
  words: Word[];
  palabras: number[];
  estilo: EstiloVideo;
  duracionS: number;
  id: string;
}): { ok: true; pieza: PalabraDetrasPieza } | { ok: false; motivo: string } {
  const ws = a.palabras.map((i) => a.words[i]);
  if (ws.length === 0 || ws.some((w) => !w) || !consecutive(a.palabras)) return { ok: false, motivo: "esas palabras no están seguidas en lo que dijiste" };
  const texto = norm(ws.map((w) => w!.texto).join(" "));
  if (texto.length === 0 || texto.length > 14) return { ok: false, motivo: `«${texto}» tiene que tener entre 1 y 14 letras` };
  const fit = fitPalabraDetras(texto, a.estilo);
  if (!fit.ok) return fit;
  const g = a.estilo.graficos;
  const first = ws[0]!;
  const last = ws[ws.length - 1]!;
  const inicio = Math.max(0, first.inicio - g.entrada.adelantoS);
  const fin = Math.min(inicio + Math.min(PALABRA_DETRAS_MAX_S, Math.max(1, last.fin - inicio + g.cifra.sostenS)), a.duracionS);
  if (fin <= inicio) return { ok: false, motivo: `«${texto}» no tiene tiempo de salir antes de que termine el video` };
  const r3 = (n: number) => Math.round(n * 1000) / 1000;
  return { ok: true, pieza: { id: a.id, tipo: "palabra-detras", capa: "detras", palabras: [...a.palabras], texto, px: fit.px, inicio: r3(inicio), fin: r3(fin) } };
}
