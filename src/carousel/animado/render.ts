import { copyFile, mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { renderComposition, type HyperframesTool } from "../../edit/hyperframes.ts";
import type { RunProcess } from "../../edit/proc.ts";
import { prepareRenderProject } from "../../edit/render-project.ts";
import { CARRUSEL_LIENZO, resolveFontFile } from "../../edit/style.ts";
import { pngProblem } from "../chrome.ts";
import type { LaminaPlan } from "./plan.ts";

export interface ProbeResult {
  width: number;
  height: number;
  fps: number;
  frames: number;
  duracionS: number;
  codec: string;
  pixFmt: string;
  audio: boolean;
  /** Length of the audio stream, when there is one and ffprobe says it. */
  audioDuracionS: number | null;
}

/** Where a fixed slide's own PNG goes inside the render folder, and how the HTML names it. */
export const pngRelDe = (indice: number): string => `assets/slide-${String(indice + 1).padStart(2, "0")}.png`;

export function buildProbeArgs(video: string): string[] {
  return [
    "-v",
    "error",
    "-select_streams",
    "v:0",
    "-count_frames",
    "-show_entries",
    "stream=codec_name,pix_fmt,width,height,r_frame_rate,nb_read_frames,duration:format=duration",
    "-of",
    "json",
    video,
  ];
}

export function buildAudioProbeArgs(video: string): string[] {
  return ["-v", "error", "-select_streams", "a", "-show_entries", "stream=codec_type,duration", "-of", "json", video];
}

const rate = (r: string | undefined): number => {
  const [n, d] = (r ?? "0/1").split("/").map(Number);
  return d ? n! / d : n!;
};

/** The video stream as measured (`-count_frames`), and whether the file has any audio stream. */
export function parseProbe(stdout: string, audioStdout = ""): ProbeResult {
  const j = JSON.parse(stdout) as { streams?: Record<string, string | number>[]; format?: { duration?: string } };
  const s = j.streams?.[0] ?? {};
  const pistas = audioStdout.trim() === "" ? [] : ((JSON.parse(audioStdout) as { streams?: { duration?: string | number }[] }).streams ?? []);
  const audio = pistas.length > 0;
  const audioDuracionS = audio && pistas[0]!.duration !== undefined && Number.isFinite(Number(pistas[0]!.duration)) ? Number(pistas[0]!.duration) : null;
  return {
    width: Number(s.width ?? 0),
    height: Number(s.height ?? 0),
    fps: Math.round(rate(String(s.r_frame_rate)) * 1000) / 1000,
    frames: Number(s.nb_read_frames ?? 0),
    duracionS: Number(s.duration ?? j.format?.duration ?? 0),
    codec: String(s.codec_name ?? ""),
    pixFmt: String(s.pix_fmt ?? ""),
    audio,
    audioDuracionS,
  };
}

const dosDec = (n: number) => String(Math.round(n * 100) / 100).replace(".", ",");

/** What is wrong with a rendered slide, in plain words. Empty = it is what Instagram expects. */
export function problemasDeMp4(m: ProbeResult, esperado: { frames: number; fps: number; conAudio: boolean }): string[] {
  const out: string[] = [];
  if (m.width !== CARRUSEL_LIENZO.ancho || m.height !== CARRUSEL_LIENZO.alto) out.push(`mide ${m.width}x${m.height} en vez de ${CARRUSEL_LIENZO.ancho}x${CARRUSEL_LIENZO.alto}`);
  if (m.fps !== esperado.fps) out.push(`va a ${m.fps} cuadros por segundo en vez de ${esperado.fps}`);
  if (m.frames !== esperado.frames) out.push(`tiene ${m.frames} cuadros en vez de ${esperado.frames}`);
  if (m.codec !== "h264") out.push(`está en ${m.codec || "un formato desconocido"} en vez de h264`);
  if (m.pixFmt !== "yuv420p") out.push(`usa ${m.pixFmt || "un color desconocido"} en vez de yuv420p`);
  if (m.audio && !esperado.conAudio) out.push("trae sonido y no se pidió");
  if (!m.audio && esperado.conAudio) out.push("no trae el sonido que se pidió");
  if (m.audio && esperado.conAudio) {
    // The loop restarts when the picture ends: the sound may not run longer or stop sooner, by more than one frame.
    if (m.audioDuracionS === null) out.push("no pude medir cuánto dura el sonido");
    else if (Math.abs(m.audioDuracionS - m.duracionS) > 1 / esperado.fps + 0.0005) out.push(`el sonido dura ${dosDec(m.audioDuracionS)} s y el video ${dosDec(m.duracionS)} s`);
  }
  return out;
}

export function buildFrameArgs(video: string, tS: number, png: string): string[] {
  return ["-nostdin", "-v", "error", "-y", "-ss", tS.toFixed(3), "-i", video, "-frames:v", "1", png];
}

export async function probeMp4(a: { run: RunProcess; ffprobeBin: string; video: string }): Promise<ProbeResult> {
  const v = await a.run(a.ffprobeBin, buildProbeArgs(a.video), { timeoutMs: 120_000 });
  const au = await a.run(a.ffprobeBin, buildAudioProbeArgs(a.video), { timeoutMs: 60_000 });
  return parseProbe(v.stdout, au.stdout);
}

const sinMp4 = (p: string) => p.replace(/\.mp4$/i, "");

/**
 * Renders one slide with HyperFrames to a temp name, checks the file and its held frame, then renames both. On any
 * failure only this attempt's temp files go: a good MP4 from an earlier run stays where it was. The error says which slide.
 */
export async function renderLamina(a: {
  run: RunProcess;
  tool: HyperframesTool;
  ffmpegBin: string;
  ffprobeBin: string;
  dir: string;
  plan: LaminaPlan;
  html: { html: string; fuentes: { archivo: string }[] };
  fontRoots: string[];
  fuentes: { archivo: string }[];
  pngFuente?: string;
  salida: string;
  fps: 30;
  workers?: number;
  conAudio?: boolean;
  /** Longest the HyperFrames render may take; 10 minutes when absent. */
  timeoutMs?: number;
}): Promise<{ archivo: string; bytes: number; medida: ProbeResult; fijo: string; fuentesCopiadas: string[] }> {
  const n = a.plan.indice + 1;
  const nn = String(n).padStart(2, "0");
  const proyecto = join(a.dir, `render-${nn}`);
  const tmp = `${sinMp4(a.salida)}.tmp.mp4`;
  const fijo = `${sinMp4(a.salida)}-fijo.png`;
  const fijoTmp = `${sinMp4(a.salida)}-fijo.tmp.png`;
  // Only this attempt's temp files: a previous good MP4 and its held frame stay until a new one is fully checked.
  const limpiar = async () => {
    await rm(tmp, { force: true });
    await rm(fijoTmp, { force: true });
  };

  // Fonts first: a missing one is the person's to fix, with resolveFontFile's own message.
  const fuentes = [];
  for (const f of a.fuentes) fuentes.push({ source: await resolveFontFile({ archivo: f.archivo, roots: a.fontRoots }), fileName: f.archivo });

  try {
    await rm(proyecto, { recursive: true, force: true });
    let copiadas: string[];
    if (fuentes.length > 0) {
      copiadas = (await prepareRenderProject({ dir: proyecto, html: a.html.html, fontSource: fuentes[0]!.source, fontFileName: fuentes[0]!.fileName, extraFonts: fuentes.slice(1) })).files;
    } else {
      await mkdir(proyecto, { recursive: true });
      await writeFile(join(proyecto, "index.html"), a.html.html);
      copiadas = ["index.html"];
    }
    if (a.pngFuente) {
      await mkdir(join(proyecto, "assets"), { recursive: true });
      await copyFile(a.pngFuente, join(proyecto, pngRelDe(a.plan.indice)));
    }

    await renderComposition({ run: a.run, tool: a.tool, projectDir: proyecto, output: tmp, fps: a.fps, ...(a.workers ? { workers: a.workers } : {}), timeoutMs: a.timeoutMs ?? 10 * 60_000 });
    const medida = await probeMp4({ run: a.run, ffprobeBin: a.ffprobeBin, video: tmp });
    const problemas = problemasDeMp4(medida, { frames: a.plan.frames, fps: a.fps, conAudio: a.conAudio ?? false });
    if (problemas.length > 0) throw new Error(problemas.join("; "));

    await a.run(a.ffmpegBin, buildFrameArgs(tmp, a.plan.finS / 2, fijoTmp), { timeoutMs: 120_000 });
    const problema = pngProblem(await readFile(fijoTmp));
    if (problema) throw new Error(/vac[ií]a/.test(problema) ? "la lámina salió en blanco" : `el cuadro fijo ${problema}`);
    await rename(tmp, a.salida);
    await rename(fijoTmp, fijo);
    await rm(proyecto, { recursive: true, force: true });
    return { archivo: a.salida, bytes: (await stat(a.salida)).size, medida, fijo, fuentesCopiadas: copiadas };
  } catch (err) {
    await limpiar();
    const motivo = err instanceof Error ? err.message : String(err);
    throw new Error(`No pude armar la lámina ${n}: ${motivo}`);
  }
}
