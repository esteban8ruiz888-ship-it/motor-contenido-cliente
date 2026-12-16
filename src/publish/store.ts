import { randomUUID } from "node:crypto";
import type { Client } from "@libsql/client";
import { PublishError } from "./instagram-publish.ts";

export type PublicationKind = "reel" | "carousel" | "story";
/** `unknown`: Instagram may or may not have published; the source stays locked until the owner confirms. */
export type PublicationStatus = "pending" | "publishing" | "published" | "failed" | "unknown";

export interface PublicationRow {
  id: string;
  kind: PublicationKind;
  sourceId: string;
  status: PublicationStatus;
  caption: string | null;
  igMediaId: string | null;
  permalink: string | null;
  error: string | null;
  containerId: string | null;
  createdAt: number;
  publishedAt: number | null;
  heartbeatAt: number | null;
}

/** An attempt whose heartbeat is older than this is dead (the panel restarted). Long uploads and polls refresh it, so they are never reaped. */
export const HEARTBEAT_STALE_MS = 5 * 60_000;

const optStr = (v: unknown): string | null => (v === null || v === undefined ? null : String(v));
const optNum = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));

function toRow(r: Record<string, unknown>): PublicationRow {
  return {
    id: String(r.id),
    kind: String(r.kind) as PublicationKind,
    sourceId: String(r.source_id),
    status: String(r.status) as PublicationStatus,
    caption: optStr(r.caption),
    igMediaId: optStr(r.ig_media_id),
    permalink: optStr(r.permalink),
    error: optStr(r.error),
    containerId: optStr(r.container_id),
    createdAt: Number(r.created_at),
    publishedAt: optNum(r.published_at),
    heartbeatAt: optNum(r.heartbeat_at),
  };
}

/** The newest attempt for a source, or null. */
export async function latestPublication(db: Client, kind: PublicationKind, sourceId: string): Promise<PublicationRow | null> {
  const res = await db.execute({ sql: "SELECT * FROM publications WHERE kind = ? AND source_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1", args: [kind, sourceId] });
  return res.rows[0] ? toRow(res.rows[0] as unknown as Record<string, unknown>) : null;
}

/**
 * Settles attempts whose heartbeat went silent. One that never reached media_publish (no container id) cannot have
 * posted anything: it fails and may be retried. One that did is `unknown`: it keeps the lock until the owner checks Instagram.
 */
export async function reapStalePublications(db: Client, nowMs: number): Promise<number> {
  const cutoff = nowMs - HEARTBEAT_STALE_MS;
  const unknown = await db.execute({
    sql: "UPDATE publications SET status = 'unknown', error = ? WHERE status IN ('pending','publishing') AND container_id IS NOT NULL AND COALESCE(heartbeat_at, created_at) < ?",
    args: ["La publicación se interrumpió justo al publicar. Revisa tu Instagram antes de reintentar.", cutoff],
  });
  const failed = await db.execute({
    sql: "UPDATE publications SET status = 'failed', error = ? WHERE status IN ('pending','publishing') AND container_id IS NULL AND COALESCE(heartbeat_at, created_at) < ?",
    args: ["La publicación se interrumpió antes de enviarse a Instagram (el panel se reinició). Puedes reintentar.", cutoff],
  });
  return unknown.rowsAffected + failed.rowsAffected;
}

export type ClaimResult = { ok: true; id: string } | { ok: false; existing: PublicationRow | null };

/**
 * The lock: inserts a `publishing` row. The partial unique index rejects it while the same source is
 * publishing, unknown or already published, so double taps and concurrent requests produce exactly one winner.
 */
export async function claimPublication(db: Client, input: { kind: PublicationKind; sourceId: string; caption: string; nowMs: number }): Promise<ClaimResult> {
  await reapStalePublications(db, input.nowMs);
  const id = randomUUID();
  try {
    await db.execute({
      sql: "INSERT INTO publications (id, kind, source_id, status, caption, created_at, heartbeat_at) VALUES (?, ?, ?, 'publishing', ?, ?, ?)",
      args: [id, input.kind, input.sourceId, input.caption, input.nowMs, input.nowMs],
    });
    return { ok: true, id };
  } catch (err) {
    if (/UNIQUE|constraint/i.test((err as Error).message)) return { ok: false, existing: await latestPublication(db, input.kind, input.sourceId) };
    throw err;
  }
}

export async function touchHeartbeat(db: Client, id: string, nowMs: number): Promise<void> {
  await db.execute({ sql: "UPDATE publications SET heartbeat_at = ? WHERE id = ? AND status = 'publishing'", args: [nowMs, id] });
}

/**
 * Saved right before media_publish: from then on an unclear outcome can be checked against Instagram.
 * Only a live attempt may save it: one the reaper already settled (the Mac slept, another attempt may hold the lock)
 * throws here, so it stops BEFORE media_publish and can never post twice.
 */
export async function setContainerId(db: Client, id: string, containerId: string): Promise<void> {
  const res = await db.execute({ sql: "UPDATE publications SET container_id = ? WHERE id = ? AND status = 'publishing'", args: [containerId, id] });
  if (res.rowsAffected === 0) throw new PublishError("busy", "Este intento de publicación ya se dio por interrumpido; no se envía a Instagram para no publicar dos veces.");
}

/** `mediaId` is null when the post was confirmed through its container but Instagram's media id could not be read. */
export async function markPublished(db: Client, id: string, r: { mediaId: string | null; permalink: string | null; nowMs: number }): Promise<void> {
  await db.execute({ sql: "UPDATE publications SET status = 'published', ig_media_id = ?, permalink = ?, error = NULL, published_at = ? WHERE id = ?", args: [r.mediaId, r.permalink, r.nowMs, id] });
}

/** Only from 'publishing' or 'unknown': a published row is never turned into a failure (that would invite a second post). */
export async function markFailed(db: Client, id: string, error: string): Promise<void> {
  await db.execute({ sql: "UPDATE publications SET status = 'failed', error = ? WHERE id = ? AND status IN ('publishing','unknown')", args: [error, id] });
}

export async function markUnknown(db: Client, id: string, error: string): Promise<void> {
  await db.execute({ sql: "UPDATE publications SET status = 'unknown', error = ? WHERE id = ?", args: [error, id] });
}

/** The owner checked Instagram and says it was NOT published: only then does an unknown attempt become retryable. */
export async function resolveUnknownAsFailed(db: Client, kind: PublicationKind, sourceId: string): Promise<boolean> {
  const res = await db.execute({
    sql: "UPDATE publications SET status = 'failed', error = ? WHERE kind = ? AND source_id = ? AND status = 'unknown'",
    args: ["Confirmaste que no se publicó en Instagram.", kind, sourceId],
  });
  return res.rowsAffected > 0;
}

/** Records that the owner uploaded this reel to TikTok by hand. The first tap wins, so a second one keeps the original time. */
export async function markTikTokUploaded(db: Client, scriptId: string, atMs: number): Promise<void> {
  await db.execute({ sql: "INSERT OR IGNORE INTO tiktok_uploads (script_id, uploaded_at) VALUES (?, ?)", args: [scriptId, atMs] });
}

/** When the owner said he uploaded this reel to TikTok, or null. */
export async function getTikTokUpload(db: Client, scriptId: string): Promise<number | null> {
  const res = await db.execute({ sql: "SELECT uploaded_at FROM tiktok_uploads WHERE script_id = ?", args: [scriptId] });
  return res.rows[0] ? Number(res.rows[0].uploaded_at) : null;
}
