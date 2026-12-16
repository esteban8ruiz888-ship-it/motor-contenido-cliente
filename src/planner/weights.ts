/**
 * Learned preference per feature value; 1 is neutral, >1 favors, <1 disfavors.
 * Dimensions in use: "pillar", "hook_pattern", "format", "angle" (the T14 learning loop fills them).
 */
export type FeatureWeights = Record<string, Record<string, number>>;

export const NEUTRAL_WEIGHTS: FeatureWeights = {};

export function weightOf(weights: FeatureWeights, dimension: string, value: string): number {
  const w = weights[dimension]?.[value];
  return typeof w === "number" && Number.isFinite(w) ? w : 1;
}
