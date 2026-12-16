import type { Client } from "@libsql/client";
import {
  listScripts,
  listSnapshotBuckets,
  recordSnapshot,
  setScriptPublishedPost,
  upsertAccount,
  upsertPost,
  type ScriptRow,
} from "../db/repo.ts";
import { recordFollowerCount } from "../growth/store.ts";
import { localDate } from "../planner/run.ts";
import { dueBuckets } from "./buckets.ts";
import type { BadRow, MetricsProvider } from "./types.ts";

export interface CaptureOptions {
  db: Client;
  provider: MetricsProvider;
  /** Injected clock: the job never reads the system time. */
  now: Date;
  ownHandle: string;
  platform?: string;
  /** How many recent posts to ask the provider for. */
  limit?: number;
  /** IANA zone that decides which day a follower count belongs to. Defaults to America/Bogota. */
  timeZone?: string;
}

export interface CaptureSummary {
  posts: number;
  snapshots: number;
  bucketsFilled: number;
  linkedScripts: number;
  badRows?: readonly BadRow[];
  /** Followers recorded for today, when the provider can say and the call worked. */
  followers?: number;
  /** Why the follower count was not recorded; never fails the job. */
  followersError?: string;
}

const MIN_NEEDLE = 8;
const normalize = (s: string): string => s.toLowerCase().replace(/\s+/g, " ").trim();

/** First non-empty line under the "## Hook" heading of a rendered script, or null. */
function hookOf(bodyMd: string): string | null {
  const lines = bodyMd.split("\n");
  const at = lines.findIndex((l) => /^##\s+hook\s*$/i.test(l.trim()));
  if (at < 0) return null;
  for (const line of lines.slice(at + 1)) {
    if (/^#/.test(line.trim())) return null;
    if (line.trim()) return line.trim();
  }
  return null;
}

/** The one script a caption refers to, or null when none or several match (ambiguous). */
function matchScript(caption: string, candidates: ScriptRow[]): ScriptRow | null {
  const lower = caption.toLowerCase();
  const byMarker = candidates.filter((s) => lower.includes(`#mc-${s.id.slice(0, 8).toLowerCase()}`));
  if (byMarker.length > 0) return byMarker.length === 1 ? byMarker[0]! : null;

  const text = normalize(caption);
  const byText = candidates.filter((s) => {
    const needles = [s.title, hookOf(s.bodyMd)].filter((n): n is string => !!n).map(normalize);
    return needles.some((n) => n.length >= MIN_NEEDLE && text.includes(n));
  });
  return byText.length === 1 ? byText[0]! : null;
}

/**
 * Pulls the own account's posts, stores one snapshot per post at `now` and links posts to scripts.
 *
 * Idempotency: posts are upserted on (platform, external_id) and snapshots through
 * `recordSnapshot` ((post_id, captured_at) is unique), so a repeat at the same `now` rewrites the
 * same rows. A bucket is only assigned if no snapshot taken at another time already holds it, so a
 * post never has two snapshots with the same non-null bucket.
 */
export async function captureOwnMetrics(opts: CaptureOptions): Promise<CaptureSummary> {
  const { db, provider, now, ownHandle, platform = "instagram", limit = 50 } = opts;
  const nowMs = now.getTime();
  const accountId = await upsertAccount(db, { platform, handle: ownHandle, isOwn: true, createdAt: nowMs });

  const summary: CaptureSummary = { posts: 0, snapshots: 0, bucketsFilled: 0, linkedScripts: 0 };

  // Followers first and on their own: a failure here (or in the posts call) must not take the other down.
  if (provider.fetchFollowerCount) {
    try {
      const followers = await provider.fetchFollowerCount();
      await recordFollowerCount(db, platform, localDate(now, opts.timeZone ?? "America/Bogota"), followers);
      summary.followers = followers;
    } catch (err) {
      summary.followersError = err instanceof Error ? err.message : String(err);
    }
  }

  const fetched = await provider.fetchOwnPosts({ limit });

  // Scripts that can still be matched; each links to at most one post.
  const scripts = (await listScripts(db)).filter((s) => s.status === "filmed" || s.status === "published");

  for (const p of fetched) {
    const postId = await upsertPost(db, {
      accountId,
      platform,
      externalId: p.externalId,
      url: p.url,
      caption: p.caption,
      publishedAt: p.publishedAt.getTime(),
      durationS: p.durationS ?? null,
      isPinned: false,
      firstSeenAt: nowMs,
    });
    summary.posts += 1;

    const taken = (await listSnapshotBuckets(db, postId))
      .filter((b) => b.capturedAt !== nowMs)
      .map((b) => b.ageBucket);
    const bucket = dueBuckets(p.publishedAt, now, taken)[0] ?? null;
    await recordSnapshot(db, {
      postId,
      capturedAt: nowMs,
      ageBucket: bucket,
      views: p.views ?? null,
      likes: p.likes ?? null,
      comments: p.comments ?? null,
      shares: p.shares ?? null,
      saves: p.saves ?? null,
      reach: p.reach ?? null,
    });
    summary.snapshots += 1;
    if (bucket) summary.bucketsFilled += 1;

    if (scripts.some((s) => s.publishedPostId === postId)) {
      summary.linkedScripts += 1;
      continue;
    }
    const free = scripts.filter((s) => s.publishedPostId === null);
    const match = matchScript(p.caption, free);
    if (match) {
      await setScriptPublishedPost(db, match.id, postId);
      match.publishedPostId = postId;
      summary.linkedScripts += 1;
    }
  }

  if (provider.badRows && provider.badRows.length > 0) summary.badRows = provider.badRows;
  return summary;
}
