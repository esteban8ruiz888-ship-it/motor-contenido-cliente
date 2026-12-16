import type { Client } from "@libsql/client";
import { latestSnapshotsForAccount, listActiveAccounts, recordSnapshot, saveOutlier, upsertPost } from "../db/repo.ts";
import type { Platform, ScrapeProvider } from "../providers/types.ts";
import { dailyRotation } from "../providers/rotation.ts";
import { computeBaseline, resolveRule, scorePost, type PlatformRule } from "../scoring/index.ts";

export interface RadarOptions {
  db: Client;
  provider: ScrapeProvider;
  /** Injected clock: the job never reads the system time. */
  now: Date;
  perDay: number;
  postsPerAccount: number;
  budget?: { remainingUsd: number; daysLeft: number };
  ruleOverrides?: Partial<PlatformRule>;
}

export interface RadarSummary {
  accountsScanned: number;
  postsSeen: number;
  outliersFound: number;
  skipped: { handle: string; reason: string }[];
  limitedBy?: "budget";
}

/**
 * Ingest -> baseline -> score -> store outliers, for today's window of competitor accounts.
 *
 * Idempotency: posts are upserted on (platform, external_id), outliers on post_id, and snapshots
 * through `recordSnapshot`, backed by a unique index on (post_id, captured_at) (migration 0002).
 * A repeat run at the same `now` therefore updates the existing snapshot row instead of adding one;
 * a run at a later `now` adds a new snapshot, which is the intended time series.
 */
export async function runRadar(opts: RadarOptions): Promise<RadarSummary> {
  const { db, provider, now, perDay, postsPerAccount } = opts;
  const nowMs = now.getTime();
  const competitors = (await listActiveAccounts(db)).filter((a) => !a.isOwn);

  const rotation = dailyRotation(competitors, {
    date: now,
    perDay,
    ...(opts.budget && { budget: { ...opts.budget, costPerItemUsd: provider.costPerAccountUsd } }),
  });

  const summary: RadarSummary = { accountsScanned: 0, postsSeen: 0, outliersFound: 0, skipped: [] };
  if (rotation.limitedBy) summary.limitedBy = rotation.limitedBy;

  for (const account of rotation.picked) {
    try {
      const rule = resolveRule(account.platform, opts.ruleOverrides);
      const posts = await provider.fetchRecentPosts({
        platform: account.platform as Platform,
        handle: account.handle,
        limit: postsPerAccount,
      });
      for (const p of posts) {
        const postId = await upsertPost(db, {
          accountId: account.id,
          platform: account.platform,
          externalId: p.externalId,
          url: p.url,
          caption: p.caption,
          publishedAt: p.publishedAt.getTime(),
          durationS: p.durationS ?? null,
          videoUrl: p.videoUrl ?? null,
          isPinned: p.isPinned ?? false,
          firstSeenAt: nowMs,
        });
        await recordSnapshot(db, {
          postId,
          capturedAt: nowMs,
          views: p.views ?? null,
          likes: p.likes ?? null,
          comments: p.comments ?? null,
          shares: p.shares ?? null,
        });
      }

      const samples = await latestSnapshotsForAccount(db, account.id);
      const baseline = computeBaseline(samples, now);
      for (const sample of samples) {
        const score = scorePost(sample, baseline, rule);
        if (!score.isOutlier) continue;
        await saveOutlier(db, {
          postId: sample.postId,
          x: score.x,
          ratios: score.ratios as Record<string, number>,
          floorsMet: score.floorsMet,
          isMeme: score.isMeme,
          reason: score.reason,
          baselineN: baseline.n,
          scoredAt: nowMs,
        });
        summary.outliersFound += 1;
      }
      summary.accountsScanned += 1;
      summary.postsSeen += posts.length;
    } catch (err) {
      summary.skipped.push({ handle: account.handle, reason: err instanceof Error ? err.message : String(err) });
    }
  }
  return summary;
}
