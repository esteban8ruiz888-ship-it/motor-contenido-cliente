import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadBrandKit } from "../../src/brand/load.ts";
import { runDaily, type DailyOptions } from "../../src/daily/run.ts";
import { getPlanByDate, listScripts, savePlan } from "../../src/db/repo.ts";
import type { Notifier } from "../../src/notify/types.ts";
import { createFixtureProvider } from "../../src/providers/fixtures.ts";
import type { ScrapeProvider } from "../../src/providers/types.ts";
import { seedAccounts } from "../../src/radar/seed.ts";
import { createFakeTranscriber } from "../../src/transcribe/fake.ts";
import { createFakeEngine } from "../../src/runner/fake-engine.ts";
import { createRunner } from "../../src/runner/runner.ts";
import { GOOD } from "../classify/helpers.ts";
import { memDb } from "../runner/helpers.ts";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { validCarousel } from "../carousel/helpers.ts";
import { completeKit, validScriptForPrompt } from "../scripting/helpers.ts";

const FIX = join(import.meta.dirname, "..", "fixtures");
const NOW = new Date("2026-11-01T12:00:00Z");

function recordingNotifier(fail = false): Notifier & { sent: { title: string; body: string }[] } {
  const sent: { title: string; body: string }[] = [];
  return {
    name: "recording",
    sent,
    async send(m) {
      sent.push(m);
      if (fail) throw new Error("telegram caido");
    },
  };
}

async function setup(opts: { dailyCalls?: number; scriptError?: boolean } = {}) {
  const db = await memDb();
  await seedAccounts(db, ["demo_creator_a", "demo_creator_b"], { platform: "instagram", isOwn: false });
  const engine = createFakeEngine((req) => {
    const keys = [...req.prompt.matchAll(/^### key: (.+)$/gm)].map((m) => m[1] as string);
    if (keys.length > 0) return { text: JSON.stringify(keys.map((key) => ({ key, ...GOOD }))), turns: 1 };
    if (req.system?.includes("You write Instagram carousels")) return { text: JSON.stringify(validCarousel()), turns: 1 };
    if (opts.scriptError) throw new Error("engine caido");
    return { text: JSON.stringify(validScriptForPrompt(req.prompt)), turns: 1 };
  });
  const runner = createRunner({ db, engine, now: () => NOW, timeZone: "UTC", dailyCalls: opts.dailyCalls });
  const notifier = recordingNotifier();
  const base: DailyOptions = {
    db,
    provider: createFixtureProvider(join(FIX, "apify")),
    runner,
    brand: await completeKit(),
    notifier,
    now: NOW,
    timeZone: "UTC",
    dailyCalls: opts.dailyCalls,
    carouselOutRoot: mkdtempSync(join(tmpdir(), "daily-run-carousel-")),
  };
  return { db, engine, runner, notifier, base };
}

const scriptCalls = (engine: { requests: { prompt: string; system?: string }[] }) =>
  engine.requests.filter((r) => !r.prompt.includes("### key:") && !r.system?.includes("You write Instagram carousels")).length;

describe("runDaily", () => {
  it("happy path: outliers, labels, plan, scripts and exactly one notification", async () => {
    const { db, engine, notifier, base } = await setup();
    const report = await runDaily(base);

    expect(report.date).toBe("2026-11-01");
    expect(report.stages.radar.ok).toBe(true);
    expect(report.stages.classify.ok).toBe(true);
    expect(report.stages.plan.ok).toBe(true);
    expect(report.stages.scripts.ok).toBe(true);
    expect(report.outliers.some((o) => o.handle === "demo_creator_a" && o.x >= 2)).toBe(true);

    const labelled = Number((await db.execute("SELECT COUNT(*) AS n FROM outliers WHERE classified_at IS NOT NULL")).rows[0]?.n);
    expect(labelled).toBeGreaterThan(0);

    const plan = await getPlanByDate(db, "2026-11-01");
    expect(plan?.items).toHaveLength(5);
    const scripts = await listScripts(db);
    expect(scripts).toHaveLength(5);
    expect(scripts.every((s) => s.planId === plan?.id)).toBe(true);
    expect(report.slate).toHaveLength(5);
    expect(report.slate.every((l) => l.status === "written")).toBe(true);
    expect(report.stages.scripts.counts.written).toBe(5);
    expect(scriptCalls(engine)).toBe(5);
    expect(report.llm?.used).toBeGreaterThan(0);

    // A remix slot passed its source outlier into the script.
    const remix = plan?.items.find((i) => i.kind === "remix");
    if (remix) expect(scripts.some((s) => s.sourcePostId === remix.sourcePostId)).toBe(true);

    expect(notifier.sent).toHaveLength(1);
    expect(notifier.sent[0]?.title).toContain("2026-11-01");
    expect(notifier.sent[0]?.body).toContain("@demo_creator_a");
    expect(report.notify.ok).toBe(true);
  });

  it("passes each slot's brief (hook, angle, awareness, video style) to the writer and stores it on the plan", async () => {
    const { db, engine, base } = await setup();
    await runDaily(base);
    const plan = await getPlanByDate(db, "2026-11-01");
    const prompts = engine.requests.filter((r) => r.prompt.includes("Brief for this script")).map((r) => r.prompt);
    expect(prompts).toHaveLength(5);
    for (const item of plan!.items) {
      expect(item.awareness).toBeDefined();
      expect(item.videoStyle).toBeDefined();
      expect(prompts.some((p) => p.includes(`awareness level: ${item.awareness}`) && p.includes(`video style: ${item.videoStyle}`) && p.includes(`hook pattern: ${item.hookPattern}`) && p.includes(`angle: ${item.angle}`))).toBe(true);
    }
    expect(new Set(plan!.items.map((i) => i.videoStyle)).size).toBeGreaterThanOrEqual(3);
  });

  it("plans the day as a mix with an audience brief per slot, and the script prompts carry it", async () => {
    const { db, engine, base } = await setup();
    await runDaily(base);
    const plan = (await getPlanByDate(db, "2026-11-01"))!;
    expect(plan.items).toHaveLength(5);
    expect(plan.items.map((i) => i.mix).filter((m) => m === "tip")).toHaveLength(1);
    expect(plan.items.filter((i) => i.mix === "remix").length).toBeLessThanOrEqual(2);
    expect(plan.items.every((i) => i.audience && i.salesAngle)).toBe(true);
    const prompts = engine.requests.filter((r) => r.prompt.includes("Brief for this script")).map((r) => r.prompt);
    for (const item of plan.items) {
      expect(prompts.some((p) => p.includes(`Audience for this script: ${item.audience} (`) && (!item.scene || p.includes(item.scene)))).toBe(true);
    }
  });

  it("5 scripts and the carousel fit the daily call cap, with room to spare", async () => {
    const { engine, base } = await setup();
    const report = await runDaily(base);
    expect(report.budgetExhausted).toBe(false);
    expect(report.llm!.used).toBeLessThanOrEqual(report.llm!.limit);
    expect(scriptCalls(engine)).toBe(5);
    // 2 classify + 5 scripts + 1 carousel = 8 of 40 (worst case with one retry each: 14).
    expect(report.llm).toEqual({ used: 8, limit: 40 });
  });

  it("an old plan without the brief fields still gets its scripts (generic prompt, default durations)", async () => {
    const { db, engine, base } = await setup();
    await savePlan(db, {
      date: "2026-11-01", seed: "old", createdAt: NOW.getTime(), notes: [],
      items: [{ slot: 1, pillarId: "herramientas-ia", kind: "original", hookPattern: "list", format: "talking_head", angle: "tutorial", why: "old" }],
    });
    const report = await runDaily(base);
    expect(report.slate).toHaveLength(1);
    expect(report.slate[0]?.status).toBe("written");
    const prompt = engine.requests.find((r) => r.prompt.includes("Brief for this script"))?.prompt;
    expect(prompt).toBeDefined();
    expect(prompt).not.toContain("awareness level");
    expect(prompt).not.toContain("video style");
  });

  it("transcribes outliers between radar and classify, so the classifier sees the spoken text", async () => {
    const { db, engine, base } = await setup();
    const spoken = "Esto es lo que dice el creador en el video";
    const transcriber = createFakeTranscriber(new Map(), spoken);
    const report = await runDaily({ ...base, transcriber });

    expect(report.stages.transcribe.ok).toBe(true);
    expect(report.stages.transcribe.counts).toMatchObject({ considered: 1, transcribed: 1, failed: 0 });
    const row = (await db.execute("SELECT transcript FROM posts WHERE external_id = '91005'")).rows[0];
    expect(row?.transcript).toBe(spoken);
    // The short clip (6.5 s) has a video url too but is under 12 s.
    const short = (await db.execute("SELECT transcript FROM posts WHERE external_id = '91007'")).rows[0];
    expect(short?.transcript).toBeNull();
    // Classification ran after transcription: the prompt carries the transcript.
    expect(engine.requests.some((r) => r.prompt.includes(spoken))).toBe(true);
    expect(report.stages.classify.ok).toBe(true);
  });

  it("skips the transcribe stage with a Spanish note when there is no transcriber", async () => {
    const { db, notifier, base } = await setup();
    const report = await runDaily(base);
    expect(report.stages.transcribe.ok).toBe(true);
    expect(report.stages.transcribe.note).toContain("omitida");
    expect(report.stages.transcribe.note).toContain("transcrip");
    const rows = (await db.execute("SELECT COUNT(*) AS n FROM posts WHERE transcript IS NOT NULL")).rows;
    expect(Number(rows[0]?.n)).toBe(0);
    expect(notifier.sent[0]?.body).toContain("Transcripción: omitida");
    expect(notifier.sent[0]?.body.length).toBeLessThan(3500);
  });

  it("reports transcription counts in the notification and keeps going when one video fails", async () => {
    const { notifier, base } = await setup();
    const transcriber = createFakeTranscriber(new Map()); // throws for every url
    const report = await runDaily({ ...base, transcriber });
    expect(report.stages.transcribe.counts).toMatchObject({ considered: 1, transcribed: 0, failed: 1 });
    expect(report.stages.transcribe.note).toContain("fallaron");
    expect(report.stages.classify.ok).toBe(true);
    expect(report.stages.plan.ok).toBe(true);
    expect(notifier.sent[0]?.body).toContain("Transcripción: 0 de 1 videos transcritos, 1 fallaron");
  });

  it("never transcribes in a dry run", async () => {
    const { db, engine, base } = await setup();
    const dryRunner = createRunner({ db, engine, now: () => NOW, timeZone: "UTC", dryRun: true });
    const transcriber = createFakeTranscriber(new Map(), "no deberia llamarse");
    const report = await runDaily({ ...base, dryRunner, transcriber });
    expect(report.stages.transcribe.note).toContain("simulación");
    const rows = (await db.execute("SELECT COUNT(*) AS n FROM posts WHERE transcript IS NOT NULL")).rows;
    expect(Number(rows[0]?.n)).toBe(0);
  });

  it("skips scripts when the brand kit is not ready but still plans and notifies", async () => {
    const { db, engine, notifier, base } = await setup();
    const brand = await loadBrandKit(join(FIX, "brand", "placeholders"));
    const left = brand.placeholdersLeft.reduce((n, p) => n + p.count, 0);
    expect(left).toBeGreaterThan(0);

    const report = await runDaily({ ...base, brand });
    expect(report.placeholdersLeft).toBe(left);
    expect(report.stages.plan.ok).toBe(true);
    expect(await getPlanByDate(db, "2026-11-01")).not.toBeNull();
    expect(await listScripts(db)).toHaveLength(0);
    expect(scriptCalls(engine)).toBe(0);
    expect(report.slate.every((l) => l.status === "skipped")).toBe(true);
    expect(notifier.sent).toHaveLength(1);
    expect(notifier.sent[0]?.body).toContain(`el kit de marca tiene ${left} marcadores sin completar`);
  });

  it("a provider that throws does not stop the plan", async () => {
    const { db, notifier, base } = await setup();
    const provider: ScrapeProvider = {
      name: "broken",
      costPerAccountUsd: 0,
      async fetchRecentPosts() {
        throw new Error("apify 500");
      },
    };
    const report = await runDaily({ ...base, provider });
    expect(report.stages.radar.ok).toBe(false);
    expect(report.stages.radar.error).toContain("apify 500");
    expect(report.stages.plan.ok).toBe(true);
    expect(await getPlanByDate(db, "2026-11-01")).not.toBeNull();
    expect(report.slate.every((l) => l.kind === "original")).toBe(true);
    expect(notifier.sent).toHaveLength(1);
    expect(notifier.sent[0]?.body).toContain("Errores:");
    expect(notifier.sent[0]?.body).toContain("apify 500");
  });

  it("reports an exhausted budget before the LLM stages without throwing", async () => {
    const { db, engine, notifier, base } = await setup({ dailyCalls: 0 });
    const report = await runDaily(base);
    expect(report.budgetExhausted).toBe(true);
    expect(engine.requests).toHaveLength(0);
    expect(await listScripts(db)).toHaveLength(0);
    expect(await getPlanByDate(db, "2026-11-01")).not.toBeNull();
    expect(notifier.sent).toHaveLength(1);
    expect(notifier.sent[0]?.body).toContain("Tope diario de llamadas agotado");
  });

  it("stops writing scripts when the budget runs out mid-way", async () => {
    const { db, engine, notifier, base } = await setup({ dailyCalls: 1 });
    const report = await runDaily(base); // classify takes the only call; the first script hits the cap
    expect(report.budgetExhausted).toBe(true);
    expect(engine.requests).toHaveLength(1);
    expect(await listScripts(db)).toHaveLength(0);
    expect(report.slate.every((l) => l.status === "skipped")).toBe(true);
    expect(report.llm).toEqual({ used: 1, limit: 1 });
    expect(notifier.sent).toHaveLength(1);
  });

  it("is idempotent per day: a second run writes no duplicate scripts and makes no write_script calls", async () => {
    const { db, engine, notifier, base } = await setup();
    await runDaily(base);
    const callsAfterFirst = scriptCalls(engine);
    const before = await listScripts(db);
    expect(before).toHaveLength(5);

    const second = await runDaily({ ...base, now: new Date(NOW.getTime() + 3_600_000) });
    expect(scriptCalls(engine)).toBe(callsAfterFirst);
    expect(await listScripts(db)).toHaveLength(5);
    expect(second.slate.every((l) => l.status === "existing")).toBe(true);
    expect(second.slate.every((l) => l.title !== undefined)).toBe(true);
    expect(second.stages.scripts.counts.written).toBe(0);
    expect(second.stages.scripts.counts.existing).toBe(5);
    expect(notifier.sent).toHaveLength(2);
  });

  it("a failing script does not stop the others", async () => {
    const { db, notifier, base } = await setup({ scriptError: true });
    const report = await runDaily(base);
    expect(report.slate.every((l) => l.status === "failed")).toBe(true);
    expect(report.slate[0]?.reason).toContain("engine caido");
    expect(await listScripts(db)).toHaveLength(0);
    expect(notifier.sent).toHaveLength(1);
  });

  it("does not throw when the notifier fails", async () => {
    const { base } = await setup();
    const report = await runDaily({ ...base, notifier: recordingNotifier(true) });
    expect(report.notify.ok).toBe(false);
    expect(report.notify.error).toContain("telegram caido");
  });

  it("dry run: calls no LLM, saves no scripts and reports what would happen", async () => {
    const { db, engine, notifier, base } = await setup();
    const dryRunner = createRunner({ db, engine, now: () => NOW, timeZone: "UTC", dryRun: true });
    const report = await runDaily({ ...base, dryRunner });
    expect(report.dryRun).toBe(true);
    expect(engine.requests).toHaveLength(0);
    expect(await listScripts(db)).toHaveLength(0);
    expect(report.slate.every((l) => l.status === "simulated")).toBe(true);
    expect(notifier.sent[0]?.body).toContain("SIMULACION");
  });
});
