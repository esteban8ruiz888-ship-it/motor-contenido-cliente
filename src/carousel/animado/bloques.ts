import { cssString, rgba } from "../../edit/piezas/subtitulos-palabra.ts";
import { KF_FADE, KF_POP, ms, s3, type PiezaHtml } from "../../edit/piezas/util.ts";
import type { EstiloVideo } from "../../edit/style.ts";
import { escapeHtml } from "../../edit/subtitle-text.ts";
import { INTERLINEA_CUERPO, RELLENO_PX, SEPARACION_EM, type Bloque, type Zona } from "./plan.ts";

/** What every block is drawn with: the carousel-derived style (fonts, colours, sizes), the accent and the slide's zones. */
export interface BloqueCtx {
  estilo: EstiloVideo;
  acento: string;
  zonas: { titulo: Zona; contenido: Zona };
  /** Size of the list rows the plan chose; the style's `itemPx` when absent. */
  itemPx?: number;
}

/** Where the handle sits: centred, above the chip. */
const MARCA_TOP_PX = 64;

const fuenteCuerpo = (e: EstiloVideo) => {
  const t = e.subtitulos.tipografia;
  return { familia: t.familia, archivo: t.archivo, peso: t.peso, cursiva: false };
};

const sombraDe = (e: EstiloVideo) => {
  const s = e.graficos.sombra;
  return s ? `text-shadow:${s.x}px ${s.y}px ${s.desenfoquePx}px ${rgba(s.color, s.opacidad)};` : "";
};

const letraCuerpo = (e: EstiloVideo) => `font-family:"${cssString(e.subtitulos.tipografia.familia)}",sans-serif;font-weight:${e.subtitulos.tipografia.peso};`;

/** The pop of one part, `delayS` after its clip starts. */
const pop = (e: EstiloVideo, delayS: number) => `animation:g-pop ${s3(e.graficos.entrada.popS)}s cubic-bezier(${e.graficos.entrada.curva.join(",")}) ${s3(Math.max(0, ms(delayS)))}s both`;

/** A clip that lives from `b.entradaS` to `b.salidaFinS` and fades out over its exit. */
export function clipAbre(clase: string, b: Bloque, extra = ""): string {
  const dur = ms(b.salidaFinS - b.entradaS);
  const salida = ms(b.salidaFinS - b.salidaInicioS);
  return `<div class="clip ${clase}" id="k-${escapeHtml(b.id)}" data-start="${s3(b.entradaS)}" data-duration="${s3(dur)}" style="animation:g-fade ${s3(salida)}s linear ${s3(Math.max(0, ms(dur - salida)))}s both${extra}">`;
}

const css = (e: EstiloVideo) => [KF_POP, KF_FADE, `.k-txt{${letraCuerpo(e)}color:${e.graficos.texto};line-height:${INTERLINEA_CUERPO};${sombraDe(e)}}`];

/** The small label above the title, in the accent colour, inside a thin pill. */
export function chipHtml(texto: string, b: Bloque, ctx: BloqueCtx): PiezaHtml {
  const e = ctx.estilo;
  const z = e.carrusel.zonas.chip;
  return {
    css: [
      ...css(e),
      `.k-chip{position:absolute;top:${z.arribaPx}px;height:${z.abajoPx - z.arribaPx}px;left:0;width:${e.lienzo.ancho}px;display:flex;align-items:center;justify-content:center;z-index:20}`,
      `.k-chip-t{${letraCuerpo(e)}font-size:${e.carrusel.chipPx}px;color:${ctx.acento};border:2px solid ${ctx.acento};border-radius:999px;padding:6px 22px;white-space:nowrap}`,
    ],
    clips: `${clipAbre("k-chip", b)}<div class="k-chip-t" style="${pop(e, 0)}">${escapeHtml(texto)}</div></div>`,
    fuentes: [fuenteCuerpo(e)],
  };
}

/** Body paragraphs: they pop together at the block's entrance. `inicioClip`: when the content clip starts. */
export function cuerpoHtml(textos: string[], b: Bloque, ctx: BloqueCtx & { inicioClip: number }): PiezaHtml {
  const e = ctx.estilo;
  const partes = textos.map((t) => `<div class="k-txt k-p" style="font-size:${e.carrusel.cuerpoPx}px;${pop(e, b.entradaS - ctx.inicioClip)}">${escapeHtml(t)}</div>`);
  return { css: [...css(e), ".k-p{text-align:center}"], clips: partes.join(""), fuentes: [fuenteCuerpo(e)] };
}

/** The comment keyword, in an accent pill. */
export function pastillaHtml(texto: string, b: Bloque, ctx: BloqueCtx & { inicioClip: number }): PiezaHtml {
  const e = ctx.estilo;
  return {
    css: [...css(e), `.k-pas{align-self:center;background:${ctx.acento};color:${e.graficos.texto};border-radius:999px;padding:${RELLENO_PX}px ${RELLENO_PX * 2}px;text-shadow:none}`],
    clips: `<div class="k-txt k-pas" style="font-size:${e.carrusel.cuerpoPx}px;${pop(e, b.entradaS - ctx.inicioClip)}">${escapeHtml(texto)}</div>`,
    fuentes: [fuenteCuerpo(e)],
  };
}

/** List rows: each pops at its own time, with an accent bar as the marker (no numerals). */
export function listaHtml(items: string[], b: Bloque, ctx: BloqueCtx & { inicioClip: number }): PiezaHtml {
  const e = ctx.estilo;
  const filas = items.map((t, j) => {
    const at = b.filasS?.[j] ?? b.entradaS;
    return `<div class="k-txt k-fila" style="font-size:${ctx.itemPx ?? e.carrusel.itemPx}px;${pop(e, at - ctx.inicioClip)}">${escapeHtml(t)}</div>`;
  });
  return {
    css: [...css(e), `.k-fila{text-align:left;padding:${RELLENO_PX}px;padding-left:${RELLENO_PX + 12}px;border-left:8px solid ${ctx.acento};background:${rgba(e.graficos.texto, 0.06)};border-radius:12px}`],
    clips: filas.join(""),
    fuentes: [fuenteCuerpo(e)],
  };
}

/** Before then after: two boxes that pop in order; the after box is marked with the accent. */
export function compararHtml(c: { antesEtiqueta: string; antes: string; despuesEtiqueta: string; despues: string }, b: Bloque, ctx: BloqueCtx & { inicioClip: number }): PiezaHtml {
  const e = ctx.estilo;
  const caja = (etiqueta: string, texto: string, at: number, clase: string) =>
    `<div class="k-caja ${clase}" style="${pop(e, at - ctx.inicioClip)}"><div class="k-txt k-et" style="font-size:${e.carrusel.chipPx}px">${escapeHtml(etiqueta)}</div><div class="k-txt" style="font-size:${e.carrusel.cuerpoPx}px">${escapeHtml(texto)}</div></div>`;
  const t = b.filasS ?? [b.entradaS, b.entradaS, b.entradaS, b.entradaS];
  return {
    css: [
      ...css(e),
      `.k-caja{text-align:left;padding:${RELLENO_PX}px;border-radius:16px;background:${rgba(e.graficos.texto, 0.06)}}`,
      `.k-caja.d{border:3px solid ${ctx.acento}}`,
      `.k-et{opacity:0.75}`,
      `.k-caja.d .k-et{color:${ctx.acento};opacity:1}`,
    ],
    clips: caja(c.antesEtiqueta, c.antes, t[0]!, "a") + caja(c.despuesEtiqueta, c.despues, t[2]!, "d"),
    fuentes: [fuenteCuerpo(e)],
  };
}

/** The content zone: one clip holding the body parts in a column, so real line breaks never make them overlap. */
export function contenidoClip(partes: PiezaHtml[], b: Bloque, ctx: BloqueCtx): PiezaHtml {
  const e = ctx.estilo;
  const z = ctx.zonas.contenido;
  const seg = e.subtitulos.zonasSeguras;
  return {
    css: [
      ...partes.flatMap((p) => p.css),
      `.k-cont{position:absolute;top:${z.arribaPx}px;height:${z.abajoPx - z.arribaPx}px;left:${seg.izquierdaPx}px;right:${seg.derechaPx}px;display:flex;flex-direction:column;justify-content:flex-start;gap:${Math.round(e.carrusel.cuerpoPx * SEPARACION_EM)}px;z-index:20}`,
    ],
    clips: `${clipAbre("k-cont", b)}${partes.map((p) => p.clips).join("")}</div>`,
    fuentes: partes.flatMap((p) => p.fuentes),
  };
}

/** The line that pulls to the next slide, in the foot zone. */
export function pieHtml(teaser: string, b: Bloque, ctx: BloqueCtx): PiezaHtml {
  const e = ctx.estilo;
  const z = e.carrusel.zonas.pie;
  const seg = e.subtitulos.zonasSeguras;
  return {
    css: [
      ...css(e),
      `.k-pie{position:absolute;top:${z.arribaPx}px;height:${z.abajoPx - z.arribaPx}px;left:${seg.izquierdaPx}px;right:${seg.derechaPx}px;display:flex;align-items:center;justify-content:center;text-align:center;z-index:20}`,
      // A colour, not opacity: the pop animates opacity and would override it.
      `.k-pie-t{color:${rgba(e.graficos.texto, 0.85)}}`,
    ],
    clips: `${clipAbre("k-pie", b)}<div class="k-txt k-pie-t" style="font-size:${e.carrusel.piePx}px;${pop(e, 0)}">${escapeHtml(teaser)}</div></div>`,
    fuentes: [fuenteCuerpo(e)],
  };
}

/** The handle: on screen the whole slide, no animation, so the loop seam is never a blank frame. */
export function marcaHtml(handle: string, ctx: BloqueCtx & { duracionS: number }): PiezaHtml {
  const e = ctx.estilo;
  return {
    css: [
      ...css(e),
      `.k-marca{position:absolute;top:${MARCA_TOP_PX}px;left:0;width:${e.lienzo.ancho}px;text-align:center;z-index:25}`,
      `.k-marca-t{opacity:0.7}`,
    ],
    clips: `<div class="clip k-marca" id="k-marca" data-start="0.000" data-duration="${s3(ctx.duracionS)}"><span class="k-txt k-marca-t" style="font-size:${e.carrusel.piePx}px">${escapeHtml(handle)}</span></div>`,
    fuentes: [fuenteCuerpo(e)],
  };
}

/** A slide that stays a picture: its own PNG, full bleed, fading in and out on the same timeline. */
export function fijaHtml(pngRel: string, b: Bloque, ctx: BloqueCtx): PiezaHtml {
  const e = ctx.estilo;
  const entra = ms(b.salidaFinS - b.salidaInicioS);
  return {
    css: [KF_FADE, `.k-fija{position:absolute;top:0;left:0;width:${e.lienzo.ancho}px;height:${e.lienzo.alto}px;z-index:10}`, `.k-fija img{width:100%;height:100%;display:block}`],
    clips: `${clipAbre("k-fija", b)}<img src="${escapeHtml(pngRel)}" alt="" style="animation:g-fade ${s3(entra)}s linear 0.000s reverse both"></div>`,
    fuentes: [],
  };
}
