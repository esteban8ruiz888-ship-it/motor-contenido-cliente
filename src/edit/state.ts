import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { EditStateSchema } from "./schemas.ts";
import type { EditState, Pass } from "./schemas.ts";

export class InvalidTransitionError extends Error {
  pasada: number;
  constructor(pasada: number, message: string) {
    super(message);
    this.name = "InvalidTransitionError";
    this.pasada = pasada;
  }
}

const NAMES: Pass["nombre"][] = ["cortar", "recortar", "subtitulos", "graficos", "sonido"];

function blank(numero: number): Pass {
  return { numero, nombre: NAMES[numero - 1] as Pass["nombre"], estado: "pendiente", actualizado: null, huellaPlan: null, archivos: [], avisos: [] };
}

export function newState(input: { scriptId: string; toma: EditState["toma"]; now: Date }): EditState {
  const iso = input.now.toISOString();
  return {
    version: 1,
    scriptId: input.scriptId,
    toma: input.toma,
    creado: iso,
    actualizado: iso,
    pasadas: NAMES.map((_, k) => blank(k + 1)),
  };
}

function pass(s: EditState, n: number): Pass {
  const p = s.pasadas[n - 1];
  if (!p) throw new InvalidTransitionError(n, `La pasada ${n} no existe.`);
  return p;
}

function replace(s: EditState, n: number, next: Pass, now: Date): EditState {
  return { ...s, actualizado: now.toISOString(), pasadas: s.pasadas.map((p) => (p.numero === n ? next : p)) };
}

function resetAfter(s: EditState, n: number): EditState {
  return { ...s, pasadas: s.pasadas.map((p) => (p.numero > n ? blank(p.numero) : p)) };
}

export function markGenerated(
  s: EditState,
  n: number,
  a: { now: Date; archivos: string[]; huellaPlan: string | null; avisos?: string[] },
): EditState {
  const p = pass(s, n);
  if (n > 1 && pass(s, n - 1).estado !== "aprobada" && pass(s, n - 1).estado !== "omitida") {
    throw new InvalidTransitionError(n, `Primero aprueba la pasada ${n - 1} («${pass(s, n - 1).nombre}») antes de generar la ${n}.`);
  }
  const next: Pass = { ...p, estado: "generada", actualizado: a.now.toISOString(), huellaPlan: a.huellaPlan, archivos: [...a.archivos], avisos: [...(a.avisos ?? [])] };
  return resetAfter(replace(s, n, next, a.now), n);
}

/** Marks a pass that does not exist yet as skipped, so the passes after it can run. The first pass cannot be skipped. */
export function skip(s: EditState, n: number, a: { now: Date; aviso: string }): EditState {
  const p = pass(s, n);
  if (n === 1) throw new InvalidTransitionError(n, "La pasada 1 («cortar») no se puede omitir.");
  const before = pass(s, n - 1).estado;
  if (before !== "aprobada" && before !== "omitida") {
    throw new InvalidTransitionError(n, `Primero aprueba la pasada ${n - 1} («${pass(s, n - 1).nombre}») antes de omitir la ${n}.`);
  }
  if (p.estado !== "pendiente" && p.estado !== "omitida") {
    throw new InvalidTransitionError(n, `La pasada ${n} ya está «${p.estado}», así que no se puede omitir.`);
  }
  return replace(s, n, { ...p, estado: "omitida", actualizado: a.now.toISOString(), avisos: [a.aviso] }, a.now);
}

/** The passes this version of the tool can run. */
export const IMPLEMENTED_PASSES: readonly number[] = [1, 2, 3, 4, 5];

/** The first runnable pass that is not approved (nor skipped) yet, or null when all are. */
export function nextPass(s: EditState): number | null {
  return IMPLEMENTED_PASSES.find((n) => pass(s, n).estado !== "aprobada" && pass(s, n).estado !== "omitida") ?? null;
}

/** The first runnable pass waiting for the person's approval, or null. */
export function passToApprove(s: EditState): number | null {
  return IMPLEMENTED_PASSES.find((n) => pass(s, n).estado === "validada") ?? null;
}

/** Pass 4 has a step before the video: the person approves the graphics plan. 4 when that plan waits, else null. */
export function planToApprove(s: EditState): number | null {
  return pass(s, 4).estado === "generada" && pass(s, 3).estado === "aprobada" ? 4 : null;
}

export function markValidated(
  s: EditState,
  n: number,
  a: { now: Date; archivos: string[]; huellaPlan: string; avisos: string[] },
): EditState {
  const p = pass(s, n);
  if (p.estado !== "generada" && p.estado !== "validada") {
    throw new InvalidTransitionError(n, `La pasada ${n} todavía no se generó, así que no se puede validar.`);
  }
  return replace(s, n, { ...p, estado: "validada", actualizado: a.now.toISOString(), huellaPlan: a.huellaPlan, archivos: [...a.archivos], avisos: [...a.avisos] }, a.now);
}

export function approve(s: EditState, n: number, a: { now: Date; huellaPlan: string; archivos?: string[] }): EditState {
  const p = pass(s, n);
  if (p.estado !== "validada") {
    throw new InvalidTransitionError(n, `La pasada ${n} tiene que estar validada antes de aprobarla (ahora está «${p.estado}»).`);
  }
  if (p.huellaPlan !== a.huellaPlan) {
    throw new InvalidTransitionError(n, `El plan cambió después de validarlo. Vuelve a correr la pasada ${n} para revisarlo.`);
  }
  return replace(s, n, { ...p, estado: "aprobada", actualizado: a.now.toISOString(), archivos: a.archivos ?? p.archivos }, a.now);
}

export function redo(s: EditState, n: number, now: Date): EditState {
  pass(s, n);
  return { ...s, actualizado: now.toISOString(), pasadas: s.pasadas.map((p) => (p.numero >= n ? blank(p.numero) : p)) };
}

export async function readState(dir: string): Promise<EditState | null> {
  let raw: string;
  try {
    raw = await readFile(join(dir, "estado.json"), "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw err;
  }
  try {
    return EditStateSchema.parse(JSON.parse(raw));
  } catch (err) {
    throw new Error(`estado.json está dañado: ${err instanceof Error ? err.message.slice(0, 200) : String(err)}. Bórralo para empezar de nuevo.`);
  }
}

export async function writeState(dir: string, s: EditState): Promise<void> {
  await mkdir(dir, { recursive: true });
  const tmp = join(dir, "estado.json.tmp");
  await writeFile(tmp, `${JSON.stringify(s, null, 2)}\n`);
  await rename(tmp, join(dir, "estado.json"));
}
