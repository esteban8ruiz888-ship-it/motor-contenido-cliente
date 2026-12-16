import type { Client } from "@libsql/client";
import type { DayCount, SharedPost } from "./math.ts";

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** Saves the follower count of a platform for a day; a second reading the same day replaces the first. */
export async function recordFollowerCount(db: Client, platform: string, day: string, count: number): Promise<void> {
  if (!DAY.test(day)) throw new Error(`Día inválido: "${day}".`);
  if (!Number.isInteger(count) || count < 0) throw new Error(`Cantidad de seguidores inválida: ${count}.`);
  await db.execute({
    sql: `INSERT INTO follower_counts (platform, day, count) VALUES (?, ?, ?)
          ON CONFLICT(platform, day) DO UPDATE SET count = excluded.count`,
    args: [platform, day, count],
  });
}

/** Readings of a platform, oldest first; `sinceDay` keeps only that day and later. */
export async function listFollowerCounts(db: Client, platform: string, sinceDay?: string): Promise<DayCount[]> {
  const res = await db.execute({
    sql: `SELECT day, count FROM follower_counts WHERE platform = ? ${sinceDay === undefined ? "" : "AND day >= ?"} ORDER BY day`,
    args: sinceDay === undefined ? [platform] : [platform, sinceDay],
  });
  return res.rows.map((r) => ({ day: String(r.day), count: Number(r.count) }));
}

const num = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));

/** Own Instagram posts with the shares, saves and reach of their newest snapshot. */
export async function listOwnPostShares(db: Client): Promise<SharedPost[]> {
  const res = await db.execute(
    `SELECT p.id, p.url, p.caption, p.published_at, s.shares, s.saves, s.reach
     FROM posts p
     JOIN accounts a ON a.id = p.account_id AND a.is_own = 1 AND a.platform = 'instagram'
     JOIN snapshots s ON s.post_id = p.id
     WHERE s.captured_at = (SELECT MAX(captured_at) FROM snapshots WHERE post_id = p.id)
     ORDER BY p.published_at DESC`,
  );
  return res.rows.map((r) => ({
    postId: String(r.id),
    url: r.url === null || r.url === undefined ? null : String(r.url),
    caption: r.caption === null || r.caption === undefined ? null : String(r.caption),
    publishedAt: Number(r.published_at),
    shares: num(r.shares),
    saves: num(r.saves),
    reach: num(r.reach),
  }));
}
