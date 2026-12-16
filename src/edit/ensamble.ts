import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { encodeWav16, parseWav16Channels } from "./audio.ts";
import type { RunProcess } from "./proc.ts";
import { probeTake } from "./probe.ts";
import type { TakeInfo } from "./probe.ts";
import { SAMPLE_RATE, dbToGain, toPcm16 } from "./sound-dsp.ts";

/**
 * Joins the person's takes into one video + one clean voice track: the voice is taken from the channel that really
 * carries it (some cameras record it on one side only), every take is brought to the same loudness, and the result is
 * written as `ensamble.mp4`, `voz.wav` (PCM mono 48 kHz) and `tomas.json`. The DSP is pure and works on `Float32Array`;
 * ffmpeg is only used to decode and to join the video.
 */

/** The join of the talking takes at the canvas size is quick; this is only a ceiling for a very busy computer. */
const JOIN_TIMEOUT_MS = 20 * 60_000;
export const ENSAMBLE_MP4 = "ensamble.mp4";
export const VOZ_WAV = "voz.wav";
export const TOMAS_JSON = "tomas.json";

/** Speech RMS every take is brought to, in dBFS. */
export const RMS_OBJETIVO_DB = -20;
/** A channel this far (or more) below the other is treated as not carrying the voice. */
export const CANAL_MUDO_DB = 20;
/** Windows with at least this share of the loudest window's power count as speech. */
export const VOZ_ACTIVA_RATIO = 0.05;
export const VENTANA_VOZ_MS = 50;
export const RAMPA_UNION_MS = 50;
export const TECHO_PICO_DB = -3;
/** The gain of a take never goes beyond this (dB): a take of noise only must not be amplified into a roar. */
export const GANANCIA_MAX_DB = 15;
/** If the L+R mix is this far (dB) below the louder channel the two channels cancel each other (out of phase). */
export const CONTRAFASE_DB = 6;
/** Percentile of the window powers used as the reference of "speech": a clap or a bang does not set it. */
export const PERCENTIL_VOZ = 0.95;
/** Windows more than this many dB above the reference are transients (claps), not speech. */
export const TRANSITORIO_DB = 6;

export type Canal = "L" | "R" | "mezcla";

export interface TomaEnsamblada {
  archivo: string;
  ini: number;
  fin: number;
  canal: Canal;
  gananciaDb: number;
  /** Level of the take's voice as recorded (RMS over its speech windows, dBFS), before any gain; null for a silent take. Tells a presenter from far-away chatter. */
  nivelDb?: number | null;
}

const toDb = (meanSquare: number) => (meanSquare <= 0 ? -Infinity : 10 * Math.log10(meanSquare));

/** RMS of a whole signal in dBFS (`-Infinity` for silence or an empty signal). */
export function rmsDb(x: ArrayLike<number>): number {
  if (x.length === 0) return -Infinity;
  let sum = 0;
  for (let i = 0; i < x.length; i++) sum += x[i]! * x[i]!;
  return toDb(sum / x.length);
}

/** RMS of (L+R)/2 in dBFS without building the mix. */
function rmsMezclaDb(l: ArrayLike<number>, r: ArrayLike<number>): number {
  const n = Math.max(l.length, r.length);
  if (n === 0) return -Infinity;
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const v = ((l[i] ?? 0) + (r[i] ?? 0)) / 2;
    sum += v * v;
  }
  return toDb(sum / n);
}

/**
 * `L` or `R` when the other channel is `CANAL_MUDO_DB` or more below it (a camera that records one side only), or when
 * the two channels are out of phase (the mix is `CONTRAFASE_DB` or more below the louder one); else `mezcla`.
 * Only differences matter, so it works the same on `Int16Array` and on `Float32Array`.
 */
export function elegirCanal(l: ArrayLike<number>, r: ArrayLike<number>): Canal {
  const dl = rmsDb(l);
  const dr = rmsDb(r);
  if (dl === -Infinity && dr === -Infinity) return "mezcla";
  if (dl - dr >= CANAL_MUDO_DB) return "L";
  if (dr - dl >= CANAL_MUDO_DB) return "R";
  if (rmsMezclaDb(l, r) < Math.max(dl, dr) - CONTRAFASE_DB) return dl >= dr ? "L" : "R";
  return "mezcla";
}

/** Mono centred voice: the chosen channel, or the average of both. */
export function mezclarCanal(l: Float32Array, r: Float32Array, canal: Canal): Float32Array {
  if (canal === "L") return Float32Array.from(l);
  if (canal === "R") return Float32Array.from(r);
  const y = new Float32Array(Math.max(l.length, r.length));
  for (let i = 0; i < y.length; i++) y[i] = ((l[i] ?? 0) + (r[i] ?? 0)) / 2;
  return y;
}

/**
 * RMS (dBFS) over the windows that have speech only. The reference is the 95th percentile of the window powers (not the
 * maximum, which a clap would set): windows under `VOZ_ACTIVA_RATIO` of it are pauses, windows `TRANSITORIO_DB` above it
 * are transients, and neither counts.
 */
export function rmsVozDb(x: Float32Array): number {
  const w = Math.max(1, Math.round((VENTANA_VOZ_MS * SAMPLE_RATE) / 1000));
  const powers: number[] = [];
  for (let start = 0; start < x.length; start += w) {
    const end = Math.min(x.length, start + w);
    let sum = 0;
    for (let i = start; i < end; i++) sum += x[i]! * x[i]!;
    powers.push(sum / (end - start));
  }
  if (powers.length === 0) return -Infinity;
  const ordenadas = [...powers].sort((a, b) => a - b);
  const ref = ordenadas[Math.floor(PERCENTIL_VOZ * (ordenadas.length - 1))]!;
  if (ref <= 0) return -Infinity;
  const techo = ref * 10 ** (TRANSITORIO_DB / 10);
  let sum = 0;
  let n = 0;
  for (const p of powers) {
    if (p > ref * VOZ_ACTIVA_RATIO && p <= techo) {
      sum += p;
      n++;
    }
  }
  return n === 0 ? -Infinity : toDb(sum / n);
}

/**
 * The takes one after another, each with its gain (dB). Where two takes meet the gain moves linearly in dB over
 * `RAMPA_UNION_MS`, centred on the join, so the level never jumps.
 */
export function aplicarGananciasConRampa(tomas: Float32Array[], gananciasDb: number[]): Float32Array {
  const total = tomas.reduce((n, t) => n + t.length, 0);
  const y = new Float32Array(total);
  const curva = new Float32Array(total);
  let o = 0;
  const uniones: { en: number; de: number; a: number }[] = [];
  tomas.forEach((t, k) => {
    const g = gananciasDb[k] ?? 0;
    y.set(t, o);
    curva.fill(g, o, o + t.length);
    if (k > 0) uniones.push({ en: o, de: gananciasDb[k - 1] ?? 0, a: g });
    o += t.length;
  });
  const rampa = Math.max(2, Math.round((RAMPA_UNION_MS * SAMPLE_RATE) / 1000));
  for (const u of uniones) {
    const inicio = u.en - rampa / 2;
    for (let j = 0; j < rampa; j++) {
      const i = inicio + j;
      if (i >= 0 && i < total) curva[i] = u.de + ((j + 0.5) / rampa) * (u.a - u.de);
    }
  }
  for (let i = 0; i < total; i++) y[i]! *= dbToGain(curva[i]!);
  return y;
}

/**
 * Peak limiter with a short look-ahead: the gain needed at each sample is spread over ±2.5 ms (minimum, then average),
 * so peaks stay under `techoDb` without the clicks of hard clipping. A final clamp covers rounding.
 */
export function limitadorPicos(x: Float32Array, techoDb: number = TECHO_PICO_DB): Float32Array {
  const techo = dbToGain(techoDb);
  const n = x.length;
  const need = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const a = Math.abs(x[i]!);
    need[i] = a > techo ? techo / a : 1;
  }
  const L = Math.max(1, Math.round((2.5 * SAMPLE_RATE) / 1000));
  // Sliding minimum over [i-L, i+L] with a monotonic deque.
  const min = new Float32Array(n);
  const dq = new Int32Array(n);
  let head = 0;
  let tail = 0;
  for (let i = 0, next = 0; i < n; i++) {
    for (; next <= Math.min(n - 1, i + L); next++) {
      while (tail > head && need[dq[tail - 1]!]! >= need[next]!) tail--;
      dq[tail++] = next;
    }
    while (dq[head]! < i - L) head++;
    min[i] = need[dq[head]!]!;
  }
  // Moving average of that minimum over the same width: never above `need` at any sample.
  const pref = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) pref[i + 1] = pref[i]! + min[i]!;
  const y = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const a = Math.max(0, i - L);
    const b = Math.min(n - 1, i + L);
    const g = (pref[b + 1]! - pref[a]!) / (b - a + 1);
    y[i] = Math.max(-techo, Math.min(techo, x[i]! * g));
  }
  return y;
}

export interface EnsambleResultado {
  ensamble: string;
  voz: string;
  tomasJson: string;
  tomas: TomaEnsamblada[];
  duracionS: number;
  avisos: string[];
}

const nombre = (ruta: string) => ruta.split(/[\\/]/).pop() ?? ruta;
const redondeo = (n: number) => Math.round(n * 1e6) / 1e6;

export function buildDecodeArgs(input: string, wav: string): string[] {
  return ["-nostdin", "-hide_banner", "-loglevel", "error", "-y", "-i", input, "-vn", "-ac", "2", "-ar", String(SAMPLE_RATE), "-c:a", "pcm_s16le", "-f", "wav", wav];
}

/**
 * What the owner says about a landscape take that records no rotation: «¿Grabaste con la cámara de lado?».
 * `si`: it was filmed on its side (turn it a quarter clockwise). `no`: it is a genuinely horizontal clip (never turn it).
 * `auto`: nobody said. A guess can put an upright facade shot on its side, so it is not turned: it is centre-cropped and the
 * editor asks the person (the panel's upload screen shows each take with the question).
 * `encajar` («Encajar completo»): a landscape take that is upright but must not be cropped (two people side by side, a wide room):
 * the whole frame sits in the middle of the portrait canvas over a blurred, darkened copy of itself.
 */
export type CamaraDeLado = "auto" | "si" | "no" | "encajar";

/** The project's setting (`camaraDeLado` in manifest.json) and the answer given for single takes (by file name). */
export interface AjusteLado {
  defecto: CamaraDeLado;
  porToma: Record<string, "si" | "no" | "encajar">;
}

/** The answer that applies to one take: its own, else the project's, else `auto`. Matches by file name. */
export function ladoDeToma(ruta: string, lado?: AjusteLado): CamaraDeLado {
  const nombreToma = ruta.split(/[\\/]/).pop() ?? ruta;
  return lado?.porToma[nombreToma] ?? lado?.defecto ?? "auto";
}

/** A rotation (degrees counter-clockwise, any number) brought to the nearest quarter turn: 0, 90, 180 or 270. */
export function cuartoDeVuelta(rotacion: number): number {
  return (((Math.round(rotacion / 90) * 90) % 360) + 360) % 360;
}

/** The filter that turns a frame upright, from the display rotation in degrees counter-clockwise (as ffprobe reports it). */
export function filtroRotacion(rotacion: number): string {
  const r = cuartoDeVuelta(rotacion);
  if (r === 90) return "transpose=2,";
  if (r === 270) return "transpose=1,";
  if (r === 180) return "hflip,vflip,";
  return "";
}

/** The file records some rotation: ffmpeg must not apply its own (it would turn by the raw angle, and then the filter above would turn again). */
export function llevaRotacion(rotacion: number): boolean {
  return Math.round(rotacion) % 360 !== 0;
}

export interface EntradaUnion {
  ruta: string;
  /** Length of the take's video stream (seconds). */
  duracionS: number;
  /** Display rotation (degrees counter-clockwise). */
  rotacion: number;
  /** Display size, after the rotation metadata. With a canvas: a take wider than tall on a portrait canvas with no rotation recorded was filmed on its side. */
  ancho?: number;
  alto?: number;
  /** The answer to «¿grabaste con la cámara de lado?» for this take. Without it: `auto`. */
  lado?: CamaraDeLado;
}

/** The size and frame rate every take is brought to in the join (the style's canvas). */
export interface LienzoUnion {
  ancho: number;
  alto: number;
  fps: number;
}

/** A landscape take with no rotation recorded, on a portrait canvas: the one case where sideways-or-not has to be asked. */
export function esHorizontalSinGiro(t: EntradaUnion, lienzo?: LienzoUnion): boolean {
  return !llevaRotacion(t.rotacion) && !!lienzo && t.ancho !== undefined && t.alto !== undefined && t.ancho > t.alto && lienzo.alto > lienzo.ancho;
}

/** What stands one input upright: its rotation metadata, or else a quarter turn clockwise for a landscape take the owner said was filmed on its side. */
export function giroDeEntrada(t: EntradaUnion, lienzo?: LienzoUnion): string {
  const meta = filtroRotacion(t.rotacion);
  if (meta) return meta;
  return esHorizontalSinGiro(t, lienzo) && t.lado === "si" ? "transpose=1," : "";
}

/** A landscape take that was not turned fills the portrait canvas from its centre (no black bands). */
function encuadre(t: EntradaUnion, lienzo: LienzoUnion | undefined, ancho: number, alto: number): string {
  if (esHorizontalSinGiro(t, lienzo) && t.lado !== "si") return `scale=${ancho}:${alto}:force_original_aspect_ratio=increase,crop=${ancho}:${alto}`;
  return `scale=${ancho}:${alto}:force_original_aspect_ratio=decrease,pad=${ancho}:${alto}:(ow-iw)/2:(oh-ih)/2`;
}

/** «Encajar completo»: the whole landscape frame, in the middle, over a blurred and darkened copy of itself that fills the canvas. */
const encajaCompleto = (t: EntradaUnion, lienzo: LienzoUnion | undefined): boolean => t.lado === "encajar" && esHorizontalSinGiro(t, lienzo);

/** The filter chain of one input, ending in the label `[v<i>]`. */
function etapaDeEntrada(t: EntradaUnion, i: number, a: { lienzo?: LienzoUnion; ancho: number; alto: number; fps: string }): string {
  const cierre = `setsar=1,fps=${a.fps},trim=duration=${t.duracionS.toFixed(6)},setpts=PTS-STARTPTS,format=yuv420p[v${i}]`;
  if (encajaCompleto(t, a.lienzo)) {
    return [
      `[${i}:v]split=2[fondo${i}][frente${i}]`,
      `[fondo${i}]scale=${a.ancho}:${a.alto}:force_original_aspect_ratio=increase,crop=${a.ancho}:${a.alto},boxblur=40:4,eq=brightness=-0.30[borroso${i}]`,
      `[frente${i}]scale=${a.ancho}:-2[entero${i}]`,
      `[borroso${i}][entero${i}]overlay=(W-w)/2:(H-h)/2,${cierre}`,
    ].join(";");
  }
  return `[${i}:v]${giroDeEntrada(t, a.lienzo)}${encuadre(t, a.lienzo, a.ancho, a.alto)},${cierre}`;
}

/**
 * One 1080×1920-style video from all the takes (letterboxed to the first take's size, same frame rate) + the voice track.
 * Each take is turned upright (explicitly, with `-noautorotate`, so the turn is applied exactly once) and cut to the
 * length of its video stream, the same length its stretch of voice has.
 */
export function buildJoinArgs(a: { inputs: EntradaUnion[]; voz: string; ancho: number; alto: number; fps: string; output: string; lienzo?: LienzoUnion }): string[] {
  const etapas = a.inputs.map((t, i) => etapaDeEntrada(t, i, a));
  const union = `${a.inputs.map((_, i) => `[v${i}]`).join("")}concat=n=${a.inputs.length}:v=1:a=0[v]`;
  return [
    "-nostdin", "-hide_banner", "-loglevel", "error", "-y",
    ...a.inputs.flatMap((t) => [...(llevaRotacion(t.rotacion) ? ["-noautorotate"] : []), "-i", t.ruta]),
    "-i", a.voz,
    "-filter_complex", [...etapas, union].join(";"),
    "-map", "[v]", "-map", `${a.inputs.length}:a`,
    "-c:v", "libx264", "-preset", a.lienzo ? "veryfast" : "medium", "-crf", a.lienzo ? "18" : "16", "-pix_fmt", "yuv420p",
    "-c:a", "aac", "-b:a", "256k", "-movflags", "+faststart",
    a.output,
  ];
}

/** Writes `ensamble.mp4`, `voz.wav` and `tomas.json` in `dir`. Works with one take as well as with many. */
export async function ensamblar(a: {
  run: RunProcess;
  ffmpegBin: string;
  ffprobeBin: string;
  tomas: string[];
  dir: string;
  tmpDir: string;
  /** Bring every take to this canvas and frame rate (turning sideways ones upright) instead of the first take's size. */
  lienzo?: LienzoUnion;
  /** Only the voice and tomas.json: no video join (to tell the talking takes from the support ones without encoding video). */
  soloAudio?: boolean;
  /** The answer to «¿grabaste con la cámara de lado?» (manifest.json). Without it, each landscape take is `auto`. */
  lado?: AjusteLado;
}): Promise<EnsambleResultado> {
  if (a.tomas.length === 0) throw new Error("No hay tomas para unir.");
  await mkdir(a.dir, { recursive: true });
  await mkdir(a.tmpDir, { recursive: true });
  // Absolute paths: ffmpeg and tomas.json must not depend on the folder the process happens to run in.
  const rutas = a.tomas.map((t) => resolve(t));
  const infos: TakeInfo[] = [];
  for (const archivo of rutas) {
    const info = await probeTake({ run: a.run, ffprobeBin: a.ffprobeBin, path: archivo });
    if (!info.tieneAudio) throw new Error(`La toma «${nombre(archivo)}» no tiene audio, así que no puedo usarla. Revisa que sea la grabación correcta.`);
    infos.push(info);
  }

  const avisos: string[] = [];
  const voces: Float32Array[] = [];
  const canales: Canal[] = [];
  for (const [k, archivo] of rutas.entries()) {
    const wav = join(a.tmpDir, `ensamble-${randomUUID()}.wav`);
    try {
      await a.run(a.ffmpegBin, buildDecodeArgs(archivo, wav));
      const { sampleRate, channels } = parseWav16Channels(await readFile(wav));
      if (sampleRate !== SAMPLE_RATE || channels.length !== 2) throw new Error(`No pude leer el audio de «${nombre(archivo)}».`);
      const [l, r] = channels as [Int16Array, Int16Array];
      const canal = elegirCanal(l, r);
      if (canal !== "mezcla") {
        avisos.push(`En «${nombre(archivo)}» la voz solo se podía usar del canal ${canal === "L" ? "izquierdo" : "derecho"} (el otro está mudo o en contrafase); usé solo ese.`);
      }
      // The take is as long as its VIDEO; the voice is trimmed or padded with silence to exactly that, and moved by
      // the offset between where the audio and the video start, so picture and voice never drift apart.
      const largo = Math.round(infos[k]!.duracionVideoS * SAMPLE_RATE);
      const desfase = Math.round(infos[k]!.audioInicioS * SAMPLE_RATE);
      const mono = new Float32Array(largo);
      for (let j = 0; j < largo; j++) {
        const i = j - desfase;
        if (i < 0 || i >= Math.max(l.length, r.length)) continue;
        mono[j] = (canal === "L" ? l[i]! : canal === "R" ? r[i]! : ((l[i] ?? 0) + (r[i] ?? 0)) / 2) / 32768;
      }
      voces.push(mono);
      canales.push(canal);
    } finally {
      await rm(wav, { force: true });
    }
  }

  const niveles = voces.map((v) => rmsVozDb(v));
  const ganancias = voces.map((_v, k) => {
    const nivel = niveles[k]!;
    if (!Number.isFinite(nivel)) return 0;
    const ideal = RMS_OBJETIVO_DB - nivel;
    const g = Math.max(-GANANCIA_MAX_DB, Math.min(GANANCIA_MAX_DB, ideal));
    if (g !== ideal) avisos.push(`La voz de «${nombre(rutas[k]!)}» está ${ideal > 0 ? "muy baja" : "muy fuerte"}: la ${ideal > 0 ? "subí" : "bajé"} solo ${GANANCIA_MAX_DB} dB y quizá se escuche distinta a las demás.`);
    return g;
  });
  const voz = limitadorPicos(aplicarGananciasConRampa(voces, ganancias), TECHO_PICO_DB);

  const tomas: TomaEnsamblada[] = [];
  let desde = 0;
  rutas.forEach((archivo, k) => {
    const fin = desde + voces[k]!.length;
    tomas.push({ archivo, ini: redondeo(desde / SAMPLE_RATE), fin: redondeo(fin / SAMPLE_RATE), canal: canales[k]!, gananciaDb: redondeo(ganancias[k]!), nivelDb: Number.isFinite(niveles[k]!) ? redondeo(niveles[k]!) : null });
    desde = fin;
  });

  const vozPath = join(a.dir, VOZ_WAV);
  const vozTmp = join(a.dir, "voz.tmp.wav");
  const mp4Path = join(a.dir, ENSAMBLE_MP4);
  const mp4Tmp = join(a.dir, "ensamble.tmp.mp4");
  const tomasPath = join(a.dir, TOMAS_JSON);
  const first = infos[0]!;
  const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);
  try {
    await writeFile(vozTmp, encodeWav16(toPcm16(voz), SAMPLE_RATE));
    if (!a.soloAudio) {
      const inputs: EntradaUnion[] = rutas.map((ruta, k) => ({ ruta, duracionS: voces[k]!.length / SAMPLE_RATE, rotacion: infos[k]!.rotacion, ancho: infos[k]!.ancho, alto: infos[k]!.alto, lado: ladoDeToma(ruta, a.lado) }));
      for (const t of inputs) {
        if (esHorizontalSinGiro(t, a.lienzo) && t.lado === "auto") {
          avisos.push(`«${nombre(t.ruta)}» está en horizontal y no sé si la grabaste con la cámara de lado: la dejé sin girar, recortada al centro. Si estaba de lado, responde «¿Grabaste con la cámara de lado?» con «Sí»; si quieres ver todo el cuadro horizontal sin recortar a nadie, elige «Encajar completo». Después la edito otra vez.`);
        }
      }
      const ancho = a.lienzo ? a.lienzo.ancho : even(first.ancho);
      const alto = a.lienzo ? a.lienzo.alto : even(first.alto);
      const fps = a.lienzo ? String(a.lienzo.fps) : (first.fpsTexto ?? "30");
      await a.run(a.ffmpegBin, buildJoinArgs({ inputs, voz: vozTmp, ancho, alto, fps, output: mp4Tmp, ...(a.lienzo ? { lienzo: a.lienzo } : {}) }), { timeoutMs: JOIN_TIMEOUT_MS });
      await rename(mp4Tmp, mp4Path);
    }
    await rename(vozTmp, vozPath);
  } catch (err) {
    await Promise.all([rm(vozTmp, { force: true }), rm(mp4Tmp, { force: true })]);
    throw err;
  }
  await writeFile(tomasPath, `${JSON.stringify(tomas, null, 2)}\n`);
  return { ensamble: mp4Path, voz: vozPath, tomasJson: tomasPath, tomas, duracionS: redondeo(desde / SAMPLE_RATE), avisos };
}
