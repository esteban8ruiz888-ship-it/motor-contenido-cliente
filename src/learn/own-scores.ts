import { computeBaseline, type Baseline, type PostSample } from "../scoring/baseline.ts";
import { scorePost, type PlatformRule, type PostScore } from "../scoring/outlier.ts";

export interface OwnPost extends PostSample {
  postId: string;
}

export interface OwnScore {
  postId: string;
  /** Null only when the own baseline is insufficient or no weighted metric is available. */
  x: number | null;
  isOutlier: boolean;
  score: PostScore;
}

/**
 * Baseline of the own account and an `x` for every own post, whether or not it qualifies as an outlier.
 * `posts` must carry the newest snapshot of each post. Pure: the caller supplies `now`.
 */
export function scoreOwnPosts(
  posts: readonly OwnPost[],
  now: Date,
  rule: PlatformRule,
): { baseline: Baseline; scores: OwnScore[] } {
  const baseline = computeBaseline(posts, now, { memeMaxS: rule.memeMaxS });
  const scores = posts.map((p) => {
    const score = scorePost(p, baseline, rule);
    return { postId: p.postId, x: score.x, isOutlier: score.isOutlier, score };
  });
  return { baseline, scores };
}
