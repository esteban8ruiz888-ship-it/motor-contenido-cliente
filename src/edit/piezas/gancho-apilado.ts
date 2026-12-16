import { z } from "zod";
import type { Word } from "../schemas.ts";
import { displayForms, normWord } from "../spoken-numbers.ts";
import type { EstiloVideo } from "../style.ts";
import { escapeHtml } from "../subtitle-text.ts";
import { ANIMACION_DEFECTO, animarLinea } from "./animaciones.ts";
import { contrasteCss } from "./contraste.ts";
import { cssString } from "./subtitulos-palabra.ts";
import { anchoTextoPx, clamp, delayFor, KF_FLASH, KF_POP, KF_WIPE, ms, PX_PISO_TEXTO, pxQueCabe, s3, seg } from "./util.ts";
import type { PiezaHtml } from "./util.ts";

export const GanchoLineaSchema = z.object({
  /** Index of the spoken word (`words.json`) this line shows. */
  i: z.number().int().min(0),
  texto: z.string().min(1).max(40),
  /** A small italic word (a connector like «de» or «una»). */
  chica: z.boolean(),
  px: z.number().gt(0),
  /** Drawn in the accent colour (a carousel title's accent phrase). Absent in the reels' hooks. */
  acento: z.boolean().optional(),
});
export type GanchoLinea = z.infer<typeof GanchoLineaSchema>;

export const GanchoOpcionSchema = z.object({
  lineas: z.array(GanchoLineaSchema).min(1).max(8),
  inicio: z.number().min(0),
  fin: z.number(),
  salida: z.enum(["barrido", "destello"]),
});
export type GanchoOpcion = z.infer<typeof GanchoOpcionSchema>;

export const GanchoPiezaSchema = z.object({
  id: z.string().min(1),
  tipo: z.literal("gancho-apilado"),
  capa: z.literal("delante"),
  opciones: z.array(GanchoOpcionSchema).min(1).max(5),
  /** A band of its own (px from the top), when the style's band would sit over the speaker's face. Absent means the style's band. */
  zona: z.object({ arribaPx: z.number().min(0), abajoPx: z.number() }).optional(),
});
export type GanchoPieza = z.infer<typeof GanchoPiezaSchema>;

/**
 * Function words (articles, prepositions, conjunctions…). A hook may hold them in the middle, as small words,
 * but never start or end with one. The only list: the prompt and the checks read it from here.
 */
export const PALABRAS_CONECTORAS: readonly string[] = [
  "el", "la", "los", "las", "lo", "un", "una", "unos", "unas", "de", "del", "a", "al", "y", "e", "o", "u", "ni", "en", "con", "por", "para",
  "que", "es", "se", "su", "sus", "mi", "mis", "tu", "tus", "sin", "sobre", "entre", "hasta", "desde", "pero", "como", "si",
];
const CONECTORAS = new Set(PALABRAS_CONECTORAS);
export const esConectora = (texto: string): boolean => CONECTORAS.has(normWord(texto));

/**
 * The style with the hook's band replaced (the hook's own band, when it has one). A shorter band holds a smaller stack, so the minimum size
 * drops to the floor of legible text: the hook shrinks to fit instead of being left out.
 */
export const conZonaGancho = (estilo: EstiloVideo, zona: { arribaPx: number; abajoPx: number } | undefined): EstiloVideo =>
  zona
    ? { ...estilo, graficos: { ...estilo.graficos, gancho: { ...estilo.graficos.gancho, zona, pesadaPx: { ...estilo.graficos.gancho.pesadaPx, min: Math.min(estilo.graficos.gancho.pesadaPx.min, PX_PISO_TEXTO) } } } }
    : estilo;

/** Share of the canvas height, from the top, where a person framed close has their face: the hook never goes there. */
export const FRACCION_CARA_ARRIBA = 0.45;
/** The band under the face and over the captions, or null when it would be too short to hold a hook. */
export function zonaLejosDeLaCara(estilo: EstiloVideo): { arribaPx: number; abajoPx: number } | null {
  const arribaPx = Math.round(estilo.lienzo.alto * FRACCION_CARA_ARRIBA);
  const abajoPx = estilo.subtitulos.zona.arribaPx - 24;
  return abajoPx - arribaPx >= 240 ? { arribaPx, abajoPx } : null;
}

/** Air above and below a small line, in em of the small line: the thin italic never touches the heavy caps around it. */
export const HUECO_CHICA_EM = 0.08;
/** Height in px of one line of the stack: its line box, plus the air around a small one. */
export const alturaLineaPx = (px: number, chica: boolean, interlineaEm: number): number => px * (interlineaEm + (chica ? 2 * HUECO_CHICA_EM : 0));

const strip = (s: string) => s.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");
const relOf = (e: EstiloVideo) => (e.graficos.gancho.chicaRel.min + e.graficos.gancho.chicaRel.max) / 2;
const bandOf = (e: EstiloVideo) => e.graficos.gancho.zona.abajoPx - e.graficos.gancho.zona.arribaPx;
const zonaTexto = (e: EstiloVideo) => `${e.graficos.gancho.zona.arribaPx}–${e.graficos.gancho.zona.abajoPx} px`;

/**
 * The biggest heavy size at which the whole stack fits the band (height) and every word fits 88 % of the canvas width (a wider word shrinks the stack, below the style minimum if need be).
 * Small words are `rel` times the heavy size.
 */
export function fitGancho(
  lineas: { texto: string; chica: boolean }[],
  estilo: EstiloVideo,
): { ok: true; pesadaPx: number; chicaPx: number; alturaPx: number } | { ok: false; motivo: string } {
  const g = estilo.graficos.gancho;
  const rel = relOf(estilo);
  const weight = (l: { chica: boolean }) => (l.chica ? rel : 1);
  const sumH = lineas.reduce((a, l) => a + alturaLineaPx(weight(l), l.chica, g.interlineaEm), 0);
  const heightLimit = bandOf(estilo) / sumH;
  let widest: { texto: string; limit: number } | null = null;
  for (const l of lineas) {
    const limit = anchoTextoPx(estilo) / (Math.max(1, [...l.texto].length) * g.anchoEm * weight(l));
    if (!widest || limit < widest.limit) widest = { texto: l.texto, limit };
  }
  const widthLimit = widest?.limit ?? Infinity;
  // A wide word shrinks the whole stack, even below the style's minimum, until it fits; only an absurd one is refused.
  if (Math.floor(widthLimit) < PX_PISO_TEXTO && widest) return { ok: false, motivo: `la palabra «${widest.texto}» es demasiado ancha para la pantalla` };
  if (Math.floor(heightLimit) < g.pesadaPx.min) return { ok: false, motivo: `el gancho no cabe en la zona (${zonaTexto(estilo)}): usa menos palabras` };
  let pesadaPx = Math.floor(Math.min(g.pesadaPx.max, heightLimit, widthLimit));
  const heightOf = (p: number) => lineas.reduce((a, l) => a + alturaLineaPx(l.chica ? Math.round(p * rel) : p, l.chica, g.interlineaEm), 0);
  while (heightOf(pesadaPx) > bandOf(estilo) && pesadaPx > PX_PISO_TEXTO) pesadaPx--;
  return { ok: true, pesadaPx, chicaPx: Math.round(pesadaPx * rel), alturaPx: Math.round(heightOf(pesadaPx) * 100) / 100 };
}

function caseOf(text: string, letras: "mayusculas" | "minusculas" | "original"): string {
  return letras === "mayusculas" ? text.toUpperCase() : letras === "minusculas" ? text.toLowerCase() : text;
}

/** What a hook shows for a spoken word: its numeral when it is a number word, else the word without punctuation. */
function shown(word: Word, letras: "mayusculas" | "minusculas" | "original"): string {
  const forms = displayForms(word.texto);
  return forms.length > 1 ? (forms[1] as string) : caseOf(strip(word.texto), letras);
}

/** When the last line pops fully in, relative to the start of the clip. */
const popEnd = (w: Word, estilo: EstiloVideo) => w.inicio - estilo.graficos.entrada.adelantoS + estilo.graficos.entrada.popS;

export function buildGancho(a: {
  words: Word[];
  lineas: { i: number; chica: boolean }[];
  estilo: EstiloVideo;
  duracionS: number;
}): { ok: true; opcion: GanchoOpcion; recorte?: string } | { ok: false; motivo: string } {
  const { words, estilo } = a;
  const g = estilo.graficos.gancho;
  const fail = (motivo: string) => ({ ok: false as const, motivo });
  let prev = -1;
  for (const l of a.lineas) {
    if (!Number.isInteger(l.i) || !words[l.i]) return fail(`la palabra ${l.i} no existe en lo que dijiste`);
    if (l.i <= prev) return fail("las palabras del gancho tienen que ir en el orden en que las dijiste");
    prev = l.i;
  }
  // Function words at either end are trimmed; the option survives only if 3–5 words remain.
  let desde = 0;
  let hasta = a.lineas.length;
  while (desde < hasta && esConectora((words[a.lineas[desde]!.i] as Word).texto)) desde++;
  while (hasta > desde && esConectora((words[a.lineas[hasta - 1]!.i] as Word).texto)) hasta--;
  const quitadas = [...a.lineas.slice(0, desde), ...a.lineas.slice(hasta)].map((l) => shown(words[l.i] as Word, g.letras));
  const lineas = a.lineas.slice(desde, hasta);
  if (quitadas.length > 0 && (lineas.length < g.lineas.min || lineas.length > g.lineas.max)) {
    return fail(`empieza o termina con ${quitadas.map((q) => `«${q}»`).join(", ")}: sin esas palabras quedan ${lineas.length < g.lineas.min ? `menos de ${g.lineas.min}` : `más de ${g.lineas.max}`}`);
  }
  if (lineas.length < g.lineas.min || lineas.length > g.lineas.max) {
    return fail(`el gancho tiene ${lineas.length} palabras; tiene que tener entre ${g.lineas.min} y ${g.lineas.max}`);
  }
  if (lineas.some((l, k) => k > 0 && l.i !== (lineas[k - 1] as { i: number }).i + 1)) {
    return fail("las palabras del gancho tienen que ser seguidas, sin saltarse ninguna");
  }
  const first = words[(lineas[0] as { i: number }).i] as Word;
  const last = words[(lineas[lineas.length - 1] as { i: number }).i] as Word;
  if (first.inicio > g.empiezaAntesDeS) return fail(`el gancho tiene que empezar en los primeros ${seg(g.empiezaAntesDeS)} s`);

  const textos = lineas.map((l) => ({ ...l, texto: shown(words[l.i] as Word, g.letras) }));
  const fit = fitGancho(textos, estilo);
  if (!fit.ok) return fail(fit.motivo);

  const { adelantoS } = estilo.graficos.entrada;
  const inicio = Math.max(0, first.inicio - adelantoS);
  const armado = popEnd(last, estilo) - inicio;
  const destello = estilo.graficos.salida.tipo === "destello";
  const tope = a.duracionS - (destello ? estilo.graficos.salida.duracionS / 2 : 0);
  const fin = Math.min(inicio + clamp(armado + g.sostenS, g.duracionS.min, g.duracionS.max), tope);
  if (fin <= inicio) return fail("el gancho no tiene tiempo de salir antes de que termine el video");
  if (popEnd(last, estilo) > fin + 0.0005) return fail(`la palabra «${textos[textos.length - 1]!.texto}» se dice cuando el gancho ya se fue`);
  const recorte = quitadas.length > 0 ? `le quité ${quitadas.map((q) => `«${q}»`).join(" y ")} de las puntas` : undefined;
  return {
    ok: true,
    opcion: {
      lineas: textos.map((l) => ({ i: l.i, texto: l.texto, chica: l.chica, px: l.chica ? fit.chicaPx : fit.pesadaPx })),
      inicio: ms(inicio),
      fin: ms(fin),
      salida: estilo.graficos.salida.tipo,
    },
    ...(recorte ? { recorte } : {}),
  };
}

export function validateGanchoOpcion(op: GanchoOpcion, words: Word[], duracionS: number, estilo: EstiloVideo): { errores: string[]; avisos: string[] } {
  const g = estilo.graficos.gancho;
  const errores: string[] = [];
  const avisos: string[] = [];

  if (op.lineas.length < g.lineas.min || op.lineas.length > g.lineas.max) {
    errores.push(`El gancho tiene ${op.lineas.length} palabras; tiene que tener entre ${g.lineas.min} y ${g.lineas.max}.`);
  }
  let prev = -1;
  let ordered = true;
  let allExist = true;
  for (const l of op.lineas) {
    const w = words[l.i];
    if (!w) {
      errores.push(`La palabra ${l.i} del gancho no existe en lo que dijiste.`);
      allExist = false;
      continue;
    }
    if (!displayForms(w.texto).some((f) => normWord(f) === normWord(l.texto))) {
      errores.push(`La palabra «${l.texto}» del gancho no está en lo que dijiste (en esa posición dices «${strip(w.texto)}»).`);
    }
    if (l.i <= prev) ordered = false;
    prev = l.i;
  }
  if (!ordered) errores.push("Las palabras del gancho no están en el orden en que las dijiste.");
  else if (allExist && op.lineas.some((l, k) => k > 0 && l.i !== (op.lineas[k - 1] as GanchoLinea).i + 1)) {
    errores.push("Las palabras del gancho tienen que ser seguidas, sin saltarse ninguna.");
  }
  if (allExist) {
    const puntas = op.lineas.length > 1 ? [op.lineas[0], op.lineas[op.lineas.length - 1]] : op.lineas.slice(0, 1);
    for (const l of puntas) {
      if (l && esConectora((words[l.i] as Word).texto)) errores.push(`El gancho no puede empezar ni terminar con «${l.texto}»: es un conector; quítalo o suma otra palabra.`);
    }
  }

  const firstWord = op.lineas[0] ? words[op.lineas[0].i] : undefined;
  if (firstWord && firstWord.inicio > g.empiezaAntesDeS) errores.push(`El gancho tiene que empezar en los primeros ${seg(g.empiezaAntesDeS)} s.`);
  if (op.inicio < 0) errores.push("El gancho empieza antes de que empiece el video.");
  if (op.fin > duracionS + 0.001) errores.push("El gancho termina después del final del video.");
  if (op.fin <= op.inicio) errores.push("El gancho termina antes de empezar o no dura nada.");

  const heavy = op.lineas.filter((l) => !l.chica);
  // A word too wide for the canvas shrinks the whole stack: its size may then be under the style's minimum.
  const anchoPx = Math.min(...op.lineas.map((x) => Math.floor(pxQueCabe(x.texto, g.anchoEm, estilo) / (x.chica ? relOf(estilo) : 1))));
  const minPx = Math.min(g.pesadaPx.min, Math.max(PX_PISO_TEXTO, anchoPx));
  for (const l of heavy) {
    if (l.px < minPx || l.px > g.pesadaPx.max) errores.push(`La palabra «${l.texto}» del gancho mide ${l.px} px; tiene que medir entre ${g.pesadaPx.min} y ${g.pesadaPx.max} px.`);
  }
  const ref = heavy.length > 0 ? Math.max(...heavy.map((l) => l.px)) : null;
  if (ref !== null) {
    for (const l of op.lineas.filter((x) => x.chica)) {
      const lo = Math.floor(ref * g.chicaRel.min) - 1;
      const hi = Math.ceil(ref * g.chicaRel.max) + 1;
      if (l.px < lo || l.px > hi) errores.push(`La palabra chica «${l.texto}» del gancho mide ${l.px} px; tiene que medir entre ${lo} y ${hi} px (la chica es ${Math.round(g.chicaRel.min * 100)}–${Math.round(g.chicaRel.max * 100)} % de la fuerte).`);
    }
  }

  const altura = op.lineas.reduce((a, l) => a + alturaLineaPx(l.px, l.chica, g.interlineaEm), 0);
  if (altura > bandOf(estilo) + 0.01) errores.push(`El gancho no cabe en la zona (${zonaTexto(estilo)}): usa menos palabras o más chicas.`);
  const ancho = anchoTextoPx(estilo);
  for (const l of op.lineas) {
    if ([...l.texto].length * l.px * g.anchoEm > ancho + 0.01) errores.push(`La palabra «${l.texto}» es demasiado ancha para la pantalla.`);
  }

  if (allExist && ordered && op.lineas.length > 0 && op.fin > op.inicio) {
    const lastLine = op.lineas[op.lineas.length - 1] as GanchoLinea;
    const lastWord = words[lastLine.i] as Word;
    if (popEnd(lastWord, estilo) > op.fin + 0.0005) errores.push(`La palabra «${lastLine.texto}» se dice cuando el gancho ya se fue: no se vería.`);
    const armado = lastWord.inicio - estilo.graficos.entrada.adelantoS + estilo.graficos.entrada.popS - op.inicio;
    if (armado < g.armadoS.min - 0.001 || armado > g.armadoS.max + 0.001) {
      avisos.push(`El armado del gancho dura ${seg(armado)} s, distinto de lo habitual (${seg(g.armadoS.min)}–${seg(g.armadoS.max)} s).`);
    }
    const dur = op.fin - op.inicio;
    if (dur < g.duracionS.min - 0.001 || dur > g.duracionS.max + 0.001) {
      avisos.push(`El gancho dura ${seg(dur)} s, más de lo habitual (${seg(g.duracionS.min)}–${seg(g.duracionS.max)} s).`);
    }
  }
  return { errores, avisos };
}

/** The vertical box of each line of the stack, as the CSS lays it out (centred in the zone, one under the other). */
export function cajasGancho(op: GanchoOpcion, estilo: EstiloVideo): { texto: string; chica: boolean; arriba: number; abajo: number }[] {
  const g = estilo.graficos.gancho;
  const altos = op.lineas.map((l) => alturaLineaPx(l.px, l.chica, g.interlineaEm));
  let y = g.zona.arribaPx + (bandOf(estilo) - altos.reduce((a, h) => a + h, 0)) / 2;
  return op.lineas.map((l, k) => {
    const arriba = y;
    y += altos[k] as number;
    return { texto: l.texto, chica: l.chica, arriba: Math.round(arriba * 100) / 100, abajo: Math.round(y * 100) / 100 };
  });
}

/**
 * The hook as HTML: a full-canvas clip (so the wipe crosses the whole screen) holding the stack in its zone.
 * Each line pops when its word is said; the exit is a wipe inside the clip or a white flash clip centred on its end.
 */
export function ganchoHtml(p: GanchoPieza, opcion: number, ctx: { estilo: EstiloVideo; acento: string; words: Word[] }): PiezaHtml {
  const estilo = conZonaGancho(ctx.estilo, p.zona);
  const { words } = ctx;
  const g = estilo.graficos;
  const gs = g.gancho;
  const { lienzo } = estilo;
  const seguras = estilo.subtitulos.zonasSeguras;
  const op = (p.opciones[opcion] ?? p.opciones[0]) as GanchoOpcion;
  const dur = op.fin - op.inicio;
  const curva = g.entrada.curva.join(",");
  const { texto: sombra, fondo } = contrasteCss(g);
  const estiloLetra = (cursiva: boolean) => `font-style:${cursiva ? "italic" : "normal"}`;
  const barrido = op.salida === "barrido";
  const salidaS = g.salida.duracionS;
  const id = escapeHtml(p.id);

  const css = [
    `.g-gancho{position:absolute;top:0;left:0;width:${lienzo.ancho}px;height:${lienzo.alto}px;z-index:20}`,
    `.g-pila{position:absolute;top:${gs.zona.arribaPx}px;height:${gs.zona.abajoPx - gs.zona.arribaPx}px;left:${seguras.izquierdaPx}px;right:${seguras.derechaPx}px;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;${fondo}}`,
    `.gl{font-family:"${cssString(gs.pesada.familia)}",sans-serif;font-weight:${gs.pesada.peso};${estiloLetra(gs.pesada.cursiva)};color:${g.texto};letter-spacing:${gs.espaciadoEm}em;line-height:${gs.interlineaEm};white-space:nowrap;${sombra}}`,
    `.gl.c{font-family:"${cssString(gs.chica.familia)}",serif;font-weight:${gs.chica.peso};${estiloLetra(gs.chica.cursiva)};padding:${HUECO_CHICA_EM}em 0}`,
    KF_POP,
    ...(barrido ? [KF_WIPE] : [`.g-flash{position:absolute;top:0;left:0;width:${lienzo.ancho}px;height:${lienzo.alto}px;background:#FFFFFF;z-index:30;animation:g-flash ${s3(salidaS)}s linear both}`, KF_FLASH]),
  ];

  const lineas = op.lineas
    .map((l) => {
      const d = delayFor(words[l.i]?.inicio ?? op.inicio, g.entrada.adelantoS, op.inicio);
      if (g.animacionTexto !== ANIMACION_DEFECTO) {
        const a = animarLinea(g.animacionTexto, {
          clase: l.chica ? "gl c" : "gl",
          estilo: `font-size:${l.px}px;${l.acento ? `color:${g.acento.principal};` : ""}`,
          texto: l.texto,
          delayS: d,
          entradaS: Math.max(g.entrada.popS, 0.34),
          salidaS,
          durS: dur,
          acento: g.acento.principal,
          color: l.acento ? g.acento.principal : g.texto,
        });
        css.push(...a.css);
        return a.html;
      }
      return `<div class="${l.chica ? "gl c" : "gl"}" style="font-size:${l.px}px;${l.acento ? `color:${g.acento.principal};` : ""}animation:g-pop ${s3(g.entrada.popS)}s cubic-bezier(${curva}) ${s3(d)}s both">${escapeHtml(l.texto)}</div>`;
    })
    .join("");
  const wipe = barrido ? ` style="animation:g-wipe ${s3(salidaS)}s linear ${s3(Math.max(0, dur - salidaS))}s both"` : "";
  const clips = [
    `<div class="clip g-gancho" id="g-${id}" data-start="${s3(op.inicio)}" data-duration="${s3(dur)}"${wipe}><div class="g-pila">${lineas}</div></div>`,
    ...(barrido ? [] : [`<div class="clip g-flash" id="g-${id}-flash" data-start="${s3(op.fin - salidaS / 2)}" data-duration="${s3(salidaS)}"></div>`]),
  ].join("\n");

  return {
    css,
    clips,
    fuentes: [
      { familia: gs.pesada.familia, archivo: gs.pesada.archivo, peso: gs.pesada.peso, cursiva: gs.pesada.cursiva },
      { familia: gs.chica.familia, archivo: gs.chica.archivo, peso: gs.chica.peso, cursiva: gs.chica.cursiva },
    ],
  };
}
