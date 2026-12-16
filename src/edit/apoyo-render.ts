import { mkdir, rename, rm, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { velocidadDe } from "./apoyo-plan.ts";
import type { Apoyo } from "./apoyo-plan.ts";
import { filtroRotacion, llevaRotacion } from "./ensamble.ts";
import type { CamaraDeLado } from "./ensamble.ts";
import type { RunProcess } from "./proc.ts";
import type { EstiloVideo } from "./style.ts";
import { filtroTransicion } from "./transiciones.ts";
import type { TipoTransicion } from "./transiciones.ts";

/**
 * Renders the cut video with the support takes laid over the voice. Ported from the client's hand-made
 * `segmentos.mjs`: the picture is cut into segments (the person, a support take, the person…), each one is written by
 * its own ffmpeg call, and the pieces are joined without re-encoding while the voice of the cut video is kept as it is.
 *
 * The boundary between two segments is where a transition lives: each segment says how it comes in (`entra`) and goes
 * out (`sale`). The person always comes in and goes out with a hard cut; a support take uses the style's transition
 * (`transiciones.ts`), the same whether it follows the person or another support take.
 */

/** The same colour correction for the person and the support takes, so the cuts between them do not jump. */
export const LOOK_COLOR = "eq=contrast=1.12:saturation=1.28:brightness=0.01";
/** The slow drift of a support take across its stretch, in pixels over the whole stretch. */
export { DERIVA_PX } from "./transiciones.ts";
export const APOYO_MP4 = "apoyo.mp4";

export type Transicion = TipoTransicion;

interface SegmentoBase {
  /** First frame of the segment on the timeline of the cut video, and how many frames it has. */
  iniCuadro: number;
  cuadros: number;
  entra: Transicion;
  sale: Transicion;
}
export interface SegmentoPersona extends SegmentoBase {
  tipo: "persona";
}
export interface SegmentoApoyo extends SegmentoBase {
  tipo: "apoyo";
  archivo: string;
  desde: number;
  /** 0-based order among the support segments (used to alternate the drift direction). */
  orden: number;
}
export type Segmento = SegmentoPersona | SegmentoApoyo;

/** Where two neighbouring segments meet: the frame, and the indices of the segment that ends and the one that starts. */
export interface Frontera {
  cuadro: number;
  de: number;
  a: number;
}

/** Frames are counted, not timed: every edge is rounded once, so segments add up to exactly the video's frames. */
export function planearSegmentos(a: { apoyos: Apoyo[]; duracionS: number; fps: number; transicion?: Transicion }): Segmento[] {
  const tr: Transicion = a.transicion ?? "corte";
  const total = Math.round(a.duracionS * a.fps);
  const segs: Segmento[] = [];
  let cuadro = 0;
  const persona = (hasta: number) => {
    if (hasta > cuadro) segs.push({ tipo: "persona", iniCuadro: cuadro, cuadros: hasta - cuadro, entra: "corte", sale: "corte" });
    cuadro = Math.max(cuadro, hasta);
  };
  [...a.apoyos]
    .sort((x, y) => x.ini - y.ini)
    .forEach((p, orden) => {
      const ini = Math.max(cuadro, Math.round(p.ini * a.fps));
      const fin = Math.min(total, Math.round(p.fin * a.fps));
      persona(ini);
      if (fin > cuadro) {
        segs.push({ tipo: "apoyo", iniCuadro: cuadro, cuadros: fin - cuadro, archivo: p.archivo, desde: p.desde, orden, entra: tr, sale: tr });
        cuadro = fin;
      }
    });
  persona(total);
  return segs;
}

export function fronteras(segs: Segmento[]): Frontera[] {
  return segs.slice(1).map((s, k) => ({ cuadro: s.iniCuadro, de: k, a: k + 1 }));
}

export interface InfoApoyo {
  duracionS: number;
  /** Display rotation in degrees counter-clockwise, as in `TakeInfo.rotacion`. */
  rotacion: number;
  /** Display size, after the rotation metadata. */
  ancho: number;
  alto: number;
  /** «¿Grabaste con la cámara de lado?» for this take. Without it: `auto` (not turned, centre-cropped). */
  lado?: CamaraDeLado;
}

/**
 * The filter that stands a support take upright: the rotation metadata when there is one; else, a take that is wider
 * than tall on a portrait canvas turned a quarter clockwise only when the owner said it was filmed on its side
 * (`lado: "si"`). Any other answer leaves it as it is (the render centre-crops it).
 */
export function girarApoyo(t: InfoApoyo, canvas: { ancho: number; alto: number }): string {
  const meta = filtroRotacion(t.rotacion);
  if (meta) return meta;
  return t.lado === "si" && t.ancho > t.alto && canvas.alto > canvas.ancho ? "transpose=1," : "";
}

const par = (n: number) => Math.max(2, Math.round(n / 2) * 2);
const base = ["-nostdin", "-hide_banner", "-loglevel", "error", "-y"];
const codec = (fps: number, salida: string) => ["-an", "-c:v", "libx264", "-preset", "veryfast", "-crf", "16", "-pix_fmt", "yuv420p", "-r", String(fps), salida];

/** The ffmpeg arguments that write one segment (video only). */
export function buildSegmentoArgs(a: { segmento: Segmento; cortado: string; info: Record<string, InfoApoyo>; estilo: EstiloVideo; salida: string }): string[] {
  const { segmento: s, estilo } = a;
  const { ancho: W, alto: H, fps } = estilo.lienzo;
  const dur = s.cuadros / fps;
  // tpad: if the decoded stream is a frame short, clone the last one so the slot always has exactly its frames.
  const cierre = `tpad=stop_mode=clone:stop_duration=0.5,trim=duration=${dur.toFixed(6)},setsar=1,format=yuv420p`;
  if (s.tipo === "persona") {
    const vf = `setpts=PTS-STARTPTS,fps=${fps},scale=${W}:${H},${LOOK_COLOR},${cierre}`;
    return [...base, "-ss", String(s.iniCuadro / fps), "-t", dur.toFixed(6), "-i", a.cortado, "-vf", vf, "-frames:v", String(s.cuadros), ...codec(fps, a.salida)];
  }
  const toma = a.info[s.archivo];
  if (!toma) throw new Error(`Falta la información de la toma de apoyo «${s.archivo}».`);
  const { escala, velocidadMax } = estilo.apoyo;
  const SW = par(W * escala);
  const SH = par(H * escala);
  const cx = (SW - W) / 2;
  const cy = (SH - H) / 2;
  const dir = s.orden % 2 === 0 ? 1 : -1;
  const velocidad = velocidadDe({ duracionS: dur, desde: s.desde, tomaDuracionS: toma.duracionS, velocidadMax });
  // x moves with the frame number `n`, never with `t`, so rounding of timestamps cannot make it jump.
  const { x, despues } = filtroTransicion(s.entra, { ancho: W, alto: H, cuadros: s.cuadros, cx, dir });
  const giro = girarApoyo(toma, { ancho: W, alto: H });
  const vf = `${giro}setpts=(PTS-STARTPTS)/${velocidad.toFixed(4)},fps=${fps},scale=${SW}:${SH}:force_original_aspect_ratio=increase,crop=${W}:${H}:'${x}':${cy},${despues}${LOOK_COLOR},${cierre}`;
  return [
    ...base,
    ...(giro || llevaRotacion(toma.rotacion) ? ["-noautorotate"] : []),
    "-ss", String(s.desde),
    "-t", (dur * velocidad + 0.1).toFixed(3),
    "-i", s.archivo,
    "-vf", vf,
    "-frames:v", String(s.cuadros),
    ...codec(fps, a.salida),
  ];
}

/** Joins the segments (a concat list) and brings the audio of the cut video along untouched. */
export function buildApoyoMuxArgs(a: { lista: string; cortado: string; salida: string }): string[] {
  return [...base, "-f", "concat", "-safe", "0", "-i", a.lista, "-i", a.cortado, "-map", "0:v", "-map", "1:a", "-c", "copy", "-movflags", "+faststart", a.salida];
}

const entrada = (ruta: string) => `file '${ruta.replace(/'/g, "'\\''")}'`;

/** Writes every segment and the joined `apoyo.mp4`; the temporary segments are always removed. */
export async function renderApoyos(a: {
  run: RunProcess;
  ffmpegBin: string;
  cortado: string;
  info: Record<string, InfoApoyo>;
  segmentos: Segmento[];
  estilo: EstiloVideo;
  salida: string;
  tmpDir: string;
}): Promise<void> {
  await mkdir(a.tmpDir, { recursive: true });
  const salidaTmp = `${a.salida}.tmp.mp4`;
  try {
    const archivos: string[] = [];
    for (const [k, segmento] of a.segmentos.entries()) {
      const archivo = resolve(a.tmpDir, `s${String(k).padStart(3, "0")}.mp4`);
      await a.run(a.ffmpegBin, buildSegmentoArgs({ segmento, cortado: a.cortado, info: a.info, estilo: a.estilo, salida: archivo }));
      archivos.push(archivo);
    }
    const lista = resolve(a.tmpDir, "lista.txt");
    await writeFile(lista, `${archivos.map(entrada).join("\n")}\n`);
    await a.run(a.ffmpegBin, buildApoyoMuxArgs({ lista, cortado: a.cortado, salida: salidaTmp }));
    await rename(salidaTmp, a.salida);
  } catch (err) {
    await rm(salidaTmp, { force: true });
    throw err;
  } finally {
    await rm(a.tmpDir, { recursive: true, force: true });
  }
}
