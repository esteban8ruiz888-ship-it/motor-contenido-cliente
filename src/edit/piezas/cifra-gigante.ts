import { z } from "zod";
import type { Word } from "../schemas.ts";
import { figureUnit, numberish, numberStart, readFigure } from "../spoken-numbers.ts";
import type { FigureCandidate } from "../spoken-numbers.ts";
import type { EstiloVideo } from "../style.ts";
import { escapeHtml } from "../subtitle-text.ts";
import { ANIMACION_DEFECTO, animarLinea } from "./animaciones.ts";
import { contrasteCss } from "./contraste.ts";
import { cssString } from "./subtitulos-palabra.ts";
import { clamp, delayFor, KF_FADE, KF_POP, ms, s3, seg } from "./util.ts";
import type { PiezaHtml } from "./util.ts";

export const CifraPiezaSchema = z.object({
  id: z.string().min(1),
  tipo: z.literal("cifra-gigante"),
  capa: z.literal("delante"),
  /** The spoken words that make the figure (indices in `words.json`), in a row. */
  palabras: z.array(z.number().int().min(0)).min(1).max(10),
  valor: z.string().min(1).max(9),
  unidad: z.object({ texto: z.string().min(1).max(20), palabras: z.array(z.number().int().min(0)).min(1).max(2) }),
  px: z.number().gt(0),
  unidadPx: z.number().gt(0),
  inicio: z.number().min(0),
  fin: z.number(),
});
export type CifraPieza = z.infer<typeof CifraPiezaSchema>;

/**
 * A figure as a number only: no currency symbol or spaces and no points of thousands, the decimal comma kept.
 * `«$3.500»`, `«3.500»` and `«3500»` are the same figure.
 */
export const normalizarCifra = (valor: string): string => valor.replace(/[^\d.,]/g, "").replace(/\.(?=\d{3}(?!\d))/g, "");

/** `3500` → `3.500` (points of thousands); anything else is left as it is. */
const conPuntosDeMiles = (digitos: string): string => (/^\d{4,}$/.test(digitos) ? digitos.replace(/\B(?=(\d{3})+(?!\d))/g, ".") : digitos);

const safeWidth = (e: EstiloVideo) => e.lienzo.ancho - e.subtitulos.zonasSeguras.izquierdaPx - e.subtitulos.zonasSeguras.derechaPx;
const bandOf = (e: EstiloVideo) => e.graficos.cifra.zona.abajoPx - e.graficos.cifra.zona.arribaPx;

/** The biggest size at which the figure and its unit fit the zone (height) and the safe width. */
export function fitCifra(valor: string, unidadTexto: string, estilo: EstiloVideo): { ok: true; px: number; unidadPx: number } | { ok: false; motivo: string } {
  const c = estilo.graficos.cifra;
  const w = safeWidth(estilo);
  const px = Math.floor(
    Math.min(
      c.tamanoPx.max,
      bandOf(estilo) / ((1 + c.unidadRel) * c.interlineaEm),
      w / ([...valor].length * c.anchoEm),
      w / ([...unidadTexto].length * c.anchoEm * c.unidadRel),
    ),
  );
  if (px < c.tamanoPx.min) return { ok: false, motivo: `la cifra «${valor}» no cabe a tamaño gigante` };
  return { ok: true, px, unidadPx: Math.round(px * c.unidadRel) };
}

export function buildCifra(a: {
  words: Word[];
  candidato: FigureCandidate;
  estilo: EstiloVideo;
  duracionS: number;
  id: string;
}): { ok: true; pieza: CifraPieza } | { ok: false; motivo: string } {
  const { words, candidato: c, estilo } = a;
  const g = estilo.graficos;
  // «3500 millones» is written «3.500»; a bare number keeps its digits (a year is not a figure of thousands).
  const shownValor = conPuntosDeMiles(c.valor);
  const fit = fitCifra(shownValor, c.unidad.texto, estilo);
  if (!fit.ok) return fit;
  const first = words[c.desde];
  const unitLast = words[c.unidad.palabras[c.unidad.palabras.length - 1] as number];
  if (!first || !unitLast) return { ok: false, motivo: `la cifra «${c.valor}» no está en lo que dijiste` };
  const inicio = Math.max(0, first.inicio - g.entrada.adelantoS);
  const dur = clamp(Math.max(unitLast.fin, inicio + g.entrada.popS) - inicio + g.cifra.sostenS, g.cifra.duracionS.min, g.cifra.duracionS.max);
  const fin = Math.min(inicio + dur, a.duracionS);
  if (fin <= inicio) return { ok: false, motivo: `la cifra «${c.valor}» no tiene tiempo de salir antes de que termine el video` };
  const palabras: number[] = [];
  for (let k = c.desde; k <= c.hasta; k++) palabras.push(k);
  return {
    ok: true,
    pieza: {
      id: a.id,
      tipo: "cifra-gigante",
      capa: "delante",
      palabras,
      valor: shownValor,
      unidad: { texto: c.unidad.texto, palabras: [...c.unidad.palabras] },
      px: fit.px,
      unidadPx: fit.unidadPx,
      inicio: ms(inicio),
      fin: ms(fin),
    },
  };
}

const consecutive = (xs: number[]) => xs.every((x, k) => k === 0 || x === (xs[k - 1] as number) + 1);

export function validateCifra(p: CifraPieza, words: Word[], duracionS: number, estilo: EstiloVideo): { errores: string[]; avisos: string[] } {
  const c = estilo.graficos.cifra;
  const errores: string[] = [];
  const avisos: string[] = [];
  const name = `La cifra «${p.valor}»`;

  const missing = [...p.palabras, ...p.unidad.palabras].filter((i) => !words[i]);
  for (const i of missing) errores.push(`${name} usa la palabra ${i}, que no existe en lo que dijiste.`);
  if (!consecutive(p.palabras) || !consecutive(p.unidad.palabras)) errores.push(`${name}: las palabras de la cifra y de la unidad tienen que ser seguidas.`);

  if (missing.length === 0 && consecutive(p.palabras) && consecutive(p.unidad.palabras)) {
    const first = p.palabras[0] as number;
    const last = p.palabras[p.palabras.length - 1] as number;
    const said = readFigure(words, first);
    const start = numberStart(words, first);
    const whole = start < first ? readFigure(words, start) : null;
    const wholeUnit = whole ? figureUnit(words, whole) : null;
    if (start < first) {
      const dicho = words.slice(start, (wholeUnit ? wholeUnit.palabras[wholeUnit.palabras.length - 1]! : whole?.hasta ?? first) + 1).map((w) => w.texto).join(" ");
      errores.push(`${name} es solo una parte del número que dijiste («${dicho}»${whole ? `, que es ${whole.valor}${wholeUnit ? ` ${wholeUnit.texto}` : ""}` : ""}).`);
    } else if (!said) {
      errores.push(`${name} no es una cifra que dijiste (en esa posición dices «${words[first]?.texto ?? ""}»).`);
    } else if (normalizarCifra(said.valor) !== normalizarCifra(p.valor)) {
      errores.push(`${name} no es la que dijiste (en esa posición dices «${words.slice(first, said.hasta + 1).map((w) => w.texto).join(" ")}», que es ${said.valor}).`);
    } else if (said.hasta !== last) {
      errores.push(`${name} no cubre justo las palabras de la cifra dicha.`);
    }
    if ((p.unidad.palabras[0] as number) !== last + 1) {
      errores.push(`${name}: la unidad tiene que ir justo después de la cifra.`);
    } else if (said && start === first) {
      const spoken = figureUnit(words, said);
      const end = said.unidad ? (spoken?.palabras[spoken.palabras.length - 1] ?? last) : last;
      if (numberish(words[end + 1])) errores.push(`${name} es solo una parte del número que dijiste (sigue «${words[end + 1]!.texto}»).`);
      if (spoken === null) errores.push(`${name}: la unidad que dijiste no es una de las que se pueden mostrar.`);
      else if (spoken.texto !== p.unidad.texto) errores.push(`${name}: la unidad «${p.unidad.texto}» no es la que dijiste (dices «${spoken.texto}»).`);
      else if (spoken.palabras.join(",") !== p.unidad.palabras.join(",")) errores.push(`${name}: la unidad no cubre justo las palabras que dijiste.`);
    }
  }

  if (p.px < c.tamanoPx.min || p.px > c.tamanoPx.max) {
    errores.push(`${name} mide ${p.px} px; tiene que medir entre ${c.tamanoPx.min} y ${c.tamanoPx.max} px.`);
  }
  const fit = fitCifra(p.valor, p.unidad.texto, estilo);
  const w = safeWidth(estilo);
  const noCabe =
    !fit.ok ||
    p.px > fit.px ||
    [...p.valor].length * p.px * c.anchoEm > w ||
    [...p.unidad.texto].length * p.unidadPx * c.anchoEm > w ||
    (p.px + p.unidadPx) * c.interlineaEm > bandOf(estilo) + 0.01;
  if (noCabe) errores.push(`${name} no cabe en la zona (${c.zona.arribaPx}–${c.zona.abajoPx} px) a ${p.px} px.`);

  if (p.inicio < 0) errores.push(`${name} empieza antes de que empiece el video.`);
  if (p.fin > duracionS + 0.001) errores.push(`${name} termina después del final del video.`);
  if (p.fin <= p.inicio) errores.push(`${name} termina antes de empezar o no dura nada.`);
  const dur = p.fin - p.inicio;
  if (p.fin > p.inicio && (dur < c.duracionS.min - 0.001 || dur > c.duracionS.max + 0.001)) {
    avisos.push(`${name} dura ${seg(dur)} s, más de lo habitual (${seg(c.duracionS.min)}–${seg(c.duracionS.max)} s).`);
  }
  return { errores, avisos };
}

/**
 * The figure as HTML: one clip centred in the figure zone, the figure in the text colour and its unit below it in the accent.
 * Both pop when they are said; the clip fades out at its end. `sinUnidad` (a carousel figure with no unit) leaves the
 * unit line out.
 */
export function cifraHtml(p: CifraPieza, ctx: { estilo: EstiloVideo; acento: string; words: Word[]; sinUnidad?: boolean }): PiezaHtml {
  const { estilo, words } = ctx;
  const g = estilo.graficos;
  const c = g.cifra;
  const seguras = estilo.subtitulos.zonasSeguras;
  const dur = p.fin - p.inicio;
  const acento = ctx.acento === "lujo" ? g.acento.lujo : g.acento.principal;
  const curva = g.entrada.curva.join(",");
  const { texto: sombra, fondo } = contrasteCss(g);
  const letra = `font-family:"${cssString(c.pesada.familia)}",sans-serif;font-weight:${c.pesada.peso};font-style:${c.pesada.cursiva ? "italic" : "normal"};line-height:${c.interlineaEm};white-space:nowrap;${sombra}`;
  const css = [
    `.g-cifra{position:absolute;top:${c.zona.arribaPx}px;height:${c.zona.abajoPx - c.zona.arribaPx}px;left:${seguras.izquierdaPx}px;right:${seguras.derechaPx}px;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;${fondo}z-index:20}`,
    `.cf{${letra}color:${g.texto}}`,
    `.cu{${letra}color:${acento}}`,
    KF_POP,
    KF_FADE,
  ];
  const pop = (wordIndex: number | undefined) =>
    `animation:g-pop ${s3(g.entrada.popS)}s cubic-bezier(${curva}) ${s3(delayFor(words[wordIndex ?? -1]?.inicio ?? p.inicio, g.entrada.adelantoS, p.inicio))}s both`;
  const preset = g.animacionTexto;
  const nueva = (clase: string, estilo: string, texto: string, wordIndex: number | undefined, color: string) => {
    const a = animarLinea(preset, {
      clase,
      estilo,
      texto,
      delayS: delayFor(words[wordIndex ?? -1]?.inicio ?? p.inicio, g.entrada.adelantoS, p.inicio),
      entradaS: Math.max(g.entrada.popS, 0.34),
      salidaS: c.salidaS,
      durS: dur,
      acento: g.acento.principal,
      color,
    });
    css.push(...a.css);
    return a.html;
  };
  const clips =
    `<div class="clip g-cifra" id="g-${escapeHtml(p.id)}" data-start="${s3(p.inicio)}" data-duration="${s3(dur)}" style="animation:g-fade ${s3(c.salidaS)}s linear ${s3(Math.max(0, dur - c.salidaS))}s both">` +
    (preset === ANIMACION_DEFECTO ? `<div class="cf" style="font-size:${p.px}px;${pop(p.palabras[0])}">${escapeHtml(p.valor)}</div>` : nueva("cf", `font-size:${p.px}px;`, p.valor, p.palabras[0], g.texto)) +
    (ctx.sinUnidad
      ? ""
      : preset === ANIMACION_DEFECTO
        ? `<div class="cu" style="font-size:${p.unidadPx}px;${pop(p.unidad.palabras[0])}">${escapeHtml(p.unidad.texto)}</div>`
        : nueva("cu", `font-size:${p.unidadPx}px;`, p.unidad.texto, p.unidad.palabras[0], acento)) +
    "</div>";
  return { css, clips, fuentes: [{ familia: c.pesada.familia, archivo: c.pesada.archivo, peso: c.pesada.peso, cursiva: c.pesada.cursiva }] };
}
