import { z } from "zod";
import type { FetchRecentPostsInput, PostKind, ScrapedPost, ScrapeProvider } from "./types.ts";
import { retryingFetch, type FetchRetryOptions } from "../util/fetch-retry.ts";

// Verified against Apify documentation on 2026-11-17 (docs only, no live call was made):
// - Actor apify/instagram-scraper, URL-safe "apify~instagram-scraper": https://apify.com/apify/instagram-scraper
// - POST /v2/actors/:actorId/run-sync-get-dataset-items, 201 on success, 408 if the run exceeds 300 s:
//   https://docs.apify.com/api/v2/act-run-sync-get-dataset-items-post
// - Authorization: Bearer <token> is the recommended method: https://docs.apify.com/api/v2
// - Input (directUrls, resultsType, resultsLimit, addParentData) and output samples (type Image/Video/Sidecar,
//   productType clips/carousel_container, ISO timestamp, likesCount -1 when hidden):
//   https://apify.com/apify/instagram-scraper/input-schema and https://apify.com/apify/instagram-scraper/api
// NOT verified: a profile URL in directUrls with resultsType "posts" returning the latest posts is the documented
// usage pattern but was not confirmed against a live run; no size limit for the sync response was found.
export const DEFAULT_ACTOR_ID = "apify~instagram-scraper";
const APIFY_BASE = "https://api.apify.com/v2";
/**
 * ~20 posts per account at the Free-plan price of $2.70 per 1,000 results (pay-per-event, 2026-11-17);
 * paid plans are cheaper ($1.50-$2.30). Source: https://apify.com/apify/instagram-scraper
 */
const COST_PER_ACCOUNT_USD = 0.054;

// Each field is optional and falls back to undefined instead of failing the whole item.
const num = z.number().finite().nonnegative().nullish().catch(undefined);
const str = z.string().nullish().catch(undefined);
const idLike = z.union([z.string().min(1), z.number()]).nullish().catch(undefined);

const RawItem = z.object({
  id: idLike,
  shortCode: str,
  url: str,
  caption: str,
  timestamp: z.union([z.string(), z.number()]).nullish().catch(undefined),
  type: str,
  productType: str,
  videoViewCount: num,
  videoPlayCount: num,
  likesCount: num,
  commentsCount: num,
  videoDuration: num,
  isPinned: z.boolean().nullish().catch(undefined),
  videoUrl: str,
});
type RawItem = z.infer<typeof RawItem>;

function kindOf(item: RawItem): PostKind {
  const type = item.type?.toLowerCase();
  if (type === "sidecar" || item.productType?.toLowerCase() === "carousel_container") return "carousel";
  if (type === "image") return "image";
  if (item.productType?.toLowerCase() === "clips") return "reel";
  return "video";
}

function parseDate(v: string | number): Date | null {
  const d = new Date(typeof v === "number" ? (v < 1e12 ? v * 1000 : v) : v);
  return Number.isNaN(d.getTime()) ? null : d;
}

function mapItem(raw: unknown): ScrapedPost | null {
  const parsed = RawItem.safeParse(raw);
  if (!parsed.success) return null;
  const item = parsed.data;
  const externalId = item.id != null ? String(item.id) : item.shortCode;
  if (!externalId || item.timestamp == null) return null;
  const publishedAt = parseDate(item.timestamp);
  if (!publishedAt) return null;

  const post: ScrapedPost = {
    externalId,
    url: item.url ?? (item.shortCode ? `https://www.instagram.com/p/${item.shortCode}/` : ""),
    caption: item.caption ?? "",
    publishedAt,
    kind: kindOf(item),
  };
  const views = item.videoViewCount ?? item.videoPlayCount;
  if (views != null) post.views = views;
  if (item.likesCount != null) post.likes = item.likesCount;
  if (item.commentsCount != null) post.comments = item.commentsCount;
  if (item.videoDuration != null && item.videoDuration > 0) post.durationS = item.videoDuration;
  if (item.videoUrl) post.videoUrl = item.videoUrl;
  if (item.isPinned != null) post.isPinned = item.isPinned;
  return post;
}

export interface MappedItems {
  posts: ScrapedPost[];
  skipped: number;
}

/** Maps raw Apify items to posts (newest first). Invalid items are skipped and counted. */
export function mapApifyItems(items: readonly unknown[]): MappedItems {
  const posts: ScrapedPost[] = [];
  let skipped = 0;
  for (const raw of items) {
    const post = mapItem(raw);
    if (post) posts.push(post);
    else skipped += 1;
  }
  posts.sort((a, b) => b.publishedAt.getTime() - a.publishedAt.getTime());
  return { posts, skipped };
}

export interface ApifyProviderOptions {
  token: string;
  fetchImpl?: typeof fetch;
  actorId?: string;
  /** Timeout and retry of the run-sync call (network errors, 5xx, 429); injectable so tests never wait. */
  retry?: FetchRetryOptions;
}

/** The run-sync call legitimately takes minutes: Apify answers 408 after 300 s, so the client waits a little longer. */
export const APIFY_RUN_TIMEOUT_MS = 330_000;

export interface ApifyProvider extends ScrapeProvider {
  /** Items skipped as invalid in the last call. */
  readonly lastSkipped: number;
}

export function createApifyProvider(options: ApifyProviderOptions): ApifyProvider {
  const { token, actorId = DEFAULT_ACTOR_ID } = options;
  // A scrape is a read: retrying it is safe. The 408 sync-limit answer is not retried (it is not a 5xx).
  const fetchImpl = retryingFetch(options.fetchImpl ?? fetch, { timeoutMs: APIFY_RUN_TIMEOUT_MS, ...options.retry });
  let lastSkipped = 0;

  return {
    name: "apify",
    costPerAccountUsd: COST_PER_ACCOUNT_USD,
    get lastSkipped() {
      return lastSkipped;
    },
    async fetchRecentPosts({ platform, handle, limit }: FetchRecentPostsInput) {
      if (platform !== "instagram") {
        throw new Error(`Apify provider only supports instagram, got "${platform}"`);
      }
      const url = `${APIFY_BASE}/actors/${encodeURIComponent(actorId)}/run-sync-get-dataset-items?format=json&clean=true`;
      const res = await fetchImpl(url, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          directUrls: [`https://www.instagram.com/${handle}/`],
          resultsType: "posts",
          resultsLimit: limit,
          addParentData: false,
        }),
      });
      if (res.status === 408) {
        throw new Error(`Apify run for "${handle}" exceeded the 300 s sync limit (HTTP 408)`);
      }
      if (!res.ok) {
        // The response body is deliberately not included: it could echo credentials.
        throw new Error(`Apify request for "${handle}" failed with HTTP ${res.status}`);
      }
      const body: unknown = await res.json();
      if (!Array.isArray(body)) {
        throw new Error(`Apify response for "${handle}" was not an array of items`);
      }
      const { posts, skipped } = mapApifyItems(body);
      lastSkipped = skipped;
      return posts.slice(0, limit);
    },
  };
}
