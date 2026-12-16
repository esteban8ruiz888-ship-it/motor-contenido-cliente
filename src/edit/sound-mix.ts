/**
 * The mix and master recipe of pass 5, pure: ffmpeg arguments and the filter graph, the readers of ffmpeg's loudness
 * measurements, and the master's arithmetic. Every path is its own argv entry (never inside the graph string), so spaces,
 * quotes and Windows paths are safe; `-f null -` works on every system.
 */
import type { SonidoEstilo } from "./style.ts";

export const LOUDNORM_LRA = 11;
export const AUDIO_BITRATE = "192k";
/** The bitrate of the video passes' single lossy encode (the carousel keeps `AUDIO_BITRATE`). */
export const AUDIO_BITRATE_VIDEO = "256k";
/** The voice's peak ceiling before loudnorm, in dBFS: a stray peak must not make loudnorm turn dynamic or the master miss −14. */
export const LIMITE_VOZ_DB = -3;
/** Input indices of the voice mix (video, voice, effects, music): the video only carries the picture. */
export const ENTRADA_VOZ = 1;
export const ENTRADA_EFECTOS_CON_VOZ = 2;
export const ENTRADA_MUSICA_CON_VOZ = 3;
export type CodecAac = "aac_at" | "aac";
/** Over this gain the master still renders, with a warning. */
export const GANANCIA_AVISO_DB = 12;

export interface Objetivo {
  lufs: number;
  tpDb: number;
}

export interface LoudnormMeasure {
  inputI: number;
  inputTp: number;
  inputLra: number;
  inputThresh: number;
  targetOffset: number;
  tipo: "linear" | "dynamic" | null;
}

export interface MasterSummary {
  i: number;
  tp: number;
  lra: number;
}

/** The master objective of a style: loudness and the true-peak target (ceiling minus the margin for the AAC encode). */
export function objetivoDe(s: SonidoEstilo): Objetivo {
  return { lufs: s.master.lufs, tpDb: s.master.picoMaxDb - s.master.margenPicoDb };
}

const QUIET = ["-nostdin", "-hide_banner", "-loglevel", "error", "-y"];
const INFO = ["-nostdin", "-hide_banner", "-nostats", "-loglevel", "info", "-y"];

/** The person's own music, decoded to mono 48 kHz and at most `maxS` long. */
export function buildMusicDecodeArgs(file: string, wav: string, maxS: number): string[] {
  return [...QUIET, "-i", file, "-vn", "-ac", "1", "-ar", "48000", "-t", String(maxS), "-c:a", "pcm_s16le", wav];
}

const AFORMAT = "aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo";

/** How far over the peak margin a plain gain may go: the final true-peak limiter absorbs those peaks instead of loudnorm going dynamic. */
export const LIMITADOR_ABSORBE_DB = 6;
/** The limiter's sample rate: 4x oversampling so it catches inter-sample (true) peaks. */
const LIMITADOR_SR = 192000;

const aLineal = (db: number) => String(Math.round(10 ** (db / 20) * 1e6) / 1e6);

/** The final true-peak limiter of the voice master: oversampled, ceiling at the true-peak target, back to 48 kHz. */
export function limitadorFinal(tpDb: number): string {
  return `aresample=${String(LIMITADOR_SR)},alimiter=limit=${aLineal(tpDb)}:attack=1:release=20:level=0,aresample=48000`;
}

const LIMITE_VOZ_LINEAL = String(Math.round(10 ** (LIMITE_VOZ_DB / 20) * 1e6) / 1e6);

/**
 * The mix graph. `voz: false` (a carousel slide) mixes only the effects and the music (inputs 1 and 2). With the voice, the
 * inputs are video 0 (picture only), the cut voice WAV 1, effects 2, music 3: the voice enters once, mono centred, through a
 * peak limiter. Without `medida` it is pass 1 (measure); with it, pass 2 (linear loudnorm with the measured values).
 */
export function buildMixGraph(a: { musica: boolean; objetivo: Objetivo; medida?: LoudnormMeasure; voz?: boolean }): string {
  const voz = a.voz ?? true;
  if (!voz && !a.musica) throw new Error("Sin voz el sonido necesita la música de fondo.");
  const fx = voz ? ENTRADA_EFECTOS_CON_VOZ : 1;
  const mus = voz ? ENTRADA_MUSICA_CON_VOZ : 2;
  const parts = voz
    ? [`[${ENTRADA_VOZ}:a]pan=stereo|c0=c0|c1=c0,${AFORMAT},alimiter=limit=${LIMITE_VOZ_LINEAL}:attack=5:release=50:level=0[vo]`, `[${fx}:a]${AFORMAT}[sf]`]
    : [`[${fx}:a]${AFORMAT}[sf]`];
  if (a.musica) parts.push(`[${mus}:a]${AFORMAT}[mu]`);
  if (!voz) parts.push("[sf][mu]amix=inputs=2:duration=longest:normalize=0:dropout_transition=0[mix]");
  else parts.push(a.musica ? "[vo][sf][mu]amix=inputs=3:duration=first:normalize=0:dropout_transition=0[mix]" : "[vo][sf]amix=inputs=2:duration=first:normalize=0:dropout_transition=0[mix]");
  const base = `loudnorm=I=${String(a.objetivo.lufs)}:TP=${String(a.objetivo.tpDb)}:LRA=${String(LOUDNORM_LRA)}`;
  const m = a.medida;
  // The gain needed to land on the target. When it is more than the peak margin loudnorm's linear mode would give up and
  // turn dynamic (compressing the voice), so the gain is applied as a plain `volume` and the limiter below catches the peaks.
  const gananciaPlana = voz && m && a.objetivo.lufs - m.inputI > a.objetivo.tpDb - m.inputTp;
  // Without a voice nothing sets the length (amix runs to the longest stem): loudnorm leaves gaps in the timestamps, and
  // the AAC track would then claim to run past the picture. Counting the samples again makes it exactly the stems' length.
  const tiempos = voz ? "" : ",asetpts=N/SR/TB";
  const cola = voz && m ? `,${limitadorFinal(a.objetivo.tpDb)}` : "";
  parts.push(
    m && gananciaPlana
      ? `[mix]volume=${String(Math.round((a.objetivo.lufs - m.inputI) * 1000) / 1000)}dB,aresample=48000${cola}[o]`
      : m
      ? `[mix]${base}:measured_I=${String(m.inputI)}:measured_TP=${String(m.inputTp)}:measured_LRA=${String(m.inputLra)}:measured_thresh=${String(m.inputThresh)}:offset=${String(m.targetOffset)}:linear=true:print_format=json,aresample=48000${tiempos}${cola}[o]`
      : `[mix]${base}:print_format=json[o]`,
  );
  return parts.join(";");
}

interface MixInputs {
  video: string;
  /** The cut voice (mono WAV); the voice mix takes it as input 1. Null for the carousel, which has no voice. */
  voz?: string | null;
  efectos: string;
  musica: string | null;
  graph: string;
  /** The picture's length (seconds): the mixed audio is cut to it, so it never runs past the video. */
  duracionS?: number;
}

const inputs = (a: MixInputs) => ["-i", a.video, ...(a.voz ? ["-i", a.voz] : []), "-i", a.efectos, ...(a.musica !== null ? ["-i", a.musica] : []), "-filter_complex", a.graph];

const hastaVideo = (a: MixInputs) => (a.duracionS !== undefined ? ["-t", String(a.duracionS)] : []);

/** Pass 1: measure the mix, write nothing. */
export function buildMeasureArgs(a: MixInputs): string[] {
  return [...INFO, ...inputs(a), "-map", "[o]", ...hastaVideo(a), "-f", "null", "-"];
}

/** Pass 2: the mastered mix with the video stream copied, never re-encoded. */
export function buildMixArgs(a: MixInputs & { output: string }): string[] {
  if (!a.output.toLowerCase().endsWith(".mp4")) throw new Error("El video con sonido tiene que guardarse como .mp4.");
  return [...INFO, ...inputs(a), "-map", "0:v", "-map", "[o]", ...hastaVideo(a), "-c:v", "copy", "-c:a", "aac", "-b:a", AUDIO_BITRATE, "-movflags", "+faststart", a.output];
}

/** Pass 2 of the voice mix: the mastered mix as PCM (no lossy step yet), so it can be checked before the one encode. */
export function buildMixWavArgs(a: MixInputs & { output: string }): string[] {
  return [...INFO, ...inputs(a), "-map", "[o]", ...hastaVideo(a), "-ar", "48000", "-c:a", "pcm_s16le", a.output];
}

/** The one lossy encode: the video stream copied, the mastered PCM mix as AAC. */
export function buildEncodeArgs(a: { video: string; mezclaWav: string; output: string; codec: CodecAac }): string[] {
  if (!a.output.toLowerCase().endsWith(".mp4")) throw new Error("El video con sonido tiene que guardarse como .mp4.");
  return [...INFO, "-i", a.video, "-i", a.mezclaWav, "-map", "0:v", "-map", "1:a", "-c:v", "copy", "-c:a", a.codec, "-b:a", AUDIO_BITRATE_VIDEO, "-movflags", "+faststart", a.output];
}

/** Whether `ffmpeg -encoders` lists the Apple AudioToolbox AAC encoder (Mac builds). */
export function listaAacAt(encodersStdout: string): boolean {
  return /^\s*A\S*\s+aac_at\b/m.test(encodersStdout);
}

/** Measures the finished file (after the AAC encode). */
export function buildVerifyArgs(video: string): string[] {
  return ["-nostdin", "-hide_banner", "-nostats", "-i", video, "-vn", "-af", "ebur128=peak=true:framelog=quiet", "-f", "null", "-"];
}

const NO_VOZ = "No pude medir la voz del video: puede que no tenga sonido o que esté en silencio.";

/** Reads the last JSON block loudnorm printed. */
export function parseLoudnorm(stderr: string): LoudnormMeasure & { outputI: number; outputTp: number } {
  const blocks = stderr.match(/\{[^{}]*\}/g);
  const last = blocks?.[blocks.length - 1];
  if (!last) throw new Error(NO_VOZ);
  let json: Record<string, unknown>;
  try {
    json = JSON.parse(last) as Record<string, unknown>;
  } catch {
    throw new Error(NO_VOZ);
  }
  const num = (k: string): number => {
    const v = json[k];
    const n = typeof v === "string" ? Number(v) : typeof v === "number" ? v : Number.NaN;
    if (!Number.isFinite(n)) throw new Error(NO_VOZ);
    return n;
  };
  const t = json.normalization_type;
  return {
    inputI: num("input_i"),
    inputTp: num("input_tp"),
    inputLra: num("input_lra"),
    inputThresh: num("input_thresh"),
    targetOffset: num("target_offset"),
    outputI: num("output_i"),
    outputTp: num("output_tp"),
    tipo: t === "linear" || t === "dynamic" ? t : null,
  };
}

/** Reads ebur128's `Summary:` block: integrated loudness, loudness range and true peak. */
export function parseEbur128(stderr: string): MasterSummary {
  const at = stderr.lastIndexOf("Summary:");
  if (at < 0) throw new Error("No pude medir el sonido del video terminado.");
  const s = stderr.slice(at);
  const read = (re: RegExp): number => {
    const m = s.match(re);
    const n = m ? Number(m[1]) : Number.NaN;
    if (!Number.isFinite(n)) throw new Error("No pude medir el sonido del video terminado: salió en silencio.");
    return n;
  };
  return {
    i: read(/^\s*I:\s*(\S+)\s*LUFS/m),
    lra: read(/^\s*LRA:\s*(\S+)\s*LU\b/m),
    tp: read(/True peak:\s*\n\s*Peak:\s*(\S+)/),
  };
}

/**
 * How much gain the master needs and whether loudnorm can stay linear (a plain gain, so the relative levels survive).
 * Over `gananciaMaxDb` it is refused; over 12 dB, or when loudnorm would go dynamic, it is a warning.
 */
export function planMasterGain(a: { medida: LoudnormMeasure; objetivo: Objetivo; gananciaMaxDb: number; /** The voice master ends in a true-peak limiter, which absorbs up to `LIMITADOR_ABSORBE_DB` of excess peak. */ conLimitador?: boolean }): {
  gananciaDb: number;
  margenDb: number;
  lineal: boolean;
  nivel: "ok" | "aviso" | "rechazar";
} {
  const gananciaDb = a.objetivo.lufs - a.medida.inputI;
  const margenDb = a.objetivo.tpDb - a.medida.inputTp;
  const lineal = gananciaDb <= margenDb + (a.conLimitador ? LIMITADOR_ABSORBE_DB : 0);
  const nivel = gananciaDb > a.gananciaMaxDb ? "rechazar" : gananciaDb > GANANCIA_AVISO_DB || !lineal ? "aviso" : "ok";
  return { gananciaDb, margenDb, lineal, nivel };
}

const r1 = (n: number) => Math.round(n * 10) / 10;

/** The finished file must be within `toleranciaLu` of the target and its true peak strictly below `picoMaxDb`. */
export function checkMaster(
  s: MasterSummary,
  a: { lufs: number; picoMaxDb: number; toleranciaLu: number },
): { cumple: boolean; motivos: string[]; excesoPicoDb: number; desvioLu: number; fallaVolumen: boolean; fallaPico: boolean } {
  const desvioLu = Math.round((s.i - a.lufs) * 1000) / 1000;
  const excesoPicoDb = Math.max(0, Math.round((s.tp - a.picoMaxDb) * 1000) / 1000);
  const fallaVolumen = Math.abs(desvioLu) > a.toleranciaLu + 1e-9;
  const fallaPico = s.tp >= a.picoMaxDb;
  const motivos: string[] = [];
  if (fallaVolumen) {
    motivos.push(`El volumen quedó en ${r1(s.i)} LUFS y tenía que quedar en ${a.lufs} (±${a.toleranciaLu}).`);
  }
  if (fallaPico) {
    motivos.push(
      excesoPicoDb > 0
        ? `El pico quedó en ${r1(s.tp)} dB, ${excesoPicoDb} dB por encima del techo de ${a.picoMaxDb} dB.`
        : `El pico quedó justo en el techo de ${a.picoMaxDb} dB y tiene que quedar por debajo.`,
    );
  }
  return { cumple: motivos.length === 0, motivos, excesoPicoDb, desvioLu, fallaVolumen, fallaPico };
}

/** loudnorm accepts targets up to −5 LUFS. */
const LUFS_MAX_LOUDNORM = -5;

/**
 * The retry after a miss adjusts what missed: a peak at or over the ceiling lowers the true-peak target by at least
 * 0.5 dB; a loudness miss alone moves the loudness target by the miss, the other way, and leaves the peak. Null when
 * nothing missed.
 */
export function retryTarget(a: {
  objetivo: Objetivo;
  check: { fallaPico: boolean; fallaVolumen: boolean; excesoPicoDb: number; desvioLu: number };
}): Objetivo | null {
  const c = a.check;
  if (c.fallaPico) return { lufs: a.objetivo.lufs, tpDb: a.objetivo.tpDb - Math.max(0.5, c.excesoPicoDb + 0.3) };
  if (c.fallaVolumen) return { lufs: Math.min(LUFS_MAX_LOUDNORM, Math.round((a.objetivo.lufs - c.desvioLu) * 100) / 100), tpDb: a.objetivo.tpDb };
  return null;
}

/**
 * The carousel's retry: a slide has no voice to protect, so each new try moves the loudness target by exactly what the
 * finished file measured (ebur128, after the AAC encode) and, when the peak missed, lowers the true-peak target too.
 * On a 4 s clip loudnorm's own reading and ebur128's disagree by most of a LU; this closes that gap. Null when nothing missed.
 */
export function retryCorrigiendo(a: {
  objetivo: Objetivo;
  check: { fallaPico: boolean; fallaVolumen: boolean; excesoPicoDb: number; desvioLu: number };
}): Objetivo | null {
  const c = a.check;
  if (!c.fallaPico && !c.fallaVolumen) return null;
  return {
    lufs: Math.min(LUFS_MAX_LOUDNORM, Math.round((a.objetivo.lufs - c.desvioLu) * 100) / 100),
    tpDb: c.fallaPico ? Math.round((a.objetivo.tpDb - Math.max(0.5, c.excesoPicoDb + 0.3)) * 100) / 100 : a.objetivo.tpDb,
  };
}
