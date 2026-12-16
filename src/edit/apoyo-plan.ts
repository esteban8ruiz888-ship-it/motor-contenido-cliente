import { z } from "zod";
import { BudgetExceededError } from "../runner/errors.ts";
import type { Runner } from "../runner/runner.ts";
import type { Word } from "./schemas.ts";
import { huellaApoyo } from "./style.ts";
import type { EstiloVideo } from "./style.ts";

/**
 * Support takes: footage of the place laid over the voice. Which takes are "support" is decided by code, from local
 * signals only (how much is said, over how much of the take, and how loud next to the main voice); Claude only chooses
 * where to cut away and to what, and code checks every rule and snaps the edges to word boundaries.
 */

/** A take with at least this many words per second may be someone talking; below it, it is support footage. */
export const PALABRAS_POR_SEGUNDO_MIN = 1;
/**
 * Someone talking to the camera talks for most of the take: from the first word to the last there is at least this share
 * of it. Footage of the house with a sentence said over one end of it stays below (La Pradera: 0,40 against 0,70–0,87).
 */
export const TRAMO_CON_VOZ_MIN = 0.55;
/**
 * A take whose voice is this many dB (or more) below the main voice is not the presenter: it is people chatting far from
 * the microphone (La Pradera: the chatter is 10,9 dB below; the presenter's quietest take, 1,7).
 */
export const NIVEL_BAJO_DB = 6;
/** How close to a threshold a take has to be for the editor to say it is not sure. */
const MARGEN_PPS = 0.15;
const MARGEN_TRAMO = 0.07;
const MARGEN_NIVEL_DB = 2;
export const TRAMO_MIN_S = 0.5;
export const TRAMO_MAX_S = 3.5;
/** The first seconds belong to the person: the hook needs the face. */
export const INICIO_LIBRE_S = 0.9;
/** A cut-away starts and ends this close (seconds) to where a word starts or ends. */
export const TOLERANCIA_PALABRA_S = 0.1;
/** Slowest speed a support take may be played at before the file counts as too short for the stretch. */
export const VELOCIDAD_MIN = 0.67;
const EPS = 1e-6;

export type TipoToma = "hablando" | "apoyo";

export interface TomaClasificada {
  archivo: string;
  tipo: TipoToma;
  palabrasPorSegundo: number;
  /** True when the manifest decided the type, not the transcription. */
  forzado: boolean;
  /** Share of the take (0–1) between its first word and its last one. */
  tramoConVoz?: number;
  /** How many dB the take's voice is below the main voice (negative: louder). Absent when the level is not known. */
  bajoLaVozDb?: number;
  /** The signals disagree or sit next to a threshold: the panel asks the person to look at this take. Never set on a forced take. */
  dudosa?: boolean;
  /** Why it is not sure, in plain words for the person. */
  motivo?: string;
}

/** The value that splits the weights in half: the level most of the words are said at. */
function medianaPonderada(valores: { v: number; peso: number }[]): number | null {
  const orden = valores.filter((x) => x.peso > 0).sort((a, b) => a.v - b.v);
  const total = orden.reduce((s, x) => s + x.peso, 0);
  let acc = 0;
  for (const x of orden) {
    acc += x.peso;
    if (acc >= total / 2 - EPS) return x.v;
  }
  return null;
}

/**
 * "hablando" when the take has the three marks of someone talking to the camera: `PALABRAS_POR_SEGUNDO_MIN` words per
 * second or more, voice over `TRAMO_CON_VOZ_MIN` of the take or more, and a voice no more than `NIVEL_BAJO_DB` below the
 * main one (the level most words are said at, among the takes with the first two marks). Anything else is "apoyo".
 * `tomas` are the spans of the joined audio (`tomas.json`, with `nivelDb` when the join measured it) and `palabras` its
 * transcription. `forzar` (from the manifest) overrides everything. When the marks disagree the take is `dudosa`.
 */
export function clasificarTomas(a: {
  tomas: { archivo: string; ini: number; fin: number; nivelDb?: number | null }[];
  palabras: Word[];
  forzar?: Record<string, TipoToma>;
}): TomaClasificada[] {
  const medidas = a.tomas.map((t) => {
    const largo = Math.max(1e-9, t.fin - t.ini);
    const suyas = a.palabras.filter((w) => w.inicio >= t.ini - EPS && w.inicio < t.fin - EPS);
    const pps = suyas.length / largo;
    const primera = suyas[0];
    const ultima = suyas[suyas.length - 1];
    const tramo = primera && ultima ? Math.max(0, Math.min(1, (Math.min(t.fin, ultima.fin) - primera.inicio) / largo)) : 0;
    return { t, n: suyas.length, pps, tramo, habla: pps >= PALABRAS_POR_SEGUNDO_MIN - EPS, llena: tramo >= TRAMO_CON_VOZ_MIN - EPS };
  });
  const principal = medianaPonderada(medidas.filter((m) => m.habla && m.llena && typeof m.t.nivelDb === "number").map((m) => ({ v: m.t.nivelDb as number, peso: m.n })));
  return medidas.map((m) => {
    const nivel = m.t.nivelDb;
    // A level nobody measured (an older `tomas.json`) does not count against the take; a silent take is as low as it gets.
    const bajo = principal === null || nivel === undefined ? null : nivel === null ? Infinity : principal - nivel;
    const fuerte = bajo === null || bajo < NIVEL_BAJO_DB - EPS;
    const tipoAuto: TipoToma = m.habla && m.llena && fuerte ? "hablando" : "apoyo";
    const forzado = a.forzar?.[m.t.archivo];
    let motivo: string | undefined;
    if (forzado === undefined) {
      if (tipoAuto === "hablando") {
        if (m.pps < PALABRAS_POR_SEGUNDO_MIN + MARGEN_PPS) motivo = "Se habla poco en esta toma: no estoy seguro de que sea alguien hablando a la cámara.";
        else if (m.tramo < TRAMO_CON_VOZ_MIN + MARGEN_TRAMO) motivo = "Solo se habla en una parte de esta toma: no estoy seguro de que sea alguien hablando a la cámara.";
        else if (bajo !== null && bajo > NIVEL_BAJO_DB - MARGEN_NIVEL_DB) motivo = "La voz de esta toma se oye más baja que en las demás: no estoy seguro de que sea alguien hablando a la cámara.";
      } else if (m.habla && m.llena && !fuerte) {
        motivo = "En esta toma se oye gente hablando, pero mucho más bajo que la voz principal: la tomé como imágenes de la casa con una conversación de fondo.";
      } else if (m.habla && !m.llena && fuerte) {
        motivo = "En esta toma se habla solo en una parte: la tomé como imágenes de la casa con voz encima, no como alguien hablando a la cámara.";
      } else if (!m.habla && m.llena && fuerte && m.pps >= PALABRAS_POR_SEGUNDO_MIN - MARGEN_PPS) {
        motivo = "En esta toma se habla un poco: la tomé como imágenes de la casa, pero no estoy seguro.";
      }
    }
    return {
      archivo: m.t.archivo,
      tipo: forzado ?? tipoAuto,
      palabrasPorSegundo: Math.round(m.pps * 1000) / 1000,
      forzado: forzado !== undefined,
      tramoConVoz: Math.round(m.tramo * 1000) / 1000,
      ...(bajo !== null && Number.isFinite(bajo) ? { bajoLaVozDb: Math.round(bajo * 10) / 10 } : {}),
      ...(motivo !== undefined ? { dudosa: true, motivo } : {}),
    };
  });
}

/** One cut-away, on the timeline of the cut video: from `ini` to `fin` the picture is `archivo` starting at `desde`. */
export interface Apoyo {
  ini: number;
  fin: number;
  archivo: string;
  desde: number;
}

export interface TomaApoyo {
  archivo: string;
  duracionS: number;
}

const coma = (n: number, d = 1) => n.toFixed(d).replace(".", ",");
const nombre = (ruta: string) => ruta.split(/[\\/]/).pop() ?? ruta;

/** The speed a stretch is played at: as fast as allowed, slowed down when the file has less left than the stretch needs. */
export function velocidadDe(a: { duracionS: number; desde: number; tomaDuracionS: number; velocidadMax: number }): number {
  return Math.min(a.velocidadMax, (a.tomaDuracionS - a.desde) / a.duracionS);
}

/** How close to the end of the speech the last support take has to end to count as «it was on screen when the voice ended». */
const LLEGA_AL_FINAL_S = 0.6;

/**
 * The closing card's tail (`duracionS` longer than the spoken part, `vozS`): when the last support take was on screen as the
 * voice ended, it goes on under the card instead of jumping back to a frozen frame of the person. Only for drawing: the plan
 * on disk stays as planned. A take with too little footage left (it would crawl) is left alone.
 */
export function extenderUltimoApoyo(a: { apoyos: Apoyo[]; vozS: number; duracionS: number; tomas: TomaApoyo[]; velocidadMax: number }): Apoyo[] {
  if (a.apoyos.length === 0 || a.duracionS <= a.vozS + EPS) return a.apoyos;
  const ultimo = a.apoyos.reduce((x, y) => (y.fin > x.fin ? y : x));
  if (ultimo.fin < a.vozS - LLEGA_AL_FINAL_S) return a.apoyos;
  const toma = a.tomas.find((t) => t.archivo === ultimo.archivo);
  if (!toma || velocidadDe({ duracionS: a.duracionS - ultimo.ini, desde: ultimo.desde, tomaDuracionS: toma.duracionS, velocidadMax: a.velocidadMax }) < VELOCIDAD_MIN - EPS) return a.apoyos;
  return a.apoyos.map((p) => (p === ultimo ? { ...p, fin: a.duracionS } : p));
}

function limitesDePalabras(palabras: Word[]): number[] {
  return palabras.flatMap((w) => [w.inicio, w.fin]);
}

function masCercano(t: number, limites: number[]): number {
  let mejor = Infinity;
  for (const l of limites) if (Math.abs(l - t) < Math.abs(mejor - t)) mejor = l;
  return mejor;
}

/** Moves each edge to the nearest word boundary when it is within `TOLERANCIA_PALABRA_S`; the rest is left for the validator. */
export function ajustarALimites(apoyos: Apoyo[], palabras: Word[]): Apoyo[] {
  const limites = limitesDePalabras(palabras);
  // A start never snaps to a boundary inside the person's free opening.
  const limitesIni = limites.filter((l) => l >= INICIO_LIBRE_S - EPS);
  const ajusta = (t: number, ls: number[] = limites) => {
    const l = masCercano(t, ls);
    return Math.abs(l - t) <= TOLERANCIA_PALABRA_S + EPS ? Math.round(l * 1e6) / 1e6 : t;
  };
  return apoyos.map((a) => ({ ...a, ini: ajusta(a.ini, limitesIni), fin: ajusta(a.fin) }));
}

/** Every rule of the plan, each with a message that says what to change. An empty plan is valid: only the person. */
export function validarApoyos(a: { apoyos: Apoyo[]; palabras: Word[]; duracionS: number; tomas: TomaApoyo[]; estilo: EstiloVideo }): { ok: boolean; errores: string[] } {
  const errores: string[] = [];
  const { apoyos, duracionS } = a;
  if (apoyos.length === 0) return { ok: true, errores };
  const limites = limitesDePalabras(a.palabras);
  const ordenados = [...apoyos].sort((x, y) => x.ini - y.ini);
  const aprox = (t: number) => Math.abs(masCercano(t, limites) - t) <= TOLERANCIA_PALABRA_S + EPS;
  ordenados.forEach((p, k) => {
    const n = k + 1;
    const largo = p.fin - p.ini;
    if (largo < TRAMO_MIN_S - EPS || largo > TRAMO_MAX_S + EPS) errores.push(`El apoyo ${n} dura ${coma(largo)} s y tiene que durar entre ${coma(TRAMO_MIN_S)} y ${coma(TRAMO_MAX_S)} s.`);
    if (p.ini < INICIO_LIBRE_S - EPS) errores.push(`El apoyo ${n} empieza en ${coma(p.ini)} s: los primeros ${coma(INICIO_LIBRE_S)} s son de la persona.`);
    if (p.fin > duracionS + EPS) errores.push(`El apoyo ${n} pasa del final del video (${coma(duracionS)} s).`);
    if (k > 0 && p.ini < ordenados[k - 1]!.fin - EPS) errores.push(`Los apoyos ${k} y ${n} se pisan.`);
    if (!aprox(p.ini)) errores.push(`El apoyo ${n} empieza en ${coma(p.ini)} s, que no cae en el límite de una palabra (±${coma(TOLERANCIA_PALABRA_S)} s).`);
    if (!aprox(p.fin)) errores.push(`El apoyo ${n} termina en ${coma(p.fin)} s, que no cae en el límite de una palabra (±${coma(TOLERANCIA_PALABRA_S)} s).`);
    const toma = a.tomas.find((t) => t.archivo === p.archivo);
    if (!toma) {
      errores.push(`El apoyo ${n} usa «${nombre(p.archivo)}», que no es una toma de apoyo.`);
    } else if (p.desde < 0 || p.desde >= toma.duracionS) {
      errores.push(`El apoyo ${n} empieza en el segundo ${coma(p.desde)} de «${nombre(p.archivo)}», que dura ${coma(toma.duracionS)} s.`);
    } else if (largo > 0 && velocidadDe({ duracionS: largo, desde: p.desde, tomaDuracionS: toma.duracionS, velocidadMax: a.estilo.apoyo.velocidadMax }) < VELOCIDAD_MIN - EPS) {
      errores.push(`«${nombre(p.archivo)}» no alcanza para el apoyo ${n}: desde ${coma(p.desde)} s solo quedan ${coma(toma.duracionS - p.desde)} s para ${coma(largo)} s de video.`);
    }
  });
  const cubierto = ordenados.reduce((n, p) => n + Math.max(0, p.fin - p.ini), 0);
  const pct = duracionS > 0 ? (cubierto / duracionS) * 100 : 0;
  const { min, max } = a.estilo.apoyo.coberturaPct;
  if (pct < min - 0.5 || pct > max + 0.5) errores.push(`Los apoyos cubren el ${Math.round(pct)} % del video y tienen que cubrir entre ${min} y ${max} %.`);
  return { ok: errores.length === 0, errores };
}

/** What Claude decides: where each cut-away goes (times), which support take (by its number) and where in it to start. */
export const ApoyoPropuestoSchema = z.object({
  apoyos: z
    .array(z.object({ ini: z.number().min(0), fin: z.number().min(0), toma: z.number().int().min(1), desde: z.number().min(0) }))
    .max(30),
});
export type ApoyoPropuesto = z.infer<typeof ApoyoPropuestoSchema>;

export function buildApoyoPrompt(a: { palabras: Word[]; duracionS: number; tomas: TomaApoyo[]; estilo: EstiloVideo; errores?: string[] }): { system: string; prompt: string } {
  const { min, max } = a.estilo.apoyo.coberturaPct;
  const system =
    "Eres editor de reels hablados de una inmobiliaria. Decides en qué momentos la imagen se corta de la persona hablando " +
    "a tomas de apoyo (la casa, el lugar) mientras su voz sigue. Respondes solo con JSON válido.";
  const palabras = a.palabras.map((w) => `[${w.i}] ${w.texto} (${coma(w.inicio, 2)} s)`).join("\n");
  const tomas = a.tomas.map((t, k) => `[${k + 1}] ${nombre(t.archivo)} (${coma(t.duracionS)} s)`).join("\n");
  const prompt = [
    `Esta es la transcripción del video ya cortado (dura ${coma(a.duracionS)} s), una palabra por línea con su número y su tiempo de inicio:`,
    "",
    palabras,
    "",
    "Estas son las tomas de apoyo (sin voz que importe), con su número y su duración:",
    "",
    tomas,
    "",
    "Elige los tramos donde la imagen pasa a una toma de apoyo mientras la persona sigue hablando:",
    `- Cada tramo dura entre ${coma(TRAMO_MIN_S)} y ${coma(TRAMO_MAX_S)} s.`,
    `- Ninguno empieza antes de los ${coma(INICIO_LIBRE_S)} s: el comienzo es de la persona.`,
    `- Entre todos cubren entre ${min} y ${max} % del video; no se pisan.`,
    `- Empiezan y terminan donde empieza o termina una palabra (a ${coma(TOLERANCIA_PALABRA_S)} s como mucho); mejor al comienzo de una frase.`,
    '- "desde" es el segundo de la toma de apoyo donde empieza; de ahí tiene que quedar material para todo el tramo.',
    "- Reparte las tomas y evita repetir la misma seguidas; deja a la persona entre un apoyo y el siguiente.",
    ...(a.errores && a.errores.length > 0 ? ["", "Tu respuesta anterior no cumplía estas reglas, corrígelas:", ...a.errores.map((e) => `- ${e}`)] : []),
    "",
    'Responde únicamente con este JSON: {"apoyos":[{"ini":s,"fin":s,"toma":n,"desde":s}]}',
  ].join("\n");
  return { system, prompt };
}

const SIN_PLAN = "No pude armar las tomas de apoyo; el video queda solo con la persona. Puedes escribirlas en apoyos.json.";

/**
 * Asks Claude for the cut-aways, snaps the edges to word boundaries and checks every rule in code. A plan that breaks a
 * rule gets one retry with the list of errors; if it still fails (or Claude cannot be reached) the plan is empty and an
 * aviso says so, so the person is never blocked. A spent daily budget is not hidden: it propagates.
 */
export async function proposeApoyos(a: {
  runner: Pick<Runner, "runJson">;
  palabras: Word[];
  duracionS: number;
  tomas: TomaApoyo[];
  estilo: EstiloVideo;
  huellaPalabras: string;
}): Promise<{ apoyos: Apoyo[]; avisos: string[]; claude: boolean }> {
  let errores: string[] = [];
  for (let intento = 0; intento < 2; intento++) {
    let propuesta: ApoyoPropuesto;
    try {
      const { system, prompt } = buildApoyoPrompt({ palabras: a.palabras, duracionS: a.duracionS, tomas: a.tomas, estilo: a.estilo, ...(errores.length > 0 ? { errores } : {}) });
      propuesta = await a.runner.runJson({
        task: "plan_apoyos",
        system,
        prompt,
        schema: ApoyoPropuestoSchema,
        cacheKeyParts: [a.huellaPalabras, huellaApoyo(a.estilo), a.tomas.map((t) => `${nombre(t.archivo)}:${t.duracionS}`).join("|"), ...(errores.length > 0 ? [errores.join("|")] : [])],
      });
    } catch (err) {
      if (err instanceof BudgetExceededError) throw err;
      return { apoyos: [], avisos: [SIN_PLAN], claude: false };
    }
    const traducidos: Apoyo[] = [];
    const desconocidos: string[] = [];
    for (const p of propuesta.apoyos) {
      const toma = a.tomas[p.toma - 1];
      if (toma) traducidos.push({ ini: p.ini, fin: p.fin, archivo: toma.archivo, desde: p.desde });
      else desconocidos.push(`La toma ${p.toma} no existe; las tomas de apoyo son de la 1 a la ${a.tomas.length}.`);
    }
    const apoyos = ajustarALimites(traducidos.sort((x, y) => x.ini - y.ini), a.palabras);
    const r = validarApoyos({ apoyos, palabras: a.palabras, duracionS: a.duracionS, tomas: a.tomas, estilo: a.estilo });
    errores = [...desconocidos, ...r.errores];
    if (errores.length === 0) return { apoyos, avisos: [], claude: true };
  }
  return { apoyos: [], avisos: [SIN_PLAN, ...errores.map((e) => `Claude propuso un plan que no cumplía: ${e}`)], claude: false };
}
