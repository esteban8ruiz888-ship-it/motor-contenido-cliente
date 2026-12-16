import type { BrandKit, Lesson } from "../brand/load.ts";
import type { VideoStyle } from "../planner/brief.ts";
import { allText, spokenParts, spokenText, type Script } from "./schema.ts";
import { estimateDurationS, jaccard, longestSharedRun, normalizeWords } from "./text.ts";

export type ValidationCode =
  | "too_long"
  | "too_short"
  | "copied_source"
  | "unbacked_number"
  | "breaks_lesson"
  | "unknown_pillar"
  | "weak_hook"
  | "bad_top_title"
  | "bad_shots"
  | "bad_dialogue"
  | "unknown_keyword"
  | "slow_pace"
  | "long_sentence"
  | "filler_phrase";

export interface ValidationError {
  code: ValidationCode;
  message: string;
}

export interface ValidationResult {
  ok: boolean;
  errors: ValidationError[];
}

export interface ValidationContext {
  /** Lines of brand/proof.md: the only place numbers may come from. */
  proof: readonly string[];
  lessons: readonly Pick<Lesson, "rule">[];
  pillarIds: readonly string[];
  /** Text of the post the script is modelled on, if any. */
  sourceText?: string | null;
  minDurationS?: number;
  maxDurationS?: number;
  wordsPerMinute?: number;
  /** Jaccard similarity above which the script counts as copied. */
  copyThreshold?: number;
  /** Consecutive shared words that count as copied. */
  copyRun?: number;
  maxHookWords?: number;
  /** Video style of the slot: narrado requires `shots`, dialogo requires `dialogue`. */
  videoStyle?: VideoStyle;
  /** Comment keywords of the brand offers. When set, a comment_keyword cta must use one of them. */
  offerKeywords?: readonly string[];
}

export const TOP_TITLE_MAX = 42;
export const SHOTS_RANGE = { min: 5, max: 10 } as const;
export const DIALOGUE_RANGE = { min: 6, max: 14 } as const;

export const DEFAULTS = {
  minDurationS: 20,
  maxDurationS: 50,
  wordsPerMinute: 170,
  copyThreshold: 0.5,
  copyRun: 8,
  maxHookWords: 10,
} as const;

/** Pace limits of the middle beats: the problema starts right after the hook and every beat is short. */
export const PACE = {
  problema: { maxSentences: 2, maxWords: 35 },
  solucion: { maxSentences: 3 },
  prueba: { maxSentences: 2 },
  maxSentenceWords: 14,
} as const;

/** Openings that waste the first seconds (compared without case, accents or punctuation). */
export const WEAK_HOOK_OPENINGS = ["Hola", "En este video", "Hoy te voy a", "¿Sabías que"] as const;
/** Filler the owner may say when recording, but never written into a script. */
export const BANNED_FILLERS = ["vamos al grano"] as const;

/** Sentences of a text, split after . ! ? (a dot between digits, as in 1.500, does not end a sentence). */
export function sentencesIn(text: string): string[] {
  return text
    .split(/(?<=[.!?…])\s+/u)
    .map((t) => t.trim())
    .filter((t) => t !== "");
}

const wordCount = (text: string): number => (text.trim() === "" ? 0 : text.trim().split(/\s+/).length);

export function validationContext(brand: BrandKit, sourceText: string | null = null): ValidationContext {
  return {
    proof: brand.proof,
    lessons: brand.lessons,
    pillarIds: brand.pillars.map((p) => p.id),
    sourceText,
    offerKeywords: brand.offers.map((o) => o.keyword),
  };
}

/** Plain-text form for phrase matching: lowercase, no accents, no punctuation, single spaces. */
function plain(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}+/gu, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

interface NumberMention {
  raw: string;
  value: string;
  /** Position of the first character after the number. */
  end: number;
  start: number;
}

const NUMBER = /(?<![\p{L}\d.,])\d+(?:[.,]\d+)*/gu;
const THOUSANDS = /^\d{1,3}(?:[.,]\d{3})+$/;

function canonical(raw: string): string {
  const n = THOUSANDS.test(raw) ? raw.replace(/[.,]/g, "") : raw.replace(",", ".");
  return String(Number(n));
}

function extractNumbers(text: string): NumberMention[] {
  return [...text.matchAll(NUMBER)].map((m) => ({
    raw: m[0],
    value: canonical(m[0]),
    start: m.index,
    end: m.index + m[0].length,
  }));
}

/** Nouns that make a small number a count of the script's own list items ("3 pasos"). */
const COUNT_NOUNS = new Set(
  (
    "paso pasos tip tips truco trucos herramienta herramientas idea ideas error errores forma formas manera maneras " +
    "clave claves consejo consejos razon razones cosa cosas regla reglas habito habitos prompt prompts etapa etapas " +
    "motivo motivos ejemplo ejemplos tactica tacticas estrategia estrategias leccion lecciones secreto secretos " +
    "opcion opciones punto puntos mito mitos tool tools step steps way ways mistake mistakes reason reasons thing things " +
    "rule rules habit habits secret secrets"
  ).split(" "),
);
const ITEM_LABELS = new Set(["paso", "step", "tip", "parte", "punto", "numero", "nro", "n", "regla", "error", "idea", "truco", "clave"]);

function isListCount(text: string, m: NumberMention): boolean {
  const n = Number(m.value);
  if (!Number.isInteger(n) || n < 1 || n > 10) return false;
  const after = text.slice(m.end);
  if (/^\s*(%|×|x(?![\p{L}]))/iu.test(after)) return false;
  const next = /^\s+(\p{L}+)/u.exec(after);
  if (next && COUNT_NOUNS.has(plain(next[1]!))) return true;
  const before = /(\p{L}+|#)\s*$/u.exec(text.slice(0, m.start));
  return before !== null && (before[1] === "#" || ITEM_LABELS.has(plain(before[1]!)));
}

/**
 * The numbers in `texts` (as written) that no line of `proof` backs and that are not a count of the text's own list
 * ("3 pasos"). The texts are read as one, so a count can refer to items elsewhere in them. Empty = every number is backed.
 */
export function unbackedNumbers(texts: readonly string[], proof: readonly string[]): string[] {
  const everything = texts.join("\n");
  const backed = new Set(proof.flatMap((line) => extractNumbers(line).map((n) => n.value)));
  const unbacked = new Set<string>();
  for (const m of extractNumbers(everything)) {
    if (!backed.has(m.value) && !isListCount(everything, m)) unbacked.add(m.raw);
  }
  return [...unbacked];
}

const FORBIDDEN_RULE = /^(?:nunca decir|no usar)\s+["“”«»'‘’](.+?)["“”«»'‘’]/iu;

export function validateScript(script: Script, ctx: ValidationContext): ValidationResult {
  const errors: ValidationError[] = [];
  const add = (code: ValidationCode, message: string) => errors.push({ code, message });
  const cfg = {
    minDurationS: ctx.minDurationS ?? DEFAULTS.minDurationS,
    maxDurationS: ctx.maxDurationS ?? DEFAULTS.maxDurationS,
    wordsPerMinute: ctx.wordsPerMinute ?? DEFAULTS.wordsPerMinute,
    copyThreshold: ctx.copyThreshold ?? DEFAULTS.copyThreshold,
    copyRun: ctx.copyRun ?? DEFAULTS.copyRun,
    maxHookWords: ctx.maxHookWords ?? DEFAULTS.maxHookWords,
  };

  const spoken = spokenText(script);
  const everything = allText(script);

  const seconds = estimateDurationS(spoken, cfg.wordsPerMinute);
  if (seconds > cfg.maxDurationS) {
    add("too_long", `Estimated spoken duration is ${Math.round(seconds)}s; the maximum is ${cfg.maxDurationS}s. Cut words.`);
  } else if (seconds < cfg.minDurationS) {
    add("too_short", `Estimated spoken duration is ${Math.round(seconds)}s; the minimum is ${cfg.minDurationS}s. Add substance.`);
  }

  if (ctx.sourceText && ctx.sourceText.trim() !== "") {
    const mine = normalizeWords(everything);
    const theirs = normalizeWords(ctx.sourceText);
    const similarity = jaccard(mine, theirs);
    const run = longestSharedRun(mine, theirs);
    if (similarity > cfg.copyThreshold || run >= cfg.copyRun) {
      add(
        "copied_source",
        `The script copies the source wording (word overlap ${similarity.toFixed(2)}, longest shared run ${run} words). Reuse the structure only and write every sentence in new words.`,
      );
    }
  }

  const unbacked = unbackedNumbers([everything], ctx.proof);
  if (unbacked.length > 0) {
    add(
      "unbacked_number",
      `These numbers do not appear in proof.md: ${unbacked.join(", ")}. Remove them or use only numbers from the proof list.`,
    );
  }

  const haystack = ` ${plain(everything)} `;
  for (const lesson of ctx.lessons) {
    const phrase = FORBIDDEN_RULE.exec(lesson.rule)?.[1];
    if (phrase && plain(phrase) !== "" && haystack.includes(` ${plain(phrase)} `)) {
      add("breaks_lesson", `The script uses a forbidden phrase ("${phrase}"). Rule: ${lesson.rule}`);
    }
  }

  if (!ctx.pillarIds.includes(script.pillar)) {
    add("unknown_pillar", `Pillar "${script.pillar}" is not in the brand kit. Valid ids: ${ctx.pillarIds.join(", ")}.`);
  }

  const hookWords = wordCount(script.hook);
  if (hookWords > cfg.maxHookWords) {
    add("weak_hook", `The hook has ${hookWords} words; the maximum is ${cfg.maxHookWords}. Make it shorter and sharper, with tension.`);
  }
  const hookPlain = plain(script.hook);
  const weakOpening = WEAK_HOOK_OPENINGS.find((o) => hookPlain === plain(o) || hookPlain.startsWith(`${plain(o)} `));
  if (weakOpening) {
    add(
      "weak_hook",
      `The hook opens with "${weakOpening}", which wastes the first seconds. Open with tension instead: a consequence, a contradiction, a specific scene, a number from the proof list or a direct "Deja de…".`,
    );
  }

  const beats = script.sections as Partial<Script["sections"]>;
  const beatRule = (key: "problema" | "solucion" | "prueba", maxSentences: number, maxWords?: number) => {
    const text = beats[key] ?? "";
    const n = sentencesIn(text).length;
    const w = wordCount(text);
    if (n > maxSentences || (maxWords !== undefined && w > maxWords)) {
      add(
        "slow_pace",
        `sections.${key} has ${n} sentences and ${w} words; the maximum is ${maxSentences} sentences${maxWords !== undefined ? ` and ${maxWords} words` : ""}. Cut it down${key === "problema" ? ": the problem must hit right after the hook, no setup" : ""}.`,
      );
    }
  };
  beatRule("problema", PACE.problema.maxSentences, PACE.problema.maxWords);
  beatRule("solucion", PACE.solucion.maxSentences);
  beatRule("prueba", PACE.prueba.maxSentences);

  const long = spokenParts(script)
    .flatMap(sentencesIn)
    .filter((t) => wordCount(t) > PACE.maxSentenceWords);
  if (long.length > 0) {
    add(
      "long_sentence",
      `These spoken sentences have more than ${PACE.maxSentenceWords} words: ${long.map((t) => `"${t}"`).join(" ")}. Split each one into short sentences of at most ${PACE.maxSentenceWords} words.`,
    );
  }

  for (const filler of BANNED_FILLERS) {
    if (haystack.includes(` ${plain(filler)} `)) {
      add("filler_phrase", `The script uses the filler "${filler}". Remove it and go straight to the point without announcing it.`);
    }
  }

  if (script.topTitle !== undefined && script.topTitle.trim().length > TOP_TITLE_MAX) {
    add("bad_top_title", `topTitle has ${script.topTitle.trim().length} characters; the maximum is ${TOP_TITLE_MAX}. Shorten it.`);
  }

  const shots = script.shots;
  if (ctx.videoStyle === "narrado" || shots !== undefined) {
    const n = shots?.length ?? 0;
    if (n < SHOTS_RANGE.min || n > SHOTS_RANGE.max) {
      add("bad_shots", `shots has ${n} items; it needs ${SHOTS_RANGE.min} to ${SHOTS_RANGE.max}, each with a spoken line and a filmable image.`);
    } else if (shots!.some((x) => x.line.trim() === "" || x.image.trim() === "")) {
      add("bad_shots", "Every shot needs a non-empty line and a non-empty image.");
    }
  }

  const dialogue = script.dialogue;
  if (ctx.videoStyle === "dialogo" || dialogue !== undefined) {
    const n = dialogue?.length ?? 0;
    if (n < DIALOGUE_RANGE.min || n > DIALOGUE_RANGE.max) {
      add("bad_dialogue", `dialogue has ${n} lines; it needs ${DIALOGUE_RANGE.min} to ${DIALOGUE_RANGE.max}.`);
    } else {
      const speakers = new Set(dialogue!.map((d) => d.speaker));
      if (speakers.size < 2) add("bad_dialogue", 'Both speakers "A" and "B" must talk.');
      if (dialogue![n - 1]!.speaker !== "A") add("bad_dialogue", 'The closing line must be spoken by "A" (asking for it, leading into the CTA).');
    }
  }

  if (script.ctaType === "comment_keyword" && ctx.offerKeywords && ctx.offerKeywords.length > 0) {
    const said = ctx.offerKeywords.some((k) => k.trim() !== "" && new RegExp(`(?<![\\p{L}\\p{N}])${k.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}])`, "iu").test(script.cta));
    if (!said) add("unknown_keyword", `The cta asks to comment a keyword, but it is not one of the offer keywords. Use exactly one of: ${ctx.offerKeywords.join(", ")}.`);
  }

  return { ok: errors.length === 0, errors };
}
