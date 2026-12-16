import { retryingFetch, type FetchRetryOptions } from "../util/fetch-retry.ts";
import { parseAnthropicNews, parseGithubSearch, parseHackerNews, parseRss } from "./parse.ts";
import { NEWS_SOURCES, type NewsItemInput, type NewsSource } from "./types.ts";

export const NEWS_URLS = {
  anthropic: "https://www.anthropic.com/news",
  openai: "https://openai.com/news/rss.xml",
  google: "https://blog.google/technology/ai/rss/",
  hackernews: "https://hn.algolia.com/api/v1/search?tags=front_page",
} as const;

/** Generic client name: no personal data in the requests. */
const USER_AGENT = "Mozilla/5.0 (compatible; motor-contenido/1.0; news reader)";
const NEWS_TIMEOUT_MS = 15_000;
const GITHUB_WINDOW_DAYS = 7;
const DAY_MS = 86_400_000;

/** Repos created in the last 7 days about AI agents, Claude, skills or MCP, most stars first. */
export function githubSearchUrl(now: Date): string {
  const since = new Date(now.getTime() - GITHUB_WINDOW_DAYS * DAY_MS).toISOString().slice(0, 10);
  const q = `claude OR mcp OR "ai agent" OR "agent skills" created:>${since}`;
  const params = new URLSearchParams({ q, sort: "stars", order: "desc", per_page: "20" });
  return `https://api.github.com/search/repositories?${params.toString()}`;
}

export interface FetchNewsOptions {
  fetchImpl: typeof fetch;
  now: Date;
  /** From process.env.GITHUB_TOKEN when set; sent only to api.github.com and never logged. */
  githubToken?: string;
  retry?: FetchRetryOptions;
}

export interface FetchNewsResult {
  items: NewsItemInput[];
  bySource: Record<NewsSource, number>;
  errors: { source: NewsSource; reason: string }[];
}

interface SourceSpec {
  url: string;
  headers: Record<string, string>;
  parse: (body: string) => NewsItemInput[];
}

function specs(opts: FetchNewsOptions): Record<NewsSource, SourceSpec> {
  const base = { "user-agent": USER_AGENT };
  return {
    anthropic: { url: NEWS_URLS.anthropic, headers: { ...base, accept: "text/html" }, parse: parseAnthropicNews },
    openai: { url: NEWS_URLS.openai, headers: { ...base, accept: "application/rss+xml, text/xml" }, parse: (b) => parseRss(b, "openai") },
    google: { url: NEWS_URLS.google, headers: { ...base, accept: "application/rss+xml, text/xml" }, parse: (b) => parseRss(b, "google") },
    hackernews: { url: NEWS_URLS.hackernews, headers: { ...base, accept: "application/json" }, parse: (b) => parseHackerNews(JSON.parse(b)) },
    github: {
      url: githubSearchUrl(opts.now),
      headers: {
        ...base,
        accept: "application/vnd.github+json",
        "x-github-api-version": "2022-11-28",
        ...(opts.githubToken && { authorization: `Bearer ${opts.githubToken}` }),
      },
      parse: (b) => parseGithubSearch(JSON.parse(b)),
    },
  };
}

/** Error text that can never carry the token (it is only ever in a request header, but the answer may echo it). */
function safeReason(err: unknown, token: string | undefined): string {
  const text = (err instanceof Error ? err.message : String(err)).replace(/\s+/g, " ").slice(0, 200);
  return token ? text.replaceAll(token, "***") : text;
}

/**
 * Reads every source once, in parallel and read-only. Each source is isolated: a timeout, an HTTP error or an answer that
 * does not parse is reported for that source and the others go on. Never throws.
 */
export async function fetchNews(opts: FetchNewsOptions): Promise<FetchNewsResult> {
  const doFetch = retryingFetch(opts.fetchImpl, { timeoutMs: NEWS_TIMEOUT_MS, ...opts.retry });
  const all = specs(opts);
  const bySource = Object.fromEntries(NEWS_SOURCES.map((s) => [s, 0])) as Record<NewsSource, number>;
  const errors: FetchNewsResult["errors"] = [];
  const items: NewsItemInput[] = [];
  const results = await Promise.all(
    NEWS_SOURCES.map(async (source) => {
      const spec = all[source];
      try {
        const res = await doFetch(spec.url, { headers: spec.headers });
        if (!res.ok) {
          await res.body?.cancel().catch(() => undefined);
          throw new Error(`HTTP ${res.status}`);
        }
        const parsed = spec.parse(await res.text());
        if (parsed.length === 0) throw new Error("la respuesta no trajo ninguna noticia que se pueda leer");
        return { source, parsed };
      } catch (err) {
        errors.push({ source, reason: safeReason(err, opts.githubToken) });
        return { source, parsed: [] as NewsItemInput[] };
      }
    }),
  );
  for (const r of results) {
    bySource[r.source] = r.parsed.length;
    items.push(...r.parsed);
  }
  return { items, bySource, errors };
}
