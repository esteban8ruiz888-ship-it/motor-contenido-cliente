export interface RotationBudget {
  remainingUsd: number;
  costPerItemUsd: number;
  daysLeft: number;
}

export interface RotationOptions {
  date: Date;
  perDay: number;
  timeZone?: string;
  budget?: RotationBudget;
}

export interface RotationResult<T> {
  picked: T[];
  count: number;
  start: number;
  limitedBy?: "budget";
}

/** 1-based day of year of `date` as seen in `timeZone`. */
function dayOfYear(date: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" })
    .formatToParts(date);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  const y = get("year");
  return Math.round((Date.UTC(y, get("month") - 1, get("day")) - Date.UTC(y, 0, 1)) / 86_400_000) + 1;
}

/**
 * Picks a window of `perDay` items that advances by `perDay` each day and wraps around.
 * The window shrinks when the remaining budget cannot cover `perDay` every remaining day.
 * A cost of 0 means no cap. Pure: no clock, no mutation of `items`.
 */
export function dailyRotation<T>(items: readonly T[], opts: RotationOptions): RotationResult<T> {
  const n = items.length;
  const nominal = Math.max(0, Math.floor(opts.perDay));
  if (n === 0 || nominal === 0) return { picked: [], count: 0, start: 0 };

  let count = Math.min(nominal, n);
  let limitedBy: "budget" | undefined;
  const b = opts.budget;
  if (b && b.costPerItemUsd > 0) {
    const days = Math.max(1, b.daysLeft);
    const affordable = Math.max(0, Math.floor(b.remainingUsd / (b.costPerItemUsd * days)));
    if (affordable < count) {
      count = affordable;
      limitedBy = "budget";
    }
  }

  const start = count >= n && !limitedBy ? 0 : ((dayOfYear(opts.date, opts.timeZone ?? "UTC") - 1) * nominal) % n;
  const picked: T[] = [];
  for (let i = 0; i < count; i += 1) picked.push(items[(start + i) % n] as T);
  const result: RotationResult<T> = { picked, count, start };
  if (limitedBy) result.limitedBy = limitedBy;
  return result;
}
