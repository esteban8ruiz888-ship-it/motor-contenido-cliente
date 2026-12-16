import { extname } from "node:path";
import { VIDEO_EXTENSIONS } from "../export/takes.ts";
import { ProcessError } from "./proc.ts";
import type { RunProcess } from "./proc.ts";

export interface TakeInfo {
  duracionS: number;
  /** Display dimensions, after applying any rotation metadata. */
  ancho: number;
  alto: number;
  fps: number | null;
  /** The frame rate exactly as ffprobe wrote it ("30000/1001"), so it is never rounded. */
  fpsTexto: string | null;
  /** Length of the VIDEO stream (the audio may be a few ms longer or shorter than the picture). */
  duracionVideoS: number;
  /** Where the audio starts relative to the video, in seconds (positive: it starts later). */
  audioInicioS: number;
  /** Display rotation in degrees counter-clockwise, as in a Display Matrix (the legacy `rotate` tag is converted). */
  rotacion: number;
  tieneAudio: boolean;
  avisos: string[];
}

export class UnsupportedTakeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UnsupportedTakeError";
  }
}

export function assertSupportedTake(path: string): void {
  const ext = extname(path).toLowerCase();
  if (!VIDEO_EXTENSIONS.has(ext)) {
    throw new UnsupportedTakeError(`Este formato (${ext || "sin extensión"}) todavía no lo puedo editar. Pásalo a MP4 o MOV y vuelve a intentar.`);
  }
}

export function buildProbeArgs(path: string): string[] {
  return ["-v", "error", "-print_format", "json", "-show_format", "-show_streams", path];
}

type Json = Record<string, unknown>;
const obj = (v: unknown): Json => (v && typeof v === "object" ? (v as Json) : {});

function fraction(v: unknown): number | null {
  if (typeof v !== "string") return null;
  const [n, d] = v.split("/").map(Number);
  if (n === undefined || d === undefined || !Number.isFinite(n) || !Number.isFinite(d) || d === 0 || n === 0) return null;
  return n / d;
}

function fractionText(v: unknown): string | null {
  return fraction(v) === null ? null : (v as string);
}

const num = (v: unknown): number | null => {
  const n = typeof v === "string" || typeof v === "number" ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
};

function rotationOf(video: Json): number {
  const side = Array.isArray(video.side_data_list) ? video.side_data_list : [];
  for (const e of side) {
    const r = Number(obj(e).rotation);
    if (Number.isFinite(r) && obj(e).rotation !== undefined) return r;
  }
  // The legacy tag counts clockwise; a Display Matrix counts counter-clockwise.
  const tag = Number(obj(video.tags).rotate);
  return Number.isFinite(tag) && tag !== 0 ? -tag : 0;
}

export function parseProbe(json: unknown): TakeInfo {
  const root = obj(json);
  const streams = Array.isArray(root.streams) ? root.streams.map(obj) : [];
  const video = streams.find((s) => s.codec_type === "video");
  if (!video) throw new UnsupportedTakeError("No encontré video en este archivo. Revisa que sea la grabación correcta.");
  const duracionS = Number(obj(root.format).duration ?? video.duration);
  if (!Number.isFinite(duracionS) || duracionS <= 0) {
    throw new UnsupportedTakeError("No pude saber la duración del video. Puede estar dañado o vacío.");
  }
  let ancho = Number(video.width);
  let alto = Number(video.height);
  if (Math.abs(rotationOf(video)) % 180 === 90) [ancho, alto] = [alto, ancho];
  const duracionVideo = num(video.duration);
  const audio = streams.find((s) => s.codec_type === "audio");
  const audioInicioS = audio ? (num(audio.start_time) ?? 0) - (num(video.start_time) ?? 0) : 0;
  const avisos: string[] = [];
  if (ancho > alto) avisos.push("La toma no es vertical (9:16). El corte se hace igual, pero el resultado final puede verse con bordes.");
  const fpsTexto = fractionText(video.avg_frame_rate) ?? fractionText(video.r_frame_rate);
  return {
    duracionS,
    ancho,
    alto,
    fps: fraction(video.avg_frame_rate),
    fpsTexto,
    duracionVideoS: duracionVideo !== null && duracionVideo > 0 ? duracionVideo : duracionS,
    audioInicioS,
    rotacion: rotationOf(video),
    tieneAudio: audio !== undefined,
    avisos,
  };
}

export async function probeTake(a: { run: RunProcess; ffprobeBin: string; path: string }): Promise<TakeInfo> {
  assertSupportedTake(a.path);
  let stdout: string;
  try {
    ({ stdout } = await a.run(a.ffprobeBin, buildProbeArgs(a.path)));
  } catch (err) {
    if (err instanceof ProcessError && err.notFound) {
      throw new Error(`No encontré ffprobe («${a.ffprobeBin}»). Viene junto con ffmpeg: instálalo (Mac: brew install ffmpeg; Windows: winget install Gyan.FFmpeg) o indica su ruta en FFPROBE_BIN. Guía: docs/transcripcion.md`);
    }
    throw err;
  }
  try {
    return parseProbe(JSON.parse(stdout));
  } catch (err) {
    if (err instanceof UnsupportedTakeError) throw err;
    throw new Error("No pude leer los datos del video (ffprobe devolvió algo inesperado).");
  }
}
