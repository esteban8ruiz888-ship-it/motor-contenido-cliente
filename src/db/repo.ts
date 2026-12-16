import { randomUUID } from "node:crypto";
import type { Client } from "@libsql/client";
import { z } from "zod";
import { AWARENESS_LEVELS, CONTENT_TYPES, GROWTH_CTAS, MIX_KINDS, VIDEO_STYLES, type Awareness, type ContentType, type GrowthCta, type MixKind, type VideoStyle } from "../planner/brief.ts";
import type { SlateItem } from "../planner/plan.ts";

const ms = z.number().int();
const metric = z.number().int().nonnegative().nullish();

const AccountInput = z.object({
  id: z.string().min(1).optional(),
  platform: z.string().min(1),
  handle: z.string().min(1),
  isOwn: z.boolean().default(false),
  active: z.boolean().default(true),
  createdAt: ms,
});
export type AccountInput = z.input<typeof AccountInput>;

export interface Account {
  id: string;
  platform: string;
  handle: string;
  isOwn: boolean;
  active: boolean;
  createdAt: number;
}

const PostInput = z.object({
  id: z.string().min(1).optional(),
  accountId: z.string().min(1),
  platform: z.string().min(1),
  externalId: z.string().min(1),
  url: z.string().nullish(),
  caption: z.string().nullish(),
  transcript: z.string().nullish(),
  videoUrl: z.string().nullish(),
  publishedAt: ms,
  durationS: z.number().nonnegative().nullish(),
  isPinned: z.boolean().default(false),
  firstSeenAt: ms,
});
export type PostInput = z.input<typeof PostInput>;

const SnapshotInput = z.object({
  id: z.string().min(1).optional(),
  postId: z.string().min(1),
  capturedAt: ms,
  ageBucket: z.string().nullish(),
  views: metric,
  likes: metric,
  comments: metric,
  shares: metric,
  saves: metric,
  reach: metric,
});
export type SnapshotInput = z.input<typeof SnapshotInput>;

const OutlierInput = z.object({
  postId: z.string().min(1),
  x: z.number().nullable(),
  ratios: z.record(z.string(), z.number()),
  floorsMet: z.boolean(),
  isMeme: z.boolean(),
  reason: z.string(),
  baselineN: z.number().int().nonnegative(),
  scoredAt: ms,
});
export type OutlierInput = z.input<typeof OutlierInput>;

const OutlierFilter = z.object({
  sinceMs: ms.optional(),
  unclassifiedOnly: z.boolean().optional(),
});
export type OutlierFilter = z.input<typeof OutlierFilter>;

/** Row shaped to map onto `PostSample` (scoring) with `{ ...row }`. */
export interface LatestSnapshot {
  postId: string;
  publishedAt: Date;
  isPinned: boolean;
  durationS: number | null;
  capturedAt: number;
  views: number | null;
  likes: number | null;
  comments: number | null;
  shares: number | null;
  saves: number | null;
  reach: number | null;
}

export interface OutlierRow {
  postId: string;
  x: number | null;
  ratios: Record<string, number>;
  floorsMet: boolean;
  isMeme: boolean;
  reason: string;
  baselineN: number;
  scoredAt: number;
  hookPattern: string | null;
  format: string | null;
  angle: string | null;
  ctaType: string | null;
  classifiedAt: number | null;
}

const num = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));
const str = (v: unknown): string | null => (v === null || v === undefined ? null : String(v));

export async function upsertAccount(db: Client, input: AccountInput): Promise<string> {
  const a = AccountInput.parse(input);
  const res = await db.execute({
    sql: `INSERT INTO accounts (id, platform, handle, is_own, active, created_at)
          VALUES (?, ?, ?, ?, ?, ?)
          ON CONFLICT (platform, handle) DO UPDATE SET is_own = excluded.is_own, active = excluded.active
          RETURNING id`,
    args: [a.id ?? randomUUID(), a.platform, a.handle, +a.isOwn, +a.active, a.createdAt],
  });
  return String(res.rows[0]?.id);
}

/** Stops the radar from scanning a competitor account (never an own account). No-op when it does not exist. */
export async function deactivateAccount(db: Client, platform: string, handle: string): Promise<void> {
  await db.execute({ sql: "UPDATE accounts SET active = 0 WHERE platform = ? AND handle = ? AND is_own = 0", args: [platform, handle] });
}

export async function listActiveAccounts(db: Client): Promise<Account[]> {
  const res = await db.execute(
    "SELECT id, platform, handle, is_own, active, created_at FROM accounts WHERE active = 1 ORDER BY platform, handle",
  );
  return res.rows.map((r) => ({
    id: String(r.id),
    platform: String(r.platform),
    handle: String(r.handle),
    isOwn: Number(r.is_own) === 1,
    active: Number(r.active) === 1,
    createdAt: Number(r.created_at),
  }));
}

/** Idempotent on (platform, external_id); returns the stable post id. first_seen_at is never overwritten. */
export async function upsertPost(db: Client, input: PostInput): Promise<string> {
  const p = PostInput.parse(input);
  const res = await db.execute({
    sql: `INSERT INTO posts (id, account_id, platform, external_id, url, caption, transcript, video_url,
                             published_at, duration_s, is_pinned, first_seen_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT (platform, external_id) DO UPDATE SET
            url = excluded.url,
            caption = excluded.caption,
            transcript = COALESCE(excluded.transcript, posts.transcript),
            video_url = COALESCE(excluded.video_url, posts.video_url),
            published_at = excluded.published_at,
            duration_s = excluded.duration_s,
            is_pinned = excluded.is_pinned
          RETURNING id`,
    args: [
      p.id ?? randomUUID(),
      p.accountId,
      p.platform,
      p.externalId,
      p.url ?? null,
      p.caption ?? null,
      p.transcript ?? null,
      p.videoUrl ?? null,
      p.publishedAt,
      p.durationS ?? null,
      +p.isPinned,
      p.firstSeenAt,
    ],
  });
  return String(res.rows[0]?.id);
}

export async function addSnapshot(db: Client, input: SnapshotInput): Promise<string> {
  const s = SnapshotInput.parse(input);
  const id = s.id ?? randomUUID();
  await db.execute({
    sql: `INSERT INTO snapshots (id, post_id, captured_at, age_bucket, views, likes, comments, shares, saves, reach)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    args: [
      id,
      s.postId,
      s.capturedAt,
      s.ageBucket ?? null,
      s.views ?? null,
      s.likes ?? null,
      s.comments ?? null,
      s.shares ?? null,
      s.saves ?? null,
      s.reach ?? null,
    ],
  });
  return id;
}

/** Newest snapshot per post for one account. */
export async function latestSnapshotsForAccount(db: Client, accountId: string): Promise<LatestSnapshot[]> {
  const res = await db.execute({
    sql: `SELECT p.id AS post_id, p.published_at, p.is_pinned, p.duration_s,
                 s.captured_at, s.views, s.likes, s.comments, s.shares, s.saves, s.reach
          FROM posts p
          JOIN snapshots s ON s.post_id = p.id
          WHERE p.account_id = ?
            AND s.captured_at = (SELECT MAX(captured_at) FROM snapshots WHERE post_id = p.id)
          GROUP BY p.id
          ORDER BY p.published_at DESC`,
    args: [accountId],
  });
  return res.rows.map((r) => ({
    postId: String(r.post_id),
    publishedAt: new Date(Number(r.published_at)),
    isPinned: Number(r.is_pinned) === 1,
    durationS: num(r.duration_s),
    capturedAt: Number(r.captured_at),
    views: num(r.views),
    likes: num(r.likes),
    comments: num(r.comments),
    shares: num(r.shares),
    saves: num(r.saves),
    reach: num(r.reach),
  }));
}

/** Upsert by post_id. Re-scoring never touches classification labels. */
export async function saveOutlier(db: Client, input: OutlierInput): Promise<void> {
  const o = OutlierInput.parse(input);
  await db.execute({
    sql: `INSERT INTO outliers (post_id, x, ratios_json, floors_met, is_meme, reason, baseline_n, scored_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT (post_id) DO UPDATE SET
            x = excluded.x,
            ratios_json = excluded.ratios_json,
            floors_met = excluded.floors_met,
            is_meme = excluded.is_meme,
            reason = excluded.reason,
            baseline_n = excluded.baseline_n,
            scored_at = excluded.scored_at`,
    args: [o.postId, o.x, JSON.stringify(o.ratios), +o.floorsMet, +o.isMeme, o.reason, o.baselineN, o.scoredAt],
  });
}

export async function listOutliers(db: Client, filter: OutlierFilter = {}): Promise<OutlierRow[]> {
  const f = OutlierFilter.parse(filter);
  const where: string[] = [];
  const args: number[] = [];
  if (f.sinceMs !== undefined) {
    where.push("scored_at >= ?");
    args.push(f.sinceMs);
  }
  if (f.unclassifiedOnly) where.push("classified_at IS NULL");
  const res = await db.execute({
    sql: `SELECT * FROM outliers ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY x DESC, post_id`,
    args,
  });
  return res.rows.map((r) => ({
    postId: String(r.post_id),
    x: num(r.x),
    ratios: z.record(z.string(), z.number()).parse(JSON.parse(String(r.ratios_json))),
    floorsMet: Number(r.floors_met) === 1,
    isMeme: Number(r.is_meme) === 1,
    reason: String(r.reason),
    baselineN: Number(r.baseline_n),
    scoredAt: Number(r.scored_at),
    hookPattern: str(r.hook_pattern),
    format: str(r.format),
    angle: str(r.angle),
    ctaType: str(r.cta_type),
    classifiedAt: num(r.classified_at),
  }));
}

/**
 * Idempotent variant of `addSnapshot`: a second call for the same (post, captured_at)
 * overwrites the metrics of that row instead of inserting a duplicate. Returns the row id.
 */
export async function recordSnapshot(db: Client, input: SnapshotInput): Promise<string> {
  const s = SnapshotInput.parse(input);
  const res = await db.execute({
    sql: `INSERT INTO snapshots (id, post_id, captured_at, age_bucket, views, likes, comments, shares, saves, reach)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT (post_id, captured_at) DO UPDATE SET
            age_bucket = excluded.age_bucket,
            views = excluded.views,
            likes = excluded.likes,
            comments = excluded.comments,
            shares = excluded.shares,
            saves = excluded.saves,
            reach = excluded.reach
          RETURNING id`,
    args: [
      s.id ?? randomUUID(),
      s.postId,
      s.capturedAt,
      s.ageBucket ?? null,
      s.views ?? null,
      s.likes ?? null,
      s.comments ?? null,
      s.shares ?? null,
      s.saves ?? null,
      s.reach ?? null,
    ],
  });
  return String(res.rows[0]?.id);
}

export interface UnclassifiedOutlier {
  postId: string;
  platform: string;
  caption: string | null;
  transcript: string | null;
  durationS: number | null;
}

/** Outliers still without labels, joined with their post text, strongest first. */
export async function listUnclassifiedOutliers(db: Client, limit: number): Promise<UnclassifiedOutlier[]> {
  const res = await db.execute({
    sql: `SELECT o.post_id, p.platform, p.caption, p.transcript, p.duration_s
          FROM outliers o JOIN posts p ON p.id = o.post_id
          WHERE o.classified_at IS NULL
          ORDER BY o.x DESC, o.post_id
          LIMIT ?`,
    args: [Math.max(0, Math.floor(limit))],
  });
  return res.rows.map((r) => ({
    postId: String(r.post_id),
    platform: String(r.platform),
    caption: str(r.caption),
    transcript: str(r.transcript),
    durationS: num(r.duration_s),
  }));
}

export interface OutlierLabels {
  hookPattern: string;
  format: string;
  angle: string;
  ctaType: string;
}

export async function setOutlierLabels(
  db: Client,
  postId: string,
  labels: OutlierLabels,
  classifiedAt: number,
): Promise<void> {
  await db.execute({
    sql: `UPDATE outliers SET hook_pattern = ?, format = ?, angle = ?, cta_type = ?, classified_at = ?
          WHERE post_id = ?`,
    args: [labels.hookPattern, labels.format, labels.angle, labels.ctaType, classifiedAt, postId],
  });
}

/** Clears the labels of an outlier so the next classify run labels it again. */
export async function resetOutlierLabels(db: Client, postId: string): Promise<void> {
  await db.execute({
    sql: `UPDATE outliers SET hook_pattern = NULL, format = NULL, angle = NULL, cta_type = NULL, classified_at = NULL
          WHERE post_id = ?`,
    args: [postId],
  });
}

export interface OutlierToTranscribe {
  postId: string;
  videoUrl: string;
  durationS: number;
  x: number | null;
}

export const MIN_TRANSCRIBE_DURATION_S = 12;

/** Competitor outliers with a video url, no transcript yet and a duration of at least 12 s, strongest first. */
export async function listOutliersToTranscribe(db: Client, limit: number): Promise<OutlierToTranscribe[]> {
  const res = await db.execute({
    sql: `SELECT o.post_id, o.x, p.video_url, p.duration_s
          FROM outliers o
          JOIN posts p ON p.id = o.post_id
          JOIN accounts a ON a.id = p.account_id
          WHERE a.is_own = 0
            AND p.video_url IS NOT NULL AND p.video_url <> ''
            AND p.transcript IS NULL
            AND p.duration_s >= ?
          ORDER BY o.x DESC, o.post_id
          LIMIT ?`,
    args: [MIN_TRANSCRIBE_DURATION_S, Math.max(0, Math.floor(limit))],
  });
  return res.rows.map((r) => ({
    postId: String(r.post_id),
    videoUrl: String(r.video_url),
    durationS: Number(r.duration_s),
    x: num(r.x),
  }));
}

/** Saves the spoken text of a post. An empty string is a valid transcript (silent video): it is not retried. */
export async function setPostTranscript(db: Client, postId: string, transcript: string): Promise<void> {
  await db.execute({ sql: "UPDATE posts SET transcript = ? WHERE id = ?", args: [transcript, postId] });
}

export const SCRIPT_STATUSES =["draft", "approved", "rejected", "filmed", "published"] as const;
export type ScriptStatus = (typeof SCRIPT_STATUSES)[number];

const ScriptInput = z.object({
  id: z.string().min(1).optional(),
  sourcePostId: z.string().min(1).nullish(),
  planId: z.string().min(1).nullish(),
  title: z.string().min(1),
  bodyMd: z.string().min(1),
  hookPattern: z.string().nullish(),
  format: z.string().nullish(),
  angle: z.string().nullish(),
  ctaType: z.string().nullish(),
  pillar: z.string().nullish(),
  createdAt: ms,
});
export type ScriptInput = z.input<typeof ScriptInput>;

export interface ScriptRow {
  id: string;
  sourcePostId: string | null;
  planId: string | null;
  title: string;
  bodyMd: string;
  hookPattern: string | null;
  format: string | null;
  angle: string | null;
  ctaType: string | null;
  pillar: string | null;
  status: ScriptStatus;
  publishedPostId: string | null;
  createdAt: number;
}

/** Inserts a new script as `draft` and returns its id. */
export async function saveScript(db: Client, input: ScriptInput): Promise<string> {
  const s = ScriptInput.parse(input);
  const id = s.id ?? randomUUID();
  await db.execute({
    sql: `INSERT INTO scripts (id, source_post_id, plan_id, title, body_md, hook_pattern, format, angle,
                               cta_type, pillar, status, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft', ?)`,
    args: [
      id,
      s.sourcePostId ?? null,
      s.planId ?? null,
      s.title,
      s.bodyMd,
      s.hookPattern ?? null,
      s.format ?? null,
      s.angle ?? null,
      s.ctaType ?? null,
      s.pillar ?? null,
      s.createdAt,
    ],
  });
  return id;
}

/** Newest first. */
export async function listScripts(db: Client, filter: { status?: ScriptStatus } = {}): Promise<ScriptRow[]> {
  const status = filter.status === undefined ? undefined : z.enum(SCRIPT_STATUSES).parse(filter.status);
  const res = await db.execute({
    sql: `SELECT * FROM scripts ${status ? "WHERE status = ?" : ""} ORDER BY created_at DESC, id`,
    args: status ? [status] : [],
  });
  return res.rows.map((r) => ({
    id: String(r.id),
    sourcePostId: str(r.source_post_id),
    planId: str(r.plan_id),
    title: String(r.title),
    bodyMd: String(r.body_md),
    hookPattern: str(r.hook_pattern),
    format: str(r.format),
    angle: str(r.angle),
    ctaType: str(r.cta_type),
    pillar: str(r.pillar),
    status: z.enum(SCRIPT_STATUSES).parse(String(r.status)),
    publishedPostId: str(r.published_post_id),
    createdAt: Number(r.created_at),
  }));
}

/** Returns false when no script has that id. Throws on an unknown status. */
export async function setScriptStatus(db: Client, id: string, status: ScriptStatus): Promise<boolean> {
  const valid = z.enum(SCRIPT_STATUSES).parse(status);
  const res = await db.execute({ sql: "UPDATE scripts SET status = ? WHERE id = ?", args: [valid, id] });
  return res.rowsAffected > 0;
}

const CarouselInput = z.object({
  id: z.string().min(1).optional(),
  scriptId: z.string().min(1).nullish(),
  planId: z.string().min(1).nullish(),
  title: z.string().min(1),
  slidesJson: z.string().min(1),
  outDir: z.string().min(1).nullish(),
  createdAt: ms,
});
export type CarouselInput = z.input<typeof CarouselInput>;

export interface CarouselRow {
  id: string;
  scriptId: string | null;
  planId: string | null;
  title: string;
  slidesJson: string;
  outDir: string | null;
  status: string;
  createdAt: number;
}

/** Inserts a new carousel as `draft` and returns its id. */
export async function saveCarousel(db: Client, input: CarouselInput): Promise<string> {
  const c = CarouselInput.parse(input);
  const id = c.id ?? randomUUID();
  await db.execute({
    sql: `INSERT INTO carousels (id, script_id, plan_id, title, slides_json, out_dir, status, created_at)
          VALUES (?, ?, ?, ?, ?, ?, 'draft', ?)`,
    args: [id, c.scriptId ?? null, c.planId ?? null, c.title, c.slidesJson, c.outDir ?? null, c.createdAt],
  });
  return id;
}

/** Newest first. */
export async function listCarousels(db: Client): Promise<CarouselRow[]> {
  const res = await db.execute("SELECT * FROM carousels ORDER BY created_at DESC, id");
  return res.rows.map((r) => ({
    id: String(r.id),
    scriptId: str(r.script_id),
    planId: str(r.plan_id),
    title: String(r.title),
    slidesJson: String(r.slides_json),
    outDir: str(r.out_dir),
    status: String(r.status),
    createdAt: Number(r.created_at),
  }));
}

export interface OutlierSource {
  postId: string;
  caption: string | null;
  transcript: string | null;
  hookPattern: string | null;
  format: string | null;
  angle: string | null;
  ctaType: string | null;
}

/** Text and labels of an outlier post, or null when that post is not an outlier. */
export async function getOutlierSource(db: Client, postId: string): Promise<OutlierSource | null> {
  const res = await db.execute({
    sql: `SELECT o.post_id, p.caption, p.transcript, o.hook_pattern, o.format, o.angle, o.cta_type
          FROM outliers o JOIN posts p ON p.id = o.post_id WHERE o.post_id = ?`,
    args: [postId],
  });
  const r = res.rows[0];
  if (!r) return null;
  return {
    postId: String(r.post_id),
    caption: str(r.caption),
    transcript: str(r.transcript),
    hookPattern: str(r.hook_pattern),
    format: str(r.format),
    angle: str(r.angle),
    ctaType: str(r.cta_type),
  };
}

export interface StoredPlan {
  id: string;
  date: string;
  seed: string;
  items: SlateItem[];
  notes: string[];
  createdAt: number;
}

const StoredSlate = z.object({
  items: z.array(
    z.object({
      slot: z.number().int(),
      pillarId: z.string(),
      kind: z.enum(["remix", "original"]),
      sourcePostId: z.string().optional(),
      hookPattern: z.string(),
      format: z.string(),
      angle: z.string(),
      awareness: z.enum(AWARENESS_LEVELS).optional(),
      videoStyle: z.enum(VIDEO_STYLES).optional(),
      audience: z.string().optional(),
      salesAngle: z.string().optional(),
      scene: z.string().optional(),
      mix: z.enum(MIX_KINDS).optional(),
      growthCta: z.enum(GROWTH_CTAS).optional(),
      proofFocus: z.union([z.object({ index: z.number().int(), text: z.string() }), z.object({ none: z.literal(true) })]).optional(),
      offerKeyword: z.string().optional(),
      contentType: z.enum(CONTENT_TYPES).optional(),
      news: z
        .object({
          itemId: z.string(),
          title: z.string(),
          url: z.string(),
          source: z.string(),
          summary: z.string().nullable(),
          why: z.string(),
          angle: z.string(),
          when: z.enum(["hoy", "ayer", "hace unos días"]),
        })
        .optional(),
      why: z.string(),
    }),
  ),
  notes: z.array(z.string()),
});

function toStoredPlan(r: Record<string, unknown>): StoredPlan {
  const parsed = StoredSlate.parse(JSON.parse(String(r.items_json)));
  return {
    id: String(r.id),
    date: String(r.date),
    seed: String(r.seed),
    items: parsed.items,
    notes: parsed.notes,
    createdAt: Number(r.created_at),
  };
}

export async function getPlanByDate(db: Client, date: string): Promise<StoredPlan | null> {
  const res = await db.execute({ sql: "SELECT * FROM plans WHERE date = ?", args: [date] });
  const r = res.rows[0];
  return r ? toStoredPlan(r) : null;
}

/** Saves a slate under its date; the date is unique, so a second save for the same date is a no-op. */
export async function savePlan(
  db: Client,
  plan: { date: string; seed: string; items: SlateItem[]; notes: string[]; createdAt: number },
): Promise<void> {
  await db.execute({
    sql: `INSERT INTO plans (id, date, seed, items_json, created_at) VALUES (?, ?, ?, ?, ?)
          ON CONFLICT (date) DO NOTHING`,
    args: [randomUUID(), plan.date, plan.seed, JSON.stringify({ items: plan.items, notes: plan.notes }), plan.createdAt],
  });
}

/** Plans with `fromDate <= date < beforeDate` (YYYY-MM-DD), newest first. */
export async function listRecentPlans(db: Client, fromDate: string, beforeDate: string): Promise<StoredPlan[]> {
  const res = await db.execute({
    sql: "SELECT * FROM plans WHERE date >= ? AND date < ? ORDER BY date DESC",
    args: [fromDate, beforeDate],
  });
  return res.rows.map(toStoredPlan);
}

export interface PlanCandidateRow {
  postId: string;
  handle: string;
  x: number;
  hookPattern: string;
  format: string;
  angle: string;
  ctaType: string;
}

/** Classified, real outliers scored since `sinceMs` that no script has used as its source yet. Strongest first. */
export async function listPlanCandidates(db: Client, sinceMs: number): Promise<PlanCandidateRow[]> {
  const res = await db.execute({
    sql: `SELECT o.post_id, a.handle, o.x, o.hook_pattern, o.format, o.angle, o.cta_type
          FROM outliers o
          JOIN posts p ON p.id = o.post_id
          JOIN accounts a ON a.id = p.account_id
          WHERE o.classified_at IS NOT NULL AND o.scored_at >= ? AND o.x IS NOT NULL
            AND o.is_meme = 0
            AND NOT EXISTS (SELECT 1 FROM scripts s WHERE s.source_post_id = o.post_id)
          ORDER BY o.x DESC, o.post_id`,
    args: [sinceMs],
  });
  return res.rows.map((r) => ({
    postId: String(r.post_id),
    handle: String(r.handle),
    x: Number(r.x),
    hookPattern: String(r.hook_pattern),
    format: String(r.format),
    angle: String(r.angle),
    ctaType: String(r.cta_type),
  }));
}

/** Marks a script as the one written for `slot` of a daily plan. Returns false when the script does not exist. */
export async function attachScriptToPlan(db: Client, scriptId: string, planId: string, slot: number): Promise<boolean> {
  const res = await db.execute({
    sql: "UPDATE scripts SET plan_id = ?, plan_slot = ? WHERE id = ?",
    args: [planId, slot, scriptId],
  });
  return res.rowsAffected > 0;
}

export interface PlanScript {
  scriptId: string;
  slot: number;
  title: string;
}

/** Scripts already written for a plan, one per slot. */
export async function listPlanScripts(db: Client, planId: string): Promise<PlanScript[]> {
  const res = await db.execute({
    sql: "SELECT id, plan_slot, title FROM scripts WHERE plan_id = ? AND plan_slot IS NOT NULL ORDER BY plan_slot",
    args: [planId],
  });
  return res.rows.map((r) => ({ scriptId: String(r.id), slot: Number(r.plan_slot), title: String(r.title) }));
}

export interface OutlierWithHandle {
  postId: string;
  handle: string;
  x: number;
}

/** Real outliers (not memes or non-qualifying scores) scored at or after `sinceMs`, strongest first. */
export async function listOutliersWithHandle(db: Client, sinceMs: number): Promise<OutlierWithHandle[]> {
  const res = await db.execute({
    sql: `SELECT o.post_id, a.handle, o.x
          FROM outliers o
          JOIN posts p ON p.id = o.post_id
          JOIN accounts a ON a.id = p.account_id
          WHERE o.scored_at >= ? AND o.x IS NOT NULL AND o.reason LIKE 'Outlier%'
          ORDER BY o.x DESC, o.post_id`,
    args: [sinceMs],
  });
  return res.rows.map((r) => ({ postId: String(r.post_id), handle: String(r.handle), x: Number(r.x) }));
}

/** Handle of the account that owns a post, or null when the post is unknown. */
export async function getPostHandle(db: Client, postId: string): Promise<string | null> {
  const res = await db.execute({
    sql: "SELECT a.handle FROM posts p JOIN accounts a ON a.id = p.account_id WHERE p.id = ?",
    args: [postId],
  });
  const r = res.rows[0];
  return r ? String(r.handle) : null;
}

/** Age buckets already stored for a post, with the capture time of the snapshot that holds each. */
export async function listSnapshotBuckets(db: Client, postId: string): Promise<{ ageBucket: string; capturedAt: number }[]> {
  const res = await db.execute({
    sql: "SELECT age_bucket, captured_at FROM snapshots WHERE post_id = ? AND age_bucket IS NOT NULL",
    args: [postId],
  });
  return res.rows.map((r) => ({ ageBucket: String(r.age_bucket), capturedAt: Number(r.captured_at) }));
}

/** Ids of the own accounts of a platform; when `handle` is given, only that account. */
export async function findOwnAccountIds(db: Client, platform: string, handle?: string): Promise<string[]> {
  const res = await db.execute({
    sql: `SELECT id FROM accounts WHERE platform = ? AND is_own = 1 ${handle === undefined ? "" : "AND handle = ?"} ORDER BY id`,
    args: handle === undefined ? [platform] : [platform, handle],
  });
  return res.rows.map((r) => String(r.id));
}

export interface OwnPostLabels {
  postId: string;
  url: string | null;
  externalId: string;
  pillar: string | null;
  hookPattern: string | null;
  format: string | null;
  angle: string | null;
  ctaType: string | null;
}

/** Own posts of an account that a script was published as, with that script's labels (newest script wins). */
export async function listOwnPostLabels(db: Client, accountId: string): Promise<OwnPostLabels[]> {
  const res = await db.execute({
    sql: `SELECT p.id AS post_id, p.url, p.external_id, s.pillar, s.hook_pattern, s.format, s.angle, s.cta_type
          FROM scripts s JOIN posts p ON p.id = s.published_post_id
          WHERE p.account_id = ?
          ORDER BY s.created_at, s.id`,
    args: [accountId],
  });
  const byPost = new Map<string, OwnPostLabels>();
  for (const r of res.rows) {
    byPost.set(String(r.post_id), {
      postId: String(r.post_id),
      url: str(r.url),
      externalId: String(r.external_id),
      pillar: str(r.pillar),
      hookPattern: str(r.hook_pattern),
      format: str(r.format),
      angle: str(r.angle),
      ctaType: str(r.cta_type),
    });
  }
  return [...byPost.values()];
}

/** Url and external id of any post, or null when it does not exist. */
export async function getPostRef(db: Client, postId: string): Promise<{ url: string | null; externalId: string } | null> {
  const res = await db.execute({ sql: "SELECT url, external_id FROM posts WHERE id = ?", args: [postId] });
  const r = res.rows[0];
  return r ? { url: str(r.url), externalId: String(r.external_id) } : null;
}

export interface CompetitorOutlier {
  postId: string;
  x: number;
  hookPattern: string;
  format: string;
  angle: string;
  ctaType: string;
}

/** Classified, non-meme outliers of accounts that are not the owner's. */
export async function listClassifiedCompetitorOutliers(db: Client): Promise<CompetitorOutlier[]> {
  const res = await db.execute(
    `SELECT o.post_id, o.x, o.hook_pattern, o.format, o.angle, o.cta_type
     FROM outliers o
     JOIN posts p ON p.id = o.post_id
     JOIN accounts a ON a.id = p.account_id
     WHERE a.is_own = 0 AND o.classified_at IS NOT NULL AND o.x IS NOT NULL AND o.is_meme = 0
     ORDER BY o.post_id`,
  );
  return res.rows.map((r) => ({
    postId: String(r.post_id),
    x: Number(r.x),
    hookPattern: String(r.hook_pattern),
    format: String(r.format),
    angle: String(r.angle),
    ctaType: String(r.cta_type),
  }));
}

const WeightsJson = z.record(z.string(), z.record(z.string(), z.number()));

export interface LearnedWeightsInput {
  computedAt: number;
  ownPosts: number;
  ownShare: number;
  weights: Record<string, Record<string, number>>;
  reportMd: string;
}

export interface StoredWeights extends LearnedWeightsInput {
  id: string;
}

export async function saveLearnedWeights(db: Client, input: LearnedWeightsInput): Promise<string> {
  const id = randomUUID();
  await db.execute({
    sql: `INSERT INTO learned_weights (id, computed_at, own_posts, own_share, weights_json, report_md)
          VALUES (?, ?, ?, ?, ?, ?)`,
    args: [id, input.computedAt, input.ownPosts, input.ownShare, JSON.stringify(WeightsJson.parse(input.weights)), input.reportMd],
  });
  return id;
}

/** The most recently computed learned weights, or null when the learning loop never ran. */
export async function latestWeights(db: Client): Promise<StoredWeights | null> {
  const res = await db.execute("SELECT * FROM learned_weights ORDER BY computed_at DESC, rowid DESC LIMIT 1");
  const r = res.rows[0];
  if (!r) return null;
  return {
    id: String(r.id),
    computedAt: Number(r.computed_at),
    ownPosts: Number(r.own_posts),
    ownShare: Number(r.own_share),
    weights: WeightsJson.parse(JSON.parse(String(r.weights_json))),
    reportMd: String(r.report_md),
  };
}

export const POST_MORTEM_KINDS = ["new_best", "breakout", "flop"] as const;
export type PostMortemKind = (typeof POST_MORTEM_KINDS)[number];
export const POST_MORTEM_STATUSES = ["proposed", "approved", "rejected"] as const;
export type PostMortemStatus = (typeof POST_MORTEM_STATUSES)[number];

export interface PostMortemInput {
  postId: string;
  kind: PostMortemKind;
  x: number;
  bodyMd: string;
  proposedLessons: string[];
  createdAt: number;
}

export interface PostMortemRow extends PostMortemInput {
  id: string;
  status: PostMortemStatus;
  postUrl: string | null;
  postExternalId: string;
}

export async function savePostMortem(db: Client, input: PostMortemInput): Promise<string> {
  const id = randomUUID();
  await db.execute({
    sql: `INSERT INTO post_mortems (id, post_id, kind, x, body_md, proposed_lessons_json, status, created_at)
          VALUES (?, ?, ?, ?, ?, ?, 'proposed', ?)`,
    args: [
      id,
      input.postId,
      z.enum(POST_MORTEM_KINDS).parse(input.kind),
      input.x,
      input.bodyMd,
      JSON.stringify(input.proposedLessons),
      input.createdAt,
    ],
  });
  return id;
}

/** Ids of the posts that already have a post-mortem. */
export async function listPostMortemPostIds(db: Client): Promise<Set<string>> {
  const res = await db.execute("SELECT post_id FROM post_mortems");
  return new Set(res.rows.map((r) => String(r.post_id)));
}

export async function getPostMortem(db: Client, id: string): Promise<PostMortemRow | null> {
  const res = await db.execute({
    sql: `SELECT m.*, p.url, p.external_id FROM post_mortems m JOIN posts p ON p.id = m.post_id WHERE m.id = ?`,
    args: [id],
  });
  const r = res.rows[0];
  if (!r) return null;
  return {
    id: String(r.id),
    postId: String(r.post_id),
    kind: z.enum(POST_MORTEM_KINDS).parse(String(r.kind)),
    x: Number(r.x),
    bodyMd: String(r.body_md),
    proposedLessons: z.array(z.string()).parse(JSON.parse(String(r.proposed_lessons_json))),
    status: z.enum(POST_MORTEM_STATUSES).parse(String(r.status)),
    createdAt: Number(r.created_at),
    postUrl: str(r.url),
    postExternalId: String(r.external_id),
  };
}

export async function setPostMortemStatus(db: Client, id: string, status: PostMortemStatus): Promise<boolean> {
  const valid = z.enum(POST_MORTEM_STATUSES).parse(status);
  const res = await db.execute({ sql: "UPDATE post_mortems SET status = ? WHERE id = ?", args: [valid, id] });
  return res.rowsAffected > 0;
}

export interface LessonLogInput {
  rule: string;
  evidence: string;
  source: string;
  scope: string;
  actor: string;
  createdAt: number;
}

export async function logLesson(db: Client, input: LessonLogInput): Promise<string> {
  const id = randomUUID();
  await db.execute({
    sql: `INSERT INTO lessons_log (id, rule, evidence, source, scope, actor, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    args: [id, input.rule, input.evidence, input.source, input.scope, input.actor, input.createdAt],
  });
  return id;
}

/** Links a script to the post it was published as. Returns false when the script does not exist. */
export async function setScriptPublishedPost(db: Client, scriptId: string, postId: string): Promise<boolean> {
  const res = await db.execute({
    sql: "UPDATE scripts SET published_post_id = ? WHERE id = ?",
    args: [postId, scriptId],
  });
  return res.rowsAffected > 0;
}

export interface OutlierDetail extends OutlierRow {
  handle: string;
  url: string | null;
  caption: string | null;
}

/** Outliers scored at or after `sinceMs` with the account handle and post text, highest x first. */
export async function listOutlierDetails(db: Client, sinceMs: number): Promise<OutlierDetail[]> {
  const base = await listOutliers(db, { sinceMs });
  const res = await db.execute({
    sql: `SELECT o.post_id, a.handle, p.url, p.caption
          FROM outliers o
          JOIN posts p ON p.id = o.post_id
          JOIN accounts a ON a.id = p.account_id
          WHERE o.scored_at >= ?`,
    args: [sinceMs],
  });
  const extra = new Map(res.rows.map((r) => [String(r.post_id), r]));
  return base.map((o) => {
    const e = extra.get(o.postId);
    return { ...o, handle: e ? String(e.handle) : "?", url: e ? str(e.url) : null, caption: e ? str(e.caption) : null };
  });
}

export async function getScript(db: Client, id: string): Promise<(ScriptRow & { planSlot: number | null }) | null> {
  const row = (await listScripts(db)).find((s) => s.id === id);
  if (!row) return null;
  const res = await db.execute({ sql: "SELECT plan_slot FROM scripts WHERE id = ?", args: [id] });
  return { ...row, planSlot: num(res.rows[0]?.plan_slot) };
}

/** Brief of the plan slot a script was written for; null when it has none (older plans, manual scripts). */
export async function getScriptBrief(
  db: Client,
  scriptId: string,
): Promise<{ awareness?: Awareness; videoStyle?: VideoStyle; audience?: string; salesAngle?: string; mix?: MixKind; growthCta?: GrowthCta; contentType?: ContentType } | null> {
  const res = await db.execute({
    sql: `SELECT p.items_json AS items_json, s.plan_slot AS plan_slot
          FROM scripts s JOIN plans p ON p.id = s.plan_id WHERE s.id = ? AND s.plan_slot IS NOT NULL`,
    args: [scriptId],
  });
  const row = res.rows[0];
  if (!row) return null;
  // An old or broken plan row must not turn the script page into a 500: it simply has no brief.
  let raw: unknown;
  try {
    raw = JSON.parse(String(row.items_json));
  } catch {
    return null;
  }
  const parsed = StoredSlate.safeParse(raw);
  if (!parsed.success) return null;
  const item = parsed.data.items.find((i) => i.slot === Number(row.plan_slot));
  if (!item || (!item.awareness && !item.videoStyle && !item.audience && !item.mix && !item.growthCta && !item.contentType)) return null;
  return {
    ...(item.awareness && { awareness: item.awareness }),
    ...(item.videoStyle && { videoStyle: item.videoStyle }),
    ...(item.audience && { audience: item.audience }),
    ...(item.salesAngle && { salesAngle: item.salesAngle }),
    ...(item.mix && { mix: item.mix }),
    ...(item.growthCta && { growthCta: item.growthCta }),
    ...(item.contentType && { contentType: item.contentType }),
  };
}

export async function getCarousel(db: Client, id: string): Promise<CarouselRow | null> {
  return (await listCarousels(db)).find((c) => c.id === id) ?? null;
}

/**
 * Pillar of a carousel: its script's pillar, else the first slate item of its plan that no script took
 * (the carousel is written for the slot the scripts leave free). Null when neither resolves.
 */
export async function getCarouselPillar(db: Client, carousel: Pick<CarouselRow, "scriptId" | "planId">): Promise<string | null> {
  if (carousel.scriptId) {
    const res = await db.execute({ sql: "SELECT pillar FROM scripts WHERE id = ?", args: [carousel.scriptId] });
    const pillar = str(res.rows[0]?.pillar);
    if (pillar) return pillar;
  }
  if (!carousel.planId) return null;
  const res = await db.execute({ sql: "SELECT * FROM plans WHERE id = ?", args: [carousel.planId] });
  const row = res.rows[0];
  if (!row) return null;
  const plan = toStoredPlan(row);
  const taken = new Set((await listPlanScripts(db, plan.id)).map((s) => s.slot));
  return (plan.items.find((i) => !taken.has(i.slot)) ?? plan.items[0])?.pillarId ?? null;
}

/** The carousel written for a daily plan (at most one), or null. */
export async function getCarouselByPlan(db: Client, planId: string): Promise<CarouselRow | null> {
  return (await listCarousels(db)).find((c) => c.planId === planId) ?? null;
}

/** Newest first. */
export async function listPostMortems(db: Client): Promise<PostMortemRow[]> {
  const res = await db.execute("SELECT id FROM post_mortems ORDER BY created_at DESC, rowid DESC");
  const rows: PostMortemRow[] = [];
  for (const r of res.rows) {
    const pm = await getPostMortem(db, String(r.id));
    if (pm) rows.push(pm);
  }
  return rows;
}

export const LEAD_STATUSES = ["new", "contacted", "won", "lost"] as const;
export type LeadStatus = (typeof LEAD_STATUSES)[number];

export interface KeywordLeadInput {
  commentId: string;
  postId: string;
  keyword: string;
  offerId: string | null;
  username: string;
  commentedAt: number;
  firstSeenAt: number;
}

export interface LeadRow extends KeywordLeadInput {
  postUrl: string | null;
  status: LeadStatus;
  contactedAt: number | null;
}

/** Idempotent on comment_id. Returns true when the lead is new; an existing row (and its status) is never touched. */
export async function saveKeywordLead(db: Client, input: KeywordLeadInput): Promise<boolean> {
  const res = await db.execute({
    sql: `INSERT INTO keyword_leads (comment_id, post_id, keyword, offer_id, username, commented_at, first_seen_at)
          VALUES (?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT (comment_id) DO NOTHING`,
    args: [input.commentId, input.postId, input.keyword, input.offerId, input.username, input.commentedAt, input.firstSeenAt],
  });
  return res.rowsAffected > 0;
}

/** Leads newest comment first, optionally only one status and/or comments made at or after `sinceMs`. */
export async function listLeads(db: Client, filter: { status?: LeadStatus; sinceMs?: number } = {}): Promise<LeadRow[]> {
  const where: string[] = [];
  const args: (string | number)[] = [];
  if (filter.status !== undefined) {
    where.push("l.status = ?");
    args.push(filter.status);
  }
  if (filter.sinceMs !== undefined) {
    where.push("l.commented_at >= ?");
    args.push(filter.sinceMs);
  }
  const res = await db.execute({
    sql: `SELECT l.*, p.url AS post_url FROM keyword_leads l JOIN posts p ON p.id = l.post_id
          ${where.length > 0 ? `WHERE ${where.join(" AND ")}` : ""}
          ORDER BY l.commented_at DESC, l.comment_id`,
    args,
  });
  return res.rows.map((r) => ({
    commentId: String(r.comment_id),
    postId: String(r.post_id),
    postUrl: str(r.post_url),
    keyword: String(r.keyword),
    offerId: str(r.offer_id),
    username: String(r.username),
    commentedAt: Number(r.commented_at),
    firstSeenAt: Number(r.first_seen_at),
    status: String(r.status) as LeadStatus,
    contactedAt: num(r.contacted_at),
  }));
}

/**
 * Sets a lead's status. The first contact time is kept on later transitions; going back to "new" clears it.
 * Returns false when the lead does not exist.
 */
export async function setLeadStatus(db: Client, commentId: string, status: LeadStatus, atMs: number): Promise<boolean> {
  const res = await db.execute({
    sql: `UPDATE keyword_leads
          SET status = ?1,
              contacted_at = CASE WHEN ?1 = 'new' THEN NULL ELSE COALESCE(contacted_at, ?2) END
          WHERE comment_id = ?3`,
    args: [status, atMs, commentId],
  });
  return res.rowsAffected > 0;
}

/** Number of leads per post id (all statuses). */
export async function leadCountsByPost(db: Client): Promise<Map<string, number>> {
  const res = await db.execute("SELECT post_id, COUNT(*) AS n FROM keyword_leads GROUP BY post_id");
  return new Map(res.rows.map((r) => [String(r.post_id), Number(r.n)]));
}

/** The most recently published posts of an account, newest first. */
export async function listRecentPostsOfAccount(
  db: Client,
  accountId: string,
  limit: number,
): Promise<{ id: string; externalId: string; url: string | null }[]> {
  const res = await db.execute({
    sql: "SELECT id, external_id, url FROM posts WHERE account_id = ? ORDER BY published_at DESC, id LIMIT ?",
    args: [accountId, limit],
  });
  return res.rows.map((r) => ({ id: String(r.id), externalId: String(r.external_id), url: str(r.url) }));
}

/** When something last happened and how many times since the start of the day. */
export interface DayActivity {
  lastAt: number | null;
  today: number;
}

/** What each part of the system did, read from the timestamps the tables already keep. */
export interface ActivityStats {
  /** Competitor outliers scored and competitor posts first seen. */
  scoring: DayActivity & { postsSeenToday: number };
  /** Posts has no transcript timestamp, so this follows the scoring time of the outliers that have one. */
  transcripts: DayActivity;
  classification: DayActivity;
  plans: { lastAt: number | null };
  scripts: DayActivity;
  carousels: DayActivity;
  leads: DayActivity;
  metrics: { lastSnapshotAt: number | null; snapshotsToday: number; lastWeightsAt: number | null; weightsToday: number };
}

/** Read-only counters for the "Tus agentes" overview; `dayStartMs` is the start of the local day. */
export async function getActivityStats(db: Client, dayStartMs: number): Promise<ActivityStats> {
  const res = await db.execute({
    sql: `SELECT
  (SELECT COUNT(*) FROM outliers WHERE scored_at >= ?1) AS scored_today,
  (SELECT MAX(scored_at) FROM outliers) AS scored_last,
  (SELECT COUNT(*) FROM posts p JOIN accounts a ON a.id = p.account_id WHERE a.is_own = 0 AND p.first_seen_at >= ?1) AS seen_today,
  (SELECT MAX(s.captured_at) FROM snapshots s JOIN posts p ON p.id = s.post_id JOIN accounts a ON a.id = p.account_id WHERE a.is_own = 0) AS rival_snapshot_last,
  (SELECT COUNT(*) FROM outliers o JOIN posts p ON p.id = o.post_id WHERE p.transcript IS NOT NULL AND p.transcript <> '' AND o.scored_at >= ?1) AS transcripts_today,
  (SELECT MAX(o.scored_at) FROM outliers o JOIN posts p ON p.id = o.post_id WHERE p.transcript IS NOT NULL AND p.transcript <> '') AS transcripts_last,
  (SELECT COUNT(*) FROM outliers WHERE classified_at >= ?1) AS classified_today,
  (SELECT MAX(classified_at) FROM outliers) AS classified_last,
  (SELECT MAX(created_at) FROM plans) AS plans_last,
  (SELECT COUNT(*) FROM scripts WHERE created_at >= ?1) AS scripts_today,
  (SELECT MAX(created_at) FROM scripts) AS scripts_last,
  (SELECT COUNT(*) FROM carousels WHERE created_at >= ?1) AS carousels_today,
  (SELECT MAX(created_at) FROM carousels) AS carousels_last,
  (SELECT COUNT(*) FROM keyword_leads WHERE first_seen_at >= ?1) AS leads_today,
  (SELECT MAX(first_seen_at) FROM keyword_leads) AS leads_last,
  (SELECT COUNT(*) FROM snapshots s JOIN posts p ON p.id = s.post_id JOIN accounts a ON a.id = p.account_id WHERE a.is_own = 1 AND s.captured_at >= ?1) AS own_snapshots_today,
  (SELECT MAX(s.captured_at) FROM snapshots s JOIN posts p ON p.id = s.post_id JOIN accounts a ON a.id = p.account_id WHERE a.is_own = 1) AS own_snapshot_last,
  (SELECT COUNT(*) FROM learned_weights WHERE computed_at >= ?1) AS weights_today,
  (SELECT MAX(computed_at) FROM learned_weights) AS weights_last`,
    args: [dayStartMs],
  });
  const r: Record<string, unknown> = res.rows[0] ?? {};
  const n = (v: unknown): number => Number(v ?? 0);
  const latest = (a: number | null, b: number | null): number | null => (a === null ? b : b === null ? a : Math.max(a, b));
  return {
    scoring: { lastAt: latest(num(r.scored_last), num(r.rival_snapshot_last)), today: n(r.scored_today), postsSeenToday: n(r.seen_today) },
    transcripts: { lastAt: num(r.transcripts_last), today: n(r.transcripts_today) },
    classification: { lastAt: num(r.classified_last), today: n(r.classified_today) },
    plans: { lastAt: num(r.plans_last) },
    scripts: { lastAt: num(r.scripts_last), today: n(r.scripts_today) },
    carousels: { lastAt: num(r.carousels_last), today: n(r.carousels_today) },
    leads: { lastAt: num(r.leads_last), today: n(r.leads_today) },
    metrics: {
      lastSnapshotAt: num(r.own_snapshot_last),
      snapshotsToday: n(r.own_snapshots_today),
      lastWeightsAt: num(r.weights_last),
      weightsToday: n(r.weights_today),
    },
  };
}

/** The Claude tasks that have their own agent card. */
export const AGENT_TASKS = ["classify", "write_script", "write_carousel"] as const;
export type AgentTask = (typeof AGENT_TASKS)[number];

/** Latest run, latest success and latest failure of one task in `llm_runs`. */
export interface TaskRuns {
  lastRunAt: number | null;
  lastOkAt: number | null;
  lastFailAt: number | null;
}

export async function latestRunsByTask(db: Client): Promise<Record<AgentTask, TaskRuns>> {
  const res = await db.execute({
    sql: `SELECT task,
       MAX(created_at) AS last_run,
       MAX(CASE WHEN ok = 1 THEN created_at END) AS last_ok,
       MAX(CASE WHEN ok = 0 THEN created_at END) AS last_fail
FROM llm_runs WHERE task IN (${AGENT_TASKS.map(() => "?").join(", ")}) GROUP BY task`,
    args: [...AGENT_TASKS],
  });
  const out = Object.fromEntries(AGENT_TASKS.map((t) => [t, { lastRunAt: null, lastOkAt: null, lastFailAt: null }])) as Record<AgentTask, TaskRuns>;
  for (const r of res.rows) {
    out[String(r.task) as AgentTask] = { lastRunAt: num(r.last_run), lastOkAt: num(r.last_ok), lastFailAt: num(r.last_fail) };
  }
  return out;
}
