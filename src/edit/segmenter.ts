import { join } from "node:path";
import type { RecorteEstilo } from "./style.ts";

/** The person-cutout backends. Only permissively licensed ones; nothing else is ever chosen. */
export type SegmenterId = "vision" | "onnx" | "mediapipe";

export interface SegmenterAvailability {
  id: SegmenterId;
  listo: boolean;
  /** Plain-Spanish reasons it is not ready (for example «falta el modelo de recorte»). */
  falta: string[];
  /**
   * Whether `pnpm run recorte:preparar` can make it ready. `false` when it cannot (not for this system, a model not
   * confirmed yet, or something only the person installs): the message then never sends them to that command.
   * Missing means `true`.
   */
  preparable?: boolean;
}

export interface SegmenterRunInput {
  framesDir: string;
  masksDir: string;
  calidad: RecorteEstilo["calidad"];
  total: number;
}

/**
 * A backend turns a folder of frames (`f-000001.jpg`…) into a folder of masks (`m-000001.png`…): 8-bit gray, white is
 * the person, one per frame, any resolution as long as it is constant. Everything around it is our own ffmpeg code.
 */
export interface Segmenter {
  id: SegmenterId;
  nombre: string;
  availability(): Promise<SegmenterAvailability>;
  run(i: SegmenterRunInput): Promise<void>;
}

export const COMANDO_PREPARAR = "pnpm run recorte:preparar";

export type SegmenterChoice = { elegido: SegmenterId } | { elegido: null; mensaje: string; comando?: string };

const ORDEN_MAC: SegmenterId[] = ["vision", "onnx", "mediapipe"];
const ORDEN_OTROS: SegmenterId[] = ["onnx", "mediapipe"];

function mensajeFalta(faltas: string[]): string {
  const lista = faltas.length > 0 ? faltas.join("; ") : "falta el programa de recorte";
  return `Para poner texto detrás de la cabeza necesito un programa que recorte a la persona. Aún no está listo: ${lista}. Apruébalo corriendo: ${COMANDO_PREPARAR}. Mientras tanto, el video sigue sin texto detrás.`;
}

function mensajeNoDisponible(platform: NodeJS.Platform, faltas: string[]): string {
  if (platform === "win32") return "En Windows todavía no está disponible el recorte de la persona, así que el video sigue sin texto detrás de la cabeza.";
  if (platform !== "darwin" || faltas.length === 0) return "En este computador todavía no está disponible el recorte de la persona, así que el video sigue sin texto detrás de la cabeza.";
  return `Para poner texto detrás de la cabeza ${faltas.join("; ")}. Mientras tanto, el video sigue sin texto detrás.`;
}

/** Pure: which backend to use on this platform, in order, given what is installed and what the style asks for. */
export function chooseSegmenter(a: { platform: NodeJS.Platform; motor: RecorteEstilo["motor"]; available: SegmenterAvailability[] }): SegmenterChoice {
  const orden = a.platform === "darwin" ? ORDEN_MAC : ORDEN_OTROS;
  if (a.motor === "vision" && a.platform !== "darwin") {
    return { elegido: null, mensaje: `El recorte con Vision solo existe en Mac. ${mensajeNoDisponible(a.platform, [])}` };
  }
  const candidatos = a.motor === "auto" ? orden : orden.filter((id) => id === a.motor);
  for (const id of candidatos) {
    if (a.available.find((x) => x.id === id)?.listo) return { elegido: id };
  }
  const known = candidatos.flatMap((id) => a.available.filter((x) => x.id === id));
  const dedupe = (xs: string[]) => [...new Set(xs)];
  // Only offer the command when it can really fix something; otherwise say plainly that it is not available here.
  const preparables = known.filter((x) => x.preparable !== false);
  if (preparables.length === 0) {
    // In a Mac, what is missing and not preparable is something only the person installs (Apple's tools): say it.
    const propias = a.platform === "darwin" ? dedupe(known.filter((x) => x.id === "vision").flatMap((x) => x.falta)) : [];
    return { elegido: null, mensaje: mensajeNoDisponible(a.platform, propias) };
  }
  return { elegido: null, mensaje: mensajeFalta(dedupe(preparables.flatMap((x) => x.falta))), comando: COMANDO_PREPARAR };
}

export class SegmenterUnavailableError extends Error {
  mensaje: string;
  comando: string;
  constructor(mensaje: string, comando: string = COMANDO_PREPARAR) {
    super(mensaje);
    this.name = "SegmenterUnavailableError";
    this.mensaje = mensaje;
    this.comando = comando;
  }
}

/** Where the cutout programs and models live: outside the repo, private to this person. */
export function recorteCacheDir(platform: NodeJS.Platform, env: NodeJS.ProcessEnv, home: string): string {
  if (platform === "win32") return join(env.LOCALAPPDATA || home, "motor-contenido");
  return join(home, ".cache", "motor-contenido");
}
