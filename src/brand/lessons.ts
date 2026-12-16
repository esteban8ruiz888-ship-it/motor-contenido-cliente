import { readFile, writeFile } from "node:fs/promises";
import { parseLessons } from "./load.ts";

export interface NewLesson {
  /** ISO date (YYYY-MM-DD), supplied by the caller. */
  date: string;
  scope?: string;
  rule: string;
  evidence: string;
}

/** Normal form used to compare rules: case, whitespace and trailing punctuation are ignored. */
export function normalizeRule(rule: string): string {
  return rule.toLowerCase().replace(/\s+/g, " ").trim().replace(/[\s.!?;:,]+$/u, "");
}

const clean = (s: string): string => s.replace(/\s+/g, " ").replace(/·/g, "-").trim();

/** Appends one rule to a lessons file. Does nothing when the same rule already exists. */
export async function appendLesson(path: string, lesson: NewLesson): Promise<{ added: boolean }> {
  const text = await readFile(path, "utf8");
  const rule = clean(lesson.rule);
  const evidence = clean(lesson.evidence);
  if (!rule || !evidence) throw new Error("appendLesson: rule and evidence are required");
  const target = normalizeRule(rule);
  if (parseLessons(text, path).some((l) => normalizeRule(l.rule) === target)) return { added: false };
  const scope = clean(lesson.scope ?? "") || "general";
  const prefix = text.endsWith("\n") ? "" : "\n";
  await writeFile(path, `${text}${prefix}- ${lesson.date} · [${scope}] ${rule} · ${evidence}\n`);
  return { added: true };
}
