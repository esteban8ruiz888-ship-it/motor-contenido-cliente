import { isNum, median } from "./stats.ts";

export type MetricKey = "views" | "likes" | "comments" | "shares";
export const METRIC_KEYS: readonly MetricKey[] = ["views", "likes", "comments", "shares"];

export interface PostSample {
  publishedAt: string | Date;
  isPinned?: boolean;
  durationS?: number | null;
  views?: number | null;
  likes?: number | null;
  comments?: number | null;
  shares?: number | null;
}

export interface BaselineOptions {
  matureHours: number;
  maxAgeDays: number;
  minPosts: number;
  excludeMemes: boolean;
  memeMaxS: number;
}

export const DEFAULT_BASELINE_OPTIONS: BaselineOptions = {
  matureHours: 48,
  maxAgeDays: 120,
  minPosts: 5,
  excludeMemes: true,
  memeMaxS: 12,
};

export type Baseline = Record<MetricKey, number | null> & {
  n: number;
  sufficient: boolean;
  computedAt: string;
};

export function isMemeClip(post: PostSample, memeMaxS = DEFAULT_BASELINE_OPTIONS.memeMaxS): boolean {
  return isNum(post.durationS) && post.durationS < memeMaxS;
}

export function isBaselineEligible(
  post: PostSample,
  now: Date,
  opts: Partial<BaselineOptions> = {},
): boolean {
  const o = { ...DEFAULT_BASELINE_OPTIONS, ...opts };
  if (post.isPinned) return false;
  const ts = new Date(post.publishedAt).getTime();
  if (!Number.isFinite(ts)) return false;
  const ageH = (now.getTime() - ts) / 3_600_000;
  if (ageH < o.matureHours) return false;
  if (ageH > o.maxAgeDays * 24) return false;
  if (o.excludeMemes && isMemeClip(post, o.memeMaxS)) return false;
  return true;
}

export function computeBaseline(
  posts: readonly PostSample[],
  now: Date,
  opts: Partial<BaselineOptions> = {},
): Baseline {
  const o = { ...DEFAULT_BASELINE_OPTIONS, ...opts };
  const eligible = posts.filter((p) => isBaselineEligible(p, now, o));
  return {
    views: median(eligible.map((p) => p.views)),
    likes: median(eligible.map((p) => p.likes)),
    comments: median(eligible.map((p) => p.comments)),
    shares: median(eligible.map((p) => p.shares)),
    n: eligible.length,
    sufficient: eligible.length >= o.minPosts,
    computedAt: now.toISOString(),
  };
}
