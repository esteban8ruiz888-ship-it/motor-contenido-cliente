// Publishing client for the Instagram Content Publishing API. Separate from the read-only metrics client
// (src/metrics/graph-guard.ts stays GET-only); this one has its OWN strict allowlist.
//
// Verified on 2026-11-19 against Meta's documentation (no real call was ever made; tests use fakes):
//  - A single image post is a container with image_url (JPEG) and caption and no media_type, then media_publish.
//  - A Story is the same flow with media_type=STORIES and image_url (JPEG) or video_url; the API takes no caption, stickers, links, polls or music.
//  - POST /<IG_ID>/media creates a container: REELS (media_type, video_url, caption, share_to_feed), carousel
//    child (image_url, is_carousel_item=true) and carousel parent (media_type=CAROUSEL, children=<ids>).
//  - POST /<IG_ID>/media_publish {creation_id} publishes; GET /<container-id>?fields=status_code,status reports
//    IN_PROGRESS | FINISHED | ERROR | EXPIRED | PUBLISHED (on ERROR `status` carries an error subcode).
//  - Facebook Login needs instagram_basic, instagram_content_publish and pages_read_engagement.
//  - Caption: 2200 chars, 30 hashtags, 20 mentions. Carousel: up to 20 items. Images must be JPEG.
//  https://developers.facebook.com/docs/instagram-platform/instagram-api-with-facebook-login/content-publishing
//  https://developers.facebook.com/docs/instagram-platform/instagram-graph-api/reference/ig-user/media
//  https://developers.facebook.com/docs/instagram-platform/instagram-graph-api/reference/ig-container
// Meta's own page gives no polling guidance; we back off from 3 s up to 30 s and give up after 10 minutes.
import { z } from "zod";

const HOSTS = { instagram: "https://graph.instagram.com", facebook: "https://graph.facebook.com" } as const;
const DEFAULT_API_VERSION = "v27.0";
const NUMERIC_ID = /^\d{1,30}$/;
const STATUS_FIELDS = "status_code,status";
const PERMALINK_FIELDS = "permalink";
export const MIN_CAROUSEL_ITEMS = 2;
export const MAX_CAROUSEL_ITEMS = 20;
const POLL_FIRST_MS = 3_000;
const POLL_MAX_MS = 30_000;
const POLL_TIMEOUT_MS = 600_000;
/** One budget for a whole carousel (every child plus the parent), so many slow images cannot add up to hours. */
const CAROUSEL_TOTAL_TIMEOUT_MS = 900_000;
/** After an unclear media_publish: how long to wait between status checks, and how many checks to make. */
const RECOVERY_WAITS_MS = [5_000, 10_000] as const;

/** `unknown_outcome`: media_publish was sent and Instagram may or may not have published; the owner must check before any retry. */
export type PublishErrorCode = "invalid" | "busy" | "meta_error" | "processing_error" | "timeout" | "unknown_outcome";

export class PublishError extends Error {
  readonly code: PublishErrorCode;
  /** True when the request may have been processed anyway (network drop, 5xx, unreadable answer). */
  readonly ambiguous: boolean;
  constructor(code: PublishErrorCode, message: string, ambiguous = false) {
    super(message);
    this.name = "PublishError";
    this.code = code;
    this.ambiguous = ambiguous;
  }
}

export interface PublishRequestShape {
  method: string;
  /** Path after the version, without query string. */
  path: string;
  igUserId: string;
  /** `fields` query value of a GET. */
  fields?: string | undefined;
}

/** The only calls this client can ever make. Anything else (ads, other accounts, other edges, DELETE) is refused before the network. */
export function isAllowedPublishRequest({ method, path, igUserId, fields }: PublishRequestShape): boolean {
  if (!/^[0-9a-z_/]+$/i.test(path)) return false;
  const parts = path.split("/");
  if (method === "POST") {
    return parts.length === 2 && parts[0] === igUserId && NUMERIC_ID.test(igUserId) && (parts[1] === "media" || parts[1] === "media_publish");
  }
  if (method === "GET") {
    return parts.length === 1 && NUMERIC_ID.test(parts[0]!) && (fields === STATUS_FIELDS || fields === PERMALINK_FIELDS);
  }
  return false;
}

export interface PublishResult {
  /** Null when the post was confirmed through its container after an unclear answer; the id then arrives with the next metrics read. */
  mediaId: string | null;
  permalink: string | null;
}

export interface PublishHooks {
  /** Awaited once the container is FINISHED and right BEFORE media_publish; a failure here aborts before anything is posted. */
  onContainerReady?: (containerId: string) => Promise<void>;
  /** Called on every status poll, so the caller can show the attempt is alive. */
  onProgress?: () => Promise<void> | void;
}

export interface InstagramPublisher {
  publishReel(input: { videoUrl: string; caption: string; coverUrl?: string }, hooks?: PublishHooks): Promise<PublishResult>;
  publishCarousel(input: { imageUrls: readonly string[]; caption: string }, hooks?: PublishHooks): Promise<PublishResult>;
  /** A single-image feed post (an infografía): one container with image_url and caption, no media_type. */
  publishImage(input: { imageUrl: string; caption: string }, hooks?: PublishHooks): Promise<PublishResult>;
  /** A Story: same container flow with media_type=STORIES. Exactly one of the two URLs (a JPEG or a video). No caption: the API takes none. */
  publishStory(input: { imageUrl?: string; videoUrl?: string }, hooks?: PublishHooks): Promise<PublishResult>;
}

export interface PublisherOptions {
  token: string;
  igUserId: string;
  login?: keyof typeof HOSTS;
  apiVersion?: string;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  /** Monotonic clock in ms, injected so tests do not wait. */
  nowMs?: () => number;
}

const IdResponse = z.object({ id: z.union([z.string(), z.number()]).transform(String) });
const StatusResponse = z.object({ status_code: z.string().optional(), status: z.unknown().optional() });
const MetaError = z.object({ error: z.object({ message: z.string().optional(), code: z.number().optional(), error_user_msg: z.string().optional() }) });

export function createInstagramPublisher(opts: PublisherOptions): InstagramPublisher {
  const {
    token,
    igUserId,
    login = "instagram",
    apiVersion = DEFAULT_API_VERSION,
    fetchImpl = fetch,
    sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
    nowMs = () => Date.now(),
  } = opts;
  const base = `${HOSTS[login]}/${apiVersion}`;

  /** Removes the token and every URL query (presigned URLs carry their signature there) from text that may be shown. */
  const scrub = (text: string): string => {
    let out = token ? text.split(token).join("[token]").split(encodeURIComponent(token)).join("[token]") : text;
    out = out.replace(/(https?:\/\/[^\s"'<>?]+)\?[^\s"'<>]*/g, "$1");
    return out.slice(0, 500);
  };

  async function call(method: "GET" | "POST", path: string, params: Record<string, string>): Promise<unknown> {
    if (!isAllowedPublishRequest({ method, path, igUserId, fields: params.fields })) {
      throw new PublishError("invalid", `Llamada a Instagram no permitida: ${scrub(path)}`);
    }
    let res: Response;
    try {
      if (method === "POST") {
        // The token goes in the body, never in the URL.
        res = await fetchImpl(`${base}/${path}`, {
          method,
          headers: { "content-type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({ ...params, access_token: token }).toString(),
        });
      } else {
        // Reads authenticate with a header so the token never lands in a URL (logs, proxies, error text).
        res = await fetchImpl(`${base}/${path}?${new URLSearchParams(params).toString()}`, { method, headers: { authorization: `Bearer ${token}` } });
      }
    } catch (err) {
      throw new PublishError("meta_error", `No se pudo conectar con Instagram: ${scrub(err instanceof Error ? err.message : String(err))}`, true);
    }
    const body: unknown = await res.json().catch(() => null);
    if (!res.ok) {
      const meta = MetaError.safeParse(body);
      const detail = meta.success ? (meta.data.error.error_user_msg ?? meta.data.error.message ?? "sin detalle") : "sin detalle";
      const code = meta.success && meta.data.error.code !== undefined ? ` (código ${meta.data.error.code})` : "";
      // A 4xx with Meta's error body is a clear refusal; a 5xx or an unreadable answer may still have been processed.
      const ambiguous = res.status >= 500 || !meta.success;
      throw new PublishError("meta_error", `Instagram respondió HTTP ${res.status}${code}: ${scrub(detail)}`, ambiguous);
    }
    return body;
  }

  async function createContainer(params: Record<string, string>): Promise<string> {
    const parsed = IdResponse.safeParse(await call("POST", `${igUserId}/media`, params));
    if (!parsed.success) throw new PublishError("meta_error", "Instagram no devolvió el id del contenedor.");
    return parsed.data.id;
  }

  async function waitUntilFinished(containerId: string, what: string, hooks: PublishHooks | undefined, deadlineMs: number): Promise<void> {
    let delay = POLL_FIRST_MS;
    for (;;) {
      await hooks?.onProgress?.();
      const parsed = StatusResponse.safeParse(await call("GET", containerId, { fields: STATUS_FIELDS }));
      const code = parsed.success ? parsed.data.status_code : undefined;
      if (code === "FINISHED") return;
      if (code === "ERROR" || code === "EXPIRED") {
        const detail = parsed.success && typeof parsed.data.status === "string" ? ` ${scrub(parsed.data.status)}` : "";
        throw new PublishError("processing_error", `Instagram no pudo procesar ${what} (${code}).${detail}`.trim());
      }
      if (code === "PUBLISHED") return;
      if (nowMs() >= deadlineMs) {
        throw new PublishError("timeout", `Instagram sigue procesando ${what} y se canceló la espera.`);
      }
      await sleep(delay);
      delay = Math.min(Math.round(delay * 1.5), POLL_MAX_MS);
    }
  }

  /** Reads the container's state; null when the check itself fails. */
  async function containerState(containerId: string): Promise<string | null> {
    try {
      const parsed = StatusResponse.safeParse(await call("GET", containerId, { fields: STATUS_FIELDS }));
      return parsed.success ? (parsed.data.status_code ?? null) : null;
    } catch {
      return null;
    }
  }

  /**
   * media_publish failed or its answer was lost. Posting twice is worse than asking: look at the container.
   * PUBLISHED means it went through; ERROR/EXPIRED or a clear refusal mean it did not; anything else is an unknown outcome.
   */
  async function recoverFromPublishError(containerId: string, original: PublishError): Promise<PublishResult> {
    const checks = original.ambiguous ? RECOVERY_WAITS_MS.length + 1 : 1;
    for (let i = 0; i < checks; i++) {
      const state = await containerState(containerId);
      if (state === "PUBLISHED") return { mediaId: null, permalink: null };
      if (!original.ambiguous || state === "ERROR" || state === "EXPIRED") throw original;
      const wait = RECOVERY_WAITS_MS[i];
      if (wait !== undefined) await sleep(wait);
    }
    throw new PublishError("unknown_outcome", "No se pudo confirmar si Instagram publicó. Revisa tu Instagram antes de reintentar.");
  }

  async function publishContainer(creationId: string, hooks: PublishHooks | undefined): Promise<PublishResult> {
    // Saved first: if the answer to media_publish is lost, this id is the only way to find out what happened.
    await hooks?.onContainerReady?.(creationId);
    let mediaId: string;
    try {
      const parsed = IdResponse.safeParse(await call("POST", `${igUserId}/media_publish`, { creation_id: creationId }));
      if (!parsed.success) throw new PublishError("meta_error", "Instagram no devolvió el id de la publicación.", true);
      mediaId = parsed.data.id;
    } catch (err) {
      if (!(err instanceof PublishError)) throw err;
      return recoverFromPublishError(creationId, err);
    }
    let permalink: string | null = null;
    try {
      const link = z.object({ permalink: z.string().url() }).safeParse(await call("GET", mediaId, { fields: PERMALINK_FIELDS }));
      if (link.success) permalink = link.data.permalink;
    } catch {
      permalink = null; // The post is live; the link is a nicety.
    }
    return { mediaId, permalink };
  }

  return {
    async publishReel({ videoUrl, caption, coverUrl }, hooks) {
      const id = await createContainer({ media_type: "REELS", video_url: videoUrl, caption, share_to_feed: "true", ...(coverUrl !== undefined && { cover_url: coverUrl }) });
      await waitUntilFinished(id, "el video", hooks, nowMs() + POLL_TIMEOUT_MS);
      return publishContainer(id, hooks);
    },

    async publishCarousel({ imageUrls, caption }, hooks) {
      if (imageUrls.length < MIN_CAROUSEL_ITEMS || imageUrls.length > MAX_CAROUSEL_ITEMS) {
        throw new PublishError("invalid", `Un carrusel lleva entre ${MIN_CAROUSEL_ITEMS} y ${MAX_CAROUSEL_ITEMS} imágenes; este tiene ${imageUrls.length}.`);
      }
      const deadline = nowMs() + CAROUSEL_TOTAL_TIMEOUT_MS;
      const children: string[] = [];
      for (const url of imageUrls) children.push(await createContainer({ image_url: url, is_carousel_item: "true" }));
      for (const [i, id] of children.entries()) await waitUntilFinished(id, `la imagen ${i + 1}`, hooks, deadline);
      const parent = await createContainer({ media_type: "CAROUSEL", children: children.join(","), caption });
      await waitUntilFinished(parent, "el carrusel", hooks, deadline);
      return publishContainer(parent, hooks);
    },

    async publishImage({ imageUrl, caption }, hooks) {
      if (imageUrl.trim() === "") throw new PublishError("invalid", "Una publicación de imagen lleva una imagen.");
      const id = await createContainer({ image_url: imageUrl, caption });
      await waitUntilFinished(id, "la imagen", hooks, nowMs() + POLL_TIMEOUT_MS);
      return publishContainer(id, hooks);
    },

    async publishStory({ imageUrl, videoUrl }, hooks) {
      if ((imageUrl === undefined) === (videoUrl === undefined)) {
        throw new PublishError("invalid", "Una historia lleva exactamente una imagen o un video.");
      }
      const id = await createContainer({ media_type: "STORIES", ...(imageUrl !== undefined ? { image_url: imageUrl } : { video_url: videoUrl! }) });
      await waitUntilFinished(id, imageUrl !== undefined ? "la imagen de la historia" : "el video de la historia", hooks, nowMs() + POLL_TIMEOUT_MS);
      return publishContainer(id, hooks);
    },
  };
}
