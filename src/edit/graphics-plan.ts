import { z } from "zod";
import { opsOf, PIEZAS, PIEZAS_PENDIENTES, PiezaSchema } from "./piezas/registro.ts";
import type { Pieza, Ventana } from "./piezas/registro.ts";
import { buildCierre, CIERRE_DURACION_S } from "./piezas/cierre.ts";
import type { CierreTexto } from "./piezas/cierre.ts";
import { buildCifra } from "./piezas/cifra-gigante.ts";
import type { CifraPieza } from "./piezas/cifra-gigante.ts";
import { buildGancho, conZonaGancho, zonaLejosDeLaCara } from "./piezas/gancho-apilado.ts";
import { buildPalabraDetras, validatePalabraDetras } from "./piezas/palabra-detras.ts";
import { buildPalabrasClave, palabrasDeClave } from "./piezas/palabras-clave.ts";
import { esModificador, fraseDesde, llamadaFinal, lugaresClave, SIN_VALOR } from "./frases-clave.ts";
import type { LineaFrase } from "./frases-clave.ts";
import type { PalabrasClavePieza } from "./piezas/palabras-clave.ts";
import { PALABRAS_CONECTORAS } from "./piezas/gancho-apilado.ts";
import { displayForms, normWord } from "./spoken-numbers.ts";
import type { GanchoOpcion, GanchoPieza } from "./piezas/gancho-apilado.ts";
import type { Cabeza } from "./matte.ts";
import type { Word } from "./schemas.ts";
import type { FigureCandidate } from "./spoken-numbers.ts";
import { huellaGraficos, MARGEN_SEGURA_GRAFICOS_PX } from "./style.ts";
import type { EstiloVideo } from "./style.ts";

export const GraphicsPlanSchema = z.object({
  version: z.literal(1),
  palabrasHuella: z.string(),
  subtitulosHuella: z.string(),
  estiloHuella: z.string(),
  duracionS: z.number().gt(0),
  acento: z.enum(["principal", "lujo"]),
  piezas: z.array(PiezaSchema).max(24),
  /** Ids of the captions drawn with the stronger shadow because the picture behind them is bright (the contrast guard). */
  subtitulosFuertes: z.array(z.number().int().min(0)).optional(),
});
export type GraphicsPlan = z.infer<typeof GraphicsPlanSchema>;

/** The person's choice. `gancho` is 1-based; `null` means option 1. */
export interface Eleccion {
  gancho: number | null;
}

export interface PiezaConcreta {
  pieza: Pieza;
  /** 0-based index of the chosen option (a figure has only option 0). */
  opcion: number;
  ventana: Ventana;
  cubre: number[];
}

/** The pieces as they will be rendered: one option per piece, with its window and the words it repeats. */
export function resolvePieces(plan: GraphicsPlan, eleccion: Eleccion, estilo?: EstiloVideo): PiezaConcreta[] {
  return plan.piezas.map((pieza) => {
    const ops = opsOf(pieza);
    const ventanas = ops.ventanas(pieza, estilo);
    const wanted = pieza.tipo === "gancho-apilado" && eleccion.gancho !== null ? eleccion.gancho - 1 : 0;
    const opcion = wanted >= 0 && wanted < ventanas.length ? wanted : 0;
    const vs = ventanas[opcion] ?? [];
    const ventana = { inicio: Math.min(...vs.map((v) => v.inicio)), fin: Math.max(...vs.map((v) => v.fin)) };
    return { pieza, opcion, ventana, cubre: ops.cubre(pieza, opcion) };
  });
}

/** Word indices repeated on screen by the pieces. */
export function coveredWords(concretas: PiezaConcreta[]): Set<number> {
  const out = new Set<number>();
  for (const c of concretas) for (const i of c.cubre) out.add(i);
  return out;
}

const pisan = (a: Ventana, b: Ventana): boolean => a.inicio < b.fin && b.inicio < a.fin;
const pisaAlguna = (as: Ventana[], bs: Ventana[]): boolean => as.some((a) => bs.some((b) => pisan(a, b)));

/** Builds the plan from Claude's hook choices and the figure candidates code found. Nothing here invents a word. */
export function buildGraphicsPlan(a: {
  words: Word[];
  duracionS: number;
  estilo: EstiloVideo;
  huellas: { palabras: string; subtitulos: string };
  acento: "principal" | "lujo";
  ganchos: { i: number; chica: boolean }[][];
  candidatos: FigureCandidate[];
  /** The behind word Claude chose (spoken word indices), and the approved matte to check it against. */
  detras?: { palabras: number[][]; mate: { disponible: boolean; cabezas: Cabeza[] } };
  /** Keyword blocks (one or two spoken words each, chosen by Claude); at most `MAX_CLAVES_POR_VIDEO` are drawn. */
  claves?: { lineas: { i: number; chica: boolean; n?: number }[] }[];
  /** The B-roll spans on the cut timeline. When given, a keyword has to be said inside one and is gone when it ends. */
  apoyos?: { ini: number; fin: number }[];
  /** The end card, from `brand/`. It is drawn only if the cut leaves a tail after the last spoken word. */
  cierre?: CierreTexto;
  /** With `apoyos`: every B-roll span with no keyword of its own gets one chosen by code (a place name, else the longest content word). */
  autoClaves?: boolean;
  /** The proper names of the brand's vocabulary (`nombres`): a place is found by them whatever case the transcriber wrote. */
  nombres?: string[];
  /**
   * The speaker is on camera when the hook shows (no B-roll over it): put the hook in the band under the face, not in the style's band.
   * Without a face detector the rule is about the framing a talking take usually has: the top 45 % is the speaker's.
   */
  ganchoLejosDeLaCara?: boolean;
}): { plan: GraphicsPlan; avisos: string[] } {
  const { words, estilo } = a;
  const g = estilo.graficos;
  const avisos: string[] = [];
  const piezas: Pieza[] = [];
  // The card owns the end of the video: it ends with it and lasts at most `CIERRE_DURACION_S.max`. Every other graphic
  // is built as if the video ended where the card starts, so nothing holds on under it (and the card is never dropped for it).
  const finDeVoz = (words[words.length - 1]?.fin ?? 0) + COLA_CIERRE_S;
  const candidato = Math.round(Math.max(finDeVoz, a.duracionS - CIERRE_DURACION_S.max) * 1000) / 1000;
  // No tail after the last word, no card: the card never covers speech.
  const inicioCierre = a.cierre && a.duracionS - candidato >= CIERRE_DURACION_S.min ? candidato : null;
  const duracionS = inicioCierre ?? a.duracionS;

  const opciones: GanchoOpcion[] = [];
  const primera = a.ganchos[0]?.[0] ? words[a.ganchos[0][0].i] : undefined;
  const caraVisible = primera !== undefined && !(a.apoyos ?? []).some((t) => primera.inicio >= t.ini && primera.inicio < t.fin);
  const zonaGancho = a.ganchoLejosDeLaCara && caraVisible ? zonaLejosDeLaCara(estilo) : null;
  const estiloGancho = conZonaGancho(estilo, zonaGancho ?? undefined);
  a.ganchos.forEach((lineas, k) => {
    if (opciones.length >= g.gancho.opciones.max) return;
    const r = buildGancho({ words, lineas, estilo: estiloGancho, duracionS });
    if (r.ok) {
      opciones.push(r.opcion);
      if (r.recorte) avisos.push(`Al gancho ${k + 1} ${r.recorte}.`);
    } else avisos.push(`La propuesta de gancho ${k + 1} no sirve: ${r.motivo}.`);
  });
  let ganchoVentanas: Ventana[] = [];
  if (opciones.length === 0) {
    avisos.push("No pude armar un gancho: puedes escribirlo en plan-graficos.json.");
  } else {
    if (opciones.length < g.gancho.opciones.min) avisos.push(`Solo pude armar ${opciones.length} ${opciones.length === 1 ? "opción" : "opciones"} de gancho.`);
    const gancho: GanchoPieza = { id: "gancho", tipo: "gancho-apilado", capa: "delante", opciones, ...(zonaGancho ? { zona: zonaGancho } : {}) };
    piezas.push(gancho);
    ganchoVentanas = opsOf(gancho).ventanas(gancho, estilo).flat();
  }

  const cifras: CifraPieza[] = [];
  for (const c of a.candidatos) {
    const nombre = `${c.valor} ${c.unidad.texto}`;
    if (cifras.length >= g.cifra.maxPorVideo) {
      avisos.push(`Dejé fuera la cifra «${nombre}»: el máximo por video es ${g.cifra.maxPorVideo}.`);
      continue;
    }
    const r = buildCifra({ words, candidato: c, estilo, duracionS, id: `cifra-${c.n}` });
    if (!r.ok) {
      avisos.push(`No pude mostrar la cifra «${nombre}»: ${r.motivo}.`);
      continue;
    }
    const v = [{ inicio: r.pieza.inicio, fin: r.pieza.fin }];
    if (pisaAlguna(v, ganchoVentanas)) {
      avisos.push(`La cifra «${nombre}» caía sobre el gancho; la quité.`);
      continue;
    }
    if (cifras.some((k) => pisan(v[0] as Ventana, { inicio: k.inicio, fin: k.fin }))) {
      avisos.push(`La cifra «${nombre}» caía sobre otra cifra; la quité.`);
      continue;
    }
    cifras.push(r.pieza);
  }
  piezas.push(...cifras);

  for (const idx of (a.detras?.palabras ?? []).slice(0, 1)) {
    const r = buildPalabraDetras({ words, palabras: idx, estilo, duracionS, id: "detras-1" });
    if (!r.ok) {
      avisos.push(`No pude poner la palabra detrás de la cabeza: ${r.motivo}.`);
      continue;
    }
    const v = { inicio: r.pieza.inicio, fin: r.pieza.fin };
    if (pisaAlguna([v], [...ganchoVentanas, ...cifras.map((k) => ({ inicio: k.inicio, fin: k.fin }))])) {
      avisos.push(`La palabra detrás de la cabeza «${r.pieza.texto}» caía sobre el gancho o una cifra; la quité.`);
      continue;
    }
    const check = validatePalabraDetras(r.pieza, { words, duracionS, estilo, mate: a.detras!.mate, zoomMax: estilo.graficos.zoomMaxPct / 100 });
    if (check.errores.length > 0) {
      avisos.push(`La palabra detrás de la cabeza no sirve: ${check.errores[0]}`);
      continue;
    }
    piezas.push(r.pieza);
  }

  // Everything on screen so far (every option of the hook counts): keywords and the card must not land on any of it.
  const ocupadas: Ventana[] = [
    ...ganchoVentanas,
    ...piezas.filter((p) => p.tipo !== "gancho-apilado").flatMap((p) => opsOf(p).ventanas(p, estilo).flat()),
  ];
  // With the automatic keywords on, a lone word becomes a short phrase («cocina» / «integral»); a bare adjective or adverb is dropped.
  const lugares = a.autoClaves ? lugaresClave(words, a.nombres ?? []) : [];
  const llamada = a.autoClaves ? llamadaFinal(words) : null;
  const reservadas = new Set([...lugares, ...(llamada ? [llamada] : [])].flatMap((l) => palabrasDeClave(l)));
  const propuestas = (a.claves ?? []).filter((c) => !palabrasDeClave(c.lineas).some((i) => reservadas.has(i))).flatMap((c) => {
    const solo = c.lineas.length === 1 ? c.lineas[0] : undefined;
    if (!a.autoClaves || !solo || (solo.n ?? 1) > 1 || !words[solo.i]) return [c];
    const tramoDe = a.apoyos?.find((s) => enTramo(words[solo.i], s));
    const frase = fraseEnTramo(words, solo.i, tramoDe);
    if (frase === null) {
      avisos.push(`Dejé fuera la palabra clave «${words[solo.i]?.texto ?? solo.i}»: sola no dice nada (un adjetivo o adverbio necesita su sustantivo).`);
      return [];
    }
    return [{ lineas: frase }];
  });
  const claves = propuestas.map((c) => ({ c, t: words[c.lineas[0]?.i ?? -1]?.inicio ?? Infinity })).sort((x, y) => x.t - y.t);
  let nClaves = 0;
  const adelanto = g.entrada.adelantoS;
  for (const [pos, { c, t }] of claves.entries()) {
    const nombre = c.lineas.map((l) => words[l.i]?.texto ?? `#${l.i}`).join(" ");
    if (nClaves >= MAX_CLAVES_POR_VIDEO) {
      avisos.push(`Dejé fuera la palabra clave «${nombre}»: el máximo por video es ${MAX_CLAVES_POR_VIDEO}.`);
      continue;
    }
    const primera = words[c.lineas[0]?.i ?? -1];
    const tramo = primera && a.apoyos ? a.apoyos.find((s) => primera.inicio >= s.ini - 0.001 && primera.inicio < s.fin) : undefined;
    if (primera && a.apoyos && !tramo) {
      avisos.push(`La palabra clave «${nombre}» se dice fuera de las tomas de apoyo; la quité.`);
      continue;
    }
    // The block is gone when the next thing enters: the next keyword (which starts `adelantoS` early) or a giant figure.
    const ultima = palabrasDeClave(c.lineas).at(-1) ?? -1;
    const siguiente = claves.slice(pos + 1).find((o) => (o.c.lineas[0]?.i ?? -1) > ultima && Number.isFinite(o.t));
    const topes = [
      ...(tramo ? [tramo.fin] : []),
      ...(siguiente ? [siguiente.t - adelanto] : []),
      ...cifras.filter((k) => k.inicio > t - adelanto).map((k) => k.inicio),
    ];
    const hastaS = topes.length > 0 ? Math.min(...topes) : undefined;
    const otro = a.acento === "principal" ? "lujo" : "principal";
    const r = buildPalabrasClave({
      words,
      lineas: c.lineas,
      estilo,
      duracionS,
      id: `clave-${nClaves + 1}`,
      color: g.acento[nClaves % 2 === 0 ? a.acento : otro],
      ...(hastaS !== undefined ? { hastaS } : {}),
    });
    if (!r.ok) {
      avisos.push(`No pude mostrar la palabra clave «${nombre}»: ${r.motivo}.`);
      continue;
    }
    const v = { inicio: r.pieza.inicio, fin: r.pieza.fin };
    if (pisaAlguna([v], ocupadas)) {
      avisos.push(`La palabra clave «${nombre}» caía sobre otro gráfico; la quité.`);
      continue;
    }
    piezas.push(r.pieza);
    ocupadas.push(v);
    nClaves++;
  }

  if (a.autoClaves && a.apoyos) {
    const delTramo = (t: { ini: number; fin: number }) => piezas.filter((p): p is PalabrasClavePieza => p.tipo === "palabras-clave" && enTramo(words[p.lineas[0]?.i ?? -1], t)).length;
    // The names of places are said over talking spans as much as over B-roll: each gets its block wherever it is said.
    for (const lineas of [...lugares, ...(llamada ? [llamada] : [])]) {
      if (nClaves >= MAX_CLAVES_POR_VIDEO) break;
      const ultima = palabrasDeClave(lineas).at(-1) ?? -1;
      const despues = words[ultima + 1];
      // If the small article of «la» / «pradera» lands on the hook, the name alone still goes in a moment later.
      const soloGrande = lineas.length === 2 && lineas[0]!.chica && (lineas[0]!.n ?? 1) === 1 && ["el", "la", "los", "las"].includes(normWord(words[lineas[0]!.i]?.texto ?? "")) ? [lineas.slice(1)] : [];
      for (const candidata of [lineas, ...soloGrande]) {
        const primera = words[candidata[0]?.i ?? -1];
        if (!primera) continue;
        const topes = [...(despues ? [despues.inicio - adelanto] : []), ...cifras.filter((k) => k.inicio > primera.inicio - adelanto).map((k) => k.inicio)];
        const r = buildPalabrasClave({ words, lineas: candidata, estilo, duracionS, id: `clave-${nClaves + 1}`, ...(topes.length > 0 ? { hastaS: Math.min(...topes) } : {}) });
        if (!r.ok || pisaAlguna([{ inicio: r.pieza.inicio, fin: r.pieza.fin }], ocupadas)) continue;
        piezas.push(r.pieza);
        ocupadas.push({ inicio: r.pieza.inicio, fin: r.pieza.fin });
        nClaves++;
        break;
      }
    }
    // Round 1 gives every span its first keyword; later rounds add more to the long ones, so the budget is shared out evenly.
    for (let ronda = 1; ronda <= CLAVES_POR_TRAMO_MAX; ronda++) {
      for (const tramo of a.apoyos) {
        if (nClaves >= MAX_CLAVES_POR_VIDEO) break;
        if (delTramo(tramo) >= clavesDeTramo(tramo)) continue;
        if (delTramo(tramo) >= ronda) continue;
        for (const w of candidatosClave(words, tramo).slice(0, 8)) {
          const topes = [tramo.fin, ...cifras.filter((k) => k.inicio > w.inicio - adelanto).map((k) => k.inicio)];
          const frase = fraseEnTramo(words, w.i, tramo);
          if (!frase) continue;
          const r = buildPalabrasClave({ words, lineas: frase, estilo, duracionS, id: `clave-${nClaves + 1}`, hastaS: Math.min(...topes) });
          if (!r.ok || pisaAlguna([{ inicio: r.pieza.inicio, fin: r.pieza.fin }], ocupadas)) continue;
          piezas.push(r.pieza);
          ocupadas.push({ inicio: r.pieza.inicio, fin: r.pieza.fin });
          nClaves++;
          break;
        }
      }
    }
    // Back in time order: ids and the two accent colours alternate along the video, whoever chose each block.
    const otro = a.acento === "principal" ? "lujo" : "principal";
    const huecos = piezas.flatMap((p, k) => (p.tipo === "palabras-clave" ? [k] : []));
    const delante = huecos.map((k) => piezas[k] as PalabrasClavePieza).sort((x, y) => x.inicio - y.inicio);
    huecos.forEach((k, j) => (piezas[k] = delante[j] as PalabrasClavePieza));
    delante.forEach((p, k) => {
      p.id = `clave-${k + 1}`;
      p.lineas = p.lineas.map((l) => (l.chica ? l : { ...l, color: g.acento[k % 2 === 0 ? a.acento : otro] }));
    });
  }

  if (a.cierre && inicioCierre !== null) {
    // Under the card there is a person unless a house take covers all of it (the tail freezes the last frame): then the
    // card goes under the face. Like the hook, with no face detector the rule is about the usual framing of a talking take.
    const soloCasa = (a.apoyos ?? []).some((t) => t.ini <= inicioCierre + 0.05 && t.fin >= a.duracionS - 0.05);
    const r = buildCierre({ texto: a.cierre, estilo, duracionS: a.duracionS, inicio: inicioCierre, id: "cierre", bajoLaCara: !soloCasa });
    if (!r.ok) avisos.push(`No pude armar el cierre: ${r.motivo}.`);
    else if (pisaAlguna([{ inicio: r.pieza.inicio, fin: r.pieza.fin }], ocupadas)) avisos.push("El cierre caía sobre otro gráfico; lo quité.");
    else piezas.push(r.pieza);
  }

  const plan: GraphicsPlan = {
    version: 1,
    palabrasHuella: a.huellas.palabras,
    subtitulosHuella: a.huellas.subtitulos,
    estiloHuella: huellaGraficos(estilo),
    duracionS: a.duracionS,
    acento: a.acento,
    piezas,
  };
  return { plan, avisos };
}

/** The most keyword blocks drawn in one video (the reference reel has about 19 over 45 s). */
export const MAX_CLAVES_POR_VIDEO = 16;

/** A span longer than a second or so holds more than one keyword (the reference reel chains several); never more than this many. */
export const CLAVES_POR_TRAMO_MAX = 3;
const clavesDeTramo = (t: { ini: number; fin: number }): number => Math.min(CLAVES_POR_TRAMO_MAX, Math.max(1, Math.floor((t.fin - t.ini) / 1.1)));

/**
 * The phrase for a word said inside a B-roll span, kept inside it: a block never enters before the span does. When the neighbour
 * that completes the phrase is outside, a noun stands alone and an adjective is dropped (`null`).
 */
function fraseEnTramo(words: Word[], i: number, tramo?: { ini: number; fin: number }): LineaFrase[] | null {
  const frase = fraseDesde(words, i);
  if (!frase || !tramo) return frase;
  if (frase.every((l) => Array.from({ length: l.n ?? 1 }, (_, k) => words[l.i + k]).every((w) => enTramo(w, tramo)))) return frase;
  const w = words[i] as Word;
  return esModificador(w.texto) ? null : [{ i, chica: false }];
}

const enTramo = (w: Word | undefined, t: { ini: number; fin: number }): boolean => w !== undefined && w.inicio >= t.ini - 0.001 && w.inicio < t.fin;
const finDeFrase = /[.!?…]["')»]*$/u;

/**
 * The words inside a B-roll span that can stand alone as a keyword, best first: a place or name (capitalised, not opening a
 * sentence) before anything else, then the longest content word; ties go to the earliest. Function words, short words and
 * spoken numbers never qualify.
 */
export function candidatosClave(words: Word[], tramo: { ini: number; fin: number }): Word[] {
  const limpia = (s: string) => s.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");
  const buenas = words.filter((w) => {
    if (!enTramo(w, tramo)) return false;
    const t = limpia(w.texto);
    return [...t].length >= 4 && !SIN_VALOR.has(normWord(t)) && displayForms(w.texto).length <= 1 && !/\p{N}/u.test(t);
  });
  const propio = (w: Word) => {
    const t = limpia(w.texto);
    const antes = words[w.i - 1];
    return /^\p{Lu}/u.test(t) && w.i > 0 && antes !== undefined && !finDeFrase.test(antes.texto);
  };
  return buenas.sort((x, y) => Number(propio(y)) - Number(propio(x)) || [...limpia(y.texto)].length - [...limpia(x.texto)].length || x.inicio - y.inicio);
}
/** The pause after the last spoken word before the end card enters. */
const COLA_CIERRE_S = 0.3;

const dos = (n: number): string => n.toFixed(2).replace(".", ",");
const nombreDe = (p: Pieza): string =>
  p.tipo === "gancho-apilado"
    ? "el gancho"
    : p.tipo === "cifra-gigante"
      ? `la cifra «${p.valor}»`
      : p.tipo === "palabras-clave"
        ? `la palabra clave «${p.lineas.map((l) => l.texto).join(" ")}»`
        : p.tipo === "cierre"
          ? "el cierre"
          : `la palabra de detrás «${p.texto}»`;
const mayuscula = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);

/** Messages a person understands for the two mistakes zod would word badly: a piece that does not exist yet, and the back layer. */
function antesDeZod(plan: unknown): string[] {
  if (!isRecord(plan)) return ["plan-graficos.json no es un plan válido (tiene que ser un objeto con «piezas»)."];
  if (!Array.isArray(plan.piezas)) return [];
  const errores: string[] = [];
  const hay = Object.keys(PIEZAS).join(", ");
  for (const p of plan.piezas) {
    if (!isRecord(p)) continue;
    if (typeof p.tipo === "string" && !(p.tipo in PIEZAS)) {
      const cuando = PIEZAS_PENDIENTES.includes(p.tipo) ? "todavía no existe" : "no existe";
      errores.push(`La pieza «${p.tipo}» ${cuando}. Las que hay: ${hay}.`);
    } else if (p.capa === "detras" && p.tipo !== "palabra-detras") {
      errores.push("Solo la pieza «palabra-detras» puede ir detrás de la persona; las demás van delante.");
    }
  }
  return [...new Set(errores)];
}

/** Checks a plan (written by code or edited by hand) against the words, the video and the style in force. Never throws. */
export function validateGraphicsPlan(
  plan: unknown,
  words: Word[],
  duracionS: number,
  estilo: EstiloVideo,
  eleccion: { gancho?: number | null; mate?: { disponible: boolean; cabezas: Cabeza[] } } = {},
): { ok: true; avisos: string[] } | { ok: false; errores: string[] } {
  try {
    const previos = antesDeZod(plan);
    if (previos.length > 0) return { ok: false, errores: previos };
    const parsed = GraphicsPlanSchema.safeParse(plan);
    if (!parsed.success) {
      const detalle = parsed.error.issues.map((i) => `${i.path.join(".") || "plan"}: ${i.message}`).join("; ");
      return { ok: false, errores: [`plan-graficos.json no es un plan válido (${detalle}).`] };
    }
    const { piezas } = parsed.data;
    const errores: string[] = [];
    const avisos: string[] = [];

    const ids = new Set<string>();
    for (const p of piezas) {
      if (ids.has(p.id)) errores.push(`El id «${p.id}» se repite: cada pieza necesita uno distinto.`);
      ids.add(p.id);
    }
    if (piezas.filter((p) => p.tipo === "gancho-apilado").length > 1) errores.push("Hay más de un gancho: deja uno solo (con sus opciones).");
    if (piezas.filter((p) => p.tipo === "palabra-detras").length > 1) errores.push("Hay más de una palabra detrás de la cabeza: deja una sola.");
    if (piezas.filter((p) => p.tipo === "cierre").length > 1) errores.push("Hay más de un cierre: deja uno solo.");

    const { zona: sub, zonasSeguras: seg0 } = estilo.subtitulos;
    const arribaMin = seg0.arribaPx - MARGEN_SEGURA_GRAFICOS_PX;
    const abajoMax = estilo.lienzo.alto - seg0.abajoPx;
    const cara = estilo.graficos.caraLibre;
    for (const p of piezas) {
      const ops = opsOf(p);
      const r = ops.validar(p, { words, duracionS, estilo, gancho: eleccion.gancho, ...(eleccion.mate ? { mate: eleccion.mate } : {}) });
      errores.push(...r.errores);
      avisos.push(...r.avisos);
      const z = ops.zona(p, estilo);
      const quien = mayuscula(nombreDe(p));
      if (z.arribaPx < sub.abajoPx && z.abajoPx > sub.arribaPx) errores.push(`${quien} invade la zona de los subtítulos (${sub.arribaPx}–${sub.abajoPx} px).`);
      if (z.arribaPx < arribaMin) errores.push(`${quien} se sale de la zona segura de arriba (empieza en ${z.arribaPx} px; mínimo ${arribaMin} px).`);
      if (z.abajoPx > abajoMax) errores.push(`${quien} se sale de la zona segura de abajo (termina en ${z.abajoPx} px; máximo ${abajoMax} px).`);
      // The behind word goes behind the face on purpose: the cutout keeps the face in front.
      if (cara && p.capa !== "detras" && z.arribaPx < cara.abajoPx && z.abajoPx > cara.arribaPx) errores.push(`${quien} cae sobre la cara (${cara.arribaPx}–${cara.abajoPx} px).`);
    }

    // Two pieces on screen at once: every option of the hook counts, the flash tail included.
    const ventanas = piezas.map((p) => opsOf(p).ventanas(p, estilo).flat());
    for (let a = 0; a < piezas.length; a++) {
      for (let b = a + 1; b < piezas.length; b++) {
        let choque: Ventana | null = null;
        for (const va of ventanas[a] ?? []) {
          for (const vb of ventanas[b] ?? []) {
            if (!choque && pisan(va, vb)) choque = { inicio: Math.max(va.inicio, vb.inicio), fin: Math.min(va.fin, vb.fin) };
          }
        }
        if (choque) {
          const pa = piezas[a] as Pieza;
          const pb = piezas[b] as Pieza;
          errores.push(`${mayuscula(nombreDe(pa))} y ${nombreDe(pb)} se pisan (${dos(choque.inicio)}–${dos(choque.fin)} s).`);
        }
      }
    }

    const nCifras = piezas.filter((p) => p.tipo === "cifra-gigante").length;
    const max = estilo.graficos.cifra.maxPorVideo;
    if (nCifras > max) avisos.push(`Hay ${nCifras} ${nCifras === 1 ? "cifra" : "cifras"} y el máximo por video es ${max}.`);
    if (piezas.length === 0) avisos.push("No hay gráficos en este plan.");

    return errores.length > 0 ? { ok: false, errores } : { ok: true, avisos };
  } catch (e) {
    return { ok: false, errores: [`plan-graficos.json no es un plan válido (${e instanceof Error ? e.message : String(e)}).`] };
  }
}
