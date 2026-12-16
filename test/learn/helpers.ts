import { copyFile, mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Client } from "@libsql/client";
import { addSnapshot, saveScript, setScriptPublishedPost, upsertAccount, upsertPost } from "../../src/db/repo.ts";

export const NOW = new Date("2026-11-15T15:00:00Z");
export const DAY = 86_400_000;
export const OWN = "mybrand";

export interface SeedLabels {
  pillar: string;
  hookPattern?: string;
  format?: string;
  angle?: string;
  ctaType?: string;
}

export interface SeedPost {
  id: string;
  daysAgo: number;
  comments: number;
  views: number;
  durationS?: number;
  labels?: SeedLabels;
}

/** Seeds own posts with one snapshot each (and a linked script when `labels` is set). Returns external id -> post id. */
export async function seedOwnPosts(db: Client, posts: SeedPost[], handle = OWN): Promise<Record<string, string>> {
  const accountId = await upsertAccount(db, { platform: "instagram", handle, isOwn: true, createdAt: 1 });
  const ids: Record<string, string> = {};
  for (const p of posts) {
    const publishedAt = NOW.getTime() - p.daysAgo * DAY;
    const postId = await upsertPost(db, {
      accountId,
      platform: "instagram",
      externalId: p.id,
      url: `https://instagram.com/p/${p.id}`,
      caption: `caption ${p.id}`,
      publishedAt,
      durationS: p.durationS ?? 30,
      firstSeenAt: publishedAt,
    });
    ids[p.id] = postId;
    await addSnapshot(db, { postId, capturedAt: NOW.getTime() - 1000, views: p.views, comments: p.comments, likes: 10 });
    if (p.labels) {
      const scriptId = await saveScript(db, {
        title: `script ${p.id}`,
        bodyMd: "body",
        pillar: p.labels.pillar,
        hookPattern: p.labels.hookPattern ?? "list",
        format: p.labels.format ?? "talking_head",
        angle: p.labels.angle ?? "tutorial",
        ctaType: p.labels.ctaType ?? "follow",
        createdAt: publishedAt - DAY,
      });
      await setScriptPublishedPost(db, scriptId, postId);
    }
  }
  return ids;
}

/** 24 own posts: pillar alpha (10) clearly beats beta (7) and gamma (7). */
export function alphaWinsDataset(): SeedPost[] {
  const out: SeedPost[] = [];
  let day = 3;
  for (let i = 0; i < 10; i++) out.push({ id: `a${i}`, daysAgo: day++, comments: 400, views: 4000, labels: { pillar: "alpha" } });
  for (let i = 0; i < 7; i++) out.push({ id: `b${i}`, daysAgo: day++, comments: 100, views: 1000, labels: { pillar: "beta" } });
  for (let i = 0; i < 7; i++) out.push({ id: `c${i}`, daysAgo: day++, comments: 100, views: 1000, labels: { pillar: "gamma" } });
  return out;
}

const FIX = join(import.meta.dirname, "..", "fixtures", "brand", "complete");

/** Temporary copy of the complete fixture brand directory. */
export async function tmpBrandDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "learn-brand-"));
  for (const f of ["voice", "pillars", "offers", "proof", "lessons"]) {
    await copyFile(join(FIX, `${f}.md`), join(dir, `${f}.md`));
  }
  return dir;
}
