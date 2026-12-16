import type { Client } from "@libsql/client";

export const DEFAULT_DAILY_CALLS = 40;

export interface BudgetStatus {
  ok: boolean;
  used: number;
  limit: number;
}

/** Epoch ms of the start of `now`'s calendar day in `timeZone` (DST-transition days may be off by the shift). */
export function startOfDayMs(now: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    hourCycle: "h23",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(now);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
  const elapsed = ((get("hour") * 60 + get("minute")) * 60 + get("second")) * 1000 + (now.getTime() % 1000);
  return now.getTime() - elapsed;
}

export async function checkBudget(
  db: Client,
  opts: { now: Date; dailyCalls?: number; timeZone?: string },
): Promise<BudgetStatus> {
  const limit = opts.dailyCalls ?? DEFAULT_DAILY_CALLS;
  const since = startOfDayMs(opts.now, opts.timeZone ?? "UTC");
  const res = await db.execute({
    sql: "SELECT COUNT(*) AS n FROM llm_runs WHERE cache_hit = 0 AND created_at >= ?",
    args: [since],
  });
  const used = Number(res.rows[0]?.n ?? 0);
  return { ok: used < limit, used, limit };
}
