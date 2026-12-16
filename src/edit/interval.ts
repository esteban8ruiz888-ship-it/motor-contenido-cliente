export interface Interval {
  inicio: number;
  fin: number;
}

/** Sorted list where touching or overlapping intervals are merged into one. */
export function mergeIntervals(list: Interval[]): Interval[] {
  const sorted = list.map((i) => ({ inicio: i.inicio, fin: i.fin })).sort((a, b) => a.inicio - b.inicio || a.fin - b.fin);
  const out: Interval[] = [];
  for (const cur of sorted) {
    const last = out[out.length - 1];
    if (last && cur.inicio <= last.fin) last.fin = Math.max(last.fin, cur.fin);
    else out.push(cur);
  }
  return out;
}

/** The parts of `base` not covered by `remove`. */
export function subtractIntervals(base: Interval[], remove: Interval[]): Interval[] {
  const cuts = mergeIntervals(remove);
  const out: Interval[] = [];
  for (const b of mergeIntervals(base)) {
    let start = b.inicio;
    for (const c of cuts) {
      if (c.fin <= start || c.inicio >= b.fin) continue;
      if (c.inicio > start) out.push({ inicio: start, fin: c.inicio });
      start = Math.max(start, c.fin);
    }
    if (start < b.fin) out.push({ inicio: start, fin: b.fin });
  }
  return out;
}

/** Length of the overlap between two intervals (0 when disjoint). */
export function overlapS(a: Interval, b: Interval): number {
  return Math.max(0, Math.min(a.fin, b.fin) - Math.max(a.inicio, b.inicio));
}

export function totalS(list: Interval[]): number {
  return list.reduce((sum, i) => sum + (i.fin - i.inicio), 0);
}
