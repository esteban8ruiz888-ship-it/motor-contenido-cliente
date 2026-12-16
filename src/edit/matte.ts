import { join } from "node:path";
import { z } from "zod";
import { huellaRecorte, type EstiloVideo, type RecorteEstilo } from "./style.ts";

// Pure ffmpeg recipes for pass 2: frames out, masks back into a grayscale `mate.mp4`, and the magenta preview.

const QUIET = ["-nostdin", "-hide_banner", "-loglevel", "error", "-y"];

/** The width the backend sees: enough for a portrait matte, small enough to be quick. */
export const ANCHO_SEGMENTACION = 540;

const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);

export function buildExtractFramesArgs(a: { video: string; framesDir: string; fps: number; ancho: number; alto: number }): string[] {
  const w = ANCHO_SEGMENTACION;
  const h = even((ANCHO_SEGMENTACION * a.alto) / a.ancho);
  // passthrough: exactly one picture per frame of the video, so the masks line up with it.
  return [...QUIET, "-i", a.video, "-vf", `scale=${w}:${h}`, "-fps_mode", "passthrough", "-q:v", "2", join(a.framesDir, "f-%06d.jpg")];
}

function triangle(n: number): string {
  const half = (n + 1) / 2;
  return Array.from({ length: n }, (_, i) => String(i < half ? i + 1 : n - i)).join(" ");
}

/** Scale the masks to the video, smooth them over a few frames, shrink a little (kills the halo) and feather the edge. */
export function buildMateFilter(r: RecorteEstilo, a: { ancho: number; alto: number }): string {
  const parts = [`scale=${a.ancho}:${a.alto}:flags=lanczos`, "format=gray"];
  if (r.suavizadoCuadros > 1) {
    // tmix averages a frame with the ones BEFORE it, so alone it would trail the person by h frames. Repeat the last
    // mask h times and drop the first h outputs: frame n is then the average of n-h … n+h, and the count is unchanged.
    const h = (r.suavizadoCuadros - 1) / 2;
    parts.push(`tpad=stop_mode=clone:stop=${h}`, `tmix=frames=${r.suavizadoCuadros}:weights='${triangle(r.suavizadoCuadros)}'`, `trim=start_frame=${h}`, "setpts=PTS-STARTPTS");
  }
  for (let i = 0; i < Math.round(r.erosionPx); i++) parts.push("erosion");
  if (r.bordeSuavePx > 0) parts.push(`gblur=sigma=${r.bordeSuavePx}`);
  parts.push("format=gray");
  return parts.join(",");
}

/** Encodes the masks into the matte. The frame count always ends at `frames`; missing masks repeat the last one. */
export function buildEncodeMateArgs(a: { masksDir: string; out: string; fps: number; filter: string; frames: number; masks: number }): string[] {
  const pad = a.masks < a.frames ? `tpad=stop_mode=clone:stop=${a.frames - a.masks},` : "";
  return [
    ...QUIET,
    "-framerate",
    String(a.fps),
    "-i",
    join(a.masksDir, "m-%06d.png"),
    "-vf",
    pad + a.filter,
    "-frames:v",
    String(a.frames),
    "-c:v",
    "libx264",
    "-crf",
    "14",
    "-pix_fmt",
    "yuv420p",
    "-preset",
    "veryfast",
    "-movflags",
    "+faststart",
    "-f",
    "mp4",
    a.out,
  ];
}

/** The person over a flat colour, so hair and edges can be judged by eye. */
export function buildPreviewArgs(a: { video: string; mate: string; out: string; color: string }): string[] {
  const c = a.color.replace(/^#/, "0x");
  const graph = `[0:v]split[a][b];[b]drawbox=x=0:y=0:w=iw:h=ih:color=${c}:t=fill[bg];[1:v]format=gray[m];[a][m]alphamerge[p];[bg][p]overlay=shortest=1,format=yuv420p[v]`;
  return [...QUIET, "-i", a.video, "-i", a.mate, "-filter_complex", graph, "-map", "[v]", "-map", "0:a?", "-c:v", "libx264", "-crf", "20", "-preset", "veryfast", "-c:a", "copy", "-f", "mp4", a.out];
}

const frac = z.number().min(0).max(1);
export const CabezaSchema = z
  .object({ t: z.number().min(0), x0: frac, x1: frac, y0: frac, y1: frac })
  .refine((b) => b.x0 <= b.x1 && b.y0 <= b.y1, { message: "la caja de la cabeza está al revés" });
export type Cabeza = z.infer<typeof CabezaSchema>;

export const MateFileSchema = z.object({
  version: z.literal(1),
  motor: z.enum(["vision", "onnx", "mediapipe"]),
  calidad: z.enum(["rapida", "equilibrada", "precisa"]),
  cuadros: z.number().int().min(0),
  fps: z.number().positive(),
  ancho: z.number().int().positive(),
  alto: z.number().int().positive(),
  huellaCortado: z.string().min(1),
  huellaRecorte: z.string().min(1),
  cabezas: z.array(CabezaSchema),
});
export type MateFile = z.infer<typeof MateFileSchema>;

/** How far down from the top of the person the head box reaches, as a fraction of the frame height. */
export const ALTO_CABEZA = 0.22;

/**
 * One head box per sampled second, from rows of the mask (value ≥ 128 is the person). The box starts at the top row of
 * the person and reaches `ALTO_CABEZA` of the frame below it; a second with no person gives no box.
 */
export function headBoxes(masks: { t: number; filas: Uint8Array[] }[]): Cabeza[] {
  const out: Cabeza[] = [];
  for (const m of masks) {
    const H = m.filas.length;
    const W = m.filas[0]?.length ?? 0;
    if (H === 0 || W === 0) continue;
    const top = m.filas.findIndex((row) => row.some((v) => v >= 128));
    if (top < 0) continue;
    const last = Math.min(H - 1, top + Math.round(ALTO_CABEZA * H));
    let x0 = W;
    let x1 = -1;
    let bottom = top;
    for (let y = top; y <= last; y++) {
      const row = m.filas[y]!;
      for (let x = 0; x < W; x++) {
        if (row[x]! >= 128) {
          if (x < x0) x0 = x;
          if (x > x1) x1 = x;
          bottom = y;
        }
      }
    }
    out.push({ t: m.t, x0: x0 / W, x1: (x1 + 1) / W, y0: top / H, y1: (bottom + 1) / H });
  }
  return out;
}

export function validateMate(
  m: MateFile,
  v: { cuadros: number; fps: number; ancho: number; alto: number; huellaCortado: string },
  estilo: EstiloVideo,
): { ok: boolean; errores: string[] } {
  const errores: string[] = [];
  if (m.cuadros !== v.cuadros) errores.push(`el recorte tiene ${m.cuadros} cuadros y el video ${v.cuadros}`);
  if (Math.abs(m.fps - v.fps) > 1e-6) errores.push(`el recorte va a ${m.fps} cuadros por segundo y el video a ${v.fps}`);
  if (m.ancho !== v.ancho || m.alto !== v.alto) errores.push(`el recorte mide ${m.ancho}x${m.alto} y el video ${v.ancho}x${v.alto}`);
  if (m.huellaCortado !== v.huellaCortado) errores.push("el video cortado cambió después de hacer el recorte");
  if (m.huellaRecorte !== huellaRecorte(estilo)) errores.push("el estilo del recorte cambió después de hacerlo");
  return { ok: errores.length === 0, errores };
}

/** ffprobe: size, frame rate and the exact frame count (counted packets) of a video. */
export function buildVideoFactsArgs(path: string): string[] {
  return ["-v", "error", "-select_streams", "v:0", "-count_packets", "-show_entries", "stream=width,height,avg_frame_rate,nb_read_packets", "-of", "json", path];
}

export interface VideoFacts {
  cuadros: number;
  fps: number;
  ancho: number;
  alto: number;
}

export function parseVideoFacts(stdout: string): VideoFacts {
  let s: Record<string, unknown> | undefined;
  try {
    s = (JSON.parse(stdout) as { streams?: Record<string, unknown>[] }).streams?.[0];
  } catch {
    s = undefined;
  }
  const [n, d] = String(s?.avg_frame_rate ?? "").split("/").map(Number);
  const facts = { cuadros: Number(s?.nb_read_packets), fps: d ? (n ?? 0) / d : NaN, ancho: Number(s?.width), alto: Number(s?.height) };
  if (!Object.values(facts).every((v) => Number.isFinite(v) && v > 0)) throw new Error("No pude leer el tamaño o los cuadros del video.");
  return facts;
}

/** Size of the samples the head boxes are read from (a tenth of 1080x1920 is plenty for a box). */
export const MUESTRA = { ancho: 108, alto: 192 };

/** One small gray picture of the matte per second, raw bytes, to find the head without decoding images in Node. */
export function buildSampleRowsArgs(a: { mate: string; out: string }): string[] {
  return [...QUIET, "-i", a.mate, "-vf", `fps=1,scale=${MUESTRA.ancho}:${MUESTRA.alto},format=gray`, "-f", "rawvideo", a.out];
}

/** Splits the raw samples into rows: one entry per second. */
export function rowsFromRaw(buf: Uint8Array, ancho: number, alto: number): { t: number; filas: Uint8Array[] }[] {
  const size = ancho * alto;
  const out: { t: number; filas: Uint8Array[] }[] = [];
  for (let k = 0; (k + 1) * size <= buf.length; k++) {
    const filas = Array.from({ length: alto }, (_, y) => buf.subarray(k * size + y * ancho, k * size + (y + 1) * ancho));
    out.push({ t: k, filas });
  }
  return out;
}
