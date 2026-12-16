import type { Interval } from "./interval.ts";
import { TIMING_DEFAULTS } from "./params.ts";
import type { TimingParams } from "./params.ts";
import type { FineEnvelope } from "./voice-runs.ts";
import { wordWeight } from "./word-weights.ts";

export interface RunWord {
  texto: string;
  /** Absolute seconds: the mean DTW time of the word's tokens. */
  ancla?: number;
}

export interface PlacedWord {
  texto: string;
  inicio: number;
  fin: number;
}

/**
 * Places the words of one voiced run: each start comes from the word's DTW anchor (or from its share of the
 * run when there is none), is moved a little to the nearest rising energy edge, and each word ends where the
 * next begins. Same count and order as the input, always; starts strictly increase inside the run.
 */
export function placeWordsInRun(words: RunWord[], run: Interval, env: FineEnvelope, timing: TimingParams = TIMING_DEFAULTS): PlacedWord[] {
  const n = words.length;
  if (n === 0) return [];
  const dur = run.fin - run.inicio;
  const weights = words.map((w) => wordWeight(w.texto, timing.lettersWeight));
  const total = weights.reduce((a, b) => a + b, 0);
  const est = weights.map((w) => (dur * w) / total);
  // Never ask for more room than the run has, so the order survives an impossible transcription.
  const step = Math.min(timing.minWordS, dur / n);
  const clamp = (value: number, prev: number, k: number) => Math.min(Math.max(value, prev + step), run.fin - step * (n - k));

  const guess: number[] = [];
  let before = 0;
  for (let k = 0; k < n; k++) {
    const ancla = words[k]?.ancla;
    const usable = ancla !== undefined && Number.isFinite(ancla) && ancla >= run.inicio && ancla <= run.fin;
    if (k === 0) guess.push(run.inicio);
    else guess.push(usable ? (ancla as number) - timing.kappa * (est[k] as number) : run.inicio + (dur * before) / total);
    before += weights[k] as number;
  }

  const last = env.smooth.length - 1;
  const at = (j: number) => env.smooth[Math.min(last, Math.max(0, j))] as number;
  const rise = (j: number) => at(j + timing.riseHalfSpan) - at(j - timing.riseHalfSpan);

  const starts: number[] = [run.inicio];
  for (let k = 1; k < n; k++) {
    const estimate = clamp(guess[k] as number, starts[k - 1] as number, k);
    let best = estimate;
    if (last >= 0) {
      const radius = Math.min(timing.snapRadiusS, 0.45 * Math.min(est[k - 1] as number, est[k] as number));
      let bestScore = rise(Math.round(estimate / env.windowS));
      const from = Math.max(0, Math.ceil((estimate - radius) / env.windowS));
      const to = Math.min(last, Math.floor((estimate + radius) / env.windowS));
      for (let j = from; j <= to; j++) {
        const score = rise(j) - timing.snapPenalty * Math.abs(j * env.windowS - estimate);
        if (score > bestScore + 1e-9) {
          bestScore = score;
          best = j * env.windowS;
        }
      }
    }
    starts.push(clamp(best, starts[k - 1] as number, k));
  }

  return words.map((w, k) => ({ texto: w.texto, inicio: starts[k] as number, fin: k + 1 < n ? (starts[k + 1] as number) : run.fin }));
}
