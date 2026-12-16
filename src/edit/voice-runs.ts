import type { EnergyWindows } from "./audio.ts";
import { energyWindows } from "./audio.ts";
import type { Interval } from "./interval.ts";
import { CUT_DEFAULTS, TIMING_DEFAULTS } from "./params.ts";
import type { CutParams, TimingParams } from "./params.ts";

export interface FineEnvelope {
  windowS: number;
  db: number[];
  /** smooth[k] is the mean of db[k-1..k+1] (the edges use the windows that exist). */
  smooth: number[];
  /** 10th percentile of `db`: roughly the level of the room. */
  floorDb: number;
}

/**
 * The stretches with voice: windows at or above the noise level, joined across gaps of at most one pause
 * (the same rule that decides which silences get cut, so a run never contains a pause that is removed).
 */
export function voicedRuns(energy: EnergyWindows, cut: CutParams = CUT_DEFAULTS, timing: TimingParams = TIMING_DEFAULTS): Interval[] {
  const windowS = energy.windowMs / 1000;
  const maxGap = Math.floor(cut.pauseMinS / windowS);
  const runs: { from: number; to: number; voiced: number }[] = [];
  energy.db.forEach((db, k) => {
    if (db < cut.noiseDb) return;
    const last = runs[runs.length - 1];
    if (last && k - last.to - 1 <= maxGap) {
      last.to = k;
      last.voiced++;
    } else runs.push({ from: k, to: k, voiced: 1 });
  });
  return runs
    .filter((r) => r.voiced * windowS >= timing.minVoicedS - 1e-9)
    .map((r) => ({ inicio: (r.from * energy.windowMs) / 1000, fin: ((r.to + 1) * energy.windowMs) / 1000 }));
}

export function fineEnvelope(samples: Int16Array, sampleRate: number, timing: TimingParams = TIMING_DEFAULTS): FineEnvelope {
  const { db } = energyWindows(samples, sampleRate, timing.fineWindowMs);
  const smooth = db.map((_, k) => {
    const from = Math.max(0, k - 1);
    const to = Math.min(db.length - 1, k + 1);
    let sum = 0;
    for (let j = from; j <= to; j++) sum += db[j] as number;
    return sum / (to - from + 1);
  });
  const sorted = [...db].sort((a, b) => a - b);
  const floorDb = sorted.length === 0 ? -100 : (sorted[Math.floor(0.1 * (sorted.length - 1))] as number);
  return { windowS: timing.fineWindowMs / 1000, db, smooth, floorDb };
}

/** Moves the coarse edges of a run to the first and last fine window that really carries voice (searched near each edge only). */
export function refineRunEdges(run: Interval, env: FineEnvelope, timing: TimingParams = TIMING_DEFAULTS): Interval {
  const threshold = Math.max(env.floorDb + timing.edgeAboveFloorDb, timing.edgeMinDb);
  const w = env.windowS;
  const last = env.db.length - 1;
  const span = Math.round(timing.edgeSearchS / w);
  const first = Math.round(run.inicio / w);
  const end = Math.round(run.fin / w) - 1;

  let inicio = run.inicio;
  for (let j = Math.max(0, first - span); j <= Math.min(last, first + span); j++) {
    if ((env.db[j] as number) >= threshold) {
      inicio = j * w;
      break;
    }
  }
  let fin = run.fin;
  for (let j = Math.min(last, end + span); j >= Math.max(0, end - span); j--) {
    if ((env.db[j] as number) >= threshold) {
      fin = (j + 1) * w;
      break;
    }
  }
  return fin > inicio ? { inicio, fin } : { ...run };
}
