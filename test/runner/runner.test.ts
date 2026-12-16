import { describe, expect, it } from "vitest";
import { z } from "zod";
import { createFakeEngine } from "../../src/runner/fake-engine.ts";
import { createRunner } from "../../src/runner/runner.ts";
import { BudgetExceededError, InvalidOutputError } from "../../src/runner/errors.ts";
import { cacheCount, memDb, runRows } from "./helpers.ts";

const schema = z.object({ label: z.string() });
const NOW = new Date("2026-03-10T12:00:00Z");

async function setup(handler = (_r: any) => '{"label":"a"}', extra: Record<string, unknown> = {}) {
  const db = await memDb();
  const engine = createFakeEngine((r) => ({ text: handler(r), turns: 1 }));
  const runner = createRunner({ db, engine, now: () => NOW, timeZone: "UTC", ...extra });
  return { db, engine, runner };
}

describe("runJson", () => {
  it("serves an identical second call from cache and logs a cache hit", async () => {
    const { db, engine, runner } = await setup();
    const a = await runner.runJson({ task: "classify", prompt: "p", schema });
    const b = await runner.runJson({ task: "classify", prompt: "p", schema });
    expect(a).toEqual({ label: "a" });
    expect(b).toEqual(a);
    expect(engine.requests).toHaveLength(1);
    const rows = await runRows(db);
    expect(rows.map((r) => Number(r.cache_hit))).toEqual([0, 1]);
  });

  it("misses the cache when the prompt, system or task changes", async () => {
    const { engine, runner } = await setup();
    await runner.runJson({ task: "classify", prompt: "p", schema });
    await runner.runJson({ task: "classify", prompt: "q", schema });
    await runner.runJson({ task: "classify", system: "s", prompt: "p", schema });
    await runner.runJson({ task: "write_script", prompt: "p", schema });
    expect(engine.requests).toHaveLength(4);
  });

  it("misses the cache when cacheKeyParts differ", async () => {
    const { engine, runner } = await setup();
    await runner.runJson({ task: "classify", prompt: "p", schema, cacheKeyParts: ["v1"] });
    await runner.runJson({ task: "classify", prompt: "p", schema, cacheKeyParts: ["v2"] });
    expect(engine.requests).toHaveLength(2);
  });

  it("throws BudgetExceededError before calling the engine, but cache hits still work", async () => {
    const { engine, runner } = await setup(undefined, { dailyCalls: 1 });
    await runner.runJson({ task: "classify", prompt: "p", schema });
    await expect(runner.runJson({ task: "classify", prompt: "other", schema })).rejects.toBeInstanceOf(
      BudgetExceededError,
    );
    expect(engine.requests).toHaveLength(1);
    await expect(runner.runJson({ task: "classify", prompt: "p", schema })).resolves.toEqual({ label: "a" });
  });

  it("parses fenced and prose-wrapped JSON", async () => {
    const fenced = await setup(() => 'Sure!\n```json\n{"label":"f"}\n```\nDone.');
    expect(await fenced.runner.runJson({ task: "classify", prompt: "p", schema })).toEqual({ label: "f" });
    const prose = await setup(() => 'Here you go: {"label":"p"} hope it helps');
    expect(await prose.runner.runJson({ task: "classify", prompt: "p", schema })).toEqual({ label: "p" });
  });

  it("retries exactly once with the validation error, then succeeds", async () => {
    let n = 0;
    const { db, engine, runner } = await setup(() => (++n === 1 ? "not json at all" : '{"label":"ok"}'));
    const out = await runner.runJson({ task: "classify", prompt: "p", schema });
    expect(out).toEqual({ label: "ok" });
    expect(engine.requests).toHaveLength(2);
    expect(engine.requests[1]!.prompt).toMatch(/invalid/i);
    expect(engine.requests[1]!.prompt.length).toBeLessThan(engine.requests[0]!.prompt.length + 600);
    const rows = await runRows(db);
    expect(rows.map((r) => Number(r.ok))).toEqual([0, 1]);
    expect(rows[0]!.error).toBeTruthy();
  });

  it("throws InvalidOutputError after one retry and caches nothing", async () => {
    const { db, engine, runner } = await setup(() => '{"wrong":1}');
    await expect(runner.runJson({ task: "classify", prompt: "p", schema })).rejects.toBeInstanceOf(
      InvalidOutputError,
    );
    expect(engine.requests).toHaveLength(2);
    expect(await cacheCount(db)).toBe(0);
  });

  it("routes by task and honours overrides", async () => {
    const a = await setup();
    await a.runner.runJson({ task: "classify", prompt: "p", schema });
    await a.runner.runJson({ task: "write_script", prompt: "p", schema });
    expect(a.engine.requests.map((r) => r.model)).toEqual(["haiku", "sonnet"]);
    expect(a.engine.requests[0]).toMatchObject({ maxTurns: 1 });
    const b = await setup(undefined, { routes: { classify: { model: "sonnet", timeoutMs: 5 } } });
    await b.runner.runJson({ task: "classify", prompt: "p", schema });
    expect(b.engine.requests[0]).toMatchObject({ model: "sonnet", timeoutMs: 5 });
  });

  it("logs failures when the engine throws", async () => {
    const db = await memDb();
    const engine = createFakeEngine(() => {
      throw new Error("down");
    });
    const runner = createRunner({ db, engine, now: () => NOW, timeZone: "UTC" });
    await expect(runner.runJson({ task: "classify", prompt: "p", schema })).rejects.toThrow("down");
    const rows = await runRows(db);
    // One retry on an engine error: two failed calls, both logged (and both count against the budget).
    expect(rows).toHaveLength(2);
    expect(rows.every((r) => Number(r.ok) === 0)).toBe(true);
    expect(rows[0]!.error).toContain("down");
  });

  it("retries ONCE when the engine throws (timeout, CLI crash), and the second answer counts", async () => {
    const db = await memDb();
    let n = 0;
    const engine = createFakeEngine(() => {
      if (n++ === 0) throw new Error("timed out");
      return { text: '{"label":"b"}', turns: 1 };
    });
    const runner = createRunner({ db, engine, now: () => NOW, timeZone: "UTC" });
    expect(await runner.runJson({ task: "classify", prompt: "p", schema })).toEqual({ label: "b" });
    expect(engine.requests).toHaveLength(2);
  });

  it("does not retry an engine error when the budget has no call left for it", async () => {
    const db = await memDb();
    const engine = createFakeEngine(() => {
      throw new Error("crash");
    });
    const runner = createRunner({ db, engine, now: () => NOW, timeZone: "UTC", dailyCalls: 1 });
    await expect(runner.runJson({ task: "classify", prompt: "p", schema })).rejects.toBeInstanceOf(BudgetExceededError);
    expect(engine.requests).toHaveLength(1);
  });
});

const itemSchema = z.object({ label: z.string() });
const batchArgs = (items: string[], extra: Record<string, unknown> = {}) => ({
  task: "classify" as const,
  items,
  itemKey: (s: string) => s,
  renderItem: (s: string) => `text of ${s}`,
  itemSchema,
  ...extra,
});
const answerAll = (r: { prompt: string }) => {
  const keys = [...r.prompt.matchAll(/text of (\w+)/g)].map((m) => m[1]);
  return JSON.stringify(keys.map((key) => ({ key, label: `L-${key}` })));
};

describe("runBatch", () => {
  it("sends only uncached items, in batches of batchSize, and keeps input order", async () => {
    const { engine, runner } = await setup(answerAll);
    await runner.runBatch(batchArgs(["b"]));
    engine.requests.length = 0;
    const res = await runner.runBatch(batchArgs(["a", "b", "c", "d", "e"], { batchSize: 2 }));
    expect(engine.requests).toHaveLength(2); // a,c | d,e
    expect(engine.requests[0]!.prompt).not.toContain("text of b");
    expect(res.budgetExhausted).toBe(false);
    expect(res.items.map((i) => i.key)).toEqual(["a", "b", "c", "d", "e"]);
    expect(res.items.map((i) => i.fromCache)).toEqual([false, true, false, false, false]);
    expect(res.items.map((i) => i.output?.label)).toEqual(["L-a", "L-b", "L-c", "L-d", "L-e"]);
  });

  it("returns null for missing or invalid items without failing the others", async () => {
    const { runner } = await setup(() =>
      JSON.stringify([{ key: "a", label: "ok" }, { key: "b", label: 5 }]),
    );
    const res = await runner.runBatch(batchArgs(["a", "b", "c"]));
    expect(res.items.map((i) => i.output)).toEqual([{ label: "ok" }, null, null]);
  });

  it("caches per item so a repeat call hits no engine", async () => {
    const { engine, runner } = await setup(answerAll);
    await runner.runBatch(batchArgs(["a", "b"]));
    const n = engine.requests.length;
    const res = await runner.runBatch(batchArgs(["a", "b"]));
    expect(engine.requests).toHaveLength(n);
    expect(res.items.every((i) => i.fromCache)).toBe(true);
  });

  it("returns null and flags budgetExhausted when the budget runs out mid-way", async () => {
    const { engine, runner } = await setup(answerAll, { dailyCalls: 1 });
    const res = await runner.runBatch(batchArgs(["a", "b", "c"], { batchSize: 2 }));
    expect(engine.requests).toHaveLength(1);
    expect(res.budgetExhausted).toBe(true);
    expect(res.items.map((i) => i.output?.label ?? null)).toEqual(["L-a", "L-b", null]);
  });
});

describe("dryRun", () => {
  it("never reaches the engine and reports what would be sent", async () => {
    const { engine, runner: wet } = await setup(answerAll);
    await wet.runBatch(batchArgs(["a"]));
    engine.requests.length = 0;
    const dry = createRunner({
      db: (await setup()).db,
      engine,
      now: () => NOW,
      dryRun: true,
    });
    const j = await dry.runJson({ task: "write_script", prompt: "hello", schema });
    expect(j).toMatchObject({ dryRun: true, model: "sonnet", uncachedItems: 1 });
    expect(j.promptChars).toBeGreaterThanOrEqual(5);
    const b = await dry.runBatch(batchArgs(["a", "b", "c"], { batchSize: 2 }));
    expect(b.model).toBe("haiku");
    expect(b.uncachedItems).toBe(3);
    expect(b.calls).toBe(2);
    expect(engine.requests).toHaveLength(0);
  });

  it("counts cached items as not needing a send", async () => {
    const { db, engine, runner } = await setup(answerAll);
    await runner.runBatch(batchArgs(["a", "b"]));
    engine.requests.length = 0;
    const dry = createRunner({ db, engine, now: () => NOW, timeZone: "UTC", dryRun: true });
    const b = await dry.runBatch(batchArgs(["a", "b", "c"]));
    expect(b.uncachedItems).toBe(1);
    expect(engine.requests).toHaveLength(0);
  });
});

describe("runJson with images", () => {
  const images = [{ mediaType: "image/jpeg" as const, base64: "QUJD" }];

  it("sends the images on every attempt, including the corrective retry", async () => {
    let n = 0;
    const { engine, runner } = await setup(() => (n++ === 0 ? "not json at all" : '{"label":"x"}'));
    await expect(runner.runJson({ task: "classify", prompt: "p", schema, images })).resolves.toEqual({ label: "x" });
    expect(engine.requests).toHaveLength(2);
    for (const r of engine.requests) expect(r.images).toEqual(images);
  });

  it("sends no images key when none are given", async () => {
    const { engine, runner } = await setup();
    await runner.runJson({ task: "classify", prompt: "p", schema });
    expect("images" in engine.requests[0]!).toBe(false);
  });

  it("does not put the images in the cache key by themselves", async () => {
    const { engine, runner } = await setup();
    await runner.runJson({ task: "classify", prompt: "p", schema, images });
    await runner.runJson({ task: "classify", prompt: "p", schema, images: [{ mediaType: "image/png", base64: "Wg==" }] });
    expect(engine.requests).toHaveLength(1);
  });
});
