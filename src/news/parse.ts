/**
 * Parsers for the morning news sources. All of them are defensive: unexpected markup or JSON gives fewer (or no) items,
 * never an exception. Response shapes were checked live and saved trimmed under test/fixtures/news/.
 */
import type { NewsItemInput, NewsSource } from "./types.ts";

export const TITLE_MAX = 300;
export const SUMMARY_MAX = 600;

const NAMED_ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

export function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (all, code: string) => {
    if (code[0] === "#") {
      const n = code[1] === "x" || code[1] === "X" ? Number.parseInt(code.slice(2), 16) : Number(code.slice(1));
      return Number.isFinite(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : all;
    }
    return NAMED_ENTITIES[code.toLowerCase()] ?? all;
  });
}

const stripTags = (text: string): string => text.replace(/<[^>]*>/g, " ");
const squash = (text: string): string => text.replace(/\s+/g, " ").trim();
const clip = (text: string, max: number): string => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text);

/** Markup -> plain text: tags out, entities decoded (twice, for feeds that escape their html), spaces collapsed. */
function plainText(fragment: string, max: number): string {
  const once = decodeEntities(stripTags(fragment));
  return clip(squash(decodeEntities(stripTags(once))), max);
}

/** Absolute http(s) url, or null for anything else (javascript:, data:, mailto:...). */
function httpUrl(href: string, base?: string): string | null {
  try {
    const u = base ? new URL(decodeEntities(href.trim()), base) : new URL(decodeEntities(href.trim()));
    return u.protocol === "https:" || u.protocol === "http:" ? u.toString() : null;
  } catch {
    return null;
  }
}

const MONTHS: Record<string, number> = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };

/** "Nov 20, 2026" (or "November 20, 2026") as UTC midnight; null when it does not look like that. */
function monthDayYear(text: string): number | null {
  const m = /([A-Za-z]{3})[a-z]*\.?\s+(\d{1,2}),?\s+(\d{4})/.exec(text);
  const month = m ? MONTHS[m[1]!.toLowerCase()] : undefined;
  if (!m || month === undefined) return null;
  return Date.UTC(Number(m[3]), month, Number(m[2]));
}

const ANTHROPIC_BASE = "https://www.anthropic.com";
/** Category pages of the newsroom: links to them are filters, not posts. */
const ANTHROPIC_CATEGORY = /^https:\/\/www\.anthropic\.com\/news\/(announcements|product|policy|partnerships|safeguards|security|features|research|societal-impacts|economic-research|education)\/?$/;

/**
 * The Anthropic newsroom (https://www.anthropic.com/news) as html: each post is a list item whose heading is wrapped in the
 * post link, followed by a summary paragraph and a <time>. Class names are hashed and change, so only tags are used.
 */
export function parseAnthropicNews(html: string): NewsItemInput[] {
  const items: NewsItemInput[] = [];
  const seen = new Set<string>();
  for (const chunk of html.split(/<li\b/i).slice(1)) {
    const li = chunk.split(/<\/li>/i)[0] ?? "";
    const heading = /<h[2-4]\b[^>]*>([\s\S]*?)<\/h[2-4]>/i.exec(li);
    if (!heading) continue;
    // The post link is the last one opened before the heading.
    const hrefs = [...li.slice(0, heading.index).matchAll(/href="([^"]+)"/gi)].map((m) => m[1]!);
    const url = hrefs.length > 0 ? httpUrl(hrefs[hrefs.length - 1]!, ANTHROPIC_BASE) : null;
    const title = plainText(heading[1]!, TITLE_MAX);
    if (!url || !title || ANTHROPIC_CATEGORY.test(url) || seen.has(url)) continue;
    seen.add(url);
    const after = li.slice(heading.index + heading[0].length);
    const para = /<p\b[^>]*>([\s\S]*?)<\/p>/i.exec(after);
    const time = /<time\b[^>]*>([\s\S]*?)<\/time>/i.exec(li);
    const summary = para ? plainText(para[1]!, SUMMARY_MAX) : "";
    items.push({ source: "anthropic", title, url, summary: summary || null, publishedAt: time ? monthDayYear(plainText(time[1]!, 40)) : null });
  }
  return items;
}

/** Text of the first <tag> in an xml fragment, CDATA unwrapped. */
function firstTag(xml: string, tag: string): string | null {
  const m = new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)</${tag}>`, "i").exec(xml);
  if (!m) return null;
  return m[1]!.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1");
}

/** An RSS 2.0 feed (OpenAI news, Google's AI blog). Only the first title/link/description of each item counts. */
export function parseRss(xml: string, source: NewsSource): NewsItemInput[] {
  const items: NewsItemInput[] = [];
  for (const m of xml.matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/gi)) {
    const body = m[1]!;
    const title = plainText(firstTag(body, "title") ?? "", TITLE_MAX);
    const link = firstTag(body, "link");
    const url = link ? httpUrl(plainText(link, 2000)) : null;
    if (!title || !url) continue;
    const description = firstTag(body, "description");
    const summary = description ? plainText(description, SUMMARY_MAX) : "";
    const date = Date.parse(plainText(firstTag(body, "pubDate") ?? "", 80));
    items.push({ source, title, url, summary: summary || null, publishedAt: Number.isFinite(date) ? date : null });
  }
  return items;
}

/** Words that make a Hacker News story about AI. "AI" is matched in capitals only ("said", "air" never count). */
const AI_UPPER = /\b(AI|AGI|LLMs?|GPT[\w.-]*|MCP)\b/;
const AI_WORDS =
  /\b(openai|anthropic|claude|chatgpt|gemini|deepmind|copilot|codex|mistral|llama|ollama|agents?|agentic|language models?|machine learning|neural|inference|transformers?|vibe ?cod\w*|prompts?|chatbots?|deepseek|qwen|hugging ?face|cursor ide)\b/i;

export function isAiStory(title: string): boolean {
  return AI_UPPER.test(title) || AI_WORDS.test(title);
}

const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const str = (x: unknown): string | null => (typeof x === "string" && x.trim() !== "" ? x : null);
const int = (x: unknown): number | null => (typeof x === "number" && Number.isFinite(x) ? Math.round(x) : null);

/** Hacker News front page from Algolia (https://hn.algolia.com/api/v1/search?tags=front_page), AI stories only. */
export function parseHackerNews(json: unknown): NewsItemInput[] {
  if (!isRecord(json) || !Array.isArray(json.hits)) return [];
  const items: NewsItemInput[] = [];
  for (const hit of json.hits) {
    if (!isRecord(hit)) continue;
    const title = plainText(str(hit.title) ?? "", TITLE_MAX);
    if (!title || !isAiStory(title)) continue;
    const id = str(hit.objectID);
    const url = (str(hit.url) && httpUrl(str(hit.url)!)) || (id && /^\d+$/.test(id) ? `https://news.ycombinator.com/item?id=${id}` : null);
    if (!url) continue;
    const seconds = int(hit.created_at_i);
    const text = str(hit.story_text);
    items.push({
      source: "hackernews",
      title,
      url,
      summary: text ? plainText(text, SUMMARY_MAX) || null : null,
      publishedAt: seconds !== null ? seconds * 1000 : null,
      score: int(hit.points),
    });
  }
  return items;
}

/** GitHub repository search (most stars first). Forks, archived repos and links outside github.com are dropped. */
export function parseGithubSearch(json: unknown): NewsItemInput[] {
  if (!isRecord(json) || !Array.isArray(json.items)) return [];
  const items: NewsItemInput[] = [];
  for (const repo of json.items) {
    if (!isRecord(repo) || repo.fork === true || repo.archived === true) continue;
    const title = plainText(str(repo.full_name) ?? "", TITLE_MAX);
    const url = str(repo.html_url) ? httpUrl(str(repo.html_url)!) : null;
    if (!title || !url || !url.startsWith("https://github.com/")) continue;
    const description = str(repo.description);
    const created = Date.parse(str(repo.created_at) ?? "");
    items.push({
      source: "github",
      title,
      url,
      summary: description ? plainText(description, SUMMARY_MAX) || null : null,
      publishedAt: Number.isFinite(created) ? created : null,
      stars: int(repo.stargazers_count),
    });
  }
  return items;
}
