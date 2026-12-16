export type PostMortemKind = "new_best" | "breakout" | "flop";

export interface PostMortemThresholds {
  breakoutX?: number;
  flopX?: number;
}

/**
 * Which own posts deserve a post-mortem, in priority order:
 * new_best (x above the previous best and at least 1), breakout (x at or above `breakoutX`), flop (x below `flopX`).
 * `previousBestX` is null when there is no earlier scored post.
 */
export function classifyForPostMortem(
  x: number,
  previousBestX: number | null,
  { breakoutX = 2, flopX = 0.6 }: PostMortemThresholds = {},
): PostMortemKind | null {
  if (x >= 1 && (previousBestX === null || x > previousBestX)) return "new_best";
  if (x >= breakoutX) return "breakout";
  if (x < flopX) return "flop";
  return null;
}
