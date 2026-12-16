import { energyWindows } from "./audio.ts";
import { mergeIntervals, subtractIntervals } from "./interval.ts";
import type { Interval } from "./interval.ts";
import { CUT_DEFAULTS } from "./params.ts";
import type { CutParams } from "./params.ts";
import type { Word } from "./schemas.ts";
import { SAMPLE_RATE, toPcm16 } from "./sound-dsp.ts";

/**
 * Digital silence for the gaps between words, and the checks on the cut voice. Everything here is pure and works on
 * mono `Float32Array` at 48 kHz (the voice of `voz.wav`), on the take timeline unless said otherwise.
 */

const at = (s: number) => Math.round(s * SAMPLE_RATE);

/**
 * Every gap between two consecutive words that stay, longer than `silenciarHuecoDesdeS`, restricted to what is left
 * of it inside the kept segments (a gap Whisper did not transcribe may hide background talk).
 */
export function computeSilencios(a: {
  words: Word[];
  removedIdx: ReadonlySet<number>;
  keep: Interval[];
  params?: Pick<CutParams, "silenciarHuecoDesdeS"> & Partial<Pick<CutParams, "silencioMargenS">>;
}): Interval[] {
  const minimo = (a.params ?? CUT_DEFAULTS).silenciarHuecoDesdeS;
  const margen = a.params?.silencioMargenS ?? CUT_DEFAULTS.silencioMargenS;
  const kept = a.words.filter((w) => !a.removedIdx.has(w.i));
  const out: Interval[] = [];
  for (let k = 1; k < kept.length; k++) {
    const gap = { inicio: kept[k - 1]!.fin, fin: kept[k]!.inicio };
    if (gap.fin - gap.inicio <= minimo) continue;
    for (const s of a.keep) {
      const inicio = Math.max(gap.inicio + margen, s.inicio);
      const fin = Math.min(gap.fin - margen, s.fin);
      if (fin - inicio >= MIN_SILENCIO_S) out.push({ inicio, fin });
    }
  }
  return out;
}

/** A silenced stretch shorter than this is not worth it (seconds). */
const MIN_SILENCIO_S = 0.05;

/**
 * Hand-edited silences (`plan.silencios`) get the same margin: whatever of them falls within `silencioMargenS` of a word
 * that stays (or inside it) is left out, and what remains shorter than 0.05 s is dropped.
 */
export function protegerSilencios(
  silencios: Interval[],
  words: Word[],
  removedIdx: ReadonlySet<number>,
  params: Pick<CutParams, "silencioMargenS"> = CUT_DEFAULTS,
): Interval[] {
  const m = params.silencioMargenS;
  const palabras = words.filter((w) => !removedIdx.has(w.i)).map((w) => ({ inicio: w.inicio - m, fin: w.fin + m }));
  return subtractIntervals(mergeIntervals(silencios), palabras).filter((s) => s.fin - s.inicio >= MIN_SILENCIO_S);
}

/** A copy of the voice with the given stretches at exactly zero; the ramps (down at the start, up at the end) stay inside each stretch. */
export function silenciarVoz(voz: Float32Array, silencios: Interval[], params: Pick<CutParams, "silencioRampaMs"> = CUT_DEFAULTS): Float32Array {
  const y = Float32Array.from(voz);
  for (const s of mergeIntervals(silencios)) {
    const a = Math.max(0, at(s.inicio));
    const b = Math.min(y.length, at(s.fin));
    if (b <= a) continue;
    const rampa = Math.max(1, Math.min(at(params.silencioRampaMs / 1000), Math.floor((b - a) / 2)));
    for (let i = a; i < b; i++) {
      const bajada = i - a < rampa ? 1 - (i - a + 1) / (rampa + 1) : 1;
      const subida = b - 1 - i < rampa ? 1 - (b - i) / (rampa + 1) : 1;
      // Inside both ramps (a very short stretch) the lower of the two wins; the middle is exactly zero.
      y[i] = i - a < rampa || b - 1 - i < rampa ? y[i]! * Math.min(bajada, subida) : 0;
    }
  }
  return y;
}

/** The voice of the kept segments one after another, with the same short fades the video cut puts on the audio. */
export function cortarVoz(voz: Float32Array, keep: Interval[], params: Pick<CutParams, "fadeMs"> = CUT_DEFAULTS): Float32Array {
  const largos = keep.map((s) => Math.max(0, at(s.fin - s.inicio)));
  const y = new Float32Array(largos.reduce((n, l) => n + l, 0));
  let o = 0;
  keep.forEach((s, k) => {
    const n = largos[k]!;
    const desde = at(s.inicio);
    const fade = Math.min(at(params.fadeMs / 1000), Math.floor(n / 2));
    for (let j = 0; j < n; j++) {
      let g = 1;
      if (j < fade) g = (j + 1) / (fade + 1);
      else if (n - 1 - j < fade) g = (n - j) / (fade + 1);
      y[o + j] = (voz[desde + j] ?? 0) * g;
    }
    o += n;
  });
  return y;
}

/** Stretches of the (cut) voice without voice (energy under `noiseDb`) that are longer than `vacioMaxS`, in order. */
export function vaciosDeVoz(voz: Float32Array, params: Pick<CutParams, "windowMs" | "noiseDb" | "vacioMaxS"> = CUT_DEFAULTS): Interval[] {
  const { db } = energyWindows(toPcm16(voz), SAMPLE_RATE, params.windowMs);
  const total = voz.length / SAMPLE_RATE;
  const w = params.windowMs / 1000;
  const out: Interval[] = [];
  let ini = -1;
  const cerrar = (k: number) => {
    const run = { inicio: ini * w, fin: Math.min(total, k * w) };
    if (run.fin - run.inicio > params.vacioMaxS + 1e-9) out.push(run);
    ini = -1;
  };
  db.forEach((d, k) => {
    if (d < params.noiseDb) {
      if (ini < 0) ini = k;
    } else if (ini >= 0) cerrar(k);
  });
  if (ini >= 0) cerrar(db.length);
  return out;
}
