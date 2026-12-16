/** Where a news item comes from. Every source is read-only and fetched once each morning. */
export const NEWS_SOURCES = ["anthropic", "openai", "google", "hackernews", "github"] as const;
export type NewsSource = (typeof NEWS_SOURCES)[number];

/** Display name of each source (panel, report and the script's "Fuente"). */
export const NEWS_SOURCE_LABELS: Record<NewsSource, string> = {
  anthropic: "Anthropic",
  openai: "OpenAI",
  google: "Google AI",
  hackernews: "Hacker News",
  github: "GitHub",
};

/** One parsed entry, before it is stored. Text is untrusted (it comes from the internet). */
export interface NewsItemInput {
  source: NewsSource;
  title: string;
  url: string;
  summary: string | null;
  /** Epoch ms, or null when the source gave no usable date. */
  publishedAt: number | null;
  /** GitHub stars. */
  stars?: number | null;
  /** Hacker News points. */
  score?: number | null;
}
