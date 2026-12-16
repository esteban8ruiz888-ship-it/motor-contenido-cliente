import type { Client } from "@libsql/client";
import type { BrandKit } from "../brand/load.ts";
import { getPlanByDate, listPlanCandidates, listRecentPlans, savePlan, type StoredPlan } from "../db/repo.ts";
import { planSlate } from "./plan.ts";
import type { NewsBrief } from "./brief.ts";
import { NEUTRAL_WEIGHTS, type FeatureWeights } from "./weights.ts";

/** Scripts planned per day: the owner records the 2 he likes most. */
export const DEFAULT_DAILY_SLOTS = 5;

const DAY_MS = 86_400_000;
const CANDIDATE_WINDOW_DAYS = 14;
const ROTATION_WINDOW_DAYS = 7;

export interface PlanDayOptions {
  db: Client;
  brand: Pick<BrandKit, "pillars"> & Partial<Pick<BrandKit, "audiences" | "salesAngles" | "proof" | "offers">>;
  /** carrusel.json offerByPillar: which offer each pillar sells (for the slot's preferred keyword). */
  offerByPillar?: Readonly<Record<string, string>>;
  now: Date;
  timeZone: string;
  slots?: number;
  explore?: number;
  weights?: FeatureWeights;
  /** The morning news pick: one remix slot becomes the noticia of the day. */
  news?: NewsBrief | null;
}

/** Calendar date (YYYY-MM-DD) of `now` as seen in `timeZone`. */
export function localDate(now: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" })
    .formatToParts(now);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

function shiftDate(date: string, days: number): string {
  const [y = 0, m = 1, d = 1] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d) + days * DAY_MS).toISOString().slice(0, 10);
}

/** Plans today once: a second call for the same local date returns the saved plan unchanged. */
export async function planDay(opts: PlanDayOptions): Promise<{ plan: StoredPlan; created: boolean }> {
  const { db, brand, now, timeZone } = opts;
  const date = localDate(now, timeZone);

  const existing = await getPlanByDate(db, date);
  if (existing) return { plan: existing, created: false };

  const candidates = await listPlanCandidates(db, now.getTime() - CANDIDATE_WINDOW_DAYS * DAY_MS);
  const recent = await listRecentPlans(db, shiftDate(date, -ROTATION_WINDOW_DAYS), date);
  const recentPillarIds = recent.flatMap((p) => [...p.items].reverse().map((i) => i.pillarId));
  const pillarCountsThisWeek: Record<string, number> = {};
  for (const id of recentPillarIds) pillarCountsThisWeek[id] = (pillarCountsThisWeek[id] ?? 0) + 1;

  const recentScenes = recent.flatMap((p) => p.items.flatMap((i) => (i.scene ? [i.scene] : [])));

  const slate = planSlate({
    date,
    seed: `${date}`,
    slots: opts.slots,
    pillars: brand.pillars,
    candidates,
    weights: opts.weights ?? NEUTRAL_WEIGHTS,
    explore: opts.explore,
    recentPillarIds,
    pillarCountsThisWeek,
    ...(brand.audiences?.length && { audiences: brand.audiences, salesAngles: brand.salesAngles ?? [], recentScenes }),
    ...(brand.proof && { proof: brand.proof }),
    ...(brand.offers && { offers: brand.offers, ...(opts.offerByPillar && { offerByPillar: opts.offerByPillar }) }),
    ...(opts.news && { news: opts.news }),
  });
  await savePlan(db, { ...slate, createdAt: now.getTime() });
  const saved = await getPlanByDate(db, date);
  if (!saved) throw new Error(`Plan for ${date} was not saved.`);
  return { plan: saved, created: true };
}
