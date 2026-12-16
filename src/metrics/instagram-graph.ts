// Verified on 2026-11-17 against Meta's official documentation (no real API call was ever made;
// tests use hand-written fixtures only).
//
// 1. API and host. Two APIs serve a professional account managed by its owner:
//    - "Instagram API with Instagram Login": host graph.instagram.com, NO Facebook Page needed,
//      permissions instagram_business_basic / _manage_insights / _manage_comments. This is the default.
//    - "Instagram API with Facebook Login": host graph.facebook.com, needs a linked Page, permissions
//      instagram_basic / instagram_manage_insights / instagram_manage_comments (+ pages_read_engagement).
//      Selectable with the `login: "facebook"` option.
//    https://developers.facebook.com/docs/instagram-platform/instagram-api-with-instagram-login
//    https://developers.facebook.com/docs/instagram-platform/instagram-api-with-instagram-login/get-started
//    (the docs show the version in the path, e.g. https://graph.instagram.com/v27.0/<IG_ID>/media)
// 2. Media list: GET /<IG_ID>/media, other media fields "are returned as normal" via `fields`
//    (id, caption, media_type, media_product_type, permalink, timestamp, like_count, comments_count are all
//    documented media fields). Pagination is the standard Graph cursor scheme (paging.cursors.after, and
//    paging.next absent on the last page); we follow the cursor on our own host and never the `next` URL.
//    https://developers.facebook.com/docs/instagram-platform/reference/instagram-media
//    https://developers.facebook.com/docs/instagram-platform/instagram-graph-api/reference/ig-user/media
//    https://developers.facebook.com/docs/graph-api/results
// 3. Insights: GET /<MEDIA_ID>/insights?metric=... Response data[].values[].value (period lifetime).
//    views, reach, saved and shares are supported for both FEED (carousels, images) and REELS media, as are
//    likes, comments, reposts and total_interactions. Insights are not available for the children of an
//    album. `impressions` is deprecated for media created after 2024-07-02; the v22.0 changelog (released
//    2025-01-21) lists impressions and plays as deprecated for all versions from 2025-04-21, with `views`
//    as the new metric.
//    https://developers.facebook.com/docs/instagram-platform/reference/instagram-media/insights
//    https://developers.facebook.com/docs/graph-api/changelog/version22.0/
// 4. Token: every official page documents only the `access_token` query parameter. An
//    `Authorization: Bearer` header is never documented, so the token travels as `access_token` and is
//    redacted from every error message. URLs are never logged and error messages carry only the HTTP status.
// 5. Comments: GET /<MEDIA_ID>/comments, sample fields id, text, timestamp; `username` is a documented field
//    of the IG Comment node and, since 2024-08-27, needs instagram_business_manage_comments (Instagram Login)
//    or instagram_manage_comments (Facebook Login). A request returns at most 50 comments, newest first,
//    top-level only; comments cannot be filtered by timestamp. Meta recommends webhooks over polling.
//    https://developers.facebook.com/docs/instagram-platform/instagram-graph-api/reference/ig-media/comments
//    https://developers.facebook.com/docs/instagram-platform/instagram-graph-api/reference/ig-comment
//
// STILL UNVERIFIED (no official page states it): the maximum `limit` of /media, pagination parameters of
// /comments (the cursor scheme is assumed from the general Graph docs), the exact default API version to
// pin (the docs show v27.0 as the latest on 2026-11-17), and the real shape of a live response.
import { z } from "zod";
import type { PostKind } from "../providers/types.ts";
import { MediaUnavailableError, type MetricsProvider, type OwnComment, type OwnPostMetrics } from "./types.ts";

const GraphError = z.object({ error: z.object({ code: z.number(), error_subcode: z.number().optional() }) });

/**
 * Graph answers an archived or deleted media with code 100, subcode 33 ("Object with ID ... does not exist,
 * cannot be loaded due to missing permissions, or does not support this operation"). Seen live on 2026-11-20
 * for posts the owner archived; posts still on the profile answered 200 with the same token.
 */
async function isObjectGone(res: Response): Promise<boolean> {
  const parsed = GraphError.safeParse(await res.json().catch(() => null));
  return parsed.success && parsed.data.error.code === 100 && parsed.data.error.error_subcode === 33;
}
import { isAllowedGraphPath } from "./graph-guard.ts";
import { retryingFetch, type FetchRetryOptions } from "../util/fetch-retry.ts";

const HOSTS = { instagram: "https://graph.instagram.com", facebook: "https://graph.facebook.com" } as const;
const DEFAULT_API_VERSION = "v27.0";
const MEDIA_FIELDS = "id,caption,media_type,media_product_type,permalink,timestamp,like_count,comments_count";
const INSIGHT_METRICS = "views,reach,saved,shares";
const COMMENT_FIELDS = "id,text,timestamp,username";
const MAX_MEDIA_PAGE = 100;
const MAX_COMMENT_PAGE = 50; // documented maximum per request
const MAX_PAGES = 20;

// Every field degrades to undefined instead of failing the whole item.
const num = z.number().finite().nonnegative().nullish().catch(undefined);
const str = z.string().nullish().catch(undefined);

const RawMedia = z.object({
  id: str,
  caption: str,
  media_type: str,
  media_product_type: str,
  permalink: str,
  timestamp: str,
  like_count: num,
  comments_count: num,
});
type RawMedia = z.infer<typeof RawMedia>;

const Paging = z
  .object({
    cursors: z.object({ after: z.string().nullish().catch(undefined) }).catch({}),
    next: z.string().nullish().catch(undefined),
  })
  .nullish()
  .catch(undefined);
const MediaList = z.object({ data: z.array(z.unknown()), paging: Paging });

const RawComment = z.object({
  id: str,
  text: str,
  timestamp: str,
  username: str,
  from: z.object({ username: str }).nullish().catch(undefined),
});

const OwnProfile = z.object({ followers_count: z.number().int().nonnegative() });

const InsightEntry = z.object({
  name: z.string(),
  values: z.array(z.object({ value: z.unknown() })).catch([]),
});
const InsightsResponse = z.object({ data: z.array(z.unknown()) });

type InsightMetrics = Pick<OwnPostMetrics, "views" | "reach" | "saves" | "shares">;

function kindOf(m: RawMedia): PostKind {
  if (m.media_product_type?.toUpperCase() === "REELS") return "reel";
  switch (m.media_type?.toUpperCase()) {
    case "CAROUSEL_ALBUM":
      return "carousel";
    case "IMAGE":
      return "image";
    default:
      return "video";
  }
}

/** Graph timestamps look like 2026-11-01T10:00:00+0000 (no colon in the offset). */
function parseTimestamp(v: string): Date | null {
  const d = new Date(v.replace(/([+-]\d{2})(\d{2})$/, "$1:$2"));
  return Number.isNaN(d.getTime()) ? null : d;
}

export function mapInsights(body: unknown): InsightMetrics {
  const out: InsightMetrics = {};
  const parsed = InsightsResponse.safeParse(body);
  if (!parsed.success) return out;
  for (const raw of parsed.data.data) {
    const entry = InsightEntry.safeParse(raw);
    if (!entry.success) continue;
    const value = entry.data.values[0]?.value;
    if (typeof value !== "number" || !Number.isFinite(value) || value < 0) continue;
    switch (entry.data.name) {
      case "views":
        out.views = value;
        break;
      case "reach":
        out.reach = value;
        break;
      case "saved":
        out.saves = value;
        break;
      case "shares":
        out.shares = value;
        break;
    }
  }
  return out;
}

export function mapMedia(raw: unknown): OwnPostMetrics | null {
  const parsed = RawMedia.safeParse(raw);
  if (!parsed.success) return null;
  const m = parsed.data;
  if (!m.id || !m.timestamp) return null;
  const publishedAt = parseTimestamp(m.timestamp);
  if (!publishedAt) return null;
  const post: OwnPostMetrics = {
    externalId: m.id,
    url: m.permalink ?? "",
    caption: m.caption ?? "",
    publishedAt,
    kind: kindOf(m),
  };
  if (m.like_count != null) post.likes = m.like_count;
  if (m.comments_count != null) post.comments = m.comments_count;
  return post;
}

/** Maps one comment; null when id, text, commenter or a valid timestamp is missing. */
export function mapComment(raw: unknown): OwnComment | null {
  const parsed = RawComment.safeParse(raw);
  if (!parsed.success) return null;
  const c = parsed.data;
  const username = c.username ?? c.from?.username;
  if (!c.id || !c.text || !username || !c.timestamp) return null;
  const timestamp = parseTimestamp(c.timestamp);
  return timestamp ? { id: c.id, text: c.text, username, timestamp } : null;
}

export interface InstagramGraphOptions {
  token: string;
  igUserId: string;
  fetchImpl?: typeof fetch;
  apiVersion?: string;
  /** "instagram" (default): Instagram Login, no Facebook Page. "facebook": Facebook Login. */
  login?: keyof typeof HOSTS;
  /** Timeout and retry of the read-only GETs; injectable so tests never wait. */
  retry?: FetchRetryOptions;
}

export function createInstagramGraphProvider(options: InstagramGraphOptions): MetricsProvider {
  const { token, igUserId, apiVersion = DEFAULT_API_VERSION, login = "instagram" } = options;
  // Every call of this provider is a GET (isAllowedGraphPath + method below): safe to retry.
  const fetchImpl = retryingFetch(options.fetchImpl ?? fetch, options.retry);
  const base = `${HOSTS[login]}/${apiVersion}`;

  // The token travels as the documented `access_token` query parameter and is scrubbed from any error text.
  const redact = (text: string): string => {
    if (!token) return text;
    return text.split(token).join("[token]").split(encodeURIComponent(token)).join("[token]");
  };

  async function get(path: string, params: Record<string, string>): Promise<Response> {
    if (!isAllowedGraphPath(path, igUserId)) {
      throw new Error(`Instagram Graph path not allowed: ${redact(path)}`);
    }
    const query = new URLSearchParams({ ...params, access_token: token });
    try {
      return await fetchImpl(`${base}/${path}?${query.toString()}`, { method: "GET" });
    } catch (err) {
      throw new Error(`Instagram Graph request failed: ${redact(err instanceof Error ? err.message : String(err))}`);
    }
  }

  /** Reads an edge page by page (cursor on our own host) until `enough` says stop or there is no next page. */
  async function readEdge(
    path: string,
    params: Record<string, string>,
    what: string,
    enough: (items: unknown[]) => boolean,
    /** Media id whose "does not exist" answer means archived/deleted rather than a failure. */
    goneId?: string,
  ): Promise<unknown[]> {
    const items: unknown[] = [];
    let after: string | undefined;
    for (let page = 0; page < MAX_PAGES; page++) {
      const res = await get(path, after ? { ...params, after } : params);
      if (!res.ok) {
        // Only the numeric codes are read; the message is never included because it could echo credentials.
        if (goneId !== undefined && (await isObjectGone(res))) throw new MediaUnavailableError(goneId);
        throw new Error(`Instagram Graph ${what} request failed with HTTP ${res.status}`);
      }
      const list = MediaList.safeParse(await res.json().catch(() => null));
      if (!list.success) throw new Error(`Instagram Graph ${what} response had no data array`);
      items.push(...list.data.data);
      const next = list.data.paging?.next ? list.data.paging.cursors?.after : undefined;
      if (enough(items) || !next) break;
      after = next;
    }
    return items;
  }

  async function insightsFor(mediaId: string): Promise<InsightMetrics> {
    try {
      const res = await get(`${encodeURIComponent(mediaId)}/insights`, { metric: INSIGHT_METRICS });
      if (!res.ok) return {};
      return mapInsights(await res.json());
    } catch {
      return {};
    }
  }

  return {
    name: "instagram-graph",
    /** One read-only GET of the own profile: <ig user id>?fields=followers_count,media_count. */
    async fetchFollowerCount() {
      const res = await get(encodeURIComponent(igUserId), { fields: "followers_count,media_count" });
      if (!res.ok) throw new Error(`Instagram Graph followers request failed with HTTP ${res.status}`);
      const parsed = OwnProfile.safeParse(await res.json().catch(() => null));
      if (!parsed.success) throw new Error("Instagram Graph followers response had no valid followers_count");
      return parsed.data.followers_count;
    },

    async fetchOwnPosts({ limit }) {
      const size = Math.max(1, Math.floor(limit));
      const raws = await readEdge(
        `${encodeURIComponent(igUserId)}/media`,
        { fields: MEDIA_FIELDS, limit: String(Math.min(size, MAX_MEDIA_PAGE)) },
        "media",
        (items) => items.length >= size,
      );
      const posts = raws
        .map(mapMedia)
        .filter((p): p is OwnPostMetrics => p !== null)
        .sort((a, b) => b.publishedAt.getTime() - a.publishedAt.getTime())
        .slice(0, size);
      for (const post of posts) Object.assign(post, await insightsFor(post.externalId));
      return posts;
    },

    async fetchComments({ externalId, limit }) {
      const size = Math.max(1, Math.floor(limit));
      const raws = await readEdge(
        `${encodeURIComponent(externalId)}/comments`,
        { fields: COMMENT_FIELDS, limit: String(Math.min(size, MAX_COMMENT_PAGE)) },
        "comments",
        (items) => items.length >= size,
        externalId,
      );
      return raws
        .map(mapComment)
        .filter((c): c is OwnComment => c !== null)
        .slice(0, size);
    },
  };
}
