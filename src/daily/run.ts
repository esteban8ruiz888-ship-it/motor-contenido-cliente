import type { Client } from "@libsql/client";
import type { BrandKit } from "../brand/load.ts";
import { isKitReady } from "../brand/load.ts";
import { captureRequestOf } from "../carousel/capture-request.ts";
import { buildCarouselRequest } from "../carousel/prompt.ts";
import { hasReadablePhotos, loadCaptures } from "../carousel/assets.ts";
import { loadCarouselConfig } from "../carousel/config.ts";
import { pickFormat, storedFormat } from "../carousel/rotation.ts";
import { carouselSchemaFor } from "../carousel/schema.ts";
import { writeCarousel } from "../carousel/write.ts";
import { buildClassifyBatch, classifyOutliers } from "../classify/run.ts";
import {
  attachScriptToPlan,
  getCarouselByPlan,
  getOutlierSource,
  getPostHandle,
  latestWeights,
  listCarousels,
  listOutliersWithHandle,
  listPlanScripts,
  listUnclassifiedOutliers,
  type OutlierSource,
} from "../db/repo.ts";
import { captureLeads } from "../leads/run.ts";
import { newsBriefOf, runNewsDesk } from "../news/run.ts";
import { setNewsScript } from "../news/store.ts";
import { NEWS_SOURCE_LABELS } from "../news/types.ts";
import type { NewsBrief } from "../planner/brief.ts";
import type { FetchRetryOptions } from "../util/fetch-retry.ts";
import type { MetricsProvider } from "../metrics/types.ts";
import type { Notifier } from "../notify/types.ts";
import { briefOf } from "../planner/brief.ts";
import { DEFAULT_DAILY_SLOTS, localDate, planDay } from "../planner/run.ts";
import type { StoredPlan } from "../db/repo.ts";
import type { ScrapeProvider } from "../providers/types.ts";
import { runRadar } from "../radar/run.ts";
import type { Transcriber } from "../transcribe/types.ts";
import { transcribeOutliers } from "../transcribe/run.ts";
import { checkBudget, startOfDayMs } from "../runner/budget.ts";
import { BudgetExceededError } from "../runner/errors.ts";
import type { DryRunRunner, Runner } from "../runner/runner.ts";
import { buildScriptRequest } from "../scripting/prompt.ts";
import { ScriptSchema } from "../scripting/schema.ts";
import { writeScript } from "../scripting/write.ts";
import { dailyTitle, formatDailyReport, type CarouselLine, type DailyReport, type SlateLine, type StageReport } from "./report.ts";

export { dailyTitle, formatDailyReport } from "./report.ts";
export type { CarouselLine, DailyReport, SlateLine, StageReport } from "./report.ts";

export interface DailyOptions {
  db: Client;
  provider: ScrapeProvider;
  runner: Runner;
  /** When set, LLM stages only estimate what they would do: no engine call, nothing is written. */
  dryRunner?: DryRunRunner;
  brand: BrandKit;
  notifier: Notifier;
  now: Date;
  timeZone: string;
  slots?: number;
  perDay?: number;
  postsPerAccount?: number;
  /** Daily LLM call limit, only used to report usage; the runner enforces its own. */
  dailyCalls?: number;
  /** Own-account comment source for keyword leads. Leave out to skip lead capture. */
  leads?: { provider: MetricsProvider; ownHandle: string };
  /** Local speech-to-text for outlier videos. Leave out to skip the transcribe stage. */
  transcriber?: Transcriber;
  /** Where the daily carousel PNGs are written. Defaults to `out/carousels`. */
  carouselOutRoot?: string;
  /** When true, Mondays and Thursdays also get one infografia (a single-image post), outside the plan. */
  infografia?: boolean;
  /** The owner's photos; when empty the foto style is never picked. Defaults to `brand/fotos`. */
  photosDir?: string;
  /**
   * Morning AI news: picked before planning, the pick replaces one remix slot. Leave out to skip the news desk. Without
   * `fetchImpl` (dry run, recorded fixtures) nothing is fetched and the pick uses what is already stored.
   */
  news?: { fetchImpl?: typeof fetch; githubToken?: string; retry?: FetchRetryOptions };
  /**
   * Animated version of the day's new carousel (one MP4 per slide). Only given when `brand/carrusel.json` turns it on;
   * never called in a dry run. Whatever it does, the carousel's line keeps its status.
   */
  animar?: (a: { carouselId: string; outDir: string }) => Promise<NonNullable<CarouselLine["animado"]>>;
}

/** Local weekdays (0 = Sunday) that get the extra infografia. */
export const INFOGRAPHIC_DAYS: readonly number[] = [1, 4];

const isInfographic = (slidesJson: string): boolean => storedFormat(slidesJson).structure === "infografia";

/** Weekday (0 = Sunday) of a YYYY-MM-DD date. */
const weekdayOf = (date: string): number => new Date(`${date}T12:00:00Z`).getUTCDay();

/** FNV-1a hash of a string, to seed the infografia pillar of the day. */
function hashOf(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

const message = (err: unknown): string => (err instanceof Error ? err.message : String(err));

/**
 * radar -> transcribe -> classify -> plan -> scripts -> notify. Each stage is isolated: a failure is recorded in the
 * report and the next stages run with whatever exists. Never throws (a failing notifier is reported too).
 */
const askFor = (request: string | null): { captureRequest?: string } => (request ? { captureRequest: request } : {});

export async function runDaily(opts: DailyOptions): Promise<DailyReport> {
  const { db, provider, runner, dryRunner, brand, notifier, now, timeZone } = opts;
  const slots = opts.slots ?? DEFAULT_DAILY_SLOTS;
  const perDay = opts.perDay ?? 5;
  const postsPerAccount = opts.postsPerAccount ?? 12;
  const dryRun = dryRunner !== undefined;

  const stages: DailyReport["stages"] = {
    radar: { ok: true, counts: {} },
    transcribe: { ok: true, counts: {} },
    classify: { ok: true, counts: {} },
    plan: { ok: true, counts: {} },
    scripts: { ok: true, counts: {} },
  };
  let budgetExhausted = false;

  // 1. Radar
  try {
    const s = await runRadar({ db, provider, now, perDay, postsPerAccount });
    stages.radar.counts = {
      accountsScanned: s.accountsScanned,
      postsSeen: s.postsSeen,
      outliersFound: s.outliersFound,
      skippedAccounts: s.skipped.length,
    };
    if (s.skipped.length > 0) {
      stages.radar.ok = false;
      stages.radar.error = `no se pudo leer ${s.skipped.length} cuenta(s): ${s.skipped
        .map((k) => `@${k.handle} (${k.reason})`)
        .join(", ")}`;
    }
  } catch (err) {
    stages.radar = { ok: false, counts: {}, error: message(err) };
  }

  // 2. Transcribe (before classify: the spoken text is what reveals the real hook)
  if (dryRun) {
    stages.transcribe.note = "omitida: la simulación no transcribe videos";
  } else if (!opts.transcriber) {
    stages.transcribe.note = "omitida: no hay transcriptor local disponible (ver docs/transcripcion.md)";
  } else {
    try {
      const s = await transcribeOutliers({ db, transcriber: opts.transcriber, now });
      stages.transcribe.counts = { considered: s.considered, transcribed: s.transcribed, failed: s.failed.length };
      if (s.failed.length > 0) {
        stages.transcribe.note = `${s.failed.length} fallaron: ${s.failed[0]!.reason}`;
      }
    } catch (err) {
      stages.transcribe = { ok: false, counts: {}, error: message(err) };
    }
  }

  // 3. Classify
  try {
    if (dryRunner) {
      const items = await listUnclassifiedOutliers(db, 30);
      const r = await dryRunner.runBatch(buildClassifyBatch(items));
      stages.classify.counts = { considered: items.length, wouldCall: r.calls, promptChars: r.promptChars };
    } else {
      const s = await classifyOutliers({ db, runner, now });
      stages.classify.counts = { considered: s.considered, classified: s.classified, fromCache: s.fromCache, failed: s.failed };
      if (s.budgetExhausted) budgetExhausted = true;
    }
  } catch (err) {
    if (err instanceof BudgetExceededError) budgetExhausted = true;
    else stages.classify = { ok: false, counts: {}, error: message(err) };
  }

  // 3b. News desk: fetch (read-only) and pick before planning. Isolated: it never blocks the day.
  let newsPick: NewsBrief | null = null;
  let newsLine: DailyReport["news"];
  if (opts.news) {
    const stage: StageReport = { ok: true, counts: {} };
    stages.news = stage;
    try {
      const fetchImpl = dryRun ? undefined : opts.news.fetchImpl;
      const r = await runNewsDesk({
        db,
        runner,
        ...(dryRunner && { dryRunner }),
        now,
        timeZone,
        ...(fetchImpl && { fetchImpl }),
        ...(opts.news.githubToken && { githubToken: opts.news.githubToken }),
        ...(opts.news.retry && { retry: opts.news.retry }),
      });
      stage.counts = { saved: r.saved, considered: r.considered, picked: r.picks.length, ...(dryRun && { wouldCall: r.wouldCall }) };
      if (!r.fetched) stage.note = dryRun ? "simulación: no se leyeron noticias de internet" : "sin red: se usaron las noticias ya guardadas";
      const problems = [
        ...r.fetchErrors.map((e) => `${NEWS_SOURCE_LABELS[e.source]}: ${e.reason}`),
        ...(r.pickError && !r.budgetExhausted ? [`elegir la noticia: ${r.pickError}`] : []),
      ];
      if (problems.length > 0) Object.assign(stage, { ok: false, error: problems.join("; ") });
      if (r.budgetExhausted) budgetExhausted = true;
      const first = r.picks[0];
      if (first) newsPick = newsBriefOf(first, now, timeZone);
      if (!dryRun) newsLine = { pick: first ? { title: first.title, source: NEWS_SOURCE_LABELS[first.source] } : null };
    } catch (err) {
      Object.assign(stage, { ok: false, error: message(err) });
    }
  }

  // 3. Plan
  let plan: StoredPlan | null = null;
  try {
    const learned = await safe(() => latestWeights(db), null);
    const offerByPillar = (await loadCarouselConfig("brand").catch(() => null))?.offerByPillar;
    const res = await planDay({ db, brand, now, timeZone, slots, ...(learned ? { weights: learned.weights } : {}), ...(offerByPillar && { offerByPillar }), ...(newsPick && { news: newsPick }) });
    plan = res.plan;
    stages.plan.counts = { created: res.created ? 1 : 0, items: res.plan.items.length };
  } catch (err) {
    stages.plan = { ok: false, counts: {}, error: message(err) };
  }

  // 4. Scripts
  const placeholdersLeft = isKitReady(brand) ? 0 : brand.placeholdersLeft.reduce((n, p) => n + p.count, 0);
  const slate: SlateLine[] = [];
  if (plan) {
    const existing = new Map((await safe(() => listPlanScripts(db, plan.id), [])).map((s) => [s.slot, s]));
    let skipReason: string | null = null;
    if (placeholdersLeft > 0) skipReason = "kit de marca incompleto";
    else if (budgetExhausted) skipReason = "tope diario de llamadas agotado";

    const counts = { written: 0, existing: 0, failed: 0, skipped: 0, wouldCall: 0 };
    for (const item of plan.items) {
      const line: SlateLine = {
        slot: item.slot,
        pillarId: item.pillarId,
        kind: item.kind,
        hookPattern: item.hookPattern,
        status: "skipped",
      };
      if (item.sourcePostId) {
        const handle = await safe(() => getPostHandle(db, item.sourcePostId!), null);
        if (handle) line.sourceHandle = handle;
      }
      slate.push(line);

      const done = existing.get(item.slot);
      if (done) {
        Object.assign(line, { status: "existing", title: done.title });
        counts.existing++;
        continue;
      }
      if (skipReason) {
        line.reason = skipReason;
        counts.skipped++;
        continue;
      }
      try {
        const source: OutlierSource | null = item.sourcePostId ? await getOutlierSource(db, item.sourcePostId) : null;
        if (dryRunner) {
          const pillar = brand.pillars.find((p) => p.id === item.pillarId);
          if (!pillar) throw new Error(`el pilar "${item.pillarId}" no existe en el kit de marca`);
          const { system, prompt } = buildScriptRequest(brand, pillar, source, briefOf(item));
          const r = await dryRunner.runJson({
            task: "write_script",
            system,
            prompt,
            schema: ScriptSchema,
            cacheKeyParts: [String(now.getTime())],
          });
          line.status = "simulated";
          counts.wouldCall += r.calls;
          continue;
        }
        const res = await writeScript({ db, runner, brand, now, pillar: item.pillarId, source, brief: briefOf(item) });
        if (res.ok) {
          await attachScriptToPlan(db, res.scriptId, plan.id, item.slot);
          if (item.news) await safe(() => setNewsScript(db, item.news!.itemId, res.scriptId), undefined);
          Object.assign(line, { status: "written", title: res.script.title });
          counts.written++;
        } else {
          line.status = "failed";
          line.reason = `el guion no pasó las validaciones (${res.errors.map((e) => e.code).join(", ")})`;
          counts.failed++;
        }
      } catch (err) {
        if (err instanceof BudgetExceededError) {
          budgetExhausted = true;
          skipReason = "tope diario de llamadas agotado";
          line.reason = skipReason;
          counts.skipped++;
        } else {
          line.status = "failed";
          line.reason = message(err);
          counts.failed++;
        }
      }
    }
    stages.scripts.counts = counts;
    if (placeholdersLeft > 0) stages.scripts.note = `omitidos: el kit de marca tiene ${placeholdersLeft} marcadores sin completar`;
  } else {
    stages.scripts.note = "omitidos: no hay plan";
  }

  // 4b. One carousel per day: pillar (and source outlier, for a remix) of the plan's first slot
  let carousel: CarouselLine | undefined;
  const first = plan?.items[0];
  if (plan && first) {
    const line: CarouselLine = { status: "skipped", pillarId: first.pillarId };
    carousel = line;
    try {
      const existing = await getCarouselByPlan(db, plan.id);
      if (existing) {
        Object.assign(line, { status: "existing", title: existing.title, ...askFor(captureRequestOf(existing.slidesJson)) });
      } else if (placeholdersLeft > 0) {
        line.reason = "kit de marca incompleto";
      } else if (budgetExhausted) {
        line.reason = "tope diario de llamadas agotado";
      } else {
        const source: OutlierSource | null = first.sourcePostId ? await getOutlierSource(db, first.sourcePostId) : null;
        // Structure and style rotate by date and never repeat the previous carousel's (stored with its slides).
        // The infografia is a separate post: the rotation looks past it.
        const previous = (await listCarousels(db)).find((c) => !isInfographic(c.slidesJson));
        const hasPhotos = await hasReadablePhotos(opts.photosDir ?? "brand/fotos");
        const format = pickFormat(localDate(now, timeZone), previous ? storedFormat(previous.slidesJson) : null, { hasPhotos });
        if (dryRunner) {
          const pillar = brand.pillars.find((p) => p.id === first.pillarId);
          if (!pillar) throw new Error(`el pilar "${first.pillarId}" no existe en el kit de marca`);
          const gifts = (await loadCarouselConfig("brand")).gifts ?? {};
          const { system, prompt } = buildCarouselRequest(brand, pillar, source, gifts, { structure: format.structure, style: format.style, captures: await loadCaptures("brand"), brief: briefOf(first) });
          await dryRunner.runJson({ task: "write_carousel", system, prompt, schema: carouselSchemaFor(gifts, format.structure), cacheKeyParts: [String(now.getTime())] });
          line.status = "simulated";
        } else {
          const res = await writeCarousel({
            db,
            runner,
            brand,
            now,
            pillar: first.pillarId,
            source,
            planId: plan.id,
            brief: briefOf(first),
            structure: format.structure,
            style: format.style,
            ...(opts.carouselOutRoot && { outRoot: opts.carouselOutRoot }),
          });
          if (res.ok) {
            Object.assign(line, { status: "written", title: res.carousel.title, ...(res.renderNote && { reason: res.renderNote }), ...askFor(res.carousel.captureRequest ?? null) });
            if (opts.animar) {
              try {
                line.animado = await opts.animar({ carouselId: res.carouselId, outDir: res.outDir });
              } catch (err) {
                line.animado = { hechas: 0, fijas: 0, error: message(err) };
              }
            }
          } else {
            line.status = "failed";
            line.reason = `el carrusel no pasó las validaciones (${res.errors.map((e) => e.code).join(", ")})`;
          }
        }
      }
    } catch (err) {
      if (err instanceof BudgetExceededError) {
        budgetExhausted = true;
        line.reason = "tope diario de llamadas agotado";
      } else {
        line.status = "failed";
        line.reason = message(err);
      }
    }
  }

  // 4c. Mondays and Thursdays: one extra infografia, a single-image post on a tip pillar seeded by the date.
  let infographic: CarouselLine | undefined;
  const today = localDate(now, timeZone);
  if (opts.infografia && INFOGRAPHIC_DAYS.includes(weekdayOf(today))) {
    // Tip pillars: awareness and consideration (the conversion pillar sells, it does not teach).
    const tips = brand.pillars.filter((p) => p.stage !== "conversion");
    const pool = tips.length > 0 ? tips : brand.pillars;
    const pillar = pool[hashOf(`infografia:${today}`) % Math.max(1, pool.length)];
    const line: CarouselLine = { status: "skipped", pillarId: pillar?.id ?? "" };
    infographic = line;
    try {
      const existing = (await listCarousels(db)).find((c) => isInfographic(c.slidesJson) && localDate(new Date(c.createdAt), timeZone) === today);
      if (existing) {
        Object.assign(line, { status: "existing", title: existing.title });
      } else if (!pillar) {
        line.reason = "no hay pilares en el kit de marca";
      } else if (placeholdersLeft > 0) {
        line.reason = "kit de marca incompleto";
      } else if (budgetExhausted) {
        line.reason = "tope diario de llamadas agotado";
      } else if (dryRunner) {
        const gifts = (await loadCarouselConfig("brand")).gifts ?? {};
        const { system, prompt } = buildCarouselRequest(brand, pillar, null, gifts, { structure: "infografia", style: "premium" });
        await dryRunner.runJson({ task: "write_carousel", system, prompt, schema: carouselSchemaFor(gifts, "infografia"), cacheKeyParts: [String(now.getTime()), "infografia"] });
        line.status = "simulated";
      } else {
        const res = await writeCarousel({
          db,
          runner,
          brand,
          now,
          pillar: pillar.id,
          structure: "infografia",
          style: "premium",
          ...(opts.carouselOutRoot && { outRoot: opts.carouselOutRoot }),
        });
        if (res.ok) Object.assign(line, { status: "written", title: res.carousel.title, ...(res.renderNote && { reason: res.renderNote }) });
        else Object.assign(line, { status: "failed", reason: `la infografía no pasó las validaciones (${res.errors.map((e) => e.code).join(", ")})` });
      }
    } catch (err) {
      if (err instanceof BudgetExceededError) {
        budgetExhausted = true;
        line.reason = "tope diario de llamadas agotado";
      } else {
        line.status = "failed";
        line.reason = message(err);
      }
    }
  }

  // 5. Keyword leads (only when a metrics provider that can read comments is configured)
  let leads: DailyReport["leads"];
  if (opts.leads && !dryRun) {
    try {
      const res = await captureLeads({ db, provider: opts.leads.provider, brand, now, ownHandle: opts.leads.ownHandle });
      const newLeads = res.leads.map((l) => ({ username: l.username, keyword: l.keyword, postUrl: l.postUrl }));
      if (res.supported) {
        leads = { newLeads, ...(res.errors.length > 0 && { error: res.errors[0]!.replace(/^[^:]*: /, "") }) };
      }
    } catch (err) {
      leads = { newLeads: [], error: message(err) };
    }
  }

  // 6. Notify
  const budget = await safe(
    async () => {
      const b = await checkBudget(db, { now, dailyCalls: opts.dailyCalls, timeZone });
      return { used: b.used, limit: b.limit };
    },
    null,
  );
  const outliers = await safe(
    async () => (await listOutliersWithHandle(db, startOfDayMs(now, timeZone))).map((o) => ({ handle: o.handle, x: o.x })),
    [],
  );

  const report: DailyReport = {
    date: localDate(now, timeZone),
    dryRun,
    stages,
    outliers,
    slate,
    ...(carousel && { carousel }),
    ...(infographic && { infographic }),
    llm: budget,
    budgetExhausted,
    placeholdersLeft,
    ...(brand.historiaPending && { historiaPending: brand.historiaPending }),
    notify: { ok: true },
    ...(leads && { leads }),
    ...(newsLine && { news: newsLine }),
  };
  try {
    await notifier.send({ title: dailyTitle(report), body: formatDailyReport(report) });
  } catch (err) {
    report.notify = { ok: false, error: message(err) };
  }
  return report;
}

async function safe<T>(fn: () => Promise<T>, fallback: T): Promise<T> {
  try {
    return await fn();
  } catch {
    return fallback;
  }
}
