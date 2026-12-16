import type { Client } from "@libsql/client";
import { listUnclassifiedOutliers, setOutlierLabels } from "../db/repo.ts";
import type { RunBatchArgs, Runner } from "../runner/runner.ts";
import { buildSystemPrompt, renderItem, type ClassifyItem } from "./prompt.ts";
import { LabelsSchema, type Labels } from "./taxonomy.ts";

export interface ClassifySummary {
  considered: number;
  classified: number;
  fromCache: number;
  failed: number;
  budgetExhausted: boolean;
}

export function buildClassifyBatch(items: ClassifyItem[]): RunBatchArgs<ClassifyItem, Labels> {
  return {
    task: "classify",
    system: buildSystemPrompt(),
    items,
    itemKey: (i) => i.postId,
    renderItem,
    itemSchema: LabelsSchema,
  };
}

export async function classifyOutliers(opts: {
  db: Client;
  runner: Runner;
  now: Date;
  limit?: number;
}): Promise<ClassifySummary> {
  const { db, runner, now, limit = 30 } = opts;
  const items = await listUnclassifiedOutliers(db, limit);
  const summary: ClassifySummary = { considered: items.length, classified: 0, fromCache: 0, failed: 0, budgetExhausted: false };
  if (items.length === 0) return summary;

  const result = await runner.runBatch(buildClassifyBatch(items));
  summary.budgetExhausted = result.budgetExhausted;
  for (const r of result.items) {
    if (r.output === null) {
      summary.failed++;
      continue;
    }
    await setOutlierLabels(
      db,
      r.key,
      { hookPattern: r.output.hook_pattern, format: r.output.format, angle: r.output.angle, ctaType: r.output.cta_type },
      now.getTime(),
    );
    summary.classified++;
    if (r.fromCache) summary.fromCache++;
  }
  return summary;
}
