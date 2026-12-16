import { randomUUID } from "node:crypto";
import type { Client } from "@libsql/client";
import { NEWS_SOURCES, type NewsItemInput, type NewsSource } from "./types.ts";

export interface NewsRow {
  id: string;
  source: NewsSource;
  title: string;
  url: string;
  summary: string | null;
  publishedAt: number | null;
  fetchedAt: number;
  stars: number | null;
  score: number | null;
  pickedAt: number | null;
  pickWhy: string | null;
  pickAngle: string | null;
  scriptId: string | null;
}

const optNum = (x: unknown): number | null => (x === null || x === undefined ? null : Number(x));
const optStr = (x: unknown): string | null => (x === null || x === undefined ? null : String(x));

function toRow(r: Record<string, unknown>): NewsRow {
  const source = String(r.source);
  return {
    id: String(r.id),
    source: (NEWS_SOURCES as readonly string[]).includes(source) ? (source as NewsSource) : "hackernews",
    title: String(r.title),
    url: String(r.url),
    summary: optStr(r.summary),
    publishedAt: optNum(r.published_at),
    fetchedAt: Number(r.fetched_at),
    stars: optNum(r.stars),
    score: optNum(r.score),
    pickedAt: optNum(r.picked_at),
    pickWhy: optStr(r.pick_why),
    pickAngle: optStr(r.pick_angle),
    scriptId: optStr(r.script_id),
  };
}

/** When the item happened: its publication date, or when it was first seen. */
const WHEN = "COALESCE(published_at, fetched_at)";

/** Upserts on url. Returns how many items are new. */
export async function saveNewsItems(db: Client, items: readonly NewsItemInput[], fetchedAt: number): Promise<number> {
  let added = 0;
  for (const i of items) {
    const res = await db.execute({
      sql: `INSERT INTO news_items (id, source, title, url, summary, published_at, fetched_at, stars, score)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT (url) DO UPDATE SET stars = excluded.stars, score = excluded.score
            RETURNING fetched_at`,
      args: [randomUUID(), i.source, i.title, i.url, i.summary, i.publishedAt, fetchedAt, i.stars ?? null, i.score ?? null],
    });
    if (Number(res.rows[0]?.fetched_at) === fetchedAt) added++;
  }
  return added;
}

/** Deletes items first seen before `beforeMs`. Returns how many went. */
export async function pruneNews(db: Client, beforeMs: number): Promise<number> {
  const res = await db.execute({ sql: "DELETE FROM news_items WHERE fetched_at < ?", args: [beforeMs] });
  return res.rowsAffected;
}

/** Items that happened since `sinceMs` and were never picked: what the daily pick looks at. Newest first. */
export async function listNewsCandidates(db: Client, sinceMs: number): Promise<NewsRow[]> {
  const res = await db.execute({
    sql: `SELECT * FROM news_items WHERE picked_at IS NULL AND ${WHEN} >= ? ORDER BY ${WHEN} DESC, id`,
    args: [sinceMs],
  });
  return res.rows.map((r) => toRow(r as Record<string, unknown>));
}

/** Items picked since `sinceMs`, in the order they were picked. */
export async function listPickedSince(db: Client, sinceMs: number): Promise<NewsRow[]> {
  const res = await db.execute({ sql: "SELECT * FROM news_items WHERE picked_at >= ? ORDER BY picked_at, rowid", args: [sinceMs] });
  return res.rows.map((r) => toRow(r as Record<string, unknown>));
}

/** Everything that happened since `sinceMs`, newest first (the panel). */
export async function listRecentNews(db: Client, sinceMs: number): Promise<NewsRow[]> {
  const res = await db.execute({ sql: `SELECT * FROM news_items WHERE ${WHEN} >= ? ORDER BY ${WHEN} DESC, id`, args: [sinceMs] });
  return res.rows.map((r) => toRow(r as Record<string, unknown>));
}

export async function markNewsPicked(db: Client, picks: readonly { id: string; why: string; angle: string }[], at: number): Promise<void> {
  for (const p of picks) {
    await db.execute({ sql: "UPDATE news_items SET picked_at = ?, pick_why = ?, pick_angle = ? WHERE id = ?", args: [at, p.why, p.angle, p.id] });
  }
}

export async function getNewsItem(db: Client, id: string): Promise<NewsRow | null> {
  const res = await db.execute({ sql: "SELECT * FROM news_items WHERE id = ?", args: [id] });
  const r = res.rows[0];
  return r ? toRow(r as Record<string, unknown>) : null;
}

export async function setNewsScript(db: Client, id: string, scriptId: string): Promise<void> {
  await db.execute({ sql: "UPDATE news_items SET script_id = ? WHERE id = ?", args: [scriptId, id] });
}

/** The news item a script was written from, or null. */
export async function getNewsByScript(db: Client, scriptId: string): Promise<NewsRow | null> {
  const res = await db.execute({ sql: "SELECT * FROM news_items WHERE script_id = ? LIMIT 1", args: [scriptId] });
  const r = res.rows[0];
  return r ? toRow(r as Record<string, unknown>) : null;
}
