import type { FeatureWeights } from "../planner/weights.ts";
import { clamp, round } from "../scoring/stats.ts";
import type { FeatureStat } from "./attribution.ts";

export type LiftStat = Pick<FeatureStat, "dimension" | "value" | "lift" | "verdict">;

export interface BlendOptions {
  own: readonly LiftStat[];
  competitor: readonly LiftStat[];
  ownPosts: number;
  fullTrustAt?: number;
  min?: number;
  max?: number;
}

/** A missing or insufficient stat is neutral. */
function liftOf(stat: LiftStat | undefined): number {
  if (!stat || stat.verdict === "gap" || stat.lift === null || !Number.isFinite(stat.lift)) return 1;
  return stat.lift;
}

/**
 * weight = ownShare * ownLift + (1 - ownShare) * competitorLift, clamped to [min, max].
 * ownShare grows linearly with the own posts until `fullTrustAt`.
 */
export function blendWeights(opts: BlendOptions): { ownShare: number; weights: FeatureWeights } {
  const { fullTrustAt = 20, min = 0.5, max = 2 } = opts;
  const ownShare = clamp(opts.ownPosts / fullTrustAt, 0, 1);
  const key = (s: LiftStat) => `${s.dimension}\u0000${s.value}`;
  const own = new Map(opts.own.map((s) => [key(s), s]));
  const competitor = new Map(opts.competitor.map((s) => [key(s), s]));

  const weights: FeatureWeights = {};
  for (const k of new Set([...own.keys(), ...competitor.keys()])) {
    const ref = (own.get(k) ?? competitor.get(k)) as LiftStat;
    const blended = ownShare * liftOf(own.get(k)) + (1 - ownShare) * liftOf(competitor.get(k));
    (weights[ref.dimension] ??= {})[ref.value] = round(clamp(blended, min, max), 4);
  }
  return { ownShare, weights };
}
