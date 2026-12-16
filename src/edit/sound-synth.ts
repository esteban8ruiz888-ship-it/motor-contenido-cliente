/**
 * Our own sounds for pass 5, synthesised from a seed: a whoosh, a soft hit (golpe) and an energetic music bed. Pure and
 * deterministic (no `Math.random`, no clock): the same numbers always give the same samples, so a render is reproducible
 * and no third-party audio is ever needed. Mono, 48 kHz.
 */
import { SAMPLE_RATE } from "./sound-dsp.ts";
import type { SonidoEstilo } from "./style.ts";

const SR = SAMPLE_RATE;
const PICO_DB = -3;

/** A small seeded PRNG (mulberry32): uniform in [0, 1). */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface Sonido {
  /** Peak-normalised to −3.0 dBFS. */
  muestras: Float32Array;
  /** Time from the first sample to the onset (see `onsetS`). */
  ataqueS: number;
}

function normalize(x: Float64Array): Float32Array {
  let m = 0;
  for (let i = 0; i < x.length; i++) {
    const v = Math.abs(x[i]!);
    if (v > m) m = v;
  }
  const g = m > 0 ? 10 ** (PICO_DB / 20) / m : 0;
  const y = new Float32Array(x.length);
  for (let i = 0; i < x.length; i++) y[i] = x[i]! * g;
  return y;
}

/** First time (1 ms resolution) at which the 10 ms RMS envelope (hop 1 ms) reaches half (−6 dB) of its maximum. */
export function onsetS(x: Float32Array): number {
  const win = Math.round(0.01 * SR);
  const hop = Math.round(0.001 * SR);
  const cum = new Float64Array(x.length + 1);
  for (let i = 0; i < x.length; i++) cum[i + 1] = cum[i]! + x[i]! * x[i]!;
  const env: number[] = [];
  for (let s = 0; s < x.length; s += hop) {
    const e = Math.min(x.length, s + win);
    env.push(Math.sqrt((cum[e]! - cum[s]!) / win));
  }
  let max = 0;
  for (const v of env) if (v > max) max = v;
  if (max === 0) return 0;
  for (let k = 0; k < env.length; k++) if (env[k]! >= max / 2) return k / 1000;
  return 0;
}

const sonido = (x: Float64Array): Sonido => {
  const muestras = normalize(x);
  return { muestras, ataqueS: onsetS(muestras) };
};

/**
 * Whoosh: white noise through a Chamberlin state-variable band-pass whose centre sweeps exponentially from `graveHz` to
 * `agudoHz` (Q 2.2), shaped by a swell (sin² rise to 62 % of the length, cos² fall).
 */
export function synthWhoosh(a: { duracionS: number; graveHz: number; agudoHz: number; semilla: number }): Sonido {
  const n = Math.round(a.duracionS * SR);
  const rnd = mulberry32(a.semilla);
  const q = 1 / 2.2;
  const x = new Float64Array(n);
  let low = 0;
  let band = 0;
  for (let i = 0; i < n; i++) {
    const p = i / n;
    const fc = a.graveHz * (a.agudoHz / a.graveHz) ** p;
    const f = 2 * Math.sin((Math.PI * fc) / SR);
    const input = rnd() * 2 - 1;
    low += f * band;
    const high = input - low - q * band;
    band += f * high;
    const env = p < 0.62 ? Math.sin((Math.PI / 2) * (p / 0.62)) ** 2 : Math.cos((Math.PI / 2) * ((p - 0.62) / 0.38)) ** 2;
    x[i] = band * env;
  }
  return sonido(x);
}

/** Golpe: a sine thump whose pitch drops (48 + 90·e^(−t/35 ms) Hz) with an e^(−t/110 ms) decay, plus a 4 ms click, faded out at the end. */
export function synthGolpe(a: { duracionS: number; semilla: number }): Sonido {
  const n = Math.round(a.duracionS * SR);
  const rnd = mulberry32(a.semilla);
  const x = new Float64Array(n);
  const clickN = Math.round(0.004 * SR);
  let phase = 0;
  let prevNoise = 0;
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    phase += (2 * Math.PI * (48 + 90 * Math.exp(-t / 0.035))) / SR;
    let v = Math.sin(phase) * Math.exp(-t / 0.11);
    if (i < clickN) {
      const noise = rnd() * 2 - 1;
      v += 0.35 * ((noise - prevNoise) / 2) * (1 - i / clickN) ** 2;
      prevNoise = noise;
    }
    // The e^(−t/110 ms) decay alone leaves the tail at −24 dB at 0.3 s: a cos² fade over the last 60 % makes it die out.
    const p = i / n;
    x[i] = p < 0.4 ? v : v * Math.cos((Math.PI / 2) * ((p - 0.4) / 0.6)) ** 2;
  }
  return sonido(x);
}

const BAJOS_HZ = [55, 55, 65.41, 49];

/**
 * An energetic bed: kick on every beat, clap on beats 2 and 4, hats on the off-beat eighths, a saw+sine bass on every
 * eighth with one root per bar. Never slow: under 100 BPM it refuses.
 */
export function synthBed(a: { bpm: number; duracionS: number; semilla: number }): Float32Array {
  if (a.bpm < 100) throw new RangeError("la música no puede ser lenta (mínimo 100 BPM)");
  const n = Math.round(a.duracionS * SR);
  const rnd = mulberry32(a.semilla);
  const beat = 60 / a.bpm;
  const eighth = beat / 2;
  const x = new Float64Array(n);
  let kickPhase = 0;
  let lastBeat = -1;
  let hpPrev = 0;
  let bassPhase = 0;
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    const b = Math.floor(t / beat);
    const tb = t - b * beat;
    if (b !== lastBeat) {
      kickPhase = 0;
      lastBeat = b;
    }
    kickPhase += (2 * Math.PI * (45 + 110 * Math.exp(-tb / 0.04))) / SR;
    let v = Math.sin(kickPhase) * Math.exp(-tb / 0.09);

    const noise = rnd() * 2 - 1;
    const hp = noise - hpPrev;
    hpPrev = noise;
    const enBarra = b % 4;
    if (enBarra === 1 || enBarra === 3) v += 0.45 * noise * Math.exp(-tb / 0.06);
    const e = Math.floor(t / eighth);
    const te = t - e * eighth;
    if (e % 2 === 1) v += 0.12 * hp * Math.exp(-te / 0.02);

    const root = BAJOS_HZ[Math.floor(b / 4) % BAJOS_HZ.length]!;
    bassPhase += root / SR;
    const frac = bassPhase - Math.floor(bassPhase);
    const bass = 0.5 * (2 * frac - 1) + 0.5 * Math.sin(2 * Math.PI * bassPhase);
    v += 0.3 * bass * Math.exp(-te / 0.15);
    x[i] = v;
  }
  return normalize(x);
}

/** Each sound built from the style's numbers. One more synthesised sound is one more entry here. */
export const SONIDOS: { whoosh: (e: SonidoEstilo) => Sonido; golpe: (e: SonidoEstilo) => Sonido } = {
  whoosh: (e) => synthWhoosh(e.efectos.whoosh),
  golpe: (e) => synthGolpe(e.efectos.golpe),
};
