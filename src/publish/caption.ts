import { z } from "zod";
import type { Offer } from "../brand/load.ts";
import { plainHeading, SlideSchema, type Slide } from "../carousel/schema.ts";
import { parseScriptMd } from "../export/parse.ts";

export const MAX_CAPTION_CHARS = 2200;
export const MAX_HASHTAGS = 30;
export const MAX_MENTIONS = 20;

const HASHTAG = /#[\p{L}\p{N}_]+/gu;
const MENTION = /@[\p{L}\p{N}_.]+/gu;

export const countHashtags = (text: string): number => text.match(HASHTAG)?.length ?? 0;
const countMentions = (text: string): number => text.match(MENTION)?.length ?? 0;

/** Problems (Spanish, one per line) that would make Instagram refuse the caption; empty when it is fine. */
export function validateCaption(caption: string): string[] {
  const problems: string[] = [];
  if (caption.trim() === "") problems.push("El texto de la publicación está vacío.");
  const chars = [...caption].length;
  if (chars > MAX_CAPTION_CHARS) problems.push(`El texto tiene ${chars} caracteres; Instagram acepta máximo ${MAX_CAPTION_CHARS}.`);
  const tags = countHashtags(caption);
  if (tags > MAX_HASHTAGS) problems.push(`El texto tiene ${tags} hashtags; Instagram acepta máximo ${MAX_HASHTAGS}.`);
  const mentions = countMentions(caption);
  if (mentions > MAX_MENTIONS) problems.push(`El texto tiene ${mentions} menciones; Instagram acepta máximo ${MAX_MENTIONS}.`);
  return problems;
}

/** Hashtags per pillar id; `default` applies to pillars without their own entry. */
export type HashtagConfig = Readonly<Record<string, readonly string[]>>;

export interface CaptionExtras {
  pillar?: string | null;
  /** Comment keyword of the offer for this pillar; adds "Comenta <KEYWORD> y te escribo." */
  keyword?: string | null;
  hashtags?: HashtagConfig | undefined;
}

/** Plain text: no `*` emphasis markers, whitespace collapsed (line breaks kept as single breaks). */
function clean(text: string): string {
  return text
    .replaceAll("*", "")
    .split("\n")
    .map((l) => l.replace(/\s+/g, " ").trim())
    .filter((l) => l !== "")
    .join("\n");
}

/** Joins two sentences, closing the first with a period when it has no end punctuation. */
function sentences(...parts: (string | undefined)[]): string {
  return parts
    .map((p) => clean(p ?? ""))
    .filter((p) => p !== "")
    .map((p, i, all) => (i < all.length - 1 && !/[.!?:…]$/.test(p) ? `${p}.` : p))
    .join(" ");
}

/** The comment keyword of the offer of a pillar: `offerByPillar`, else the offer with the same id; only comment_keyword offers count. */
export function commentKeywordFor(
  pillar: string | null | undefined,
  offers: readonly Pick<Offer, "id" | "keyword" | "cta">[],
  offerByPillar?: Readonly<Record<string, string>>,
): string | null {
  if (!pillar) return null;
  const id = offerByPillar?.[pillar] ?? pillar;
  const offer = offers.find((o) => o.id === id);
  return offer && offer.cta === "comment_keyword" ? offer.keyword : null;
}

function hashtagLine(hashtags: HashtagConfig | undefined, pillar: string | null | undefined): string {
  const list = (pillar ? hashtags?.[pillar] : undefined) ?? hashtags?.default ?? [];
  return [...new Set(list)].slice(0, MAX_HASHTAGS).join(" ");
}

/** Hook, value blocks, CTA (with keyword line) and hashtags; value blocks are dropped from the end until it fits. */
function assemble(hook: string, value: string[], cta: string, extras: CaptionExtras): string {
  const keyword = extras.keyword?.trim();
  const hasKeyword = keyword && !cta.toLowerCase().includes(keyword.toLowerCase());
  const ctaBlock = [cta, hasKeyword ? `Comenta ${keyword} y te escribo.` : ""].filter((l) => l !== "").join("\n");
  const tags = hashtagLine(extras.hashtags, extras.pillar);
  const build = (v: string[]) => [hook, ...v, ctaBlock, tags].filter((b) => b !== "").join("\n\n");
  const blocks = [...value];
  while (blocks.length > 0 && [...build(blocks)].length > MAX_CAPTION_CHARS) blocks.pop();
  return build(blocks);
}

function solutionBlock(s: Slide): string {
  if (s.visual?.type === "cards") {
    const lines = s.visual.cards.map((c) => `✅ ${clean(c.label)}${c.detail ? `: ${clean(c.detail)}` : ""}`);
    return [clean(plainHeading(s.heading)), ...lines].join("\n");
  }
  return sentences(plainHeading(s.heading), s.body);
}

/**
 * Default caption of a carousel, built from its slides: hook (cover), value (problem, solutions, proof), CTA,
 * the keyword line and the pillar's hashtags. Falls back to the title when the slides cannot be read.
 */
export function buildCarouselCaption(title: string, slidesJson: string, extras: CaptionExtras = {}): string {
  let raw: unknown;
  try {
    raw = JSON.parse(slidesJson);
  } catch {
    return title;
  }
  const list = z.array(SlideSchema).safeParse(Array.isArray(raw) ? raw : (raw as { slides?: unknown } | null)?.slides);
  if (!list.success) return title;
  const slides = list.data;
  const cover = slides.find((s) => s.kind === "cover");
  const cta = slides.find((s) => s.kind === "cta");
  if (!cover || !cta) return title;
  const value: string[] = [];
  const problem = slides.find((s) => s.kind === "problem");
  if (problem) value.push(sentences(plainHeading(problem.heading), problem.body));
  for (const s of slides.filter((x) => x.kind === "solution")) value.push(solutionBlock(s));
  const proof = slides.find((s) => s.kind === "proof");
  if (proof) value.push(proof.body ? sentences(proof.body) : proof.stat ? sentences(`${proof.stat.value} ${proof.stat.label}`) : sentences(plainHeading(proof.heading)));
  return assemble(sentences(plainHeading(cover.heading), cover.body), value.filter((v) => v !== ""), sentences(plainHeading(cta.heading), cta.body), extras);
}

/** Default caption of a reel: hook, the solucion (old scripts: steps + learning), the CTA, the keyword line and hashtags. Falls back to the title when the script has no readable structure. */
export function buildReelCaption(title: string, bodyMd: string, extras: CaptionExtras = {}): string {
  const parsed = parseScriptMd(bodyMd);
  if (!parsed) return title;
  const value = [parsed.sections.solucion].map(clean).filter((v) => v !== "");
  return assemble(clean(parsed.hook), value, clean(parsed.cta), extras);
}

export const MAX_TIKTOK_HASHTAGS = 4;

/**
 * Short TikTok caption from the reel's Instagram caption: the hook (first line that is not just hashtags),
 * the keyword ask ("Comenta X y te escribo.", skipped when the hook already says it) and at most four hashtags
 * (the first ones of the Instagram caption, without repeats). Pure; the value paragraphs are left out on purpose.
 */
export function buildTikTokCaption(caption: string, keyword?: string | null): string {
  const lines = caption.split("\n").map((l) => l.trim()).filter((l) => l !== "");
  const tags: string[] = [];
  const seen = new Set<string>();
  for (const tag of caption.match(HASHTAG) ?? []) {
    if (seen.has(tag.toLowerCase())) continue;
    seen.add(tag.toLowerCase());
    tags.push(tag);
  }
  const hook = lines.map((l) => l.replace(HASHTAG, "").replace(/\s+/g, " ").trim()).find((l) => l !== "") ?? "";
  const word = keyword?.trim();
  const ask = word && !hook.toLowerCase().includes(word.toLowerCase()) ? `Comenta ${word} y te escribo.` : "";
  return [hook, ask, tags.slice(0, MAX_TIKTOK_HASHTAGS).join(" ")].filter((b) => b !== "").join("\n\n");
}
