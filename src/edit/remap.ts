import { overlapS, subtractIntervals } from "./interval.ts";
import type { Interval } from "./interval.ts";
import { CUT_DEFAULTS } from "./params.ts";
import type { CutParams } from "./params.ts";
import type { Word } from "./schemas.ts";

/** A kept segment of the take plus where it starts on the cut timeline. */
export interface Tramo extends Interval {
  corteInicio: number;
}

export function buildTramos(keep: Interval[]): Tramo[] {
  let acc = 0;
  return keep.map((k) => {
    const t = { inicio: k.inicio, fin: k.fin, corteInicio: acc };
    acc += k.fin - k.inicio;
    return t;
  });
}

export interface RemapResult {
  palabras: Word[];
  /** Original indices of words that did not land in any kept segment. */
  perdidas: number[];
}

/**
 * Moves each word to the cut timeline. A word goes to the segment it overlaps most (a tie goes to the earlier
 * one) as long as the overlap is at least min(0.15 s, 50 % of the word); otherwise it is reported as lost.
 * Words the plan removes never appear in the result, even when a sliver of them stays in a kept segment.
 */
export function remapWords(words: Word[], tramos: Tramo[], params: CutParams = CUT_DEFAULTS, removedIdx: ReadonlySet<number> = new Set()): RemapResult {
  const palabras: Word[] = [];
  const perdidas: number[] = [];
  for (const w of words) {
    if (removedIdx.has(w.i)) continue;
    const len = w.fin - w.inicio;
    let best: Tramo | undefined;
    if (len <= 0) {
      best = tramos.find((t) => t.inicio <= w.inicio && w.inicio <= t.fin);
    } else {
      let bestOverlap = 0;
      for (const t of tramos) {
        const o = overlapS(w, t);
        if (o > bestOverlap) {
          bestOverlap = o;
          best = t;
        }
      }
      if (best && bestOverlap < Math.min(params.overlapMinS, params.overlapMinFraction * len)) best = undefined;
    }
    if (!best) {
      perdidas.push(w.i);
      continue;
    }
    const ini = Math.min(Math.max(w.inicio, best.inicio), best.fin);
    const fin = Math.min(Math.max(w.fin, best.inicio), best.fin);
    palabras.push({
      i: palabras.length,
      texto: w.texto,
      inicio: best.corteInicio + (ini - best.inicio),
      fin: best.corteInicio + (fin - best.inicio),
      origen: { i: w.i, inicio: w.inicio, fin: w.fin },
    });
  }
  return { palabras, perdidas };
}

export interface Verification {
  ok: boolean;
  esperadas: number;
  conservadas: number;
  faltantes: number[];
  mensaje: string;
}

/** N of N check: every word the plan does not intentionally remove must still be in the cut. */
export function verifyWords(words: Word[], removedIdx: ReadonlySet<number>, perdidas: number[]): Verification {
  const esperadas = words.length - removedIdx.size;
  const faltantes = perdidas.filter((i) => !removedIdx.has(i));
  const conservadas = esperadas - faltantes.length;
  if (faltantes.length === 0) {
    return { ok: true, esperadas, conservadas, faltantes, mensaje: `Conservé ${conservadas} de ${esperadas} palabras.` };
  }
  const nombres = faltantes.map((i) => `«${words[i]?.texto ?? i}»`).join(", ");
  return {
    ok: false,
    esperadas,
    conservadas,
    faltantes,
    mensaje: `Se perdieron ${faltantes.length} de ${esperadas} palabras al cortar: ${nombres}.`,
  };
}

/** Puts back the missing words: their span is no longer removed. */
export function restoreWords(removals: Interval[], words: Word[], faltantes: number[]): Interval[] {
  const spans = faltantes.map((i) => words[i]).filter((w): w is Word => w !== undefined).map((w) => ({ inicio: w.inicio, fin: w.fin }));
  return subtractIntervals(removals, spans);
}
