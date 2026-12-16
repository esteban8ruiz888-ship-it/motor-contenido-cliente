/** Pure growth math: no database, no clock, no HTML. Days are YYYY-MM-DD strings in the owner's time zone. */

export interface DayCount {
  day: string;
  count: number;
}

export interface GrowthGoal {
  followers: number;
  /** Deadline, YYYY-MM-DD. */
  by: string;
}

export const DEFAULT_GOAL: GrowthGoal = { followers: 10000, by: "2026-12-31" };

const DAY_MS = 86_400_000;
const AVERAGE_WINDOW_DAYS = 30;
const CHANGE_WINDOW_DAYS = 7;

const dayMs = (day: string): number => Date.parse(`${day}T00:00:00Z`);

/** Calendar days from `a` to `b` (negative when `b` is earlier). */
export function daysBetween(a: string, b: string): number {
  return Math.round((dayMs(b) - dayMs(a)) / DAY_MS);
}

export interface GrowthStats {
  /** Newest reading up to today, or null when there is none. */
  current: number | null;
  asOf: string | null;
  /** Followers gained (or lost) since the reading 7 days back, or since the oldest one when there is less history. */
  change7d: number | null;
  /** How many days `change7d` really covers (7 when there is enough history). */
  windowDays: number;
  /** Average per day over the last 30 days (less when there is less history), one decimal. */
  dailyAvg: number | null;
  remaining: number | null;
  daysLeft: number;
  /** Followers per day from today to the deadline to reach the goal, rounded up; null when reached or the deadline has passed. */
  needPerDay: number | null;
  reached: boolean;
}

/** The latest reading at least `days` before `asOf`, else the oldest one; null when that would be the reading itself. */
function baselineFor(sorted: readonly DayCount[], asOf: string, days: number): DayCount | null {
  const last = sorted[sorted.length - 1]!;
  const old = [...sorted].reverse().find((p) => daysBetween(p.day, asOf) >= days);
  const base = old ?? sorted[0]!;
  return base.day === last.day ? null : base;
}

const round1 = (n: number): number => Math.round(n * 10) / 10;

/** Honest numbers from the readings: what happened, what is missing, what a straight line to the goal would need. No forecast. */
export function growthStats(series: readonly DayCount[], today: string, goal: GrowthGoal): GrowthStats {
  const sorted = series.filter((p) => p.day <= today).sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0));
  const daysLeft = Math.max(0, daysBetween(today, goal.by));
  if (sorted.length === 0) {
    return { current: null, asOf: null, change7d: null, windowDays: 0, dailyAvg: null, remaining: null, daysLeft, needPerDay: null, reached: false };
  }
  const last = sorted[sorted.length - 1]!;
  const week = baselineFor(sorted, last.day, CHANGE_WINDOW_DAYS);
  const month = baselineFor(sorted, last.day, AVERAGE_WINDOW_DAYS);
  const remaining = Math.max(0, goal.followers - last.count);
  const reached = last.count >= goal.followers;
  return {
    current: last.count,
    asOf: last.day,
    change7d: week ? last.count - week.count : null,
    windowDays: week ? daysBetween(week.day, last.day) : 0,
    dailyAvg: month ? round1((last.count - month.count) / daysBetween(month.day, last.day)) : null,
    remaining,
    daysLeft,
    needPerDay: !reached && daysLeft > 0 ? Math.ceil(remaining / daysLeft) : null,
    reached,
  };
}

export interface Sparkline {
  /** `points` attribute of an SVG polyline. */
  points: string;
  min: number;
  max: number;
}

/** Polyline points for the readings in a `width` x `height` box; x follows the calendar, y grows downward. Null with fewer than two readings. */
export function sparkline(series: readonly DayCount[], width: number, height: number): Sparkline | null {
  const sorted = [...series].sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0));
  if (sorted.length < 2) return null;
  const counts = sorted.map((p) => p.count);
  const min = Math.min(...counts);
  const max = Math.max(...counts);
  const first = sorted[0]!.day;
  const span = daysBetween(first, sorted[sorted.length - 1]!.day) || 1;
  const fmt = (n: number): string => String(Math.round(n * 10) / 10);
  const points = sorted
    .map((p) => {
      const x = (daysBetween(first, p.day) / span) * width;
      const y = max === min ? height / 2 : height - ((p.count - min) / (max - min)) * height;
      return `${fmt(x)},${fmt(y)}`;
    })
    .join(" ");
  return { points, min, max };
}

export interface SharedPost {
  postId: string;
  url: string | null;
  caption: string | null;
  publishedAt: number;
  shares: number | null;
  saves: number | null;
  reach: number | null;
}

export interface RankedPost extends SharedPost {
  /** Sends count double (Instagram weighs them most for reaching people who do not follow yet) plus saves. */
  score: number;
}

/**
 * Proxy, not attribution: the API does not say which post brought a follower, so posts are ranked by how much they were
 * sent and saved. Posts with nothing sent or saved (or no data) are left out.
 */
export function rankSharedPosts(posts: readonly SharedPost[], limit: number): RankedPost[] {
  return posts
    .map((p) => ({ ...p, score: (p.shares ?? 0) * 2 + (p.saves ?? 0) }))
    .filter((p) => p.score > 0)
    .sort((a, b) => b.score - a.score || (b.reach ?? 0) - (a.reach ?? 0) || b.publishedAt - a.publishedAt)
    .slice(0, limit);
}

/** The day `n` calendar days after `day` (negative `n` goes back). */
export function addDays(day: string, n: number): string {
  return new Date(dayMs(day) + n * DAY_MS).toISOString().slice(0, 10);
}
