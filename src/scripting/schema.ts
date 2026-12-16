import { z } from "zod";
import { Angle, CtaType, Format, HookPattern } from "../classify/taxonomy.ts";

const text = z.string().trim().min(1, "empty text");

export const ShotSchema = z.object({ line: text, image: text });
export type Shot = z.infer<typeof ShotSchema>;
export const DialogueLineSchema = z.object({ speaker: z.enum(["A", "B"]), text });
export type DialogueLine = z.infer<typeof DialogueLineSchema>;

export const ScriptSchema = z.object({
  title: text,
  hook: text,
  /** The middle beats of the sales structure: Atención (hook) → Problema → Solución → Prueba social → Acción (cta). */
  sections: z.object({
    problema: text,
    solucion: text,
    prueba: text,
  }),
  cta: text,
  onScreenText: z.array(text),
  pillar: text,
  hookPattern: HookPattern,
  format: Format,
  angle: Angle,
  ctaType: CtaType,
  /** Fixed title shown at the top of the video the whole time (max 42 chars, checked by the validator). */
  topTitle: text.optional(),
  /** Narrado style: the spoken line and the phone clip to film for it. */
  shots: z.array(ShotSchema).optional(),
  /** Dialogo style: "A" is the friend, "B" is the owner. */
  dialogue: z.array(DialogueLineSchema).optional(),
});
export type Script = z.infer<typeof ScriptSchema>;
export type ScriptSections = Script["sections"];

/** The middle beats in spoken order, with their markdown heading. */
export const SECTION_HEADINGS: readonly (readonly [keyof ScriptSections, string])[] = [
  ["problema", "Problema"],
  ["solucion", "Solución"],
  ["prueba", "Prueba social"],
];

/** The 4C sections of scripts stored before the 5-beat structure (read-only: the model never answers with them). */
export interface LegacySections {
  callOut: string;
  credibility: string;
  compass: string;
  coreLearning: string;
}

/**
 * Adapter for old stored scripts: Call Out names the pain (problema), Compass + Core Learning are the way out (solucion),
 * Credibility is the proof (prueba). Every consumer reads only the new names.
 */
export function sectionsFromLegacy(old: LegacySections): ScriptSections {
  const join = (...parts: string[]): string => parts.map((p) => p.trim()).filter((p) => p !== "").join(" ");
  return { problema: join(old.callOut), solucion: join(old.compass, old.coreLearning), prueba: join(old.credibility) };
}

/** The spoken parts in order: the dialogue lines + cta for a dialogo (the sections are only summaries there), else hook, the three beats and cta. */
export function spokenParts(s: Pick<Script, "hook" | "sections" | "cta"> & { dialogue?: readonly DialogueLine[] | undefined }): string[] {
  if (s.dialogue && s.dialogue.length > 0) return [...s.dialogue.map((d) => d.text), s.cta];
  return [s.hook, ...SECTION_HEADINGS.map(([k]) => s.sections[k]), s.cta];
}

/** Text said out loud (on-screen text is excluded). */
export function spokenText(s: Script): string {
  return spokenParts(s).join(" ");
}

/** Every piece of text in the script, spoken or shown. */
export function allText(s: Script): string {
  return [
    s.title,
    s.topTitle ?? "",
    spokenText(s),
    ...(s.shots ?? []).flatMap((x) => [x.line, x.image]),
    ...(s.dialogue ?? []).map((d) => d.text),
    ...s.onScreenText,
  ].join("\n");
}

/** Separator between the spoken line and the image in a rendered shot. */
export const SHOT_SEP = " ⇒ ";
const flat = (t: string): string => t.replace(/\s+/g, " ").trim();

export function renderScriptMd(s: Script): string {
  const lines = [
    `# ${s.title}`,
    "",
    "## Hook",
    s.hook,
    "",
    ...SECTION_HEADINGS.flatMap(([k, heading]) => [`## ${heading}`, s.sections[k], ""]),
    "## CTA",
    s.cta,
    "",
    "## On-screen text",
    ...s.onScreenText.map((t) => `- ${t}`),
    "",
    ...(s.topTitle ? ["## Top title", flat(s.topTitle), ""] : []),
    ...(s.shots && s.shots.length > 0 ? ["## Shots", ...s.shots.map((x) => `- ${flat(x.line)}${SHOT_SEP}${flat(x.image)}`), ""] : []),
    ...(s.dialogue && s.dialogue.length > 0 ? ["## Dialogue", ...s.dialogue.map((d) => `- ${d.speaker}: ${flat(d.text)}`), ""] : []),
  ];
  return lines.join("\n");
}
