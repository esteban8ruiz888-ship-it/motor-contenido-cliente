import { z } from "zod";
import type { Word } from "../schemas.ts";
import type { EstiloVideo } from "../style.ts";
import { CifraPiezaSchema, validateCifra } from "./cifra-gigante.ts";
import type { CifraPieza } from "./cifra-gigante.ts";
import { CierrePiezaSchema, validateCierre } from "./cierre.ts";
import type { CierrePieza } from "./cierre.ts";
import { conZonaGancho, GanchoPiezaSchema, validateGanchoOpcion } from "./gancho-apilado.ts";
import type { GanchoPieza } from "./gancho-apilado.ts";
import type { Cabeza } from "../matte.ts";
import { PalabraDetrasPiezaSchema, validatePalabraDetras } from "./palabra-detras.ts";
import type { PalabraDetrasPieza } from "./palabra-detras.ts";
import { PalabrasClavePiezaSchema, palabrasDeClave, validatePalabrasClave } from "./palabras-clave.ts";
import type { PalabrasClavePieza } from "./palabras-clave.ts";

export const PiezaSchema = z.discriminatedUnion("tipo", [GanchoPiezaSchema, CifraPiezaSchema, PalabraDetrasPiezaSchema, PalabrasClavePiezaSchema, CierrePiezaSchema]);
export type Pieza = z.infer<typeof PiezaSchema>;

/** When a piece is really on screen. `fin` is when it is gone, flash tail included. */
export interface Ventana {
  inicio: number;
  fin: number;
}

/**
 * Half of the flash clip that outlives the hook, used when no style is at hand.
 * With a style, the real value is `salida.duracionS / 2`.
 */
export const COLA_DESTELLO_S = 0.125;

export interface PiezaOps<P extends Pieza> {
  nombre: string;
  /**
   * `gancho`: the hook option the person chose (1-based), if any. Errors count for every option; warnings, once there is
   * a choice, only for the chosen one.
   */
  validar(
    p: P,
    ctx: { words: Word[]; duracionS: number; estilo: EstiloVideo; gancho?: number | null; mate?: { disponible: boolean; cabezas: Cabeza[] } },
  ): { errores: string[]; avisos: string[] };
  /** One window per option, in the order of the options (a figure has one option). `estilo` is optional: without it the default flash tail is used. */
  ventanas(p: P, estilo?: EstiloVideo): Ventana[][];
  zona(p: P, estilo: EstiloVideo): { arribaPx: number; abajoPx: number };
  /** Indices of the spoken words this piece repeats. `opcion` is the 0-based index into the options. */
  cubre(p: P, opcion: number): number[];
  /**
   * The moments this piece sounds (pass 5), at the first frame its visual change is visible. `opcion` is the 0-based
   * chosen option. Every piece must say what it sounds like, even if it is nothing (`[]`).
   */
  eventosSonido(p: P, opcion: number, estilo: EstiloVideo): { t: number; tipo: "salida-gancho" | "entrada-cifra" }[];
}

const ganchoOps: PiezaOps<GanchoPieza> = {
  nombre: "gancho",
  validar(p, ctx) {
    const errores: string[] = [];
    const avisos: string[] = [];
    const elegida = ctx.gancho != null && ctx.gancho >= 1 && ctx.gancho <= p.opciones.length ? ctx.gancho : null;
    p.opciones.forEach((op, k) => {
      const r = validateGanchoOpcion(op, ctx.words, ctx.duracionS, conZonaGancho(ctx.estilo, p.zona));
      const pre = `El gancho, opción ${k + 1}: `;
      errores.push(...r.errores.map((e) => pre + e));
      if (elegida === null) avisos.push(...r.avisos.map((a) => pre + a));
      else if (elegida === k + 1) avisos.push(...r.avisos.map((a) => `El gancho: ${a}`));
    });
    return { errores, avisos };
  },
  ventanas(p, estilo) {
    const cola = estilo ? estilo.graficos.salida.duracionS / 2 : COLA_DESTELLO_S;
    return p.opciones.map((op) => [{ inicio: op.inicio, fin: op.salida === "destello" ? op.fin + cola : op.fin }]);
  },
  zona: (p, estilo) => p.zona ?? estilo.graficos.gancho.zona,
  cubre: (p, opcion) => (p.opciones[opcion]?.lineas ?? []).map((l) => l.i),
  eventosSonido(p, opcion, estilo) {
    const op = p.opciones[opcion];
    if (!op) return [];
    // A wipe is visible from its start; a flash starts rising half its length before its peak at `fin`.
    const d = estilo.graficos.salida.duracionS;
    return [{ t: op.salida === "barrido" ? op.fin - d : op.fin - d / 2, tipo: "salida-gancho" }];
  },
};

const cifraOps: PiezaOps<CifraPieza> = {
  nombre: "cifra",
  validar: (p, ctx) => validateCifra(p, ctx.words, ctx.duracionS, ctx.estilo),
  ventanas: (p) => [[{ inicio: p.inicio, fin: p.fin }]],
  zona: (_p, estilo) => estilo.graficos.cifra.zona,
  cubre: (p) => [...p.palabras, ...p.unidad.palabras],
  eventosSonido: (p) => [{ t: p.inicio, tipo: "entrada-cifra" }],
};

const palabraDetrasOps: PiezaOps<PalabraDetrasPieza> = {
  nombre: "palabra de detrás",
  validar: (p, ctx) =>
    validatePalabraDetras(p, {
      words: ctx.words,
      duracionS: ctx.duracionS,
      estilo: ctx.estilo,
      mate: ctx.mate ?? { disponible: false, cabezas: [] },
      zoomMax: ctx.estilo.graficos.zoomMaxPct / 100,
    }),
  ventanas: (p) => [[{ inicio: p.inicio, fin: p.fin }]],
  zona: (_p, estilo) => estilo.graficos.palabraDetras.zona,
  cubre: (p) => [...p.palabras],
  // It sounds like nothing today.
  eventosSonido: () => [],
};

const palabrasClaveOps: PiezaOps<PalabrasClavePieza> = {
  nombre: "palabra clave",
  validar: (p, ctx) => validatePalabrasClave(p, ctx.words, ctx.duracionS, ctx.estilo),
  ventanas: (p) => [[{ inicio: p.inicio, fin: p.fin }]],
  zona: (_p, estilo) => estilo.graficos.gancho.zona,
  cubre: (p) => palabrasDeClave(p.lineas),
  eventosSonido: () => [],
};

const cierreOps: PiezaOps<CierrePieza> = {
  nombre: "cierre",
  validar: (p, ctx) => validateCierre(p, ctx.duracionS, ctx.estilo),
  ventanas: (p) => [[{ inicio: p.inicio, fin: p.fin }]],
  zona: (_p, estilo) => estilo.graficos.cifra.zona,
  // The card says what the brand says, not what was spoken: no caption is hidden for it.
  cubre: () => [],
  eventosSonido: () => [],
};

/** The extension point: adding a `tipo` to `PiezaSchema` without its entry here does not compile. */
export const PIEZAS: { [K in Pieza["tipo"]]: PiezaOps<Extract<Pieza, { tipo: K }>> } = {
  "gancho-apilado": ganchoOps,
  "cifra-gigante": cifraOps,
  "palabra-detras": palabraDetrasOps,
  "palabras-clave": palabrasClaveOps,
  cierre: cierreOps,
};

export const PIEZAS_PENDIENTES = ["titulo-calma", "salida", "recurso-superpuesto"];

/** `detras`: drawn between the background and the person (stage A); `delante`: on top of everything. */
export function splitByLayer<T extends { capa: "delante" | "detras" }>(piezas: T[]): { detras: T[]; delante: T[] } {
  return { detras: piezas.filter((p) => p.capa === "detras"), delante: piezas.filter((p) => p.capa === "delante") };
}

/** Type-safe lookup of the ops of a piece of any kind. */
export function opsOf(p: Pieza): PiezaOps<Pieza> {
  return PIEZAS[p.tipo] as unknown as PiezaOps<Pieza>;
}
