import { join } from "node:path";
import type { Client } from "@libsql/client";
import { appendLesson } from "../brand/lessons.ts";
import { getPostMortem, logLesson, setPostMortemStatus } from "../db/repo.ts";
import { round } from "../scoring/stats.ts";

const LESSONS_FILE = "lessons.md";

function dateMs(date: string): number {
  const ms = Date.parse(`${date}T00:00:00Z`);
  if (!Number.isFinite(ms)) throw new Error(`Fecha inválida "${date}". Usá el formato YYYY-MM-DD.`);
  return ms;
}

export interface ApproveOptions {
  db: Client;
  brandDir: string;
  postMortemId: string;
  /** Zero-based position in the post-mortem's proposed lessons. */
  lessonIndex: number;
  /** YYYY-MM-DD, supplied by the caller. */
  date: string;
}

/**
 * The only path from a model-proposed rule into brand/lessons.md: the owner approves one lesson.
 * Evidence is the post URL and its x. A rule already in the file is not added twice, nor logged twice.
 */
export async function approvePostMortemLesson(opts: ApproveOptions): Promise<{ added: boolean; rule: string }> {
  const { db, brandDir, postMortemId, lessonIndex, date } = opts;
  const createdAt = dateMs(date);
  const pm = await getPostMortem(db, postMortemId);
  if (!pm) throw new Error(`El post-mortem "${postMortemId}" no existe.`);
  const rule = Number.isInteger(lessonIndex) ? pm.proposedLessons[lessonIndex] : undefined;
  if (rule === undefined) {
    throw new Error(`No existe la lección ${lessonIndex + 1} en este post-mortem (tiene ${pm.proposedLessons.length}).`);
  }

  const evidence = `${pm.postUrl ?? `post ${pm.postExternalId}`} (x=${round(pm.x, 2)})`;
  const { added } = await appendLesson(join(brandDir, LESSONS_FILE), { date, scope: "post-mortem", rule, evidence });
  if (added) {
    await logLesson(db, { rule, evidence, source: `post_mortem:${pm.id}`, scope: "post-mortem", actor: "owner", createdAt });
  }
  await setPostMortemStatus(db, pm.id, "approved");
  return { added, rule };
}

export interface AddLessonOptions {
  db: Client;
  brandDir: string;
  rule: string;
  evidence: string;
  scope?: string;
  date: string;
}

/** A rule dictated by the owner: written to brand/lessons.md right away (no duplicates) and logged. */
export async function addLesson(opts: AddLessonOptions): Promise<{ added: boolean; rule: string }> {
  const { db, brandDir, rule, evidence, date } = opts;
  const createdAt = dateMs(date);
  const scope = opts.scope?.trim() || "general";
  const { added } = await appendLesson(join(brandDir, LESSONS_FILE), { date, scope, rule, evidence });
  if (added) await logLesson(db, { rule, evidence, source: "manual", scope, actor: "owner", createdAt });
  return { added, rule };
}
