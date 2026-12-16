import type { EnergyWindows } from "./audio.ts";
import { mergeIntervals, overlapS, subtractIntervals } from "./interval.ts";
import type { Interval } from "./interval.ts";
import { CUT_DEFAULTS } from "./params.ts";
import type { CutParams } from "./params.ts";
import type { CutPlan, Word } from "./schemas.ts";

const EDGE_EPS = 0.001;
const FLAT_DB = 3;

/** A pause to remove keeps `breathS` in total: half per side inside, all on the speech side at the edges. */
export function shrinkPause(p: Interval, durationS: number, params: CutParams = CUT_DEFAULTS): Interval {
  let out: Interval;
  if (p.inicio <= EDGE_EPS) out = { inicio: 0, fin: p.fin - params.breathS };
  else if (p.fin >= durationS - EDGE_EPS) out = { inicio: p.inicio + params.breathS, fin: durationS };
  else out = { inicio: p.inicio + params.breathS / 2, fin: p.fin - params.breathS / 2 };
  return out.fin > out.inicio ? out : { inicio: p.inicio, fin: p.inicio };
}

/** Moves a cut point to the middle of the quietest window within the snap radius, unless the energy there is flat. */
export function snapToQuiet(t: number, energy: EnergyWindows, params: CutParams = CUT_DEFAULTS): number {
  const near: { mid: number; db: number }[] = [];
  energy.db.forEach((db, k) => {
    const mid = ((k + 0.5) * energy.windowMs) / 1000;
    if (Math.abs(mid - t) <= params.snapRadiusS + 1e-9) near.push({ mid, db });
  });
  if (near.length === 0) return t;
  const quietest = Math.min(...near.map((w) => w.db));
  const loudest = Math.max(...near.map((w) => w.db));
  if (loudest - quietest < FLAT_DB) return t;
  const best = near.filter((w) => w.db === quietest).sort((a, b) => Math.abs(a.mid - t) - Math.abs(b.mid - t))[0];
  return best ? best.mid : t;
}

/** Shrinks a removal so it never cuts into a word that stays in the video. */
export function protectWords(removal: Interval, words: Word[], removedIdx: ReadonlySet<number>): Interval {
  let { inicio, fin } = removal;
  for (const w of words) {
    if (removedIdx.has(w.i)) continue;
    if (overlapS({ inicio, fin }, w) <= 0) continue;
    if (w.inicio < inicio) inicio = Math.max(inicio, w.fin);
    if (w.fin > fin) fin = Math.min(fin, w.inicio);
  }
  return { inicio, fin };
}

/** Everything to remove, on the take timeline: shrunk pauses plus the word ranges Claude proposed. */
export function computeRemovals(a: {
  plan: CutPlan;
  words: Word[];
  energy: EnergyWindows;
  durationS: number;
  params?: CutParams;
  /** Cuts at the joins between takes (see `computeJoinRemovals`). */
  uniones?: Interval[];
}): Interval[] {
  const params = a.params ?? CUT_DEFAULTS;
  const out: Interval[] = a.plan.pausas.map((p) => shrinkPause(p, a.durationS, params));
  out.push(...(a.uniones ?? []).map((u) => ({ inicio: Math.max(0, u.inicio), fin: Math.min(a.durationS, u.fin) })));
  const removedIdx = new Set<number>();
  for (const q of a.plan.quitar) for (let i = q.desde; i <= q.hasta; i++) removedIdx.add(i);
  for (const q of a.plan.quitar) {
    const first = a.words[q.desde];
    const last = a.words[q.hasta];
    if (!first || !last) continue;
    const snapped = {
      // The snap may only widen the cut: moving inward would leave a sliver of a word the plan removes.
      inicio: Math.min(first.inicio, snapToQuiet(first.inicio, a.energy, params)),
      fin: Math.max(last.fin, snapToQuiet(last.fin, a.energy, params)),
    };
    out.push(protectWords(snapped, a.words, removedIdx));
  }
  return mergeIntervals(out.filter((r) => r.fin > r.inicio));
}

/**
 * The kept segments. With `fps` every boundary snaps to the frame grid (k / fps): the video can only start and end on
 * whole frames, while the cut voice is cut at exact samples, so unsnapped boundaries make the two timelines drift apart
 * by tens of ms over ~40 cuts. Snapping here, before both the PCM cut and the video render, keeps them identical.
 */
export function computeKeepSegments(durationS: number, removals: Interval[], params: CutParams = CUT_DEFAULTS, fps?: number | null): Interval[] {
  const raw = subtractIntervals([{ inicio: 0, fin: durationS }], removals);
  if (!fps || fps <= 0) return raw.filter((s) => s.fin - s.inicio >= params.minSegmentS);
  const ultimo = Math.floor(durationS * fps + 1e-6);
  const out: Interval[] = [];
  for (const s of raw) {
    const a = Math.round(s.inicio * fps);
    const b = Math.min(ultimo, Math.round(s.fin * fps));
    if (b <= a) continue;
    const seg = { inicio: a / fps, fin: b / fps };
    if (seg.fin - seg.inicio >= params.minSegmentS) out.push(seg);
  }
  return out;
}

/**
 * At every join between two takes, what comes before the first word and after the last word of each take is removed
 * (that is where the "1, 2, 3, ya" and the camera noise live), leaving `breathS` in total between the two voices.
 * The start of the first take and the end of the last one are not joins: the pause detector takes care of those.
 */
export function computeJoinRemovals(tomas: { ini: number; fin: number }[], words: Word[], params: CutParams = CUT_DEFAULTS): Interval[] {
  const out: Interval[] = [];
  tomas.forEach((t, k) => {
    const mine = words.filter((w) => (w.inicio + w.fin) / 2 >= t.ini && (w.inicio + w.fin) / 2 < t.fin);
    if (mine.length === 0) return;
    const first = Math.min(...mine.map((w) => w.inicio));
    const last = Math.max(...mine.map((w) => w.fin));
    if (k > 0 && first - params.breathS / 2 > t.ini) out.push({ inicio: t.ini, fin: first - params.breathS / 2 });
    if (k < tomas.length - 1 && t.fin > last + params.breathS / 2) out.push({ inicio: last + params.breathS / 2, fin: t.fin });
  });
  return out;
}

/**
 * Removals for stretches of the cut voice that have no voice and last too long (`vaciosDeVoz`, in cut time). Each one is
 * mapped back to the take timeline through the kept segments and shrunk like a pause: `breathS / 2` stays on each side
 * of the gap. The edges are snapped to the quietest nearby window (only outwards, and never beyond the gap itself) and
 * never cut into a word that stays.
 */
export function removalsForGaps(a: {
  vacios: Interval[];
  keep: Interval[];
  words: Word[];
  removedIdx: ReadonlySet<number>;
  energy: EnergyWindows;
  params?: CutParams;
}): Interval[] {
  const params = a.params ?? CUT_DEFAULTS;
  const margen = params.breathS / 2;
  const eps = 1e-6;
  const out: Interval[] = [];
  for (const g of a.vacios) {
    let off = 0;
    for (const seg of a.keep) {
      const largo = seg.fin - seg.inicio;
      const ini = Math.max(g.inicio, off);
      const fin = Math.min(g.fin, off + largo);
      if (fin > ini + eps) {
        const pieza = { inicio: seg.inicio + (ini - off), fin: seg.inicio + (fin - off) };
        const shrunk = {
          inicio: Math.abs(ini - g.inicio) < eps ? pieza.inicio + margen : pieza.inicio,
          fin: Math.abs(fin - g.fin) < eps ? pieza.fin - margen : pieza.fin,
        };
        if (shrunk.fin > shrunk.inicio) {
          const snapped = {
            inicio: Math.max(pieza.inicio, Math.min(shrunk.inicio, snapToQuiet(shrunk.inicio, a.energy, params))),
            fin: Math.min(pieza.fin, Math.max(shrunk.fin, snapToQuiet(shrunk.fin, a.energy, params))),
          };
          const safe = protectWords(snapped, a.words, a.removedIdx);
          if (safe.fin > safe.inicio) out.push(safe);
        }
      }
      off += largo;
    }
  }
  return mergeIntervals(out);
}

/** The stretches of the cut voice that hold no voice, as stretches of the take (through the kept segments). */
export function tramosDeVacios(vacios: Interval[], keep: Interval[]): Interval[] {
  const out: Interval[] = [];
  for (const g of vacios) {
    let off = 0;
    for (const seg of keep) {
      const largo = seg.fin - seg.inicio;
      const ini = Math.max(g.inicio, off);
      const fin = Math.min(g.fin, off + largo);
      if (fin > ini + 1e-6) out.push({ inicio: seg.inicio + (ini - off), fin: seg.inicio + (fin - off) });
      off += largo;
    }
  }
  return out;
}

/**
 * Whisper sometimes stretches a word over real silence (a drawn-out last word, a breath before it): the silence counts as that word
 * and the cut cannot take it out. A word whose tail (or head) lies inside a stretch with no voice is shortened to where the voice is.
 * A stretch in the middle of a word, or a word entirely inside it, is left alone.
 */
export function ajustarPalabrasAVacios(words: Word[], removedIdx: ReadonlySet<number>, tramos: Interval[], opciones: { energy?: EnergyWindows; params?: CutParams } = {}): Word[] {
  const eps = 0.03;
  const minS = 0.05;
  const noiseDb = (opciones.params ?? CUT_DEFAULTS).noiseDb;
  // The part that goes must be noise in the voice the person recorded: a soft last syllable (above the noise level) is a real word and stays.
  const esRuido = (parte: Interval): boolean => {
    const e = opciones.energy;
    if (!e) return true;
    return e.db.every((db, k) => {
      const ini = (k * e.windowMs) / 1000;
      const fin = ((k + 1) * e.windowMs) / 1000;
      return overlapS({ inicio: ini, fin }, parte) <= 0 || db < noiseDb;
    });
  };
  return words.map((p) => {
    if (removedIdx.has(p.i)) return p;
    let { inicio, fin } = p;
    for (const t of tramos) {
      if (overlapS(t, { inicio, fin }) <= 0) continue;
      if (t.inicio > inicio + eps && t.fin >= fin - eps && t.inicio - inicio >= minS) {
        if (esRuido({ inicio: t.inicio, fin })) fin = t.inicio;
      } else if (t.fin < fin - eps && t.inicio <= inicio + eps && fin - t.fin >= minS) {
        if (esRuido({ inicio, fin: t.fin })) inicio = t.fin;
      }
    }
    return inicio === p.inicio && fin === p.fin ? p : { ...p, inicio, fin };
  });
}
