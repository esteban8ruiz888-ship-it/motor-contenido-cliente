import type { EnergyWindows } from "./audio.ts";
import { mergeIntervals, subtractIntervals } from "./interval.ts";
import type { Interval } from "./interval.ts";
import { CUT_DEFAULTS } from "./params.ts";
import type { CutParams } from "./params.ts";

export type Pause = Interval;

/** Maximal runs of consecutive windows quieter than the threshold. */
function quietRuns(energy: EnergyWindows, noiseDb: number, durationS: number): Interval[] {
  const runs: Interval[] = [];
  const at = (k: number) => Math.min(durationS, (k * energy.windowMs) / 1000);
  let start = -1;
  energy.db.forEach((db, k) => {
    if (db < noiseDb) {
      if (start < 0) start = k;
    } else if (start >= 0) {
      runs.push({ inicio: at(start), fin: at(k) });
      start = -1;
    }
  });
  if (start >= 0) runs.push({ inicio: at(start), fin: at(energy.db.length) });
  return runs;
}

/**
 * Pauses = silencedetect intervals confirmed by the energy windows (energy wins over Whisper, which
 * stretches words over silence), split around any word that sits entirely inside, longer than pauseMinS.
 */
export function detectPauses(a: {
  silences: Interval[];
  energy: EnergyWindows;
  words: Pick<{ inicio: number; fin: number }, "inicio" | "fin">[];
  durationS: number;
  params?: CutParams;
}): Pause[] {
  const p = a.params ?? CUT_DEFAULTS;
  const quiet = quietRuns(a.energy, p.noiseDb, a.durationS);
  const confirmed: Interval[] = [];
  for (const s of a.silences) {
    for (const q of quiet) {
      const inicio = Math.max(s.inicio, q.inicio);
      const fin = Math.min(s.fin, q.fin);
      if (fin > inicio) confirmed.push({ inicio, fin });
    }
  }
  const out: Interval[] = [];
  for (const c of mergeIntervals(confirmed)) {
    const inside = a.words.filter((w) => w.inicio >= c.inicio && w.fin <= c.fin).map((w) => ({ inicio: w.inicio, fin: w.fin }));
    out.push(...subtractIntervals([c], inside));
  }
  return out.filter((i) => i.fin - i.inicio > p.pauseMinS).sort((x, y) => x.inicio - y.inicio);
}
