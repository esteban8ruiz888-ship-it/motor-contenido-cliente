/**
 * Pure sound helpers for pass 5: a BS.1770 loudness meter, the speech mask and ducking curve of the music, and the small
 * sample operations the stems are built with. Every stem is mono `Float32Array` at 48 kHz; the meter and the speech
 * mask also take channels (their powers add up). No `Math.max(...x)` over samples: a take has millions of them and a
 * spread would overflow the stack.
 */

export const SAMPLE_RATE = 48000;

const BLOCK = (SAMPLE_RATE * 400) / 1000;
const HOP = (SAMPLE_RATE * 100) / 1000;

type Coefs = [number, number, number];

// BS.1770 K-weighting at 48 kHz: a high shelf (the head) followed by a high-pass (RLB). Published constants.
const SHELF_B: Coefs = [1.53512485958697, -2.69169618940638, 1.19839281085285];
const SHELF_A: Coefs = [1, -1.69065929318241, 0.73248077421585];
const HP_B: Coefs = [1, -2, 1];
const HP_A: Coefs = [1, -1.99004745483398, 0.99007225036621];

function biquad(x: ArrayLike<number>, b: Coefs, a: Coefs): Float64Array {
  const y = new Float64Array(x.length);
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const x0 = x[i]!;
    const y0 = b[0] * x0 + b[1] * x1 + b[2] * x2 - a[1] * y1 - a[2] * y2;
    y[i] = y0;
    x2 = x1;
    x1 = x0;
    y2 = y1;
    y1 = y0;
  }
  return y;
}

function kWeight64(x: Float32Array): Float64Array {
  return biquad(biquad(x, SHELF_B, SHELF_A), HP_B, HP_A);
}

export function kWeight(x: Float32Array): Float32Array {
  return Float32Array.from(kWeight64(x));
}

const lufsOfMeanSquare = (ms: number) => -0.691 + 10 * Math.log10(ms);

/** One signal, or its channels (left, right…). Channel powers add up, as ebur128 does for L and R. */
export type Senal = Float32Array | Float32Array[];
const canales = (x: Senal): Float32Array[] => (Array.isArray(x) ? x : [x]);

/** LUFS of each 400 ms block, hop 100 ms. A signal shorter than one block is zero-padded to one block. */
export function blockLoudness(x: Senal): number[] {
  const ks = canales(x).map(kWeight64);
  const len = Math.max(0, ...ks.map((k) => k.length));
  const n = Math.max(len, BLOCK);
  const cum = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) {
    let p = 0;
    for (const k of ks) if (i < k.length) p += k[i]! * k[i]!;
    cum[i + 1] = cum[i]! + p;
  }
  const out: number[] = [];
  for (let start = 0; start + BLOCK <= n; start += HOP) out.push(lufsOfMeanSquare((cum[start + BLOCK]! - cum[start]!) / BLOCK));
  return out;
}

const meanPowerLufs = (blocks: number[]) => {
  let sum = 0;
  for (const l of blocks) sum += 10 ** ((l + 0.691) / 10);
  return lufsOfMeanSquare(sum / blocks.length);
};

/** Integrated loudness: absolute gate −70 LUFS, relative gate −10 LU. `-Infinity` when nothing passes. */
export function integratedLufs(x: Senal): number {
  const blocks = blockLoudness(x).filter((l) => l > -70);
  if (blocks.length === 0) return -Infinity;
  const rel = meanPowerLufs(blocks) - 10;
  const gated = blocks.filter((l) => l > rel);
  if (gated.length === 0) return -Infinity;
  return meanPowerLufs(gated);
}

/** The loudest 400 ms block, as ebur128's «momentary max». */
export function momentaryMaxLufs(x: Senal): number {
  let best = -Infinity;
  for (const l of blockLoudness(x)) if (l > best) best = l;
  return best;
}

export function peakDb(x: Float32Array): number {
  let m = 0;
  for (let i = 0; i < x.length; i++) {
    const v = Math.abs(x[i]!);
    if (v > m) m = v;
  }
  return 20 * Math.log10(m);
}

/**
 * One flag per window: 1 when the window's mean power (in LUFS-like dB, channel powers added) is at least
 * `voiceLufs − relDb`.
 */
export function speechMask(voice: Senal, a: { voiceLufs: number; relDb: number; windowMs: number }): Uint8Array {
  const chs = canales(voice);
  const len = Math.max(0, ...chs.map((c) => c.length));
  const w = Math.max(1, Math.round((a.windowMs * SAMPLE_RATE) / 1000));
  const nWin = Math.ceil(len / w);
  const mask = new Uint8Array(nWin);
  const umbral = a.voiceLufs - a.relDb;
  for (let k = 0; k < nWin; k++) {
    const end = Math.min(len, (k + 1) * w);
    let sum = 0;
    for (const c of chs) for (let i = k * w; i < Math.min(end, c.length); i++) sum += c[i]! * c[i]!;
    const ms = sum / (end - k * w);
    mask[k] = ms > 0 && lufsOfMeanSquare(ms) >= umbral ? 1 : 0;
  }
  return mask;
}

/**
 * Per-sample music gain in dB (≤ 0). Gaps in the speech shorter than `mantenerMs` stay ducked; then a one-pole follower
 * in dB moves towards `−duckDb` while there is speech (attack) and back to 0 when there is not (release).
 */
export function duckGainDb(
  mask: Uint8Array,
  a: { windowMs: number; nSamples: number; duckDb: number; mantenerMs: number; ataqueMs: number; liberacionMs: number },
): Float32Array {
  const filled = Uint8Array.from(mask);
  let lastSpeech = -1;
  for (let k = 0; k < filled.length; k++) {
    if (!mask[k]) continue;
    const gap = k - lastSpeech - 1;
    if (lastSpeech >= 0 && gap > 0 && gap * a.windowMs < a.mantenerMs) {
      for (let j = lastSpeech + 1; j < k; j++) filled[j] = 1;
    }
    lastSpeech = k;
  }
  const coef = (ms: number) => (ms <= 0 ? 1 : 1 - Math.exp(-1 / ((ms * SAMPLE_RATE) / 1000)));
  const att = coef(a.ataqueMs);
  const rel = coef(a.liberacionMs);
  const w = (a.windowMs * SAMPLE_RATE) / 1000;
  const out = new Float32Array(a.nSamples);
  let g = 0;
  for (let i = 0; i < a.nSamples; i++) {
    const k = Math.floor(i / w);
    const target = k < filled.length && filled[k] ? -a.duckDb : 0;
    g += (target < g ? att : rel) * (target - g);
    out[i] = Math.min(0, Math.max(-a.duckDb, g));
  }
  return out;
}

export function dbToGain(db: number): number {
  return 10 ** (db / 20);
}

export function applyGainDb(x: Float32Array, gainDb: Float32Array): Float32Array {
  const y = new Float32Array(x.length);
  for (let i = 0; i < x.length; i++) y[i] = x[i]! * dbToGain(gainDb[i] ?? 0);
  return y;
}

/**
 * Exactly `n` samples from `src`: cut when longer, repeated with an equal-power crossfade when shorter, faded in and out
 * at the ends. An empty source gives silence.
 */
export function loopToLength(src: Float32Array, n: number, a: { crossfadeS: number; fadeInS: number; fadeOutS: number }): Float32Array {
  const y = new Float32Array(n);
  if (src.length === 0 || n <= 0) return y;
  if (src.length >= n) {
    y.set(src.subarray(0, n));
  } else {
    const cf = Math.max(0, Math.min(Math.round(a.crossfadeS * SAMPLE_RATE), Math.floor(src.length / 2)));
    const step = src.length - cf;
    for (let start = 0; start < n; start += step) {
      for (let j = 0; j < src.length && start + j < n; j++) {
        let v = src[j]!;
        if (start > 0 && j < cf) v *= Math.sin(((j + 0.5) / cf) * (Math.PI / 2));
        if (j >= step && start + step < n) v *= Math.cos(((j - step + 0.5) / cf) * (Math.PI / 2));
        y[start + j]! += v;
      }
    }
  }
  const fin = Math.min(n, Math.round(a.fadeInS * SAMPLE_RATE));
  for (let i = 0; i < fin; i++) y[i]! *= i / fin;
  const fout = Math.min(n, Math.round(a.fadeOutS * SAMPLE_RATE));
  for (let i = 0; i < fout; i++) y[n - 1 - i]! *= i / fout;
  return y;
}

/** The fade-in a sound gets when its head is trimmed: cutting into a swell would otherwise start with a click. */
export const ENTRADA_RECORTE_MS = 8;

/**
 * Adds `src·gain` into `dst` at `startSample`. A negative start trims the head of `src` and fades the rest in over
 * `ENTRADA_RECORTE_MS`; what falls past `dst` is dropped.
 */
export function addInto(dst: Float32Array, src: Float32Array, startSample: number, gain: number): void {
  const start = Math.round(startSample);
  const from = Math.max(0, -start);
  const fade = from > 0 ? Math.round((ENTRADA_RECORTE_MS * SAMPLE_RATE) / 1000) : 0;
  for (let j = from; j < src.length; j++) {
    const i = start + j;
    if (i >= dst.length) break;
    const k = j - from;
    dst[i]! += src[j]! * gain * (k < fade ? k / fade : 1);
  }
}

export function toPcm16(x: Float32Array): Int16Array {
  const y = new Int16Array(x.length);
  for (let i = 0; i < x.length; i++) {
    const v = Math.round(x[i]! * 32767);
    y[i] = Number.isNaN(v) ? 0 : Math.max(-32768, Math.min(32767, v));
  }
  return y;
}
