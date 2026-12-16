/**
 * The sound events of pass 5, computed by code from data that already exists: the cut joins in `words.json` and the
 * pieces of pass 4 (each piece says when it sounds in the registry). No model is asked anything here.
 */
import { z } from "zod";
import type { PiezaConcreta } from "./graphics-plan.ts";
import { opsOf } from "./piezas/registro.ts";
import type { Word } from "./schemas.ts";
import type { EstiloVideo } from "./style.ts";

export const EVENTO_TIPOS = ["salida-gancho", "entrada-cifra", "corte", "transicion"] as const;
export type EventoTipo = (typeof EVENTO_TIPOS)[number];

export const SoundEventSchema = z.object({
  id: z.string().min(1),
  t: z.number().min(0),
  tipo: z.enum(EVENTO_TIPOS),
  sonido: z.enum(["whoosh", "golpe"]),
});
export type SoundEvent = z.infer<typeof SoundEventSchema>;

/** At most this many effects in one video: the planner keeps the most important ones. */
export const MAX_EVENTOS = 60;

export const SoundPlanSchema = z.object({
  version: z.literal(1),
  entradaHuella: z.string(),
  duracionS: z.number().gt(0),
  musica: z.object({
    fuente: z.enum(["propia", "sintetizada", "ninguna"]),
    archivo: z.string().nullable(),
    bpm: z.number().nullable(),
    /** Set when the person chose it with a flag: later runs without flags keep it. Absent when it comes from the style. */
    elegidaCon: z.enum(["--musica", "--sin-musica"]).optional(),
  }),
  eventos: z.array(SoundEventSchema).max(MAX_EVENTOS),
});
export type SoundPlan = z.infer<typeof SoundPlanSchema>;

export function sonidoDe(tipo: EventoTipo): "whoosh" | "golpe" {
  return tipo === "entrada-cifra" ? "golpe" : "whoosh";
}

/** Which event stays when two are too close: the hook's exit, then a figure, then a transition to a support take, then a cut. */
export const PRIORIDAD: Record<EventoTipo, number> = { "salida-gancho": 4, "entrada-cifra": 3, transicion: 2, corte: 1 };

const DEL: Record<EventoTipo, string> = { "salida-gancho": "de la salida del gancho", "entrada-cifra": "de la cifra", transicion: "de la transición", corte: "del corte" };

const ms = (t: number) => Math.round(t * 1000) / 1000;
const seg = (t: number) => String(ms(t));
/** Float noise allowance when comparing times (two events exactly `separacionMinS` apart both stay). */
const EPS = 1e-6;
/** An event this close to the end has no room to sound. */
export const COLA_FINAL_S = 0.05;

/**
 * Where an event may go: from `adelantoMs` (its onset at 0 s or later) to strictly before `duracionS − COLA_FINAL_S`.
 * The planner and the validator share it, so a plan the code writes always passes the check.
 */
export function rangoDeEventos(a: { duracionS: number; adelantoMs: number }): { min: number; max: number } {
  return { min: a.adelantoMs / 1000, max: a.duracionS - COLA_FINAL_S };
}

/** «antes» or «despues» when `t` (already rounded to the millisecond) falls outside the range; null when it fits. */
export function fueraDeRango(t: number, r: { min: number; max: number }): "antes" | "despues" | null {
  if (t < r.min - EPS) return "antes";
  if (t >= r.max) return "despues";
  return null;
}

/** One event per cut join that removed enough content. The join sits in the middle of the gap between the two words. */
export function cutJoinEvents(
  words: Word[],
  a: { modo: "grandes" | "todos" | "ninguno"; quitadoMinS: number },
): { id: string; t: number; tipo: "corte"; quitadoS: number }[] {
  if (a.modo === "ninguno") return [];
  const out: { id: string; t: number; tipo: "corte"; quitadoS: number }[] = [];
  for (let k = 1; k < words.length; k++) {
    const w0 = words[k - 1]!;
    const w1 = words[k]!;
    if (!w0.origen || !w1.origen) continue;
    const quitadoS = w1.origen.inicio - w0.origen.fin - (w1.inicio - w0.fin);
    const entra = a.modo === "grandes" ? quitadoS >= a.quitadoMinS - EPS : quitadoS > 0.2;
    if (entra) out.push({ id: `corte-${out.length + 1}`, t: (w0.fin + w1.inicio) / 2, tipo: "corte", quitadoS });
  }
  return out;
}

/** When a sound's first sample goes so that its onset falls `adelantoMs` before the event. May be negative. */
export function inicioDeEfecto(t: number, a: { adelantoMs: number; ataqueS: number }): number {
  return t - a.adelantoMs / 1000 - a.ataqueS;
}

export function planSoundEvents(a: {
  words: Word[];
  concretas: PiezaConcreta[];
  estilo: EstiloVideo;
  duracionS: number;
  /** Picture changes onto a support take that should whoosh (`eventosDeTransicion`), on the cut video's timeline. */
  transiciones?: { id: string; t: number }[];
}): {
  eventos: SoundEvent[];
  avisos: string[];
} {
  const ef = a.estilo.sonido.efectos;
  const avisos: string[] = [];
  // `quitadoS` only matters for cuts (which ones stay under the cap); the others always go first.
  const todos: { id: string; t: number; tipo: EventoTipo; quitadoS: number }[] = cutJoinEvents(a.words, ef.cortes).map(({ id, t, tipo, quitadoS }) => ({ id, t, tipo, quitadoS }));
  for (const x of a.transiciones ?? []) todos.push({ id: x.id, t: x.t, tipo: "transicion", quitadoS: Infinity });
  for (const c of a.concretas) {
    for (const e of opsOf(c.pieza).eventosSonido(c.pieza, c.opcion, a.estilo)) {
      if (e.tipo === "salida-gancho" && !ef.gancho) continue;
      if (e.tipo === "entrada-cifra" && !ef.cifra) continue;
      todos.push({ id: e.tipo === "salida-gancho" ? "gancho" : `cifra-${c.pieza.id}`, t: e.t, tipo: e.tipo, quitadoS: Infinity });
    }
  }

  const rango = rangoDeEventos({ duracionS: a.duracionS, adelantoMs: ef.adelantoMs });
  // Rounded first: the plan stores milliseconds, so the range is checked on the value that is written.
  const dentro = todos.map((e) => ({ ...e, t: ms(e.t) })).filter((e) => {
    const fuera = fueraDeRango(e.t, rango);
    if (fuera === "antes") {
      avisos.push(`Quité el efecto ${DEL[e.tipo]} en ${seg(e.t)} s: tendría que sonar antes de que empiece el video.`);
      return false;
    }
    if (fuera === "despues") {
      avisos.push(`Quité el efecto ${DEL[e.tipo]} en ${seg(e.t)} s: el video termina antes de que pueda sonar.`);
      return false;
    }
    return true;
  });

  const porPrioridad = [...dentro].sort((x, y) => PRIORIDAD[y.tipo] - PRIORIDAD[x.tipo] || x.t - y.t);
  const quedan: typeof dentro = [];
  for (const e of porPrioridad) {
    const choca = quedan.find((k) => Math.abs(k.t - e.t) < ef.separacionMinS - EPS);
    if (choca) {
      avisos.push(
        `Quité el efecto ${DEL[e.tipo]} en ${seg(e.t)} s: queda a ${seg(Math.abs(choca.t - e.t))} s del efecto ${DEL[choca.tipo]} en ${seg(choca.t)} s, que va primero (la separación mínima es ${ef.separacionMinS} s).`,
      );
      continue;
    }
    quedan.push(e);
  }
  // The cap: the hook's exit and the figures first, then the cuts that removed the most.
  const topados = [...quedan].sort((x, y) => PRIORIDAD[y.tipo] - PRIORIDAD[x.tipo] || y.quitadoS - x.quitadoS || x.t - y.t);
  const sobran = topados.splice(MAX_EVENTOS);
  if (sobran.length > 0) {
    const n = sobran.length;
    const soloCortes = sobran.every((e) => e.tipo === "corte");
    const que = soloCortes
      ? n === 1
        ? "1 efecto de corte, el del hueco más corto"
        : `${n} efectos de corte, los de los huecos más cortos`
      : `${n} ${n === 1 ? "efecto" : "efectos"}`;
    avisos.push(`Quité ${que}: un video lleva como máximo ${MAX_EVENTOS} efectos.`);
  }
  const eventos = topados
    .sort((x, y) => x.t - y.t)
    .map((e) => ({ id: e.id, t: ms(e.t), tipo: e.tipo, sonido: sonidoDe(e.tipo) }));
  return { eventos, avisos };
}

const TIPO_ESPERADO: Record<string, string> = {
  number: "un número",
  string: "un texto entre comillas",
  array: "una lista entre corchetes [ ]",
  object: "un bloque entre llaves { }",
  boolean: "true o false",
  null: "null",
};

/** One zod issue as a person reads it: where (in words) and what it has to be. Never zod's English message. */
function problemaEnPalabras(i: z.core.$ZodIssue): string {
  const p = i.path;
  const campo = p[p.length - 1];
  const donde =
    p.length === 0
      ? "el archivo"
      : p[0] === "eventos" && typeof p[1] === "number"
        ? p.length === 2
          ? `el efecto ${p[1] + 1}`
          : `«${String(campo)}» del efecto ${p[1] + 1}`
        : `«${p.map(String).join(".")}»`;
  const que = (() => {
    if (p.length === 1 && campo === "eventos" && i.code === "too_big") return `tiene como máximo ${MAX_EVENTOS} efectos`;
    if (campo === "tipo") return `tiene que ser ${EVENTO_TIPOS.join(", ")}`;
    if (campo === "sonido") return "tiene que ser whoosh o golpe";
    if (campo === "fuente") return "tiene que ser propia, sintetizada o ninguna";
    if (campo === "elegidaCon") return "tiene que ser --musica o --sin-musica (o no estar)";
    if (campo === "version") return "tiene que ser 1";
    if (campo === "id") return "tiene que ser un texto que no esté vacío";
    if (campo === "t") return "tiene que ser un número de segundos, 0 o más";
    if (campo === "duracionS") return "tiene que ser un número de segundos mayor que 0";
    if (i.code === "invalid_type") return `tiene que ser ${TIPO_ESPERADO[i.expected] ?? "otro tipo de dato"}`;
    if (i.code === "too_big") return "es demasiado grande";
    if (i.code === "too_small") return "es demasiado chico";
    return "no tiene un valor válido";
  })();
  return `${donde} ${que}`;
}

/** Checks a plan (possibly edited by hand). Never throws. Any sound for any kind is allowed. */
export function validateSoundPlan(
  plan: unknown,
  a: { duracionS: number; estilo: EstiloVideo },
): { ok: true; avisos: string[] } | { ok: false; errores: string[] } {
  try {
    const parsed = SoundPlanSchema.safeParse(plan);
    if (!parsed.success) {
      const detalle = parsed.error.issues.map(problemaEnPalabras).join("; ");
      return { ok: false, errores: [`plan-sonido.json no es un plan válido (${detalle}).`] };
    }
    const ef = a.estilo.sonido.efectos;
    const errores: string[] = [];
    const ids = new Set<string>();
    for (const e of parsed.data.eventos) {
      if (ids.has(e.id)) errores.push(`El id «${e.id}» se repite: cada efecto necesita uno distinto.`);
      ids.add(e.id);
    }
    const { min, max } = rangoDeEventos({ duracionS: a.duracionS, adelantoMs: ef.adelantoMs });
    for (const e of parsed.data.eventos) {
      if (fueraDeRango(e.t, { min, max }) !== null) {
        errores.push(`El efecto «${e.id}» en ${seg(e.t)} s queda fuera del video: tiene que estar entre ${seg(min)} s y ${seg(max)} s.`);
      }
    }
    const orden = [...parsed.data.eventos].sort((x, y) => x.t - y.t);
    for (let k = 1; k < orden.length; k++) {
      const p = orden[k - 1]!;
      const q = orden[k]!;
      if (q.t - p.t < ef.separacionMinS - EPS) {
        errores.push(`El efecto de ${seg(p.t)} s y el de ${seg(q.t)} s suenan encima: separa al menos ${ef.separacionMinS} s.`);
      }
    }
    return errores.length > 0 ? { ok: false, errores } : { ok: true, avisos: [] };
  } catch (err) {
    return { ok: false, errores: [`No pude revisar plan-sonido.json: ${(err as Error).message}`] };
  }
}
