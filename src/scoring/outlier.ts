import { isMemeClip, type Baseline, type MetricKey, type PostSample } from "./baseline.ts";
import { isNum, round } from "./stats.ts";

export interface PlatformRule {
  weights: Partial<Record<MetricKey, number>>;
  threshold: number;
  floors: Partial<Record<MetricKey, number>>;
  memeMaxS: number;
}

export const DEFAULT_PLATFORM_RULES = {
  instagram: {
    weights: { comments: 0.7, views: 0.3 },
    threshold: 2,
    floors: { comments: 50 },
    memeMaxS: 12,
  },
  tiktok: {
    weights: { views: 1 },
    threshold: 5,
    floors: { views: 20000 },
    memeMaxS: 12,
  },
  youtube: {
    weights: { views: 0.8, comments: 0.2 },
    threshold: 3,
    floors: { views: 10000 },
    memeMaxS: 12,
  },
} as const satisfies Record<string, PlatformRule>;

export type PlatformName = keyof typeof DEFAULT_PLATFORM_RULES;

/** Overrides replace whole fields (weights/floors are not deep-merged). */
export function resolveRule(platform: string, overrides: Partial<PlatformRule> = {}): PlatformRule {
  const base = (DEFAULT_PLATFORM_RULES as Record<string, PlatformRule>)[platform];
  if (!base) throw new Error(`Unknown platform: ${platform}`);
  return {
    weights: { ...base.weights },
    threshold: base.threshold,
    floors: { ...base.floors },
    memeMaxS: base.memeMaxS,
    ...overrides,
  };
}

export interface PostScore {
  x: number | null;
  ratios: Partial<Record<MetricKey, number>>;
  floorsMet: boolean;
  isMeme: boolean;
  isOutlier: boolean;
  reason: string;
}

export function scorePost(post: PostSample, baseline: Baseline | null, rule: PlatformRule): PostScore {
  const isMeme = isMemeClip(post, rule.memeMaxS);
  const floorEntries = Object.entries(rule.floors) as [MetricKey, number][];
  const failedFloors = floorEntries.filter(([k, min]) => {
    const v = post[k];
    return !isNum(v) || v < min;
  });
  const floorsMet = failedFloors.length === 0;

  const ratios: Partial<Record<MetricKey, number>> = {};
  let weighted = 0;
  let weightSum = 0;
  if (baseline?.sufficient) {
    for (const [k, w] of Object.entries(rule.weights) as [MetricKey, number][]) {
      const value = post[k];
      const base = baseline[k];
      if (!isNum(value) || !isNum(base) || !(w > 0)) continue;
      const ratio = value / Math.max(base, 1);
      ratios[k] = round(ratio);
      weighted += w * ratio;
      weightSum += w;
    }
  }
  const x = weightSum > 0 ? round(weighted / weightSum) : null;

  const base = { x, ratios, floorsMet, isMeme };
  if (!baseline || !baseline.sufficient) {
    return { ...base, isOutlier: false, reason: "No score: baseline is missing or has too few posts." };
  }
  if (x === null) {
    return { ...base, isOutlier: false, reason: "No score: none of the weighted metrics is available." };
  }
  if (isMeme) {
    return { ...base, isOutlier: false, reason: `Meme clip (under ${rule.memeMaxS}s), excluded from outliers (x=${x}).` };
  }
  if (!floorsMet) {
    const list = failedFloors.map(([k, min]) => `${k} < ${min}`).join(", ");
    return { ...base, isOutlier: false, reason: `Floor not met (${list}); x=${x}.` };
  }
  if (x < rule.threshold) {
    return { ...base, isOutlier: false, reason: `x=${x} is below the threshold of ${rule.threshold}.` };
  }
  return { ...base, isOutlier: true, reason: `Outlier: x=${x} is at or above the threshold of ${rule.threshold}, floors met.` };
}
