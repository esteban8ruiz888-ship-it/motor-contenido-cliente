import { rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { encodeWav16 } from "../../edit/audio.ts";
import { ms, seg } from "../../edit/piezas/util.ts";
import { SAMPLE_RATE, addInto, dbToGain, integratedLufs, momentaryMaxLufs, toPcm16 } from "../../edit/sound-dsp.ts";
import { inicioDeEfecto, rangoDeEventos } from "../../edit/sound-events.ts";
import { objetivoDe, retryCorrigiendo, type MasterSummary } from "../../edit/sound-mix.ts";
import { masterMix } from "../../edit/sound-render.ts";
import { SONIDOS, synthBed, type Sonido } from "../../edit/sound-synth.ts";
import type { RunProcess } from "../../edit/proc.ts";
import type { EstiloVideo } from "../../edit/style.ts";
import type { LaminaPlan } from "./plan.ts";

/**
 * Working level of the music bed before the master. A slide has no voice, so the bed is the loudness reference: the
 * effects sit `carrusel.sonido.efectosDb` above it and the master lifts the whole mix to the style's target.
 */
export const NIVEL_BASE_LUFS = -18;
/** Mixes tried before giving up on the sound version of a slide: each one corrects by what the last one measured. */
export const INTENTOS_MASTER = 4;
/**
 * Headroom the peak limiter leaves under the master's true-peak target: room for the peaks between samples, the AAC
 * encode, and the loudness correction of a retry (loudnorm and ebur128 disagree by most of a LU on a 4 s clip).
 */
export const MARGEN_LIMITADOR_DB = 2;
/** The limiter starts lowering this long before a peak, and lets go over this long after it. */
const ATAQUE_S = 0.005;
const RELEVO_S = 0.06;
/** How much of the bed's head is blended with what follows its end, so the loop point has no click. */
const CRUCE_LOOP_S = 0.02;

type Efecto = "whoosh" | "golpe";

/** The sounds of one slide: a whoosh when the title enters (or the first block), a hit when a figure enters. */
export function eventosDeLamina(p: LaminaPlan, estilo: EstiloVideo): { eventos: { t: number; sonido: Efecto }[]; avisos: string[] } {
  const ef = estilo.sonido.efectos;
  const avisos: string[] = [];
  const visibles = p.bloques.filter((b) => b.tipo !== "marca");
  const titulo = visibles.find((b) => b.tipo === "titulo") ?? visibles[0];
  const cifra = visibles.find((b) => b.tipo === "cifra");
  const todos: { t: number; sonido: Efecto }[] = [];
  if (titulo) todos.push({ t: ms(titulo.entradaS), sonido: "whoosh" });
  if (cifra) todos.push({ t: ms(cifra.entradaS), sonido: "golpe" });

  const rango = rangoDeEventos({ duracionS: p.duracionS, adelantoMs: ef.adelantoMs });
  const dentro = todos.filter((e) => {
    const largo = SONIDOS[e.sonido](estilo.sonido).muestras.length / SAMPLE_RATE;
    if (e.t < rango.min) {
      avisos.push(`Quité el ${e.sonido} de la lámina ${p.indice + 1} en ${seg(e.t)} s: tendría que sonar antes de que empiece.`);
      return false;
    }
    if (e.t >= rango.max || e.t + largo > p.finS) {
      avisos.push(`Quité el ${e.sonido} de la lámina ${p.indice + 1} en ${seg(e.t)} s: no termina antes del final de la lámina.`);
      return false;
    }
    return true;
  });
  // Two sounds too close: the hit of the figure stays.
  const golpe = dentro.find((e) => e.sonido === "golpe");
  const whoosh = dentro.find((e) => e.sonido === "whoosh");
  if (golpe && whoosh && Math.abs(golpe.t - whoosh.t) < ef.separacionMinS) return { eventos: [golpe], avisos };
  return { eventos: dentro.sort((a, b) => a.t - b.t), avisos };
}

/** `n` samples of `src` (which has at least `n + cruce`) whose head is crossfaded with what follows sample `n`: a seamless loop. */
export function cerrarLoop(src: Float32Array, n: number, cruce: number): Float32Array {
  const y = Float32Array.from(src.subarray(0, n));
  const c = Math.min(cruce, n, Math.max(0, src.length - n));
  for (let j = 0; j < c; j++) {
    const w = Math.sin(((j + 0.5) / c) * (Math.PI / 2)) ** 2;
    y[j] = src[j]! * w + src[n + j]! * (1 - w);
  }
  return y;
}

const r2 = (n: number) => Math.round(n * 100) / 100;

/**
 * A look-ahead peak limiter on the sum of the two stems: where effects + bed would pass `techo` (linear), both stems get
 * the same gain, which ramps down over `ATAQUE_S` before the peak and back up over `RELEVO_S`, so their sum stays under
 * `techo` and their balance is kept. Without a voice, the bed's kick and the hit carry more peak than −14 LUFS allows
 * under −1.5 dBTP; trimming those tips lets the master stay a plain gain. Pure.
 */
export function limitarMezcla(efectos: Float32Array, cama: Float32Array, techo: number): { efectos: Float32Array; cama: Float32Array; reduccionDb: number } {
  const n = efectos.length;
  const env = new Float32Array(n).fill(1);
  let hay = false;
  for (let i = 0; i < n; i++) {
    const m = Math.abs(efectos[i]! + (cama[i] ?? 0));
    if (m > techo) {
      env[i] = techo / m;
      hay = true;
    }
  }
  if (!hay) return { efectos: Float32Array.from(efectos), cama: Float32Array.from(cama), reduccionDb: 0 };
  const ataque = Math.max(1, Math.round(ATAQUE_S * SAMPLE_RATE));
  const relevo = Math.max(1, Math.round(RELEVO_S * SAMPLE_RATE));
  // Backwards: reach each sample's gain `ataque` samples early, in a straight ramp; forwards: rise no faster than the
  // release. Twice round, because the slide loops: a peak at the start is prepared at the end and the gain has no step there.
  for (let k = 2 * n - 2; k >= 0; k--) env[k % n] = Math.min(env[k % n]!, env[(k + 1) % n]! + 1 / ataque);
  for (let k = 1; k < 2 * n; k++) env[k % n] = Math.min(env[k % n]!, env[(k - 1) % n]! + 1 / relevo);
  const e = new Float32Array(n);
  const c = new Float32Array(n);
  let min = 1;
  for (let i = 0; i < n; i++) {
    e[i] = efectos[i]! * env[i]!;
    c[i] = (cama[i] ?? 0) * env[i]!;
    if (env[i]! < min) min = env[i]!;
  }
  return { efectos: e, cama: c, reduccionDb: r2(-20 * Math.log10(min)) };
}

/**
 * Writes the slide's two stems (each exactly the slide's length), masters them over the silent MP4 with the video
 * copied, and leaves the result under `output` through a temp name. Only a master that lands on the style's loudness
 * (within the carousel's tolerance, measured on the finished file) with its true peak under the ceiling replaces
 * `output`; otherwise `cumple` is false and `output` is left untouched.
 */
export async function sonorizarLamina(a: {
  run: RunProcess;
  ffmpegBin: string;
  video: string;
  workDir: string;
  output: string;
  plan: LaminaPlan;
  estilo: EstiloVideo;
}): Promise<{ medicion: { final: MasterSummary; cumple: boolean; motivos: string[]; avisos: string[]; nivelEfectosDb: { whoosh: number; golpe: number } } }> {
  const son = a.estilo.sonido;
  const p = a.plan;
  const n = Math.round((p.frames / 30) * SAMPLE_RATE);
  const avisos: string[] = [];

  // Music bed: whole bars (the plan's length), made a little longer so its end can be blended into its head.
  const cruce = Math.round(CRUCE_LOOP_S * SAMPLE_RATE);
  const cama = cerrarLoop(synthBed({ bpm: son.musica.bpm, duracionS: (n + cruce) / SAMPLE_RATE, semilla: son.musica.semilla }), n, cruce);
  const camaLufs = integratedLufs(cama);
  if (!Number.isFinite(camaLufs)) throw new Error("La base musical salió en silencio.");
  const gCama = dbToGain(NIVEL_BASE_LUFS - camaLufs);
  for (let i = 0; i < cama.length; i++) cama[i]! *= gCama;

  // Effects: their momentary max `efectosDb` above the bed.
  const efectos = new Float32Array(n);
  const niveles: Record<Efecto, { s: Sonido; db: number }> = {
    whoosh: { s: SONIDOS.whoosh(son), db: 0 },
    golpe: { s: SONIDOS.golpe(son), db: 0 },
  };
  for (const k of ["whoosh", "golpe"] as const) niveles[k].db = NIVEL_BASE_LUFS + a.estilo.carrusel.sonido.efectosDb - momentaryMaxLufs(niveles[k].s.muestras);
  const ev = eventosDeLamina(p, a.estilo);
  avisos.push(...ev.avisos);
  for (const e of ev.eventos) {
    const { s, db } = niveles[e.sonido];
    const inicio = inicioDeEfecto(e.t, { adelantoMs: son.efectos.adelantoMs, ataqueS: s.ataqueS });
    addInto(efectos, s.muestras, inicio * SAMPLE_RATE, dbToGain(db));
  }
  // Nothing may sound on the frames after the last one: the loop starts there.
  efectos.fill(0, Math.ceil(p.finS * SAMPLE_RATE));

  // Room for the master: the mix's peak at most (target peak − target loudness − margin) over its own loudness, measured
  // as ffmpeg will hear it (the mono stems become two equal channels).
  const objetivo = objetivoDe(son);
  // Limiting lowers the loudness a little, so the ceiling is measured again (a few rounds settle it).
  for (let ronda = 0; ronda < 4; ronda++) {
    const mezcla = Float32Array.from(efectos, (v, i) => v + cama[i]!);
    const techo = dbToGain(integratedLufs([mezcla, mezcla]) + (objetivo.tpDb - objetivo.lufs) - MARGEN_LIMITADOR_DB);
    const limitado = limitarMezcla(efectos, cama, techo * 0.99);
    if (limitado.reduccionDb === 0) break;
    efectos.set(limitado.efectos);
    cama.set(limitado.cama);
  }

  const efectosWav = join(a.workDir, "efectos.wav");
  const musicaWav = join(a.workDir, "musica.wav");
  await writeFile(efectosWav, encodeWav16(toPcm16(efectos), SAMPLE_RATE));
  await writeFile(musicaWav, encodeWav16(toPcm16(cama), SAMPLE_RATE));

  const tmp = a.output.replace(/\.mp4$/i, ".son.tmp.mp4");
  try {
    const m = await masterMix({
      run: a.run,
      ffmpegBin: a.ffmpegBin,
      video: a.video,
      efectosWav,
      musicaWav,
      output: tmp,
      objetivo,
      master: { lufs: son.master.lufs, picoMaxDb: son.master.picoMaxDb, toleranciaLu: a.estilo.carrusel.sonido.toleranciaLu, gananciaMaxDb: son.master.gananciaMaxDb },
      voz: false,
      maxIntentos: INTENTOS_MASTER,
      reintento: retryCorrigiendo,
    });
    // A version that misses the loudness or the peak ceiling is not delivered: the silent MP4 stays as it was.
    if (m.cumple) await rename(tmp, a.output);
    else await rm(tmp, { force: true });
    return {
      medicion: {
        final: m.final,
        cumple: m.cumple,
        motivos: m.motivos,
        avisos: [...avisos, ...m.avisos],
        nivelEfectosDb: { whoosh: r2(niveles.whoosh.db), golpe: r2(niveles.golpe.db) },
      },
    };
  } catch (err) {
    await rm(tmp, { force: true });
    throw err;
  }
}
