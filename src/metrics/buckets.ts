export const AGE_BUCKETS = ["1h", "24h", "72h", "7d", "30d"] as const;
export type AgeBucket = (typeof AGE_BUCKETS)[number];

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

/**
 * Tolerance windows, measured as (capturedAt - publishedAt). Bounds are inclusive and the
 * windows never overlap, so an age belongs to at most one bucket:
 *   1h  = 45 min  to 120 min
 *   24h = 20 h    to 30 h
 *   72h = 60 h    to 84 h
 *   7d  = 6 days  to 8 days
 *   30d = 28 days to 32 days
 * A capture outside every window (or before publication) has no bucket.
 */
const WINDOWS: Record<AgeBucket, readonly [number, number]> = {
  "1h": [45 * MIN, 120 * MIN],
  "24h": [20 * HOUR, 30 * HOUR],
  "72h": [60 * HOUR, 84 * HOUR],
  "7d": [6 * DAY, 8 * DAY],
  "30d": [28 * DAY, 32 * DAY],
};

export function ageBucketFor(publishedAt: Date, capturedAt: Date): AgeBucket | null {
  const age = capturedAt.getTime() - publishedAt.getTime();
  for (const bucket of AGE_BUCKETS) {
    const [min, max] = WINDOWS[bucket];
    if (age >= min && age <= max) return bucket;
  }
  return null;
}

/** Buckets that can be captured at `now` and are not in `alreadyCaptured`. */
export function dueBuckets(publishedAt: Date, now: Date, alreadyCaptured: readonly string[]): AgeBucket[] {
  const bucket = ageBucketFor(publishedAt, now);
  return bucket && !alreadyCaptured.includes(bucket) ? [bucket] : [];
}
