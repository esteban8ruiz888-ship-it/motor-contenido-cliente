import type { BrandKit } from "../brand/load.ts";
import { validateScript, validationContext, type ValidationContext, type ValidationError } from "../scripting/validate.ts";
import type { Script } from "../scripting/schema.ts";
import { normalizeWords } from "../scripting/text.ts";
import { matchCaptureName } from "./assets.ts";
import { giftFor, type Gifts } from "./config.ts";
import {
  MAX_BODY_CHARS,
  MAX_CARD_DETAIL_CHARS,
  MAX_CARD_LABEL_CHARS,
  MAX_CARDS_SUBTITLE_CHARS,
  MAX_CARDS_TITLE_CHARS,
  MAX_CHAT_TITLE_CHARS,
  MAX_COMPARE_CHARS,
  MAX_COMPARE_LABEL_CHARS,
  MAX_FIX_CHARS,
  MAX_FLOW_DETAIL_CHARS,
  MAX_FLOW_LABEL_CHARS,
  MAX_SCREENSHOT_TITLE_CHARS,
  MAX_SHEET_CELL_CHARS,
  MAX_SHEET_TITLE_CHARS,
  MAX_CHIP_CHARS,
  MAX_GIFT_TITLE_CHARS,
  MAX_HEADING_CHARS,
  MAX_ITEM_CHARS,
  MAX_MESSAGE_CHARS,
  MAX_STAT_LABEL_CHARS,
  MAX_STAT_VALUE_CHARS,
  MAX_CAPTURE_REQUEST_CHARS,
  MAX_TEASER_CHARS,
  MAX_COMMENT_PROMPT_CHARS,
  MAX_FOTO_BODY_CHARS,
  MAX_FOTO_POINTS,
  MAX_INFO_ROW_CHARS,
  DEFAULT_STRUCTURE,
  plainHeading,
  structureProblems,
  type Carousel,
  type Visual,
} from "./schema.ts";

export type CarouselValidationCode =
  | "unbacked_number"
  | "breaks_lesson"
  | "copied_source"
  | "unknown_pillar"
  | "bad_structure"
  | "too_dense"
  | "wrong_gift"
  | "repeated_cta"
  | "unverified_claim"
  | "vague_tools"
  | "repeated_topic";

export interface CarouselValidationError {
  code: CarouselValidationCode;
  message: string;
}

export interface CarouselValidationResult {
  ok: boolean;
  errors: CarouselValidationError[];
}

/** Script validation context plus the comment keywords of the brand kit's offers. */
export interface CarouselValidationContext extends ValidationContext {
  offerKeywords: readonly string[];
  /** Real gifts by keyword. When undefined the gift rules are not applied (no configuration known). */
  gifts?: Gifts;
  /** File names in brand/capturas a screenshot visual may use. Absent or empty: no screenshot is allowed. */
  captures?: readonly string[];
  /** Tool names from brand/herramientas.md (plus the well-known ones): a tool row must name one, or another capitalized name. */
  toolNames?: readonly string[];
  /** Titles of the last carousels: a new one must not repeat any of them. */
  recentTitles?: readonly string[];
}

/** Well-known tools, always recognised as tool names. */
const KNOWN_TOOL_NAMES = ["Claude", "Claude Code", "ChatGPT", "Perplexity", "NotebookLM", "Canva", "CapCut", "ManyChat", "n8n", "Make", "Zapier", "WhatsApp Business", "Gemini", "Notion", "Fireflies", "Excel", "Google Sheets"];

/** Capitalized words that are not a tool's name. */
const NOT_TOOL_WORDS = new Set(["IA", "AI", "PDF", "Sí", "No", "Instagram"]);

/** The tool names of herramientas.md: every capitalized word that does not open its bullet or sentence. */
export function toolNamesFrom(text: string | undefined): string[] {
  if (!text) return [];
  const names = new Set<string>();
  for (const line of text.split(/\r?\n/)) {
    if (!/^\s*[-*]/.test(line)) continue;
    for (const m of line.replace(/^\s*[-*]\s*/, "").matchAll(/(^|[.:;!?]\s*|\s)(\p{Lu}[\p{L}\p{N}]*|\p{Ll}+\p{N}+\p{Ll}*)/gu)) {
      const opensClause = m.index === 0 || /[.:;!?]\s*$/.test(m[1]!);
      if (!opensClause && !NOT_TOOL_WORDS.has(m[2]!)) names.add(m[2]!);
    }
    const head = /^\s*[-*]\s*([^:]+):/.exec(line)?.[1]?.trim();
    // "- Claude: ..." names the tool before the colon (a one- or two-word name).
    if (head && head.split(/\s+/).length <= 2 && /^\p{Lu}/u.test(head)) names.add(head);
  }
  return [...names];
}

const VAGUE_TOOL = /\b(chat de ia|buscador con ia|automatizador(?:es)?|una herramienta|herramienta de ia|app de ia|asistente de ia)\b/;

/** True when the row names a tool: a known name, or a capitalized / mixed-case word that is not the row's first word nor a stop word. */
function namesTool(row: string, names: readonly string[]): boolean {
  if (names.some((n) => hasWholeWord(row, n))) return true;
  const words = row.split(/\s+/).map((w) => w.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "")).filter(Boolean);
  return words.some((w, i) => (/^\p{Ll}+\p{N}+/u.test(w) || /\p{Ll}\p{Lu}/u.test(w) || (i > 0 && /^\p{Lu}/u.test(w))) && !NOT_TOOL_WORDS.has(w));
}

/** Tool carousels: at least half the list / infographic rows name a real tool, and no row hides one behind a vague category. */
function vagueToolErrors(c: Carousel, ctx: CarouselValidationContext): CarouselValidationError[] {
  const structure = c.structure ?? DEFAULT_STRUCTURE;
  // A venta carousel sells the owner's service: its list is how the service works, not a list of tools.
  if (structure === "venta" || (structure !== "infografia" && !TOOL_PILLARS.includes(c.pillar))) return [];
  const rows = c.slides.flatMap((s) => (s.kind === "list" || s.kind === "infographic" ? (s.items ?? []) : []));
  if (rows.length === 0) return [];
  const names = [...KNOWN_TOOL_NAMES, ...(ctx.toolNames ?? [])];
  const named = rows.filter((r) => namesTool(r, names));
  const vague = rows.filter((r) => VAGUE_TOOL.test(fold(r)) && !namesTool(r, names));
  if (named.length * 2 >= rows.length && vague.length === 0) return [];
  return [
    {
      code: "vague_tools",
      message: `${vague.length > 0 ? `These rows name a vague category instead of a tool: ${vague.map((r) => `"${r}"`).join(", ")}. ` : ""}Only ${named.length} of ${rows.length} rows name a real tool. Write each row as "Tool: concrete action", naming a specific tool (for example Claude, ChatGPT, Perplexity, NotebookLM, Canva, CapCut, ManyChat, n8n, Zapier).`,
    },
  ];
}

const TOOL_PILLARS: readonly string[] = ["herramientas-ia", "construir-con-ia"];

function repeatedTopicErrors(c: Carousel, ctx: CarouselValidationContext): CarouselValidationError[] {
  const mine = fold(c.title);
  const hit = (ctx.recentTitles ?? []).find((t) => fold(t) === mine);
  return hit ? [{ code: "repeated_topic", message: `The title "${c.title}" repeats a recent carousel ("${hit}"). Pick another topic and title.` }] : [];
}

export function carouselValidationContext(
  brand: BrandKit,
  sourceText: string | null = null,
  gifts?: Gifts,
  captures?: readonly string[],
): CarouselValidationContext {
  return {
    ...validationContext(brand, sourceText),
    offerKeywords: brand.offers.map((o) => o.keyword),
    ...(gifts !== undefined && { gifts }),
    ...(captures !== undefined && { captures }),
    toolNames: toolNamesFrom(brand.herramientas),
  };
}

/** Lowercase, no accents, single spaces: the form in which texts are compared. */
function fold(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/** True when `word` appears in `text` as a whole word, ignoring case. */
function hasWholeWord(text: string, word: string): boolean {
  const escaped = word.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  if (escaped === "") return false;
  return new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`, "iu").test(text);
}

const CLAIM_WORDS = /\b(real|reales|verificado|comprobado)\b/;
/** "tiempo real" describes speed, not a claim (it is in the brand's own proof): removed before the claim check. */
const TIEMPO_REAL = /\btiempo real\b/g;

function giftErrors(c: Carousel, ctx: CarouselValidationContext): CarouselValidationError[] {
  if (ctx.gifts === undefined) return [];
  const gift = giftFor(ctx.gifts, c.keyword);
  const out: CarouselValidationError[] = [];
  c.slides.forEach((s, i) => {
    if (s.kind !== "cta" || !s.giftTitle) return;
    if (!gift) {
      out.push({
        code: "wrong_gift",
        message: `Slide ${i + 1} has a giftTitle but the keyword "${c.keyword}" has no gift. Remove giftTitle and invite the reader to send a direct message.`,
      });
    } else if (fold(s.giftTitle) !== fold(gift.title)) {
      out.push({
        code: "wrong_gift",
        message: `Slide ${i + 1} giftTitle "${s.giftTitle}" is not the real gift of the keyword "${c.keyword}". Use exactly "${gift.title}".`,
      });
    }
  });
  return out;
}

function repeatedCtaErrors(c: Carousel): CarouselValidationError[] {
  const out: CarouselValidationError[] = [];
  c.slides.forEach((s, i) => {
    if (s.kind !== "cta") return;
    for (const [field, value] of [["heading", plainHeading(s.heading)], ["body", s.body ?? ""], ["commentPrompt", s.commentPrompt ?? ""]] as const) {
      if (hasWholeWord(value, c.keyword)) {
        out.push({
          code: "repeated_cta",
          message: `Slide ${i + 1} ${field} repeats the keyword "${c.keyword}", which the slide already shows in its pill. Remove it from the ${field}.`,
        });
      }
    }
  });
  return out;
}

function unverifiedClaimErrors(c: Carousel): CarouselValidationError[] {
  const out: CarouselValidationError[] = [];
  c.slides.forEach((s, i) => {
    if (s.kind === "proof") return;
    for (const [field, value] of [["chip", s.chip], ["heading", plainHeading(s.heading)], ["teaser", s.teaser]] as const) {
      const hit = value ? CLAIM_WORDS.exec(fold(value).replace(TIEMPO_REAL, " ")) : null;
      if (hit) {
        out.push({
          code: "unverified_claim",
          message: `Slide ${i + 1} ${field} says "${hit[1]}", but only proof slides may claim something is real or verified. Rephrase it (for example "ejemplos típicos").`,
        });
      }
    }
  });
  return out;
}

const REUSED: ReadonlySet<string> = new Set(["unbacked_number", "breaks_lesson", "copied_source", "unknown_pillar"]);

/** Shared words (4+ letters) a proof body needs in common with one proof.md line to count as citing it. */
const MIN_SHARED_PROOF_WORDS = 2;

/** Every piece of text drawn inside a visual. */
function visualTexts(v: Visual): string[] {
  const opt = (t: string | undefined) => (t ? [t] : []);
  switch (v.type) {
    case "chat":
      return [...opt(v.title), ...v.messages.map((m) => m.text)];
    case "cards":
      return [v.title, ...opt(v.subtitle), ...v.cards.flatMap((c) => [c.label, ...opt(c.detail)])];
    case "flow":
      return [...opt(v.title), ...v.nodes.flatMap((n) => [n.label, ...opt(n.detail)])];
    case "sheet":
      return [v.title, ...v.columns, ...v.rows.flat()];
    case "screenshot":
      return opt(v.title);
    case "icons":
      return [];
  }
}

/** Every piece of text on the slides plus the caption, without the accent asterisks. */
function carouselTexts(c: Carousel): string[] {
  const slideTexts = c.slides.flatMap((s) => [
    ...(s.chip ? [s.chip] : []),
    plainHeading(s.heading),
    ...(s.body ? [s.body] : []),
    ...(s.items ?? []),
    ...(s.stat ? [s.stat.value, s.stat.label] : []),
    ...(s.teaser ? [s.teaser] : []),
    ...(s.giftTitle ? [s.giftTitle] : []),
    ...(s.commentPrompt ? [s.commentPrompt] : []),
    ...(s.compare ? [s.compare.before, s.compare.after, ...(s.compare.beforeLabel ? [s.compare.beforeLabel] : []), ...(s.compare.afterLabel ? [s.compare.afterLabel] : [])] : []),
    ...(s.fix ? [s.fix] : []),
    ...(s.visual ? visualTexts(s.visual) : []),
  ]);
  return [...slideTexts, c.caption];
}

/**
 * Reuses the script rules that make sense for a carousel by running them over the joined slide text.
 * Spoken-duration and hook rules are switched off.
 */
function scriptRules(c: Carousel, ctx: ValidationContext): ValidationError[] {
  const asScript = {
    title: c.title,
    hook: "",
    sections: { problema: "", solucion: "", prueba: "" },
    cta: "",
    onScreenText: carouselTexts(c),
    pillar: c.pillar,
    ctaType: c.ctaType,
  } as unknown as Script;
  const open: ValidationContext = {
    ...ctx,
    minDurationS: 0,
    maxDurationS: Number.POSITIVE_INFINITY,
    maxHookWords: Number.POSITIVE_INFINITY,
  };
  return validateScript(asScript, open).errors.filter((e) => REUSED.has(e.code));
}

function longWords(text: string): Set<string> {
  return new Set(normalizeWords(text).filter((w) => w.length >= 4));
}

/** True when the text shares enough words with at least one proof.md line. */
function citesProof(text: string, proof: readonly string[]): boolean {
  const mine = longWords(text);
  return proof.some((line) => {
    let shared = 0;
    for (const w of longWords(line)) if (mine.has(w)) shared++;
    return shared >= MIN_SHARED_PROOF_WORDS;
  });
}

function structureErrors(c: Carousel, ctx: CarouselValidationContext): string[] {
  const giftRequired = ctx.gifts === undefined || giftFor(ctx.gifts, c.keyword) !== undefined;
  const problems = structureProblems(c.slides, { giftRequired, structure: c.structure ?? DEFAULT_STRUCTURE });
  const captures = ctx.captures ?? [];
  c.slides.forEach((s, i) => {
    if (s.visual?.type === "screenshot" && matchCaptureName(s.visual.file, captures) === undefined) {
      problems.push(
        captures.length === 0
          ? `Slide ${i + 1} has a screenshot visual but there are no captures available; use a chat, cards, a flow or a sheet instead.`
          : `Slide ${i + 1} screenshot file "${s.visual.file}" is not an available capture. Use exactly one of: ${captures.join(", ")}.`,
      );
    }
    if (s.visual?.type === "icons" && c.style !== "premium" && c.style !== "foto") {
      problems.push(`Slide ${i + 1} has an icons visual, which only the premium style draws; use a chat, cards, a flow or a sheet instead.`);
    }
    if (c.style === "foto" && (s.items?.length ?? 0) > MAX_FOTO_POINTS && s.kind !== "infographic") {
      problems.push(`Slide ${i + 1} has ${s.items!.length} items, but the foto style shows at most ${MAX_FOTO_POINTS} points over the photo. Keep the ${MAX_FOTO_POINTS} that matter most.`);
    }
    if (s.kind === "proof" && !s.stat && !citesProof(s.body ?? "", ctx.proof)) {
      problems.push(
        `Slide ${i + 1} is a proof without a stat, so its body must reference a fact from proof.md (use its words), or add a stat.`,
      );
    }
  });
  // An infografia has no cta slide: the caption carries the comment keyword.
  if ((c.structure ?? DEFAULT_STRUCTURE) === "infografia" && !hasWholeWord(c.caption, c.keyword)) {
    problems.push(`An infografia has no cta slide, so its caption must invite the reader to comment the keyword "${c.keyword}" (for example "Comenta ${c.keyword} y te escribo").`);
  }
  const wanted = c.keyword.trim().toLowerCase();
  if (!ctx.offerKeywords.some((k) => k.trim().toLowerCase() === wanted)) {
    problems.push(`The keyword "${c.keyword}" is not an offer keyword. Use exactly one of: ${ctx.offerKeywords.join(", ")}.`);
  }
  return problems;
}

export function validateCarousel(c: Carousel, ctx: CarouselValidationContext): CarouselValidationResult {
  const errors: CarouselValidationError[] = scriptRules(c, ctx).map((e) => ({
    code: e.code as CarouselValidationCode,
    message: e.message.replaceAll("script", "carousel"),
  }));

  const problems = structureErrors(c, ctx);
  if (problems.length > 0) errors.push({ code: "bad_structure", message: problems.join(" ") });

  const dense: string[] = [];
  const check = (label: string, value: string | undefined, max: number) => {
    if (value !== undefined && value.length > max) dense.push(`${label} has ${value.length} chars (max ${max})`);
  };
  c.slides.forEach((s, i) => {
    const at = `slide ${i + 1}`;
    check(`${at} chip`, s.chip, MAX_CHIP_CHARS);
    check(`${at} heading`, plainHeading(s.heading), MAX_HEADING_CHARS);
    check(`${at} body`, s.body, c.style === "foto" ? MAX_FOTO_BODY_CHARS : MAX_BODY_CHARS);
    s.items?.forEach((item, j) => check(`${at} item ${j + 1}`, item, s.kind === "infographic" ? MAX_INFO_ROW_CHARS : MAX_ITEM_CHARS));
    check(`${at} commentPrompt`, s.commentPrompt, MAX_COMMENT_PROMPT_CHARS);
    check(`${at} stat value`, s.stat?.value, MAX_STAT_VALUE_CHARS);
    check(`${at} stat label`, s.stat?.label, MAX_STAT_LABEL_CHARS);
    check(`${at} teaser`, s.teaser, MAX_TEASER_CHARS);
    // The exact real gift title is authoritative, even when it is longer than the limit.
    const realGift = giftFor(ctx.gifts, c.keyword);
    const isRealTitle = s.giftTitle !== undefined && realGift !== undefined && fold(s.giftTitle) === fold(realGift.title);
    if (!isRealTitle) check(`${at} giftTitle`, s.giftTitle, MAX_GIFT_TITLE_CHARS);
    const v = s.visual;
    if (v?.type === "chat") {
      check(`${at} chat title`, v.title, MAX_CHAT_TITLE_CHARS);
      v.messages.forEach((m, j) => check(`${at} chat message ${j + 1}`, m.text, MAX_MESSAGE_CHARS));
    } else if (v?.type === "cards") {
      check(`${at} cards title`, v.title, MAX_CARDS_TITLE_CHARS);
      check(`${at} cards subtitle`, v.subtitle, MAX_CARDS_SUBTITLE_CHARS);
      v.cards.forEach((card, j) => {
        check(`${at} card ${j + 1} label`, card.label, MAX_CARD_LABEL_CHARS);
        check(`${at} card ${j + 1} detail`, card.detail, MAX_CARD_DETAIL_CHARS);
      });
    } else if (v?.type === "flow") {
      check(`${at} flow title`, v.title, MAX_CHAT_TITLE_CHARS);
      v.nodes.forEach((node, j) => {
        check(`${at} flow node ${j + 1} label`, node.label, MAX_FLOW_LABEL_CHARS);
        check(`${at} flow node ${j + 1} detail`, node.detail, MAX_FLOW_DETAIL_CHARS);
      });
    } else if (v?.type === "sheet") {
      check(`${at} sheet title`, v.title, MAX_SHEET_TITLE_CHARS);
      [...v.columns, ...v.rows.flat()].forEach((cell, j) => check(`${at} sheet cell ${j + 1}`, cell, MAX_SHEET_CELL_CHARS));
    } else if (v?.type === "screenshot") {
      check(`${at} screenshot title`, v.title, MAX_SCREENSHOT_TITLE_CHARS);
    }
    check(`${at} compare before`, s.compare?.before, MAX_COMPARE_CHARS);
    check(`${at} compare after`, s.compare?.after, MAX_COMPARE_CHARS);
    check(`${at} compare beforeLabel`, s.compare?.beforeLabel, MAX_COMPARE_LABEL_CHARS);
    check(`${at} compare afterLabel`, s.compare?.afterLabel, MAX_COMPARE_LABEL_CHARS);
    check(`${at} fix`, s.fix, MAX_FIX_CHARS);
  });
  check("captureRequest", c.captureRequest, MAX_CAPTURE_REQUEST_CHARS);
  if (dense.length > 0) errors.push({ code: "too_dense", message: `Too much text: ${dense.join("; ")}. Cut words.` });

  errors.push(...giftErrors(c, ctx), ...repeatedCtaErrors(c), ...unverifiedClaimErrors(c), ...vagueToolErrors(c, ctx), ...repeatedTopicErrors(c, ctx));

  return { ok: errors.length === 0, errors };
}
