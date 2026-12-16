import type { Interval } from "./interval.ts";
import { CUT_DEFAULTS } from "./params.ts";
import type { CutParams } from "./params.ts";
import { ProcessError } from "./proc.ts";
import type { RunProcess } from "./proc.ts";

export const MAX_SEGMENTS = 150;
const DEFAULT_TIMEOUT_MS = 20 * 60_000;

const sec = (n: number) => n.toFixed(3);

/** One trim per kept segment (video and audio), a short audio fade on both edges, then concat. */
export function buildCutFilter(keep: Interval[], params: CutParams = CUT_DEFAULTS, opts: { soloVideo?: boolean; /** Seconds the last frame is held after the cuts (the closing card's time). */ colaS?: number } = {}): string {
  const parts: string[] = [];
  keep.forEach((s, i) => {
    const dur = s.fin - s.inicio;
    const fade = Math.min(params.fadeMs / 1000, dur / 2);
    parts.push(`[0:v]trim=start=${sec(s.inicio)}:end=${sec(s.fin)},setpts=PTS-STARTPTS[v${i}]`);
    if (opts.soloVideo) return;
    parts.push(
      `[0:a]atrim=start=${sec(s.inicio)}:end=${sec(s.fin)},asetpts=PTS-STARTPTS,` +
        `afade=t=in:st=0:d=${sec(fade)},afade=t=out:st=${sec(dur - fade)}:d=${sec(fade)}[a${i}]`,
    );
  });
  const cola = opts.colaS !== undefined && opts.colaS > 0 ? opts.colaS : 0;
  const v = cola > 0 ? "[vc]" : "[v]";
  if (opts.soloVideo) {
    parts.push(`${keep.map((_, i) => `[v${i}]`).join("")}concat=n=${keep.length}:v=1:a=0${v}`);
  } else {
    const inputs = keep.map((_, i) => `[v${i}][a${i}]`).join("");
    parts.push(`${inputs}concat=n=${keep.length}:v=1:a=1${v}${cola > 0 ? "[ac]" : "[a]"}`);
    if (cola > 0) parts.push(`[ac]apad=pad_dur=${sec(cola)}[a]`);
  }
  if (cola > 0) parts.push(`[vc]tpad=stop_mode=clone:stop_duration=${sec(cola)}[v]`);
  return parts.join(";");
}

/**
 * `fps`: the take's average frame rate. When known, the cut video is written at that CONSTANT rate: a phone take can
 * have a variable one, and pass 2 lays one mask per frame at a fixed rate, so frame n must be at n/fps. For a take that
 * is already constant nothing changes; for a variable one ffmpeg repeats or drops a frame where needed (audio untouched).
 */
export function buildCutArgs(a: { input: string; output: string; keep: Interval[]; params?: CutParams; fps?: number | null; /** A WAV already cut (and silenced) on the cut timeline: the MP4's audio comes from it instead of from the take. */ audio?: string | undefined; colaS?: number | undefined }): string[] {
  if (a.keep.length === 0) throw new Error("No queda nada de video después de los cortes.");
  if (a.keep.length > MAX_SEGMENTS) throw new Error(`Hay demasiados cortes (más de ${MAX_SEGMENTS}) en una sola toma.`);
  if (!a.output.toLowerCase().endsWith(".mp4")) throw new Error("El video cortado tiene que guardarse como .mp4.");
  return [
    "-nostdin", "-hide_banner", "-loglevel", "error", "-y",
    "-i", a.input,
    ...(a.audio ? ["-i", a.audio] : []),
    "-filter_complex", buildCutFilter(a.keep, a.params, { soloVideo: Boolean(a.audio), ...(a.colaS ? { colaS: a.colaS } : {}) }),
    "-map", "[v]", "-map", a.audio ? "1:a" : "[a]",
    ...(a.fps && a.fps > 0 ? ["-fps_mode", "cfr", "-r", String(a.fps)] : []),
    "-c:v", "libx264", "-preset", "medium", "-crf", "18", "-pix_fmt", "yuv420p",
    "-c:a", "aac", "-b:a", "192k",
    "-movflags", "+faststart",
    a.output,
  ];
}

export async function renderCut(a: {
  run: RunProcess;
  ffmpegBin: string;
  input: string;
  output: string;
  keep: Interval[];
  params?: CutParams;
  fps?: number | null;
  audio?: string | undefined;
  /** Seconds the last frame is held after the cuts (the closing card's time). The `audio` WAV must already be that much longer. */
  colaS?: number | undefined;
  timeoutMs?: number;
}): Promise<void> {
  const args = buildCutArgs(a);
  try {
    await a.run(a.ffmpegBin, args, { timeoutMs: a.timeoutMs ?? DEFAULT_TIMEOUT_MS });
  } catch (err) {
    if (err instanceof ProcessError && err.notFound) {
      throw new Error("No encontré ffmpeg. Instálalo o indica su ruta en FFMPEG_BIN. Guía: docs/transcripcion.md");
    }
    throw err;
  }
}
