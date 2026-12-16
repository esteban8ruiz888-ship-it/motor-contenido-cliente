import type { Client } from "@libsql/client";
import { isKitReady, type BrandKit } from "../brand/load.ts";
import { listScripts, saveScript } from "../db/repo.ts";
import type { Runner } from "../runner/runner.ts";
import type { ScriptBrief } from "../planner/brief.ts";
import { buildRetryPrompt, buildScriptRequest, durationBounds, type ScriptSource } from "./prompt.ts";
import { renderScriptMd, ScriptSchema, type Script } from "./schema.ts";
import { validateScript, validationContext, type ValidationError } from "./validate.ts";

export type { ScriptSource } from "./prompt.ts";

export class BrandKitNotReadyError extends Error {
  readonly placeholdersLeft: { file: string; count: number }[];
  constructor(placeholdersLeft: { file: string; count: number }[]) {
    const pending = placeholdersLeft.filter((p) => p.count > 0).map((p) => `${p.file} (${p.count})`);
    super(`The brand kit still has placeholders: ${pending.join(", ")}`);
    this.name = "BrandKitNotReadyError";
    this.placeholdersLeft = placeholdersLeft;
  }
}

export type WriteScriptResult =
  | { ok: true; scriptId: string; script: Script }
  | { ok: false; errors: ValidationError[] };

export interface WriteScriptArgs {
  db: Client;
  runner: Runner;
  brand: BrandKit;
  now: Date;
  pillar: string;
  source?: ScriptSource | null;
  /** What the planner chose for this slot. Leave out for the generic writer. */
  brief?: ScriptBrief | null;
}

export async function writeScript(args: WriteScriptArgs): Promise<WriteScriptResult> {
  const { db, runner, brand, now, source, brief } = args;
  if (!isKitReady(brand)) throw new BrandKitNotReadyError(brand.placeholdersLeft);
  const pillar = brand.pillars.find((p) => p.id === args.pillar);
  if (!pillar) {
    throw new Error(`Unknown pillar "${args.pillar}". Valid ids: ${brand.pillars.map((p) => p.id).join(", ")}`);
  }

  const recentTitles = (await listScripts(db)).slice(0, 30).map((s) => s.title);
  const { system, prompt } = buildScriptRequest(brand, pillar, source, brief, { recentTitles });
  const sourceText = source ? [source.caption, source.transcript].filter(Boolean).join("\n") : null;
  const base = validationContext(brand, sourceText);
  // A noticia may cite the numbers of its own news item (a version, a date), on top of the proof list.
  if (brief?.news) base.proof = [...base.proof, brief.news.title, brief.news.summary ?? ""];
  const bounds = durationBounds(brief);
  const ctx = { ...base, minDurationS: bounds.minS, maxDurationS: bounds.maxS, ...(brief?.videoStyle && { videoStyle: brief.videoStyle }) };
  const cacheKeyParts = [String(now.getTime())];

  const attempt = (p: string) =>
    runner.runJson({ task: "write_script", system, prompt: p, schema: ScriptSchema, cacheKeyParts });

  let script = await attempt(prompt);
  let verdict = validateScript(script, ctx);
  if (!verdict.ok) {
    script = await attempt(buildRetryPrompt(prompt, verdict.errors));
    verdict = validateScript(script, ctx);
    if (!verdict.ok) return { ok: false, errors: verdict.errors };
  }

  const scriptId = await saveScript(db, {
    sourcePostId: source?.postId ?? null,
    title: script.title,
    bodyMd: renderScriptMd(script),
    hookPattern: script.hookPattern,
    format: script.format,
    angle: script.angle,
    ctaType: script.ctaType,
    pillar: script.pillar,
    createdAt: now.getTime(),
  });
  return { ok: true, scriptId, script };
}
