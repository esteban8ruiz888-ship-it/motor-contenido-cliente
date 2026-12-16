import { createHash, randomUUID } from "node:crypto";
import type { Client } from "@libsql/client";
import type { z } from "zod";
import { checkBudget } from "./budget.ts";
import type { LlmEngine, LlmImage } from "./engine.ts";
import { BudgetExceededError, InvalidOutputError } from "./errors.ts";
import { extractJson } from "./json.ts";
import { resolveRoute, type Route, type RouteOverrides, type TaskKind } from "./routing.ts";

export interface RunnerOptions {
  db: Client;
  engine: LlmEngine;
  routes?: RouteOverrides;
  dailyCalls?: number;
  timeZone?: string;
  now: () => Date;
  /** Injectable monotonic timer (ms) used only to measure durations. */
  timer?: () => number;
  dryRun?: boolean;
}

export interface RunJsonArgs<T> {
  task: TaskKind;
  system?: string;
  prompt: string;
  schema: z.ZodType<T>;
  /** Images sent with the prompt on every attempt. Not part of the cache key: callers add image hashes to cacheKeyParts. */
  images?: LlmImage[];
  cacheKeyParts?: string[];
}

export interface RunBatchArgs<I, O> {
  task: TaskKind;
  system?: string;
  items: I[];
  itemKey: (item: I) => string;
  renderItem: (item: I) => string;
  itemSchema: z.ZodType<O>;
  batchSize?: number;
}

export interface BatchItemResult<O> {
  key: string;
  output: O | null;
  fromCache: boolean;
}

export interface BatchResult<O> {
  items: BatchItemResult<O>[];
  budgetExhausted: boolean;
}

export interface DryRunReport {
  dryRun: true;
  model: string;
  /** Total characters of prompt text that would be sent. */
  promptChars: number;
  uncachedItems: number;
  /** Engine calls that would be made. */
  calls: number;
}

export interface Runner {
  runJson<T>(args: RunJsonArgs<T>): Promise<T>;
  runBatch<I, O>(args: RunBatchArgs<I, O>): Promise<BatchResult<O>>;
}

export interface DryRunRunner {
  runJson<T>(args: RunJsonArgs<T>): Promise<DryRunReport>;
  runBatch<I, O>(args: RunBatchArgs<I, O>): Promise<DryRunReport>;
}

const JSON_SUFFIX = "\n\nReply with a single JSON value and nothing else.";

function sha256(parts: unknown[]): string {
  return createHash("sha256").update(JSON.stringify(parts)).digest("hex");
}

function describeIssue(err: unknown): string {
  return (err instanceof Error ? err.message : String(err)).replace(/\s+/g, " ").slice(0, 400);
}

export function createRunner(opts: RunnerOptions & { dryRun: true }): DryRunRunner;
export function createRunner(opts: RunnerOptions & { dryRun?: false }): Runner;
export function createRunner(opts: RunnerOptions): Runner | DryRunRunner;
export function createRunner(opts: RunnerOptions): Runner | DryRunRunner {
  const { db, engine, now } = opts;
  const timer = opts.timer ?? (() => performance.now());

  const route = (task: TaskKind): Route => resolveRoute(task, opts.routes);
  const budget = () => checkBudget(db, { now: now(), dailyCalls: opts.dailyCalls, timeZone: opts.timeZone });

  async function logRun(r: {
    task: TaskKind;
    model: string;
    cacheHit?: boolean;
    items: number;
    turns?: number | null;
    durationMs?: number | null;
    ok: boolean;
    error?: string | null;
  }): Promise<void> {
    await db.execute({
      sql: `INSERT INTO llm_runs (id, task, model, cache_hit, items, turns, duration_ms, ok, error, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      args: [
        randomUUID(),
        r.task,
        r.model,
        r.cacheHit ? 1 : 0,
        r.items,
        r.turns ?? 0,
        r.durationMs ?? null,
        r.ok ? 1 : 0,
        r.error ?? null,
        now().getTime(),
      ],
    });
  }

  async function cacheGet(key: string): Promise<unknown | undefined> {
    const res = await db.execute({ sql: "SELECT output_json FROM llm_cache WHERE key = ?", args: [key] });
    const row = res.rows[0];
    if (!row) return undefined;
    try {
      return JSON.parse(String(row.output_json));
    } catch {
      return undefined;
    }
  }

  async function cachePut(key: string, task: TaskKind, model: string, output: unknown): Promise<void> {
    await db.execute({
      sql: `INSERT INTO llm_cache (key, task, model, output_json, created_at) VALUES (?, ?, ?, ?, ?)
            ON CONFLICT(key) DO UPDATE SET output_json = excluded.output_json, created_at = excluded.created_at`,
      args: [key, task, model, JSON.stringify(output), now().getTime()],
    });
  }

  /** Cached value that still satisfies the schema, else undefined (treated as a miss). */
  async function cacheLookup<T>(key: string, schema: z.ZodType<T>): Promise<{ value: T } | undefined> {
    const raw = await cacheGet(key);
    if (raw === undefined) return undefined;
    const parsed = schema.safeParse(raw);
    return parsed.success ? { value: parsed.data } : undefined;
  }

  /** Engine calls per request: a thrown engine error (timeout, CLI crash) is retried once; each try counts against the budget. */
  const ENGINE_TRIES = 2;

  /** One engine call, retried once on an engine error. Throws BudgetExceededError first; logs engine failures. Success is logged by the caller. */
  async function callEngine(task: TaskKind, r: Route, system: string | undefined, prompt: string, items: number, images?: LlmImage[]) {
    for (let attempt = 1; ; attempt++) {
      try {
        return await callEngineOnce(task, r, system, prompt, items, images);
      } catch (err) {
        if (err instanceof BudgetExceededError || attempt >= ENGINE_TRIES) throw err;
      }
    }
  }

  async function callEngineOnce(task: TaskKind, r: Route, system: string | undefined, prompt: string, items: number, images?: LlmImage[]) {
    const b = await budget();
    if (!b.ok) throw new BudgetExceededError(b.used, b.limit);
    const start = timer();
    try {
      const res = await engine.run({
        model: r.model,
        ...(system !== undefined ? { system } : {}),
        prompt,
        maxTurns: r.maxTurns,
        timeoutMs: r.timeoutMs,
        ...(images !== undefined ? { images } : {}),
      });
      return { ...res, durationMs: Math.round(timer() - start) };
    } catch (err) {
      await logRun({
        task,
        model: r.model,
        items,
        durationMs: Math.round(timer() - start),
        ok: false,
        error: describeIssue(err),
      });
      throw err;
    }
  }

  /** Calls the engine and validates; retries once with a corrective message. */
  async function callValidated<V>(
    task: TaskKind,
    r: Route,
    system: string | undefined,
    prompt: string,
    items: number,
    validate: (json: unknown) => { ok: true; value: V } | { ok: false; error: string },
    images?: LlmImage[],
  ): Promise<V> {
    let sendPrompt = prompt + JSON_SUFFIX;
    let lastError = "";
    for (let attempt = 0; attempt < 2; attempt++) {
      const res = await callEngine(task, r, system, sendPrompt, items, images);
      let verdict: { ok: true; value: V } | { ok: false; error: string };
      try {
        verdict = validate(extractJson(res.text));
      } catch (err) {
        verdict = { ok: false, error: describeIssue(err) };
      }
      await logRun({
        task,
        model: r.model,
        items,
        turns: res.turns,
        durationMs: res.durationMs,
        ok: verdict.ok,
        error: verdict.ok ? null : verdict.error,
      });
      if (verdict.ok) return verdict.value;
      lastError = verdict.error;
      sendPrompt = `${prompt}\n\nYour previous answer was invalid: ${lastError}\nReply again with only valid JSON.`;
    }
    throw new InvalidOutputError(lastError);
  }

  const validateWith =
    <T>(schema: z.ZodType<T>) =>
    (json: unknown): { ok: true; value: T } | { ok: false; error: string } => {
      const p = schema.safeParse(json);
      return p.success ? { ok: true, value: p.data } : { ok: false, error: describeIssue(p.error) };
    };

  const jsonKey = (task: TaskKind, model: string, a: { system?: string; prompt: string; cacheKeyParts?: string[] }) =>
    sha256([task, model, a.system ?? "", a.prompt, ...(a.cacheKeyParts ?? [])]);

  const itemCacheKey = (task: TaskKind, model: string, system: string | undefined, key: string, rendered: string) =>
    sha256([task, model, system ?? "", "item", key, rendered]);

  function batchPrompt(rendered: { key: string; text: string }[]): string {
    const body = rendered.map((r) => `### key: ${r.key}\n${r.text}`).join("\n\n");
    return (
      `Process each item below. Reply with a JSON array containing one object per item, ` +
      `each with a "key" field copied exactly from the item header plus the requested fields.\n\n${body}`
    );
  }

  async function plan<I, O>(a: RunBatchArgs<I, O>) {
    const r = route(a.task);
    const slots = [] as { key: string; text: string; cacheKey: string; cached?: O }[];
    for (const item of a.items) {
      const key = a.itemKey(item);
      const text = a.renderItem(item);
      const cacheKey = itemCacheKey(a.task, r.model, a.system, key, text);
      const hit = await cacheLookup(cacheKey, a.itemSchema);
      slots.push({ key, text, cacheKey, ...(hit ? { cached: hit.value } : {}) });
    }
    const size = Math.max(1, a.batchSize ?? 10);
    const uncached = slots.filter((s) => !("cached" in s));
    const batches: (typeof slots)[] = [];
    for (let i = 0; i < uncached.length; i += size) batches.push(uncached.slice(i, i + size));
    return { r, slots, batches, uncached };
  }

  if (opts.dryRun) {
    const dry: DryRunRunner = {
      async runJson(a) {
        const r = route(a.task);
        const hit = await cacheLookup(jsonKey(a.task, r.model, a), a.schema);
        return {
          dryRun: true,
          model: r.model,
          promptChars: hit ? 0 : a.prompt.length + (a.system?.length ?? 0),
          uncachedItems: hit ? 0 : 1,
          calls: hit ? 0 : 1,
        };
      },
      async runBatch(a) {
        const { r, batches, uncached } = await plan(a);
        const promptChars = batches.reduce(
          (n, b) => n + batchPrompt(b).length + (a.system?.length ?? 0),
          0,
        );
        return { dryRun: true, model: r.model, promptChars, uncachedItems: uncached.length, calls: batches.length };
      },
    };
    return dry;
  }

  const live: Runner = {
    async runJson<T>(a: RunJsonArgs<T>): Promise<T> {
      const r = route(a.task);
      const key = jsonKey(a.task, r.model, a);
      const hit = await cacheLookup(key, a.schema);
      if (hit) {
        await logRun({ task: a.task, model: r.model, cacheHit: true, items: 1, ok: true });
        return hit.value;
      }
      const value = await callValidated(a.task, r, a.system, a.prompt, 1, validateWith(a.schema), a.images);
      await cachePut(key, a.task, r.model, value);
      return value;
    },

    async runBatch<I, O>(a: RunBatchArgs<I, O>): Promise<BatchResult<O>> {
      const { r, slots, batches } = await plan(a);
      const results = new Map<string, O>();
      let budgetExhausted = false;

      const cachedCount = slots.filter((s) => "cached" in s).length;
      if (cachedCount > 0) {
        await logRun({ task: a.task, model: r.model, cacheHit: true, items: cachedCount, ok: true });
      }

      for (const batch of batches) {
        const byKey = new Map(batch.map((s) => [s.key, s]));
        const validate = (json: unknown): { ok: true; value: unknown[] } | { ok: false; error: string } =>
          Array.isArray(json) ? { ok: true, value: json } : { ok: false, error: "expected a JSON array" };
        let answer: unknown[];
        try {
          answer = await callValidated(a.task, r, a.system, batchPrompt(batch), batch.length, validate);
        } catch (err) {
          if (err instanceof BudgetExceededError) {
            budgetExhausted = true;
            break;
          }
          continue; // failure already logged; these items stay null
        }
        for (const entry of answer) {
          if (typeof entry !== "object" || entry === null) continue;
          const { key, ...fields } = entry as Record<string, unknown>;
          const slot = typeof key === "string" ? byKey.get(key) : undefined;
          if (!slot) continue;
          const parsed = a.itemSchema.safeParse(fields);
          if (!parsed.success) continue;
          results.set(slot.key, parsed.data);
          await cachePut(slot.cacheKey, a.task, r.model, parsed.data);
        }
      }

      return {
        budgetExhausted,
        items: slots.map((s) => {
          if ("cached" in s) return { key: s.key, output: s.cached as O, fromCache: true };
          return { key: s.key, output: results.get(s.key) ?? null, fromCache: false };
        }),
      };
    },
  };
  return live;
}
