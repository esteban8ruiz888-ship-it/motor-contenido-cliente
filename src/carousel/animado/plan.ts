import { esConectora } from "../../edit/piezas/gancho-apilado.ts";
import { ms } from "../../edit/piezas/util.ts";
import { CARRUSEL_LIENZO, type EstiloVideo } from "../../edit/style.ts";
import { unbackedNumbers } from "../../scripting/validate.ts";
import { plainHeading, type Slide, type SlideKind } from "../schema.ts";

/** Instagram's carousel video rate. A 60 fps video style still makes 30 fps slides. */
export const CARRUSEL_FPS = 30;
/** Shortest slide: two seconds. */
const MIN_FRAMES = 60;
/** Average glyph width of the body font, in em: used to estimate how many lines a paragraph takes. */
export const ANCHO_CUERPO_EM = 0.56;
/** Line height of the body texts, in em. */
export const INTERLINEA_CUERPO = 1.25;
/** Space between two paragraphs or rows, in em of their size. */
export const SEPARACION_EM = 0.5;
/** Inner padding of a list row or a before/after box, in px. */
export const RELLENO_PX = 24;
/** Share of the title band kept for the title of a list or a before/after slide; the rest goes to the content. */
export const TITULO_CORTO = 0.5;
/** Gap between the short title and the content under it, in px. */
export const HUECO_PX = 40;
/** Smallest list row size the plan tries before a long list stays a picture. */
export const ITEM_MIN_PX = 38;
/** A list row's text is narrower than the zone: its padding, the extra left padding and the accent bar. */
export const FILA_MARGEN_PX = 2 * RELLENO_PX + 12 + 8;

export type Diseno = "portada" | "titulo-cuerpo" | "lista" | "cifra" | "comparar" | "fija";

export interface TituloLinea {
  texto: string;
  chica: boolean;
  acento: boolean;
}

export interface Bloque {
  id: string;
  tipo: "chip" | "titulo" | "cuerpo" | "lista" | "cifra" | "comparar" | "pastilla" | "pie" | "marca" | "fija";
  entradaS: number;
  salidaInicioS: number;
  salidaFinS: number;
  textos: string[];
  /** When each part enters (a title line, a list row, the before and after boxes); absent = all at `entradaS`. */
  filasS?: number[];
}

export interface LaminaPlan {
  indice: number;
  kind: SlideKind;
  diseno: Diseno;
  motivoFija: string | null;
  frames: number;
  duracionS: number;
  finS: number;
  titulo: TituloLinea[] | null;
  /** Heavy and small sizes of the title lines, when there is a title. */
  tituloPx: { px: number; chicaPx: number } | null;
  /** Where the title and the content are drawn (null on a fixed slide). */
  zonas: { titulo: Zona; contenido: Zona } | null;
  /** Size of the list rows. */
  itemPx: number;
  bloques: Bloque[];
  avisos: string[];
}

export interface Zona {
  arribaPx: number;
  abajoPx: number;
}

const FIJA_VISUAL = "esta lámina lleva un recuadro con información; se queda como imagen fija";
const FIJA_TITULO = "el título no cabe en la zona a un tamaño legible; se queda como imagen fija, sin recortarlo";
const FIJA_CIFRA = "la cifra no cabe a tamaño gigante; se queda como imagen fija";
const FIJA_TEXTO = "el texto no cabe en la lámina a un tamaño legible; se queda como imagen fija, sin recortarlo";

export const nombrePng = (indice: number): string => `slide-${String(indice + 1).padStart(2, "0")}.png`;

/** A word of the heading, with whether it sits inside the `*accent phrase*`. */
function palabrasDe(heading: string): { texto: string; acento: boolean }[] {
  const out: { texto: string; acento: boolean }[] = [];
  let actual = "";
  let acento = false;
  let tocaAcento = false;
  const cerrar = () => {
    if (actual !== "") out.push({ texto: actual, acento: tocaAcento });
    actual = "";
    tocaAcento = false;
  };
  for (const ch of heading) {
    if (ch === "*") {
      acento = !acento;
      continue;
    }
    if (/\s/.test(ch)) {
      cerrar();
      continue;
    }
    actual += ch;
    if (acento) tocaAcento = true;
  }
  cerrar();
  return out;
}

const conLetras = (t: string, letras: "mayusculas" | "minusculas" | "original") =>
  letras === "mayusculas" ? t.toUpperCase() : letras === "minusculas" ? t.toLowerCase() : t;

/**
 * Breaks a heading into title lines: greedy, up to `maxChars` characters per line, never cutting or dropping a word.
 * A line that is one connector word is drawn small; a line holding a word of the accent phrase takes the accent.
 * `null` when a word is longer than `maxChars` or it needs more than `maxLineas` lines.
 */
export function agruparTitulo(heading: string, a: { maxChars: number; maxLineas: number; letras: "mayusculas" | "minusculas" | "original" }): TituloLinea[] | null {
  const palabras = palabrasDe(heading);
  if (palabras.length === 0) return null;
  const lineas: { palabras: typeof palabras }[] = [];
  for (const p of palabras) {
    if ([...p.texto].length > a.maxChars) return null;
    const ultima = lineas.at(-1);
    const largo = ultima ? [...ultima.palabras.map((x) => x.texto).join(" ")].length + 1 + [...p.texto].length : Infinity;
    if (ultima && largo <= a.maxChars) ultima.palabras.push(p);
    else lineas.push({ palabras: [p] });
  }
  if (lineas.length > a.maxLineas) return null;
  return lineas.map((l) => ({
    texto: conLetras(l.palabras.map((x) => x.texto).join(" "), a.letras),
    chica: l.palabras.length === 1 && esConectora(l.palabras[0]!.texto),
    acento: l.palabras.some((x) => x.acento),
  }));
}

/** The biggest heavy size at which the stack fits the band and every line the width: `fitGancho`'s arithmetic, from plain numbers. */
export function fitTitulo(
  lineas: { texto: string; chica: boolean }[],
  a: { bandaPx: number; anchoUtilPx: number; anchoEm: number; interlineaEm: number; chicaRel: number; minPx: number; maxPx: number },
): { ok: true; px: number; chicaPx: number } | { ok: false; motivo: string } {
  const weight = (l: { chica: boolean }) => (l.chica ? a.chicaRel : 1);
  const sumW = lineas.reduce((acc, l) => acc + weight(l), 0);
  const heightLimit = a.bandaPx / (a.interlineaEm * sumW);
  let widthLimit = Infinity;
  let ancha = "";
  for (const l of lineas) {
    const limit = a.anchoUtilPx / (Math.max(1, [...l.texto].length) * a.anchoEm * weight(l));
    if (limit < widthLimit) {
      widthLimit = limit;
      ancha = l.texto;
    }
  }
  if (Math.floor(widthLimit) < a.minPx) return { ok: false, motivo: `la línea «${ancha}» no cabe a lo ancho` };
  if (Math.floor(heightLimit) < a.minPx) return { ok: false, motivo: "el título no cabe en su zona" };
  let px = Math.floor(Math.min(a.maxPx, heightLimit, widthLimit));
  const heightOf = (p: number) => lineas.reduce((acc, l) => acc + (l.chica ? Math.round(p * a.chicaRel) : p) * a.interlineaEm, 0);
  while (heightOf(px) > a.bandaPx && px > a.minPx) px--;
  return { ok: true, px, chicaPx: Math.round(px * a.chicaRel) };
}

/**
 * The biggest title that fits: every size from `maxPx` down to `minPx` re-wraps the heading for the characters a line
 * holds at that size, and `fitTitulo` sizes that wrapping; the biggest result wins. Wrapping once at the smallest size
 * gives short lines and a title stuck near the floor. `null` when no size from the range fits.
 */
export function ajustarTitulo(
  heading: string,
  a: { bandaPx: number; anchoUtilPx: number; anchoEm: number; interlineaEm: number; chicaRel: number; minPx: number; maxPx: number; letras: "mayusculas" | "minusculas" | "original" },
): { lineas: TituloLinea[]; px: number; chicaPx: number } | null {
  let mejor: { lineas: TituloLinea[]; px: number; chicaPx: number } | null = null;
  for (let tam = a.maxPx; tam >= a.minPx; tam--) {
    if (mejor && mejor.px >= tam) break;
    const maxChars = Math.floor(a.anchoUtilPx / (tam * a.anchoEm));
    const maxLineas = Math.min(5, Math.floor(a.bandaPx / (tam * a.interlineaEm)));
    if (maxChars < 1 || maxLineas < 1) continue;
    const lineas = agruparTitulo(heading, { maxChars, maxLineas, letras: a.letras });
    if (!lineas) continue;
    const fit = fitTitulo(lineas, { ...a, maxPx: tam });
    if (fit.ok && (!mejor || fit.px > mejor.px)) mejor = { lineas, px: fit.px, chicaPx: fit.chicaPx };
  }
  return mejor;
}

/** A number as written: thousands grouped by a space, a point or a comma (`1 000`, `12.000`), or a plain one with decimals. */
const NUMERO = String.raw`[+\-−]?(?:\d{1,3}(?:[ \u00A0.,]\d{3})+(?:[.,]\d+)?|\d+(?:[.,]\d+)?)`;
/** The figure (with an optional %, x or ×) and, after a space, a unit that starts with a letter. */
const FIGURA = new RegExp(String.raw`^(${NUMERO}\s?(?:%|x|×)?)(?:\s+(\p{L}.*))?$`, "iu");

/**
 * The giant figure and its unit: «350 millones» → 350 + millones, «1 000 clientes» → 1 000 + clientes. The figure is
 * drawn as written (its spaces become no-break spaces so it never wraps): it is not reformatted like a spoken number,
 * because that would change the approved copy. `null` when it does not split inside the limits.
 */
export function splitStat(stat: { value: string; label: string }): { valor: string; unidad: string | null } | null {
  const m = FIGURA.exec(stat.value.trim());
  if (!m) return null;
  const valor = m[1]!.replace(/\s+/g, "\u00A0");
  const unidad = m[2]?.trim() || null;
  if ([...valor].length > 9) return null;
  if (unidad !== null && [...unidad].length > 20) return null;
  return { valor, unidad };
}

/** Frames, length and the time of the last frame. With the music bed the length snaps to whole bars so it loops on the beat. */
export function duracionLamina(estilo: EstiloVideo, conSonido: boolean): { frames: number; duracionS: number; finS: number } {
  let frames: number;
  if (conSonido) {
    const barS = 240 / estilo.sonido.musica.bpm;
    let bars = Math.max(1, Math.round(estilo.carrusel.duracionS / barS));
    while (Math.round(bars * barS * CARRUSEL_FPS) < MIN_FRAMES) bars++;
    frames = Math.round(bars * barS * CARRUSEL_FPS);
  } else {
    frames = Math.max(MIN_FRAMES, Math.round(estilo.carrusel.duracionS * CARRUSEL_FPS));
  }
  return { frames, duracionS: frames / CARRUSEL_FPS, finS: (frames - 1) / CARRUSEL_FPS };
}

export const anchoUtilPx = (estilo: EstiloVideo): number => CARRUSEL_LIENZO.ancho - estilo.subtitulos.zonasSeguras.izquierdaPx - estilo.subtitulos.zonasSeguras.derechaPx;
export const chicaRelDe = (estilo: EstiloVideo): number => (estilo.graficos.gancho.chicaRel.min + estilo.graficos.gancho.chicaRel.max) / 2;

/** Where the title and the content go for each layout. */
export function zonasDe(diseno: Diseno, estilo: EstiloVideo): { titulo: Zona; contenido: Zona } {
  const z = estilo.carrusel.zonas;
  if (diseno === "lista" || diseno === "comparar") {
    const abajo = z.titulo.arribaPx + Math.round((z.titulo.abajoPx - z.titulo.arribaPx) * TITULO_CORTO);
    return { titulo: { arribaPx: z.titulo.arribaPx, abajoPx: abajo }, contenido: { arribaPx: abajo + HUECO_PX, abajoPx: z.cuerpo.abajoPx } };
  }
  return { titulo: z.titulo, contenido: z.cuerpo };
}

/** Lines a paragraph takes at `px` in `anchoPx`, wrapping on spaces. */
export function lineasDeTexto(texto: string, px: number, anchoPx: number): number {
  const porLinea = Math.max(1, Math.floor(anchoPx / (px * ANCHO_CUERPO_EM)));
  let lineas = 1;
  let largo = 0;
  for (const w of texto.split(/\s+/).filter(Boolean)) {
    const n = [...w].length;
    if (largo === 0) largo = n;
    else if (largo + 1 + n <= porLinea) largo += 1 + n;
    else {
      lineas++;
      largo = n;
    }
    while (largo > porLinea) {
      lineas++;
      largo -= porLinea;
    }
  }
  return lineas;
}

const alturaParrafo = (texto: string, px: number, anchoPx: number) => lineasDeTexto(texto, px, anchoPx) * px * INTERLINEA_CUERPO;

/** The content of a slide, as the HTML draws it. */
export interface Contenido {
  cuerpo: string[];
  lista: string[];
  comparar: { antesEtiqueta: string; antes: string; despuesEtiqueta: string; despues: string } | null;
  pastilla: string | null;
}

export function contenidoDe(slide: Slide, keyword: string | null): Contenido {
  const cuerpo: string[] = [];
  if (slide.kind === "mistake") cuerpo.push(...[slide.body, slide.fix].filter((x): x is string => !!x));
  else if (slide.kind === "proof" && slide.stat) cuerpo.push(...[slide.stat.label, slide.body].filter((x): x is string => !!x));
  // The cta shows the gift's title first, like the picture does.
  else if (slide.kind === "cta") cuerpo.push(...[slide.giftTitle, slide.body, slide.commentPrompt].filter((x): x is string => !!x));
  else if (slide.kind !== "list" && slide.kind !== "infographic" && slide.kind !== "compare" && slide.body) cuerpo.push(slide.body);
  const comparar = slide.kind === "compare" && slide.compare
    ? { antesEtiqueta: slide.compare.beforeLabel ?? "Antes", antes: slide.compare.before, despuesEtiqueta: slide.compare.afterLabel ?? "Después", despues: slide.compare.after }
    : null;
  return {
    cuerpo,
    lista: slide.kind === "list" || slide.kind === "infographic" ? (slide.items ?? []) : [],
    comparar,
    pastilla: slide.kind === "cta" && keyword ? keyword : null,
  };
}

/** Height the content takes in its zone; the HTML lays it out with the same numbers. */
export function alturaContenido(c: Contenido, estilo: EstiloVideo, extra: string[] = [], tam: { itemPx?: number } = {}): number {
  const k = estilo.carrusel;
  const ancho = anchoUtilPx(estilo);
  const itemPx = tam.itemPx ?? k.itemPx;
  const partes: number[] = [];
  for (const t of [...extra, ...c.cuerpo]) partes.push(alturaParrafo(t, k.cuerpoPx, ancho));
  for (const t of c.lista) partes.push(alturaParrafo(t, itemPx, ancho - FILA_MARGEN_PX) + 2 * RELLENO_PX);
  if (c.comparar) {
    for (const t of [c.comparar.antes, c.comparar.despues]) partes.push(k.chipPx * INTERLINEA_CUERPO + alturaParrafo(t, k.cuerpoPx, ancho - 2 * RELLENO_PX) + 2 * RELLENO_PX);
  }
  if (c.pastilla) partes.push(k.cuerpoPx * INTERLINEA_CUERPO + 2 * RELLENO_PX);
  const sep = partes.length > 1 ? (partes.length - 1) * Math.round(k.cuerpoPx * SEPARACION_EM) : 0;
  return partes.reduce((a, b) => a + b, 0) + sep;
}

/** The label above the title: «Paso N» on a numbered step (as the picture draws it), else the slide's chip. */
export const chipDe = (slide: Slide): string | null => (slide.kind === "step" && slide.stepNumber !== undefined ? `Paso ${slide.stepNumber}` : (slide.chip ?? null));

const VISUALES_FIJOS = new Set(["chat", "cards", "flow", "sheet", "screenshot"]);

function disenoDe(slide: Slide): Diseno {
  if (slide.visual && VISUALES_FIJOS.has(slide.visual.type)) return "fija";
  switch (slide.kind) {
    case "cover":
      return "portada";
    case "list":
    case "infographic":
      return "lista";
    case "compare":
      return slide.compare ? "comparar" : "titulo-cuerpo";
    case "proof":
      return slide.stat ? "cifra" : "titulo-cuerpo";
    default:
      return "titulo-cuerpo";
  }
}

/** One slide's animation plan: layout, title lines and size, blocks with their entrance and exit times. Pure. */
export function planLamina(slide: Slide, i: number, a: { estilo: EstiloVideo; conSonido: boolean; handle: string | null; tienePng: boolean; keyword?: string | null }): LaminaPlan {
  const { estilo } = a;
  const k = estilo.carrusel;
  const g = estilo.graficos.gancho;
  const { frames, duracionS, finS } = duracionLamina(estilo, a.conSonido);
  const salidaInicioS = ms(finS - k.salidaS);
  const salidaFinS = ms(finS);
  const comun = { indice: i, kind: slide.kind, frames, duracionS, finS: ms(finS), avisos: [] as string[] };

  const fija = (motivo: string): LaminaPlan => ({
    ...comun,
    diseno: "fija",
    motivoFija: a.tienePng ? motivo : `no encuentro ${nombrePng(i)} para dejar esta lámina fija`,
    titulo: null,
    tituloPx: null,
    zonas: null,
    itemPx: k.itemPx,
    bloques: [{ id: `l${i + 1}-fija`, tipo: "fija", entradaS: ms(k.entrada.inicioS), salidaInicioS, salidaFinS, textos: [] }],
  });

  const diseno = disenoDe(slide);
  if (diseno === "fija") return fija(FIJA_VISUAL);

  const contenido = contenidoDe(slide, a.keyword ?? null);
  let split: { valor: string; unidad: string | null } | null = null;
  if (diseno === "cifra") {
    split = splitStat(slide.stat!);
    if (!split) return fija(FIJA_CIFRA);
  }

  const base = zonasDe(diseno, estilo);
  const extra = diseno === "cifra" ? [plainHeading(slide.heading)] : [];
  const alto = (z: Zona) => z.abajoPx - z.arribaPx;
  let titulo: TituloLinea[] | null = null;
  let tituloPx: { px: number; chicaPx: number } | null = null;
  let zonas = base;
  let itemPx = k.itemPx;
  if (diseno === "cifra") {
    // A figure slide has no stacked title: its heading is drawn as the first body line.
    if (alturaContenido(contenido, estilo, extra) > alto(base.contenido)) return fija(FIJA_TEXTO);
  } else {
    const ajuste = { anchoUtilPx: anchoUtilPx(estilo), anchoEm: g.anchoEm, interlineaEm: g.interlineaEm, chicaRel: chicaRelDe(estilo), minPx: k.tituloPx.min, letras: g.letras };
    const fit = ajustarTitulo(slide.heading, { ...ajuste, bandaPx: alto(base.titulo), maxPx: k.tituloPx.max });
    if (!fit) return fija(FIJA_TITULO);
    titulo = fit.lineas;
    tituloPx = { px: fit.px, chicaPx: fit.chicaPx };
    if (alturaContenido(contenido, estilo) > alto(base.contenido)) {
      // It does not fit as laid out: the content moves up under the title as it really is, the title may get smaller
      // (never under its floor) and list rows from their size down to ITEM_MIN_PX. The biggest rows win, then the
      // biggest title. Nothing is cut: if none of that fits, the slide stays a picture.
      const altoTitulo = (f: { lineas: TituloLinea[]; px: number; chicaPx: number }) =>
        Math.ceil(f.lineas.reduce((acc, l) => acc + (l.chica ? f.chicaPx : f.px) * g.interlineaEm, 0));
      const titulos: { lineas: TituloLinea[]; px: number; chicaPx: number }[] = [];
      for (let tam = fit.px; tam >= k.tituloPx.min; tam--) {
        const t = ajustarTitulo(slide.heading, { ...ajuste, bandaPx: alto(base.titulo), maxPx: tam });
        if (t && !titulos.some((x) => x.px === t.px)) titulos.push(t);
      }
      const tamanos: number[] = [];
      if (contenido.lista.length > 0) for (let t = k.itemPx; t >= Math.min(ITEM_MIN_PX, k.itemPx); t -= 2) tamanos.push(t);
      else tamanos.push(k.itemPx);
      let elegido: { t: (typeof titulos)[number]; zonas: { titulo: Zona; contenido: Zona }; itemPx: number } | null = null;
      for (const tam of tamanos) {
        for (const t of titulos) {
          const arriba = base.titulo.arribaPx;
          const z = { titulo: { arribaPx: arriba, abajoPx: arriba + altoTitulo(t) }, contenido: { arribaPx: arriba + altoTitulo(t) + HUECO_PX, abajoPx: base.contenido.abajoPx } };
          if (alturaContenido(contenido, estilo, [], { itemPx: tam }) <= alto(z.contenido)) {
            elegido = { t, zonas: z, itemPx: tam };
            break;
          }
        }
        if (elegido) break;
      }
      if (!elegido) return fija(FIJA_TEXTO);
      titulo = elegido.t.lineas;
      tituloPx = { px: elegido.t.px, chicaPx: elegido.t.chicaPx };
      zonas = elegido.zonas;
      itemPx = elegido.itemPx;
    }
  }

  // Entrances, one after the other.
  const bloques: Bloque[] = [];
  let t = k.entrada.inicioS;
  const add = (tipo: Bloque["tipo"], textos: string[], paso: number | null) => {
    const filasS = paso === null ? undefined : textos.map((_, j) => ms(t + j * paso));
    bloques.push({ id: `l${i + 1}-${tipo}`, tipo, entradaS: ms(t), salidaInicioS, salidaFinS, textos, ...(filasS ? { filasS } : {}) });
    t = (filasS ? filasS.at(-1)! : t) + k.entrada.escalonS;
  };
  const chip = chipDe(slide);
  if (chip) add("chip", [chip], null);
  if (diseno === "cifra") add("cifra", [split!.valor, ...(split!.unidad ? [split!.unidad] : [])], null);
  else add("titulo", titulo!.map((l) => l.texto), k.entrada.escalonS / 2);
  const cuerpo = [...extra, ...contenido.cuerpo];
  if (cuerpo.length > 0) add("cuerpo", cuerpo, null);
  if (contenido.lista.length > 0) add("lista", contenido.lista, k.entrada.escalonS);
  if (contenido.comparar) {
    const c = contenido.comparar;
    add("comparar", [c.antesEtiqueta, c.antes, c.despuesEtiqueta, c.despues], null);
    const b = bloques.at(-1)!;
    b.filasS = [b.entradaS, b.entradaS, ms(b.entradaS + k.entrada.escalonS), ms(b.entradaS + k.entrada.escalonS)];
    t = b.filasS[3]! + k.entrada.escalonS;
  }
  if (contenido.pastilla) add("pastilla", [contenido.pastilla], null);
  if (slide.teaser) add("pie", [slide.teaser], null);
  if (a.handle) bloques.push({ id: `l${i + 1}-marca`, tipo: "marca", entradaS: 0, salidaInicioS: salidaFinS, salidaFinS, textos: [a.handle] });
  return { ...comun, diseno, motivoFija: null, titulo, tituloPx, zonas, itemPx, bloques };
}

/**
 * The same slide as a picture: its own PNG fading in, held and fading out on the plan's timeline. Used when a check
 * right before writing the MP4 (the loop seam, the text audit) refuses the animated version.
 */
export function planComoFija(p: LaminaPlan, motivo: string, estilo: EstiloVideo): LaminaPlan {
  const k = estilo.carrusel;
  const salidaFinS = ms(p.finS);
  return {
    ...p,
    diseno: "fija",
    motivoFija: motivo,
    titulo: null,
    tituloPx: null,
    zonas: null,
    itemPx: k.itemPx,
    avisos: [...p.avisos],
    bloques: [{ id: `l${p.indice + 1}-fija`, tipo: "fija", entradaS: ms(k.entrada.inicioS), salidaInicioS: ms(p.finS - k.salidaS), salidaFinS, textos: [] }],
  };
}

/** Every piece of copy a slide shows, as written (the accent asterisks removed). */
export function textosDeLamina(slide: Slide): string[] {
  return [
    ...(slide.chip ? [slide.chip] : []),
    plainHeading(slide.heading),
    ...(slide.body ? [slide.body] : []),
    ...(slide.items ?? []),
    ...(slide.stat ? [slide.stat.value, slide.stat.label] : []),
    ...(slide.teaser ? [slide.teaser] : []),
    ...(slide.compare ? [slide.compare.before, slide.compare.after, slide.compare.beforeLabel ?? "Antes", slide.compare.afterLabel ?? "Después"] : []),
    ...(slide.fix ? [slide.fix] : []),
    ...(slide.commentPrompt ? [slide.commentPrompt] : []),
    ...(slide.giftTitle ? [slide.giftTitle] : []),
  ];
}

/** Lowercase, no accents, single spaces: how the audit compares texts. */
export const doblar = (s: string): string => s.toLowerCase().normalize("NFD").replace(/\p{M}+/gu, "").replace(/\s+/g, " ").trim();

/** Every string an animated slide may draw, folded: its approved copy, the carousel keyword and the handle. */
export function textosPermitidos(slide: Slide, handle: string | null, keyword: string | null = null): string[] {
  const paso = slide.kind === "step" && slide.stepNumber !== undefined ? [chipDe(slide)!] : [];
  return [...textosDeLamina(slide), ...paso, ...(keyword ? [keyword] : []), ...(handle ? [handle] : [])].map(doblar);
}

/** The loop-seam rules. Empty = the last frame equals the first. */
export function loopProblems(p: LaminaPlan): string[] {
  const out: string[] = [];
  const eps = 0.0005;
  if (p.frames < MIN_FRAMES) out.push(`la lámina tiene ${p.frames} cuadros; necesita al menos ${MIN_FRAMES}`);
  for (const b of p.bloques) {
    if (b.tipo === "marca") continue;
    const ultima = Math.max(b.entradaS, ...(b.filasS ?? []));
    if (b.salidaFinS > p.finS + eps) out.push(`el bloque ${b.id} (${b.tipo}) termina de salir después del último cuadro`);
    if (b.entradaS < 0) out.push(`el bloque ${b.id} (${b.tipo}) entra antes del comienzo`);
    if (b.entradaS <= eps) out.push(`el bloque ${b.id} (${b.tipo}) ya se ve en el primer cuadro`);
    if (ultima >= b.salidaInicioS - eps) out.push(`el bloque ${b.id} (${b.tipo}) entra cuando ya empezó la salida`);
  }
  return out;
}

/** Plans every slide, after checking that every number the slides show is backed by `brand/proof.md`. */
export function planCarrusel(
  c: { slides: Slide[]; keyword?: string | null },
  a: { estilo: EstiloVideo; conSonido: boolean; handle: string | null; proof: readonly string[]; pngs: readonly string[] },
): { ok: true; laminas: LaminaPlan[]; avisos: string[] } | { ok: false; motivo: string; numeros: string[] } {
  const numeros = unbackedNumbers(c.slides.flatMap(textosDeLamina), a.proof);
  if (numeros.length > 0) {
    const lista = numeros.map((n) => `«${n}»`).join(", ");
    return {
      ok: false,
      numeros,
      motivo: `El carrusel muestra ${numeros.length === 1 ? "el número" : "los números"} ${lista}, y no ${numeros.length === 1 ? "está" : "están"} en brand/proof.md. No animo nada hasta que lo corrijas o lo agregues a tus pruebas.`,
    };
  }
  const laminas = c.slides.map((s, i) => planLamina(s, i, { estilo: a.estilo, conSonido: a.conSonido, handle: a.handle, tienePng: a.pngs.includes(nombrePng(i)), keyword: c.keyword ?? null }));
  return { ok: true, laminas, avisos: laminas.flatMap((l) => l.avisos) };
}
