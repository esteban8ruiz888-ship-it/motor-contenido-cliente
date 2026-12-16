import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { parseMarca } from "../../brand/marca-estilo.ts";
import type { Word } from "../schemas.ts";
import type { EstiloVideo } from "../style.ts";
import { escapeHtml } from "../subtitle-text.ts";
import { FRACCION_CARA_ARRIBA } from "./gancho-apilado.ts";
import { cssString, rgba } from "./subtitulos-palabra.ts";
import { anchoTextoPx, ms, PX_PISO_TEXTO, s3, seg } from "./util.ts";
import type { PiezaHtml } from "./util.ts";

const HEX = /^#[0-9a-fA-F]{6}$/;

export const CierreLineaSchema = z.object({ texto: z.string().min(1).max(60), px: z.number().gt(0), color: z.string().regex(HEX) });
export type CierreLinea = z.infer<typeof CierreLineaSchema>;

/** The end card: the call to action big, then (only when the brand gives them) a detail and a contact line. */
/** The brand logo drawn above the lines: a picture carried inside the card (png, jpg or webp), so nothing is fetched while drawing. */
export const LogoCierreSchema = z.string().max(400_000).regex(/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/);

export const CierrePiezaSchema = z.object({
  id: z.string().min(1),
  tipo: z.literal("cierre"),
  capa: z.literal("delante"),
  lineas: z.array(CierreLineaSchema).min(1).max(4),
  logo: LogoCierreSchema.optional(),
  /** `abajo`: a person is on screen under the card, so it sits under the face. Absent: centred in the safe zone. */
  posicion: z.literal("abajo").optional(),
  inicio: z.number().min(0),
  fin: z.number(),
});
export type CierrePieza = z.infer<typeof CierrePiezaSchema>;

/** What the card says. Everything comes from `brand/`: a contact line exists only if the brand file has it. */
export const CierreTextoSchema = z.object({ llamado: z.string().min(1).max(40), detalle: z.string().min(1).max(60).optional(), contacto: z.string().min(1).max(60).optional() }).strict();
export type CierreTexto = z.infer<typeof CierreTextoSchema> & { logo?: string };

/**
 * What «Mi marca» writes in `brand/cierre.json`: a switch and the brand's own data. Each filled field is a line of the
 * card; an empty one is not there. The older `llamado` / `detalle` / `contacto` keys are still read.
 */
export const CierreArchivoSchema = z
  .object({
    activo: z.boolean().optional(),
    nombre: z.string().max(60).optional(),
    telefono: z.string().max(40).optional(),
    instagram: z.string().max(60).optional(),
    lema: z.string().max(60).optional(),
    llamado: z.string().min(1).max(40).optional(),
    detalle: z.string().min(1).max(60).optional(),
    contacto: z.string().min(1).max(60).optional(),
  })
  .strict();

const SEPARADOR_CONTACTO = "  ·  ";

/** The card of the brand data in `cierre.json`, or null when it is off or says nothing. At most 3 lines: the last two contact items share one. */
export function cierreDeDatosDeMarca(c: z.infer<typeof CierreArchivoSchema>): CierreTexto | null {
  if (c.activo === false) return null;
  const v = (x: string | undefined) => (x ?? "").trim();
  if (v(c.llamado) !== "") {
    return { llamado: v(c.llamado), ...(v(c.detalle) !== "" ? { detalle: v(c.detalle) } : {}), ...(v(c.contacto) !== "" ? { contacto: v(c.contacto) } : {}) };
  }
  const items = [v(c.lema), v(c.nombre), v(c.telefono), v(c.instagram)].filter((t) => t !== "");
  if (items.length === 0) return null;
  const lineas = items.length === 4 ? [items[0] as string, items[1] as string, `${items[2]}${SEPARADOR_CONTACTO}${items[3]}`] : items;
  const [llamado, detalle, contacto] = lineas as [string, string | undefined, string | undefined];
  return { llamado, ...(detalle !== undefined ? { detalle } : {}), ...(contacto !== undefined ? { contacto } : {}) };
}

export const CIERRE_JSON = "brand/cierre.json";

export const CIERRE_DURACION_S = { min: 0.8, max: 2.5 };
/**
 * What the video is made longer by so the card has its own time: the cut ends on the last word, so without this tail the
 * card never had room and almost never showed. The picture holds, the voice is over and the music fades out under the card.
 */
export const CIERRE_COLA_S = 2.5;

/** The brand logo as a data address, or undefined: no `brand/marca.json`, no logo, one that does not read or one that is too big. */
function leerLogoDeMarca(raiz: string): string | undefined {
  try {
    const marca = parseMarca(JSON.parse(readFileSync(join(raiz, "brand", "marca.json"), "utf8")));
    if (marca.logo === null) return undefined;
    const bytes = readFileSync(join(raiz, "brand", "recursos", marca.logo));
    const tipo = marca.logo.endsWith(".png") ? "image/png" : marca.logo.endsWith(".webp") ? "image/webp" : "image/jpeg";
    const uri = `data:${tipo};base64,${bytes.toString("base64")}`;
    return LogoCierreSchema.safeParse(uri).success ? uri : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Reads `brand/cierre.json` under `raiz` (the project folder). `null`: there is no card, because the file is not there,
 * the card is off, or it is on with no data. Nothing else stands in for it: no generic call, no offer.
 */
export function cargarCierreTexto(raiz: string): CierreTexto | null {
  const p = join(raiz, CIERRE_JSON);
  if (!existsSync(p)) return null;
  let cierre: unknown;
  try {
    cierre = JSON.parse(readFileSync(p, "utf8"));
  } catch {
    throw new Error(`${CIERRE_JSON} no es un JSON válido. Revisa que no falte ninguna coma o comilla.`);
  }
  const r = CierreArchivoSchema.safeParse(cierre);
  if (!r.success) {
    throw new Error(`${CIERRE_JSON} no es un cierre válido (${r.error.issues.map((i) => `${i.path.join(".") || "cierre"}: ${i.message}`).join("; ")}). Lo puedes llenar en el panel, en «Mi marca».`);
  }
  const texto = cierreDeDatosDeMarca(r.data);
  if (texto === null) return null;
  const logo = leerLogoDeMarca(raiz);
  return logo === undefined ? texto : { ...texto, logo };
}

/** Seconds the cut video is made longer for the card: `CIERRE_COLA_S` when the brand has a card, 0 when it has none (or its file does not read). */
export function colaDeCierreS(raiz: string): number {
  try {
    return cargarCierreTexto(raiz) === null ? 0 : CIERRE_COLA_S;
  } catch {
    return 0;
  }
}

/** The logo's height and the gap to the first line. */
export const LOGO_ALTO_PX = 170;
const LOGO_ESPACIO_PX = LOGO_ALTO_PX + 34;
/** The first line (the slogan) is never bigger than this: it is a card to read, not a hook. */
const LEMA_PX_MAX = 92;
/** Sizes of the second line (the name) and of the rest (phone, Instagram), relative to the first. */
const NOMBRE_REL = 0.62;
const CONTACTO_REL = 0.52;
const INTERLINEA = 1.25;
const ENTRE_LINEAS_PX = 16;
const PANEL = { rellenoXPx: 56, rellenoYPx: 64, radioPx: 48 };
const ENTRADA_S = 0.5;
const ESCALON_S = 0.09;
/** Ease-out with both control points inside 0..1: it arrives and stops, it never goes past and comes back. */
const CURVA = "0.22,0.61,0.36,1";
const TEXTO_SOBRE_OSCURO = "#FFFFFF";
const TEXTO_SOBRE_CLARO = "#16181D";

/** Relative luminance (WCAG) of a `#RRGGBB` colour. */
function luminancia(hex: string): number {
  const c = [1, 3, 5].map((k) => parseInt(hex.slice(k, k + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * (c[0] as number) + 0.7152 * (c[1] as number) + 0.0722 * (c[2] as number);
}
/** A dark brand colour does not read on a dark panel: then the panel is light and the rest of the text dark. */
const panelClaro = (acento: string): boolean => luminancia(acento) < 0.18;

/**
 * Where the card lives: between the top and bottom safe zones (what the app's own texts and buttons never cover), centred,
 * and as wide as any line of text may be. The usual card is narrower than that; only a long line makes the panel grow.
 */
const zonaSegura = (e: EstiloVideo) => {
  const z = e.subtitulos.zonasSeguras;
  const lado = Math.max(0, Math.floor((e.lienzo.ancho - anchoTextoPx(e)) / 2));
  return { arribaPx: z.arribaPx, abajoPx: z.abajoPx, ladoPx: lado, ancho: e.lienzo.ancho - 2 * lado, alto: e.lienzo.alto - z.arribaPx - z.abajoPx };
};
/**
 * Where the panel may be (px from the top). Centred, the whole safe zone. With a person on screen, only under the face:
 * the same rule as the hook (`FRACCION_CARA_ARRIBA`, the top 45 % is the speaker's), and the panel rests on the bottom
 * of the safe zone, so a usual card sits at about 60–80 % of the height.
 */
const franja = (e: EstiloVideo, bajoLaCara: boolean): { arribaPx: number; abajoPx: number } => {
  const z = zonaSegura(e);
  const abajoPx = e.lienzo.alto - z.abajoPx;
  return { arribaPx: bajoLaCara ? Math.min(abajoPx, Math.max(z.arribaPx, Math.round(e.lienzo.alto * FRACCION_CARA_ARRIBA))) : z.arribaPx, abajoPx };
};
/** The rows of the canvas the panel covers (px from the top). */
export function zonaCierre(p: CierrePieza, estilo: EstiloVideo): { arribaPx: number; abajoPx: number } {
  const f = franja(estilo, p.posicion === "abajo");
  const alto = altoPanelPx(p.lineas.map((l) => l.px), p.logo !== undefined);
  if (p.posicion === "abajo") return { arribaPx: Math.round(f.abajoPx - alto), abajoPx: f.abajoPx };
  const centro = (f.arribaPx + f.abajoPx) / 2;
  return { arribaPx: Math.round(centro - alto / 2), abajoPx: Math.round(centro + alto / 2) };
}
/** Width a line of the card may use: inside the panel. */
const anchoLineaPx = (e: EstiloVideo): number => zonaSegura(e).ancho - 2 * PANEL.rellenoXPx;
const cabePx = (texto: string, e: EstiloVideo): number => Math.floor(anchoLineaPx(e) / (Math.max(1, [...texto].length) * e.graficos.gancho.anchoEm));
/** Height of the whole panel for these sizes. */
const altoPanelPx = (px: number[], conLogo: boolean): number =>
  2 * PANEL.rellenoYPx + (conLogo ? LOGO_ESPACIO_PX : 0) + px.reduce((a, x) => a + x * INTERLINEA, 0) + Math.max(0, px.length - 1) * ENTRE_LINEAS_PX;

/**
 * Sizes of the card's lines: the first as big as fits (up to `LEMA_PX_MAX`), the name and the contact a fraction of it
 * (never under the readable floor), every line inside the panel and the panel inside the safe zone. The first shrinks until all fits.
 */
function fitCierre(textos: string[], estilo: EstiloVideo, conLogo: boolean, bajoLaCara: boolean): { ok: true; px: number[] } | { ok: false; motivo: string } {
  const primero = textos[0] as string;
  for (let grande = Math.min(LEMA_PX_MAX, cabePx(primero, estilo)); grande >= PX_PISO_TEXTO; grande--) {
    const detalles = textos.slice(1).map((_, k) => Math.max(PX_PISO_TEXTO, Math.round(grande * (k === 0 ? NOMBRE_REL : CONTACTO_REL))));
    if (detalles.some((px, k) => px > cabePx(textos[k + 1] as string, estilo))) continue;
    const f = franja(estilo, bajoLaCara);
    if (altoPanelPx([grande, ...detalles], conLogo) > f.abajoPx - f.arribaPx) continue;
    return { ok: true, px: [grande, ...detalles] };
  }
  return { ok: false, motivo: "el texto del cierre es demasiado largo para la pantalla" };
}

export function buildCierre(a: { texto: CierreTexto; estilo: EstiloVideo; duracionS: number; inicio: number; id: string; bajoLaCara?: boolean }): { ok: true; pieza: CierrePieza } | { ok: false; motivo: string } {
  const g = a.estilo.graficos;
  let textos = [a.texto.llamado, a.texto.detalle, a.texto.contacto].filter((t): t is string => t !== undefined && t.trim() !== "");
  if (textos.length === 0) return { ok: false, motivo: "el cierre no tiene texto" };
  // A logo that leaves no room for the text is left out: the words matter more than the picture.
  let logo = a.texto.logo;
  const bajo = a.bajoLaCara === true;
  let fit = fitCierre(textos, a.estilo, logo !== undefined, bajo);
  // A contact line that is too wide for one line (phone and handle together) becomes two lines: nothing the brand gave is dropped.
  if (!fit.ok && textos.some((t) => t.includes(SEPARADOR_CONTACTO))) {
    textos = textos.flatMap((t) => (t.includes(SEPARADOR_CONTACTO) ? t.split(SEPARADOR_CONTACTO).map((x) => x.trim()).filter((x) => x !== "") : [t]));
    fit = fitCierre(textos, a.estilo, logo !== undefined, bajo);
  }
  if (!fit.ok && logo !== undefined) {
    logo = undefined;
    fit = fitCierre(textos, a.estilo, false, bajo);
  }
  if (!fit.ok) return fit;
  const inicio = Math.max(0, a.inicio);
  const fin = Math.min(a.duracionS, inicio + CIERRE_DURACION_S.max);
  if (fin - inicio < CIERRE_DURACION_S.min - 1e-9) return { ok: false, motivo: "el cierre no tiene tiempo de verse antes de que termine el video" };
  const resto = panelClaro(g.acento.principal) ? TEXTO_SOBRE_CLARO : TEXTO_SOBRE_OSCURO;
  return {
    ok: true,
    pieza: {
      id: a.id,
      tipo: "cierre",
      capa: "delante",
      ...(logo !== undefined ? { logo } : {}),
      ...(bajo ? { posicion: "abajo" as const } : {}),
      lineas: textos.map((texto, k) => ({ texto, px: fit.px[k] as number, color: k === 0 ? g.acento.principal : resto })),
      inicio: ms(inicio),
      fin: ms(fin),
    },
  };
}

export function validateCierre(p: CierrePieza, duracionS: number, estilo: EstiloVideo): { errores: string[]; avisos: string[] } {
  const g = estilo.graficos.gancho;
  const errores: string[] = [];
  const avisos: string[] = [];
  const ancho = anchoLineaPx(estilo);
  for (const l of p.lineas) {
    if (l.px < PX_PISO_TEXTO || l.px > LEMA_PX_MAX) errores.push(`El cierre: «${l.texto}» mide ${l.px} px; tiene que medir entre ${PX_PISO_TEXTO} y ${LEMA_PX_MAX} px.`);
    if ([...l.texto].length * l.px * g.anchoEm > ancho + 0.01) errores.push(`El cierre: «${l.texto}» es demasiado ancho para la tarjeta.`);
  }
  const f = franja(estilo, p.posicion === "abajo");
  if (altoPanelPx(p.lineas.map((l) => l.px), p.logo !== undefined) > f.abajoPx - f.arribaPx + 0.01)
    errores.push(p.posicion === "abajo" ? `El cierre no cabe debajo de la cara (${f.arribaPx}–${f.abajoPx} px).` : `El cierre no cabe en la zona segura (${f.arribaPx}–${f.abajoPx} px).`);
  if (p.inicio < 0) errores.push("El cierre empieza antes de que empiece el video.");
  if (p.fin > duracionS + 0.001) errores.push("El cierre termina después del final del video.");
  if (p.fin <= p.inicio) errores.push("El cierre termina antes de empezar o no dura nada.");
  else if (p.fin - p.inicio < CIERRE_DURACION_S.min - 0.001) avisos.push(`El cierre dura ${seg(p.fin - p.inicio)} s, muy poco para leerlo.`);
  return { errores, avisos };
}

/**
 * The card as HTML: one clip over the whole frame. A soft veil dims the picture, and a rounded panel centred in the safe
 * zone holds the logo and the lines, so it reads over any footage. Everything fades in and rises a little, with no bounce,
 * whatever text animation the style uses for its other graphics. Animations go on the children, never on the clip.
 */
export function cierreHtml(p: CierrePieza, ctx: { estilo: EstiloVideo; acento: string; words: Word[] }): PiezaHtml {
  const { estilo } = ctx;
  const gs = estilo.graficos.gancho;
  const z = zonaSegura(estilo);
  const abajo = p.posicion === "abajo";
  const f = franja(estilo, abajo);
  const dur = p.fin - p.inicio;
  const claro = panelClaro(p.lineas[0]?.color ?? TEXTO_SOBRE_OSCURO);
  const id = escapeHtml(p.id);
  const entra = (k: number) => `animation:c-in ${s3(ENTRADA_S)}s cubic-bezier(${CURVA}) ${s3(0.12 + k * ESCALON_S)}s both`;
  const css = [
    ".g-cierre{position:absolute;top:0;left:0;right:0;bottom:0;z-index:40}",
    `.cr-velo{position:absolute;top:0;left:0;right:0;bottom:0;background:${rgba("#000000", 0.34)};animation:c-velo ${s3(ENTRADA_S)}s ease-out 0s both}`,
    `.cr-zona{position:absolute;top:${f.arribaPx}px;bottom:${z.abajoPx}px;left:${z.ladoPx}px;right:${z.ladoPx}px;display:flex;align-items:${abajo ? "flex-end" : "center"};justify-content:center}`,
    `.cr-in{box-sizing:border-box;min-width:76%;max-width:100%;display:flex;flex-direction:column;align-items:center;text-align:center;padding:${PANEL.rellenoYPx}px ${PANEL.rellenoXPx}px;border-radius:${PANEL.radioPx}px;background:${claro ? rgba("#FFFFFF", 0.86) : rgba("#0E0F12", 0.68)};-webkit-backdrop-filter:blur(26px);backdrop-filter:blur(26px);box-shadow:0 24px 80px ${rgba("#000000", 0.32)};animation:c-panel ${s3(ENTRADA_S)}s cubic-bezier(${CURVA}) 0s both}`,
    `.cl{font-family:"${cssString(gs.pesada.familia)}",sans-serif;font-weight:${gs.pesada.peso};font-style:${gs.pesada.cursiva ? "italic" : "normal"};letter-spacing:0;line-height:${INTERLINEA};white-space:nowrap}`,
    `.cl+.cl{margin-top:${ENTRE_LINEAS_PX}px}`,
    `.cr-logo{display:block;max-height:${LOGO_ALTO_PX}px;max-width:70%;width:auto;height:auto;object-fit:contain;margin:0 0 ${LOGO_ESPACIO_PX - LOGO_ALTO_PX}px;${entra(0)}}`,
    "@keyframes c-velo{from{opacity:0}to{opacity:1}}",
    "@keyframes c-panel{from{opacity:0;transform:translateY(22px)}to{opacity:1;transform:none}}",
    "@keyframes c-in{from{opacity:0;transform:translateY(14px)}to{opacity:1;transform:none}}",
  ];
  const escalon = p.logo !== undefined ? 1 : 0;
  const lineas = p.lineas.map((l, k) => `<div class="cl" style="font-size:${l.px}px;color:${l.color};${entra(k + escalon)}">${escapeHtml(l.texto)}</div>`).join("");
  const clips = `<div class="clip g-cierre" id="g-${id}" data-start="${s3(p.inicio)}" data-duration="${s3(dur)}"><div class="cr-velo"></div><div class="cr-zona"><div class="cr-in">${p.logo !== undefined ? `<img class="cr-logo" src="${p.logo}" alt="">` : ""}${lineas}</div></div></div>`;
  return { css, clips, fuentes: [{ familia: gs.pesada.familia, archivo: gs.pesada.archivo, peso: gs.pesada.peso, cursiva: gs.pesada.cursiva }] };
}
