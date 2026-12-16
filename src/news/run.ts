import type { Client } from "@libsql/client";
import type { BrandKit } from "../brand/load.ts";
import type { NewsBrief, ScriptBrief } from "../planner/brief.ts";
import { TIP_PILLAR_IDS } from "../planner/mix.ts";
import { localDate } from "../planner/run.ts";
import { BudgetExceededError } from "../runner/errors.ts";
import type { DryRunRunner, Runner } from "../runner/runner.ts";
import { writeScript, type WriteScriptResult } from "../scripting/write.ts";
import type { FetchRetryOptions } from "../util/fetch-retry.ts";
import { fetchNews } from "./fetch.ts";
import { pickCandidates, pickNews, pickRequestArgs } from "./pick.ts";
import { getNewsItem, pruneNews, saveNewsItems, setNewsScript, type NewsRow } from "./store.ts";
import { NEWS_SOURCE_LABELS, type NewsSource } from "./types.ts";

const DAY_MS = 86_400_000;
export const NEWS_KEEP_DAYS = 30;

const message = (err: unknown): string => (err instanceof Error ? err.message : String(err));

/** The brief of a picked (or chosen) item; "hoy" / "ayer" are counted in the owner's time zone. */
export function newsBriefOf(row: NewsRow, now: Date, timeZone: string): NewsBrief {
  const when = row.publishedAt ?? row.fetchedAt;
  const today = localDate(now, timeZone);
  const yesterday = localDate(new Date(now.getTime() - DAY_MS), timeZone);
  const day = localDate(new Date(when), timeZone);
  return {
    itemId: row.id,
    title: row.title,
    url: row.url,
    source: NEWS_SOURCE_LABELS[row.source],
    summary: row.summary,
    why: row.pickWhy ?? "Puede cambiar cómo trabaja un negocio.",
    angle: row.pickAngle ?? "Qué cambia para un negocio y cómo probarlo.",
    when: day >= today ? "hoy" : day === yesterday ? "ayer" : "hace unos días",
  };
}

export interface NewsDeskOptions {
  db: Client;
  runner?: Runner;
  /** When set, the pick is only estimated: no engine call, nothing is marked. */
  dryRunner?: DryRunRunner;
  now: Date;
  timeZone: string;
  /** Leave out to skip the network entirely (dry run, recorded fixtures): the pick then uses what is already stored. */
  fetchImpl?: typeof fetch;
  githubToken?: string;
  retry?: FetchRetryOptions;
}

export interface NewsDeskResult {
  fetched: boolean;
  bySource: Partial<Record<NewsSource, number>>;
  fetchErrors: { source: NewsSource; reason: string }[];
  saved: number;
  pruned: number;
  considered: number;
  picks: NewsRow[];
  wouldCall: number;
  pickError?: string;
  budgetExhausted: boolean;
}

/** fetch (when allowed) -> store the last 30 days -> prune -> pick. Never throws: every failure is in the result. */
export async function runNewsDesk(opts: NewsDeskOptions): Promise<NewsDeskResult> {
  const { db, now } = opts;
  const res: NewsDeskResult = { fetched: false, bySource: {}, fetchErrors: [], saved: 0, pruned: 0, considered: 0, picks: [], wouldCall: 0, budgetExhausted: false };
  const keepSince = now.getTime() - NEWS_KEEP_DAYS * DAY_MS;
  if (opts.fetchImpl) {
    try {
      const f = await fetchNews({ fetchImpl: opts.fetchImpl, now, ...(opts.githubToken && { githubToken: opts.githubToken }), ...(opts.retry && { retry: opts.retry }) });
      res.fetched = true;
      res.bySource = f.bySource;
      res.fetchErrors = f.errors;
      // Feeds carry their whole history: only the last 30 days are worth keeping.
      const recent = f.items.filter((i) => i.publishedAt === null || i.publishedAt >= keepSince);
      if (!opts.dryRunner) res.saved = await saveNewsItems(db, recent, now.getTime());
    } catch (err) {
      res.fetchErrors.push({ source: "anthropic", reason: message(err) });
    }
  }
  try {
    if (!opts.dryRunner) res.pruned = await pruneNews(db, keepSince);
  } catch {
    // Pruning is housekeeping: a failure only means older rows stay one more day.
  }
  try {
    if (opts.dryRunner) {
      const rows = await pickCandidates(db, now);
      res.considered = rows.length;
      if (rows.length > 0) res.wouldCall = (await opts.dryRunner.runJson(pickRequestArgs(rows, now))).calls;
    } else if (opts.runner) {
      const p = await pickNews({ db, runner: opts.runner, now, timeZone: opts.timeZone });
      res.considered = p.considered;
      res.picks = p.picks;
    }
  } catch (err) {
    if (err instanceof BudgetExceededError) res.budgetExhausted = true;
    res.pickError = message(err);
  }
  return res;
}

/** The brief of a noticia written on its own (panel button): no plan slot, so pillar and audience are chosen here. */
export function standaloneNoticiaBrief(brand: BrandKit, news: NewsBrief): { pillar: string; brief: ScriptBrief } {
  const pillar = brand.pillars.find((p) => TIP_PILLAR_IDS.includes(p.id)) ?? brand.pillars[0];
  if (!pillar) throw new Error("El kit de marca no tiene pilares.");
  const audience = brand.audiences.find((a) => a.id === "pequeno-negocio") ?? brand.audiences[0];
  return {
    pillar: pillar.id,
    brief: {
      hookPattern: "curiosity_gap",
      format: "talking_head",
      angle: "news",
      awareness: "solution_aware",
      videoStyle: "quick",
      mix: "noticia",
      growthCta: "send",
      proofFocus: { none: true },
      ...(audience && { audience: audience.id }),
      news,
    },
  };
}

/** "Hacer guion de esta noticia": one script (same writer, counts against the budget) linked to the item. Null for an unknown item. */
export async function writeNewsScript(opts: { db: Client; runner: Runner; brand: BrandKit; now: Date; timeZone: string; itemId: string }): Promise<WriteScriptResult | null> {
  const row = await getNewsItem(opts.db, opts.itemId);
  if (!row) return null;
  const { pillar, brief } = standaloneNoticiaBrief(opts.brand, newsBriefOf(row, opts.now, opts.timeZone));
  const res = await writeScript({ db: opts.db, runner: opts.runner, brand: opts.brand, now: opts.now, pillar, brief });
  if (res.ok) await setNewsScript(opts.db, row.id, res.scriptId);
  return res;
}
