import { readFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { formatDailyReport, runDaily, type DailyReport } from "../../src/daily/run.ts";
import { getPlanByDate, listPlanScripts } from "../../src/db/repo.ts";
import { NEWS_URLS } from "../../src/news/fetch.ts";
import { getNewsByScript } from "../../src/news/store.ts";
import type { Notifier } from "../../src/notify/types.ts";
import { createFixtureProvider } from "../../src/providers/fixtures.ts";
import { seedAccounts } from "../../src/radar/seed.ts";
import { createFakeEngine } from "../../src/runner/fake-engine.ts";
import { createRunner } from "../../src/runner/runner.ts";
import { validCarousel } from "../carousel/helpers.ts";
import { GOOD } from "../classify/helpers.ts";
import { memDb } from "../runner/helpers.ts";
import { completeKit, validScriptForPrompt } from "../scripting/helpers.ts";

const FIX = join(import.meta.dirname, "..", "fixtures");
const read = (name: string) => readFileSync(join(FIX, "news", name), "utf8");
const NOW = new Date("2026-11-21T12:00:00Z");

const ok = { ok: true, counts: {} };
const report = (over: Partial<DailyReport> = {}): DailyReport => ({
  date: "2026-11-21",
  dryRun: false,
  stages: { radar: ok, transcribe: ok, classify: ok, plan: ok, scripts: ok },
  outliers: [],
  slate: [],
  llm: null,
  budgetExhausted: false,
  placeholdersLeft: 0,
  notify: { ok: true },
  ...over,
});

describe("daily report: news line", () => {
  it("names the noticia of the day and its source", () => {
    expect(formatDailyReport(report({ news: { pick: { title: "Introducing workspace agents", source: "OpenAI" } } }))).toContain("Noticia del día: Introducing workspace agents (OpenAI)");
  });
  it("says when nothing was worth it", () => {
    expect(formatDailyReport(report({ news: { pick: null } }))).toContain("Sin noticias relevantes hoy");
  });
  it("no line when the news desk did not run", () => {
    const text = formatDailyReport(report());
    expect(text).not.toContain("Noticia del día");
    expect(text).not.toContain("Sin noticias");
  });
  it("lists a news error with the other stage errors", () => {
    const text = formatDailyReport(report({ stages: { ...report().stages, news: { ok: false, counts: {}, error: "OpenAI: HTTP 503" } }, news: { pick: null } }));
    expect(text).toContain("- Noticias: OpenAI: HTTP 503");
  });
});

const fixtureFetch = (async (input: string | URL | Request) => {
  const url = String(input);
  const bodies: Record<string, string> = {
    [NEWS_URLS.anthropic]: read("anthropic-news.html"),
    [NEWS_URLS.openai]: read("openai-rss.xml"),
    [NEWS_URLS.google]: read("google-ai-rss.xml"),
    [NEWS_URLS.hackernews]: read("hn-front-page.json"),
  };
  if (url.startsWith("https://api.github.com/")) return new Response(read("github-search.json"));
  return new Response(bodies[url] ?? "", { status: bodies[url] ? 200 : 404 });
}) as typeof fetch;

async function setup(pickTitle: string | null) {
  const db = await memDb();
  await seedAccounts(db, ["demo_creator_a", "demo_creator_b"], { platform: "instagram", isOwn: false });
  const engine = createFakeEngine((req) => {
    const keys = [...req.prompt.matchAll(/^### key: (.+)$/gm)].map((m) => m[1] as string);
    if (keys.length > 0) return { text: JSON.stringify(keys.map((key) => ({ key, ...GOOD }))), turns: 1 };
    if (req.system?.includes("You write Instagram carousels")) return { text: JSON.stringify(validCarousel()), turns: 1 };
    if (req.system?.includes("You pick AI news")) {
      const m = pickTitle ? new RegExp(`<item id="([^"]+)">(?:(?!<item )[\\s\\S])*?<title>${pickTitle}`).exec(req.prompt) : null;
      return { text: JSON.stringify({ picks: m ? [{ id: m[1], why: "Tu negocio puede usarlo hoy.", angle: "Qué cambia para tu tienda." }] : [] }), turns: 1 };
    }
    return { text: JSON.stringify(validScriptForPrompt(req.prompt)), turns: 1 };
  });
  const runner = createRunner({ db, engine, now: () => NOW, timeZone: "UTC" });
  const sent: { title: string; body: string }[] = [];
  const notifier: Notifier = { name: "rec", async send(m) { sent.push(m); } };
  const base = {
    db,
    provider: createFixtureProvider(join(FIX, "apify")),
    runner,
    brand: await completeKit(),
    notifier,
    now: NOW,
    timeZone: "UTC",
    carouselOutRoot: mkdtempSync(join(tmpdir(), "daily-news-")),
  };
  return { db, engine, base, sent };
}

describe("runDaily with the news desk", () => {
  it("fetches and picks before planning: one remix slot becomes the noticia and its script links the item", async () => {
    const { db, engine, base, sent } = await setup("Combatting adversarial distillation");
    const rep = await runDaily({ ...base, news: { fetchImpl: fixtureFetch, retry: { sleep: async () => undefined } } });
    expect(rep.stages.news?.ok).toBe(true);
    expect(rep.news).toEqual({ pick: { title: "Combatting adversarial distillation", source: "OpenAI" } });
    const plan = await getPlanByDate(db, "2026-11-21");
    const slot = plan!.items.find((i) => i.mix === "noticia")!;
    expect(slot.news?.title).toBe("Combatting adversarial distillation");
    const written = (await listPlanScripts(db, plan!.id)).find((s) => s.slot === slot.slot)!;
    expect((await getNewsByScript(db, written.scriptId))?.title).toBe("Combatting adversarial distillation");
    expect(engine.requests.filter((r) => r.system?.includes("You pick AI news"))).toHaveLength(1);
    expect(sent[0]!.body).toContain("Noticia del día: Combatting adversarial distillation (OpenAI)");
  });

  it("nothing worth it: the plan keeps its remixes and the report says so", async () => {
    const { db, base, sent } = await setup(null);
    const rep = await runDaily({ ...base, news: { fetchImpl: fixtureFetch, retry: { sleep: async () => undefined } } });
    expect(rep.news).toEqual({ pick: null });
    expect((await getPlanByDate(db, "2026-11-21"))!.items.some((i) => i.mix === "noticia")).toBe(false);
    expect(sent[0]!.body).toContain("Sin noticias relevantes hoy");
  });

  it("a broken network never blocks the day: reported, and the plan and scripts still happen", async () => {
    const { db, base } = await setup(null);
    const broken = (async () => {
      throw new TypeError("fetch failed");
    }) as typeof fetch;
    const rep = await runDaily({ ...base, news: { fetchImpl: broken, retry: { retries: 0, sleep: async () => undefined } } });
    expect(rep.stages.news?.ok).toBe(false);
    expect(rep.stages.news?.error).toContain("fetch failed");
    expect(rep.stages.plan.ok).toBe(true);
    expect((await getPlanByDate(db, "2026-11-21"))!.items).toHaveLength(5);
  });

  it("dry run: only estimates the pick and never fetches", async () => {
    const { db, engine, base } = await setup(null);
    let calls = 0;
    const counting = (async (i: string | URL | Request) => {
      calls++;
      return fixtureFetch(i);
    }) as typeof fetch;
    const dryRunner = createRunner({ db, engine: createFakeEngine(() => ({ text: "{}", turns: 1 })), now: () => NOW, timeZone: "UTC", dryRun: true });
    const rep = await runDaily({ ...base, dryRunner, news: {} });
    expect(calls).toBe(0);
    expect(counting).toBeDefined();
    expect(rep.stages.news?.note).toMatch(/simulación|sin red/i);
    expect(engine.requests.filter((r) => r.system?.includes("You pick AI news"))).toHaveLength(0);
  });
});
