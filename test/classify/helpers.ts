import type { Client } from "@libsql/client";
import { addSnapshot, saveOutlier, upsertAccount, upsertPost } from "../../src/db/repo.ts";
import { createFakeEngine, type FakeEngine } from "../../src/runner/fake-engine.ts";
import { createRunner } from "../../src/runner/runner.ts";
import { memDb } from "../runner/helpers.ts";

export const NOW = new Date("2026-11-01T12:00:00Z");

export const GOOD = { hook_pattern: "number_first", format: "talking_head", angle: "tool_demo", cta_type: "follow" };

export async function seedOutlier(
  db: Client,
  id: string,
  opts: { caption?: string | null; transcript?: string | null; x?: number; durationS?: number | null } = {},
): Promise<string> {
  const accountId = await upsertAccount(db, { platform: "instagram", handle: "demo", createdAt: 1 });
  const postId = await upsertPost(db, {
    accountId,
    platform: "instagram",
    externalId: id,
    caption: opts.caption === undefined ? `caption of ${id}` : opts.caption,
    transcript: opts.transcript ?? null,
    publishedAt: 1,
    durationS: opts.durationS === undefined ? 30 : opts.durationS,
    firstSeenAt: 1,
  });
  await addSnapshot(db, { postId, capturedAt: 2, views: 1000, comments: 100 });
  await saveOutlier(db, {
    postId,
    x: opts.x ?? 3,
    ratios: { comments: 3 },
    floorsMet: true,
    isMeme: false,
    reason: "Outlier",
    baselineN: 10,
    scoredAt: 5,
  });
  return postId;
}

/** Fake engine that answers every "### key: <id>" header with `labelFor(id)` (or a valid default). */
export async function setup(
  labelFor: (key: string) => Record<string, unknown> = () => GOOD,
  runnerExtra: Record<string, unknown> = {},
) {
  const db = await memDb();
  const engine: FakeEngine = createFakeEngine((req) => {
    const keys = [...req.prompt.matchAll(/^### key: (.+)$/gm)].map((m) => m[1] as string);
    return { text: JSON.stringify(keys.map((key) => ({ key, ...labelFor(key) }))), turns: 1 };
  });
  const runner = createRunner({ db, engine, now: () => NOW, timeZone: "UTC", ...runnerExtra });
  return { db, engine, runner };
}
