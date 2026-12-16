/**
 * Renders the sound of pass 5: analyses the voice, writes our own stems (effects and music, at their final level and
 * with the music ducked under the voice), mixes them with a two-pass loudnorm while copying the video stream, and
 * measures the finished file. One retry on a miss, adjusting what missed (the peak or the loudness).
 */
import { readFile, rename, rm, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { z } from "zod";
import { encodeWav16, parseWav16, parseWav16Channels } from "./audio.ts";
import { ProcessError } from "./proc.ts";
import type { RunProcess } from "./proc.ts";
import {
  SAMPLE_RATE,
  addInto,
  applyGainDb,
  dbToGain,
  duckGainDb,
  integratedLufs,
  loopToLength,
  momentaryMaxLufs,
  speechMask,
  toPcm16,
} from "./sound-dsp.ts";
import { inicioDeEfecto } from "./sound-events.ts";
import type { SoundEvent } from "./sound-events.ts";
import {
  buildMeasureArgs,
  buildEncodeArgs,
  buildMixArgs,
  buildMixGraph,
  buildMixWavArgs,
  buildMusicDecodeArgs,
  buildVerifyArgs,
  checkMaster,
  objetivoDe,
  parseEbur128,
  parseLoudnorm,
  planMasterGain,
  retryTarget,
  GANANCIA_AVISO_DB,
  listaAacAt,
} from "./sound-mix.ts";
import type { CodecAac, LoudnormMeasure, MasterSummary, Objetivo } from "./sound-mix.ts";
import { SONIDOS, synthBed } from "./sound-synth.ts";
import type { Sonido } from "./sound-synth.ts";
import type { EstiloVideo } from "./style.ts";

export type MusicSource = { tipo: "sintetizada" } | { tipo: "propia"; archivo: string } | { tipo: "ninguna" };

export class NoVoiceError extends Error {
  constructor() {
    super("No encuentro voz en este video, así que no hay a qué ponerle sonido.");
    this.name = "NoVoiceError";
  }
}

export class VoiceTooQuietError extends Error {
  vozLufs: number;
  gananciaDb: number;
  /** The loudness the style asks for. */
  objetivoLufs: number;
  constructor(vozLufs: number, gananciaDb: number, objetivoLufs: number) {
    super(`La voz está muy bajita (${vozLufs} LUFS): para llegar a ${objetivoLufs} habría que subirla ${Math.round(gananciaDb * 10) / 10} dB.`);
    this.name = "VoiceTooQuietError";
    this.vozLufs = vozLufs;
    this.gananciaDb = gananciaDb;
    this.objetivoLufs = objetivoLufs;
  }
}

export class MusicReadError extends Error {
  archivo: string;
  constructor(archivo: string) {
    super(`No pude leer tu música «${basename(archivo)}». Prueba con otro archivo (mp3, wav, m4a, flac u ogg) o usa --sin-musica.`);
    this.name = "MusicReadError";
    this.archivo = archivo;
  }
}

export class VozCortadaFaltaError extends Error {
  constructor(hint = "") {
    super(`No encuentro la voz de los cortes (voz-cortada.wav). Rehaz la pasada 1${hint}.`);
    this.name = "VozCortadaFaltaError";
  }
}

export const VIEJO_FFMPEG = "Tu ffmpeg es muy viejo para mezclar el sonido: instala una versión 4.4 o más nueva.";
export const AVISO_DERECHOS = "La música es tuya: asegúrate de tener los derechos para publicarla.";

const num = z.number();
export const MedicionSchema = z.object({
  version: z.literal(1),
  vozLufs: num,
  efectos: z.object({ whooshDb: num, golpeDb: num }),
  musica: z.object({
    fuente: z.enum(["propia", "sintetizada", "ninguna"]),
    archivo: z.string().nullable(),
    nivelLufs: num.nullable(),
    duckDb: num.nullable(),
  }),
  ganancia: z.object({ gananciaDb: num, margenDb: num, lineal: z.boolean() }),
  intentos: z.array(z.object({ tpObjetivo: num, i: num, tp: num, lra: num, tipo: z.enum(["linear", "dynamic"]).nullable() })),
  final: z.object({ i: num, tp: num, lra: num }),
  cumple: z.boolean(),
  motivos: z.array(z.string()),
  avisos: z.array(z.string()),
});
export type Medicion = z.infer<typeof MedicionSchema>;

/** The mastered mix as PCM (mono-compatible stereo, 48 kHz), before the one AAC encode. */
export const MEZCLA_FINAL_WAV = "mezcla-final.wav";

/** What the audio harness needs: the final PCM mix, the voice it was built from, and where each effect really sits. */
export interface PcmInfo {
  mezclaWav: string;
  vozWav: string;
  efectosWav: string;
  musicaWav: string | null;
  eventos: { t: number; sonido: "whoosh" | "golpe"; inicioS: number; duracionS: number; gananciaDb: number }[];
}

export type RenderResult = Medicion & { pcm: PcmInfo };

const r2 = (n: number) => Math.round(n * 100) / 100;
const toFloat = (s: Int16Array) => Float32Array.from(s, (v) => v / 32768);

const MUSIC_LOOP = { crossfadeS: 0.5, fadeInS: 0.2, fadeOutS: 0.8 };
const SPEECH = { relDb: 15, windowMs: 20 };

function isOldFfmpeg(err: unknown): boolean {
  const text = err instanceof ProcessError ? `${err.message} ${err.stderr}` : err instanceof Error ? err.message : "";
  return /Option 'normalize' not found/i.test(text);
}

async function mixCall(run: RunProcess, bin: string, args: string[]): Promise<string> {
  try {
    return (await run(bin, args)).stderr;
  } catch (err) {
    if (isOldFfmpeg(err)) throw new Error(VIEJO_FFMPEG);
    throw err;
  }
}

const codecCache = new WeakMap<RunProcess, Map<string, Promise<CodecAac>>>();

/** `aac_at` when this ffmpeg lists it (Mac), else `aac`. The probe runs once per runner and binary. */
export function elegirCodecAac(run: RunProcess, ffmpegBin: string): Promise<CodecAac> {
  let porBin = codecCache.get(run);
  if (!porBin) {
    porBin = new Map();
    codecCache.set(run, porBin);
  }
  let p = porBin.get(ffmpegBin);
  if (!p) {
    const mapa = porBin;
    // A probe that itself failed says nothing about the encoders: fall back to `aac` for this call only, probe again next time.
    p = run(ffmpegBin, ["-hide_banner", "-encoders"]).then(
      (r): CodecAac => (listaAacAt(r.stdout) ? "aac_at" : "aac"),
      (): CodecAac => {
        mapa.delete(ffmpegBin);
        return "aac";
      },
    );
    porBin.set(ffmpegBin, p);
  }
  return p;
}

async function readMusic(a: { run: RunProcess; ffmpegBin: string; archivo: string; wav: string; maxS: number }): Promise<Float32Array> {
  try {
    await a.run(a.ffmpegBin, buildMusicDecodeArgs(a.archivo, a.wav, a.maxS));
    const { samples } = parseWav16(await readFile(a.wav));
    if (samples.length === 0) throw new Error("vacío");
    return toFloat(samples);
  } catch {
    throw new MusicReadError(a.archivo);
  }
}

/** How far an attempt is from the master: 0 when it passes; a peak touching the ceiling counts as a small miss. */
function cuantoFalla(c: ReturnType<typeof checkMaster>, toleranciaLu: number): number {
  if (c.cumple) return 0;
  return (c.fallaPico ? Math.max(c.excesoPicoDb, 0.001) : 0) + Math.max(0, Math.abs(c.desvioLu) - toleranciaLu);
}

/**
 * Step 4 of the sound: measure the mix, plan the gain, mix with the video stream copied, verify the finished file, and
 * retry once adjusting what missed; the better attempt is kept under `output`. With `voz: false` (an animated carousel
 * slide) the effects and the music are the whole mix: there is no voice to measure or to protect.
 */
export async function masterMix(a: {
  run: RunProcess;
  ffmpegBin: string;
  video: string;
  /** The cut voice (mono WAV). Required with `voz: true`: the sound pass never reads the voice from an MP4. */
  vozWav?: string | null;
  /** Where the mastered PCM mix lives before the encode (voice mixes only). The best attempt's stays here. */
  mezclaWav?: string;
  efectosWav: string;
  musicaWav: string | null;
  output: string;
  objetivo: Objetivo;
  master: { lufs: number; picoMaxDb: number; toleranciaLu: number; gananciaMaxDb: number };
  voz: boolean;
  /** The video's length: the mixed audio is cut to it (voice mixes only). */
  duracionS?: number;
  /** Tries before keeping the best one. The video passes use 2. */
  maxIntentos?: number;
  /** How the next try's target is chosen after a miss. The video passes use `retryTarget`. */
  reintento?: typeof retryTarget;
}): Promise<{ final: MasterSummary; cumple: boolean; motivos: string[]; intentos: Medicion["intentos"]; ganancia: Medicion["ganancia"]; avisos: string[] }> {
  const master = a.master;
  const avisos: string[] = [];
  const conMusica = a.musicaWav !== null;
  if (a.voz && (!a.vozWav || !a.mezclaWav)) throw new Error("La mezcla con voz necesita la voz cortada y dónde dejar la mezcla en PCM.");
  const base = { video: a.video, voz: a.voz ? a.vozWav! : null, efectos: a.efectosWav, musica: a.musicaWav, ...(a.voz && a.duracionS !== undefined ? { duracionS: a.duracionS } : {}) };
  const codec = a.voz ? await elegirCodecAac(a.run, a.ffmpegBin) : "aac";
  const wavDe = (intento: number) => (intento === 0 ? a.mezclaWav! : a.mezclaWav!.replace(/\.wav$/i, `.intento${intento + 1}.wav`));
  const intentos: Medicion["intentos"] = [];
  let objetivo: Objetivo = a.objetivo;
  let ganancia: Medicion["ganancia"] | null = null;
  // Every attempt keeps its own file, so a worse retry never replaces a better first try.
  const hechos: { archivo: string; final: Medicion["final"]; check: ReturnType<typeof checkMaster> }[] = [];
  const maxIntentos = a.maxIntentos ?? 2;
  const reintento = a.reintento ?? retryTarget;
  const archivoDe = (intento: number) => (intento === 0 ? a.output : a.output.replace(/\.mp4$/i, `.intento${intento + 1}.mp4`));
  const grafo = (medida?: LoudnormMeasure) => buildMixGraph({ musica: conMusica, objetivo, ...(medida ? { medida } : {}), ...(a.voz ? {} : { voz: false }) });
  try {
    for (let intento = 0; intento < maxIntentos; intento++) {
      const medida: LoudnormMeasure = parseLoudnorm(await mixCall(a.run, a.ffmpegBin, buildMeasureArgs({ ...base, graph: grafo() })));
      const plan = planMasterGain({ medida, objetivo, gananciaMaxDb: master.gananciaMaxDb, conLimitador: a.voz });
      if (plan.nivel === "rechazar") {
        if (a.voz) throw new VoiceTooQuietError(medida.inputI, plan.gananciaDb, master.lufs);
        throw new Error(`El sonido salió muy bajito (${medida.inputI} LUFS): para llegar a ${master.lufs} habría que subirlo ${r2(plan.gananciaDb)} dB.`);
      }
      if (intento === 0) {
        ganancia = { gananciaDb: r2(plan.gananciaDb), margenDb: r2(plan.margenDb), lineal: plan.lineal };
        if (a.voz && plan.gananciaDb > GANANCIA_AVISO_DB) {
          avisos.push(`La voz está bajita: tuve que subirla ${r2(plan.gananciaDb)} dB y puede que se note el ruido de fondo.`);
        }
        if (a.voz && !plan.lineal) {
          avisos.push("La voz tiene picos fuertes o está muy baja: para llegar al volumen pedido hubo que comprimirla un poco. Escucha que suene natural.");
        }
      }
      const archivo = archivoDe(intento);
      let mixErr: string;
      if (a.voz) {
        // The mastered mix stays as PCM; the one lossy encode comes after (and the video is copied).
        mixErr = await mixCall(a.run, a.ffmpegBin, buildMixWavArgs({ ...base, graph: grafo(medida), output: wavDe(intento) }));
        await a.run(a.ffmpegBin, buildEncodeArgs({ video: a.video, mezclaWav: wavDe(intento), output: archivo, codec }));
      } else {
        mixErr = await mixCall(a.run, a.ffmpegBin, buildMixArgs({ ...base, graph: grafo(medida), output: archivo }));
      }
      let tipo: "linear" | "dynamic" | null = null;
      try {
        tipo = parseLoudnorm(mixErr).tipo;
      } catch {
        tipo = null;
      }
      const s = parseEbur128((await a.run(a.ffmpegBin, buildVerifyArgs(archivo))).stderr);
      intentos.push({ tpObjetivo: objetivo.tpDb, i: s.i, tp: s.tp, lra: s.lra, tipo });
      const check = checkMaster(s, { lufs: master.lufs, picoMaxDb: master.picoMaxDb, toleranciaLu: master.toleranciaLu });
      hechos.push({ archivo, final: s, check });
      if (check.cumple) break;
      const next = reintento({ objetivo, check });
      if (next === null) break;
      objetivo = { lufs: next.lufs, tpDb: r2(next.tpDb) };
    }
  } catch (err) {
    await Promise.all(Array.from({ length: maxIntentos }, (_, k) => rm(archivoDe(k), { force: true })));
    if (a.voz) await Promise.all(Array.from({ length: maxIntentos }, (_, k) => rm(wavDe(k), { force: true })));
    throw err;
  }
  const mejor = hechos.reduce((x, y) => (cuantoFalla(y.check, master.toleranciaLu) < cuantoFalla(x.check, master.toleranciaLu) ? y : x));
  if (mejor.archivo !== a.output) await rename(mejor.archivo, a.output);
  for (const h of hechos) if (h.archivo !== a.output && h !== mejor) await rm(h.archivo, { force: true });
  if (a.voz) {
    const k = hechos.indexOf(mejor);
    if (k > 0) await rename(wavDe(k), wavDe(0));
    for (let j = 1; j < hechos.length; j++) if (j !== k) await rm(wavDe(j), { force: true });
  }
  return { final: mejor.final, cumple: mejor.check.cumple, motivos: mejor.check.motivos, intentos, ganancia: ganancia!, avisos };
}

export async function renderSound(a: {
  run: RunProcess;
  ffmpegBin: string;
  /** The picture (its audio is never read): the video stream is copied into the output. */
  video: string;
  /** `voz-cortada.wav`: the voice on the cut video's timeline, mono 48 kHz PCM. */
  vozWav: string;
  /** Appended to the missing-WAV error, e.g. `: pnpm run edit <id> --pasada 1`. */
  ayudaPasada1?: string;
  workDir: string;
  output: string;
  duracionS: number;
  eventos: SoundEvent[];
  musica: MusicSource;
  estilo: EstiloVideo;
}): Promise<RenderResult> {
  const son = a.estilo.sonido;
  const n = Math.round(a.duracionS * SAMPLE_RATE);
  const avisos: string[] = [];

  // 1. The voice from the cut WAV, as the mix hears it: mono centred, so both channels carry it and ebur128 adds their powers.
  let vozBytes: Buffer;
  try {
    vozBytes = await readFile(a.vozWav);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") throw new VozCortadaFaltaError(a.ayudaPasada1);
    throw err;
  }
  const mono = toFloat(parseWav16Channels(vozBytes).channels[0] ?? new Int16Array(0));
  const voz = [mono, mono];
  const vozLufs = integratedLufs(voz);
  if (!Number.isFinite(vozLufs)) throw new NoVoiceError();

  // 2. Effects stem: each sound with its momentary max `nivelDb` under the voice, its onset `adelantoMs` before the event.
  const efectos = new Float32Array(n);
  const colocados: PcmInfo["eventos"] = [];
  const cache = new Map<"whoosh" | "golpe", { s: Sonido; gananciaDb: number }>();
  const sonidoDe = (k: "whoosh" | "golpe") => {
    let c = cache.get(k);
    if (!c) {
      const s = SONIDOS[k](son);
      c = { s, gananciaDb: vozLufs - son.efectos.nivelDb - momentaryMaxLufs(s.muestras) };
      cache.set(k, c);
    }
    return c;
  };
  for (const e of a.eventos) {
    const { s, gananciaDb } = sonidoDe(e.sonido);
    const inicio = inicioDeEfecto(e.t, { adelantoMs: son.efectos.adelantoMs, ataqueS: s.ataqueS });
    addInto(efectos, s.muestras, inicio * SAMPLE_RATE, dbToGain(gananciaDb));
    colocados.push({ t: e.t, sonido: e.sonido, inicioS: inicio, duracionS: s.muestras.length / SAMPLE_RATE, gananciaDb });
  }
  const efectosWav = join(a.workDir, "efectos.wav");
  await writeFile(efectosWav, encodeWav16(toPcm16(efectos), SAMPLE_RATE));

  // 3. Music stem: looped to the length, `nivelDb` under the voice, ducked while the voice speaks.
  let musicaWav: string | null = null;
  let musicaInfo: Medicion["musica"] = { fuente: "ninguna", archivo: null, nivelLufs: null, duckDb: null };
  if (a.musica.tipo !== "ninguna") {
    const fuente =
      a.musica.tipo === "sintetizada"
        ? synthBed({ bpm: son.musica.bpm, duracionS: a.duracionS, semilla: son.musica.semilla })
        : await readMusic({ run: a.run, ffmpegBin: a.ffmpegBin, archivo: a.musica.archivo, wav: join(a.workDir, "musica-original.wav"), maxS: a.duracionS + 2 });
    const looped = loopToLength(fuente, n, MUSIC_LOOP);
    const musLufs = integratedLufs(looped);
    if (!Number.isFinite(musLufs)) {
      if (a.musica.tipo === "propia") throw new MusicReadError(a.musica.archivo);
      throw new Error("La base musical salió en silencio.");
    }
    const g = dbToGain(vozLufs - son.musica.nivelDb - musLufs);
    for (let i = 0; i < looped.length; i++) looped[i]! *= g;
    const mask = speechMask(voz, { voiceLufs: vozLufs, ...SPEECH });
    const curve = duckGainDb(mask, {
      windowMs: SPEECH.windowMs,
      nSamples: n,
      duckDb: son.musica.duckDb,
      mantenerMs: son.musica.mantenerMs,
      ataqueMs: son.musica.ataqueMs,
      liberacionMs: son.musica.liberacionMs,
    });
    const ducked = applyGainDb(looped, curve);
    musicaWav = join(a.workDir, "musica.wav");
    await writeFile(musicaWav, encodeWav16(toPcm16(ducked), SAMPLE_RATE));
    musicaInfo = {
      fuente: a.musica.tipo,
      archivo: a.musica.tipo === "propia" ? a.musica.archivo : null,
      nivelLufs: r2(integratedLufs(ducked)),
      duckDb: son.musica.duckDb,
    };
    if (a.musica.tipo === "propia") avisos.push(AVISO_DERECHOS);
  } else {
    await rm(join(a.workDir, "musica.wav"), { force: true });
  }

  // 4. Measure, mix to PCM, encode once, verify; one retry on a miss.
  const mezclaWav = join(a.workDir, MEZCLA_FINAL_WAV);
  const m = await masterMix({
    run: a.run,
    ffmpegBin: a.ffmpegBin,
    video: a.video,
    vozWav: a.vozWav,
    mezclaWav,
    efectosWav,
    musicaWav,
    output: a.output,
    objetivo: objetivoDe(son),
    master: { lufs: son.master.lufs, picoMaxDb: son.master.picoMaxDb, toleranciaLu: son.master.toleranciaLu, gananciaMaxDb: son.master.gananciaMaxDb },
    voz: true,
    duracionS: a.duracionS,
  });
  avisos.push(...m.avisos);
  const { intentos, ganancia, final } = m;
  const check = { cumple: m.cumple, motivos: m.motivos };
  if (intentos.some((x) => x.tipo === "dynamic") && ganancia?.lineal) {
    avisos.push("El volumen se ajustó con compresión en algún momento: escucha que la voz suene natural.");
  }

  return {
    version: 1,
    vozLufs: r2(vozLufs),
    efectos: {
      whooshDb: r2(sonidoDe("whoosh").gananciaDb),
      golpeDb: r2(sonidoDe("golpe").gananciaDb),
    },
    musica: musicaInfo,
    ganancia,
    intentos,
    final,
    cumple: check.cumple,
    motivos: check.motivos,
    avisos,
    pcm: { mezclaWav, vozWav: a.vozWav, efectosWav, musicaWav, eventos: colocados },
  };
}
