import type { Client } from "@libsql/client";
import {
  findOwnAccountIds,
  getPostRef,
  latestSnapshotsForAccount,
  leadCountsByPost,
  listClassifiedCompetitorOutliers,
  listOwnPostLabels,
  saveLearnedWeights,
} from "../db/repo.ts";
import type { FeatureWeights } from "../planner/weights.ts";
import type { Baseline } from "../scoring/baseline.ts";
import { resolveRule } from "../scoring/outlier.ts";
import { competitorAttribution, featureAttribution, lengthBucket, slotBucket, type Attribution, type Dimension } from "./attribution.ts";
import { scoreOwnPosts, type OwnPost } from "./own-scores.ts";
import { renderLearningReport, type LeadSummary } from "./report.ts";
import { blendWeights } from "./weights.ts";

export interface OwnPostData {
  postId: string;
  url: string | null;
  externalId: string;
  publishedAt: Date;
  x: number | null;
  isOutlier: boolean;
  /** Length and slot always; the script labels only when a script was published as this post. */
  features: Partial<Record<Dimension, string | null>>;
  snapshot: { views: number | null; likes: number | null; comments: number | null; shares: number | null; saves: number | null; reach: number | null };
}

export interface LoadOwnOptions {
  db: Client;
  now: Date;
  timeZone: string;
  /** Without a handle, every own account of the platform is used. */
  ownHandle?: string;
  platform?: string;
}

/** Own posts with their newest snapshot, an x each and the features known for them. */
export async function loadOwnData(opts: LoadOwnOptions): Promise<{ posts: OwnPostData[]; baseline: Baseline }> {
  const { db, now, timeZone, platform = "instagram" } = opts;
  const accountIds = await findOwnAccountIds(db, platform, opts.ownHandle);
  const snapshots = (await Promise.all(accountIds.map((id) => latestSnapshotsForAccount(db, id)))).flat();
  const labels = new Map((await Promise.all(accountIds.map((id) => listOwnPostLabels(db, id)))).flat().map((l) => [l.postId, l]));
  const refs = new Map(
    await Promise.all(snapshots.map(async (s) => [s.postId, await getPostRef(db, s.postId)] as const)),
  );

  const samples: OwnPost[] = snapshots.map((s) => ({
    postId: s.postId,
    publishedAt: s.publishedAt,
    isPinned: s.isPinned,
    durationS: s.durationS,
    views: s.views,
    likes: s.likes,
    comments: s.comments,
    shares: s.shares,
  }));
  const { baseline, scores } = scoreOwnPosts(samples, now, resolveRule(platform));
  const scoreOf = new Map(scores.map((s) => [s.postId, s]));

  const posts = snapshots.map((s): OwnPostData => {
    const label = labels.get(s.postId);
    const ref = refs.get(s.postId);
    const features: OwnPostData["features"] = { slot: slotBucket(s.publishedAt, timeZone) };
    if (s.durationS !== null) features.length_bucket = lengthBucket(s.durationS);
    if (label) {
      features.pillar = label.pillar;
      features.hook_pattern = label.hookPattern;
      features.format = label.format;
      features.angle = label.angle;
      features.cta_type = label.ctaType;
    }
    const score = scoreOf.get(s.postId);
    return {
      postId: s.postId,
      url: ref?.url ?? null,
      externalId: ref?.externalId ?? s.postId,
      publishedAt: s.publishedAt,
      x: score?.x ?? null,
      isOutlier: score?.isOutlier ?? false,
      features,
      snapshot: { views: s.views, likes: s.likes, comments: s.comments, shares: s.shares, saves: s.saves, reach: s.reach },
    };
  });
  return { posts, baseline };
}

/** Attribution over the own posts that have an x. */
export function ownAttribution(posts: readonly OwnPostData[]): Attribution {
  return featureAttribution(
    posts.filter((p): p is OwnPostData & { x: number } => p.x !== null).map((p) => ({ x: p.x, features: p.features })),
  );
}

/** Leads per analysed post and per pillar (the pillar of the script published as the post). Pure; no usernames. */
export function summarizeLeads(posts: readonly OwnPostData[], counts: ReadonlyMap<string, number>): LeadSummary {
  const perPost: LeadSummary["perPost"] = [];
  const byPillar = new Map<string, number>();
  let total = 0;
  for (const p of posts) {
    const count = counts.get(p.postId) ?? 0;
    if (count === 0) continue;
    total += count;
    perPost.push({ label: p.url ?? p.externalId, count });
    const pillar = p.features.pillar ?? "sin pilar";
    byPillar.set(pillar, (byPillar.get(pillar) ?? 0) + count);
  }
  perPost.sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
  const perPillar = [...byPillar].map(([label, count]) => ({ label, count })).sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
  return { total, perPost, perPillar };
}

export interface LearningOptions {
  db: Client;
  now: Date;
  timeZone: string;
  ownHandle: string;
  platform?: string;
  /** Save the result in `learned_weights` (default true). */
  persist?: boolean;
}

export interface LearningResult {
  /** Id of the saved row; null when nothing was persisted. */
  id: string | null;
  computedAt: number;
  ownPosts: number;
  ownShare: number;
  weights: FeatureWeights;
  reportMd: string;
  own: Attribution;
  competitor: Attribution;
}

/** Own + competitor attribution, blended into planner weights and a Spanish report, optionally saved. */
export async function computeLearning(opts: LearningOptions): Promise<LearningResult> {
  const { db, now } = opts;
  const { posts } = await loadOwnData({ db, now, timeZone: opts.timeZone, ownHandle: opts.ownHandle, platform: opts.platform });
  const own = ownAttribution(posts);
  const competitor = competitorAttribution(await listClassifiedCompetitorOutliers(db));
  const ownPosts = posts.filter((p) => p.x !== null).length;
  const { ownShare, weights } = blendWeights({ own: own.stats, competitor: competitor.stats, ownPosts });
  const leads = summarizeLeads(posts, await leadCountsByPost(db));
  const reportMd = renderLearningReport({ own, competitor, ownPosts, ownShare, leads });

  const computedAt = now.getTime();
  const id = opts.persist === false ? null : await saveLearnedWeights(db, { computedAt, ownPosts, ownShare, weights, reportMd });
  return { id, computedAt, ownPosts, ownShare, weights, reportMd, own, competitor };
}
