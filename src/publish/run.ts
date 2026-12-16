import { randomUUID } from "node:crypto";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { extname, join } from "node:path";
import type { Client } from "@libsql/client";
import { getScript, setScriptPublishedPost, setScriptStatus, upsertAccount, upsertPost } from "../db/repo.ts";
import { validateCaption } from "./caption.ts";
import { MAX_CAROUSEL_ITEMS, PublishError, type InstagramPublisher, type PublishHooks, type PublishResult } from "./instagram-publish.ts";
import type { ImageConverter } from "./jpeg.ts";
import { MAX_PRESIGN_TTL_SEC, type ObjectStorage } from "./r2.ts";
import { claimPublication, markFailed, markPublished, markUnknown, setContainerId, touchHeartbeat, type PublicationKind } from "./store.ts";

export interface PublishDeps {
  db: Client;
  storage: ObjectStorage;
  publisher: InstagramPublisher;
  convertToJpeg: ImageConverter;
  now: () => Date;
  /** Handle of the own account, used only when the database has no own Instagram account yet. */
  ownHandle?: string | null;
  /** Random object keys (without extension); injectable for tests. */
  newKey?: () => string;
  /** Waits between retries of the final database write; injectable so tests do not wait. */
  sleep?: (ms: number) => Promise<void>;
  /** Operator-facing log line (console.error by default). Receives object keys and media ids, never tokens or URLs. */
  log?: (message: string) => void;
  /** Folder for the temporary JPEG files; the system temp folder by default. */
  tmpDir?: string;
  /** How often the attempt's heartbeat is refreshed while it works (a long upload makes no other progress report). */
  heartbeatEveryMs?: number;
}

/** A carousel row with a single PNG (an infografía) goes out as a single image post. */
export const MIN_POST_IMAGES = 1;

export interface Claim {
  id: string;
  kind: PublicationKind;
  sourceId: string;
}

export interface Outcome {
  status: "published" | "failed" | "unknown";
  result?: PublishResult;
  error?: string;
}

/** Validates the caption and takes the lock. Throws PublishError("invalid") or PublishError("busy"). Nothing is uploaded here. */
export async function beginPublication(deps: PublishDeps, input: { kind: PublicationKind; sourceId: string; caption: string; itemCount?: number }): Promise<Claim> {
  // A story has no caption (the API takes none), so there is nothing to validate.
  const problems = input.kind === "story" ? [] : validateCaption(input.caption);
  if (problems.length > 0) throw new PublishError("invalid", problems.join(" "));
  // One image is published as a single image post (an infografía); 2 to 20 as a carousel.
  if (input.kind === "carousel" && input.itemCount !== undefined && (input.itemCount < MIN_POST_IMAGES || input.itemCount > MAX_CAROUSEL_ITEMS)) {
    throw new PublishError("invalid", `Una publicación lleva entre ${MIN_POST_IMAGES} y ${MAX_CAROUSEL_ITEMS} imágenes; esta tiene ${input.itemCount}.`);
  }
  const claim = await claimPublication(deps.db, { kind: input.kind, sourceId: input.sourceId, caption: input.caption, nowMs: deps.now().getTime() });
  if (!claim.ok) {
    const status = claim.existing?.status;
    const state = status === "published" ? "ya se publicó" : status === "unknown" ? "tiene un resultado sin confirmar: revisa tu Instagram" : "ya se está publicando";
    throw new PublishError("busy", `Esto ${state}; no se publica dos veces.`);
  }
  return { id: claim.id, kind: input.kind, sourceId: input.sourceId };
}

const errorText = (err: unknown): string => (err instanceof Error ? err.message : "Error desconocido al publicar.").slice(0, 500);
const BOOKKEEPING_RETRY_MS = [200, 1000] as const;

type Work = (uploaded: string[], hooks: PublishHooks) => Promise<PublishResult>;

async function finish(deps: PublishDeps, claim: Claim, work: Work, afterSuccess: (r: PublishResult) => Promise<void>): Promise<Outcome> {
  const log = deps.log ?? ((m: string) => console.error(m));
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const uploaded: string[] = [];
  const beat = (): Promise<void> => touchHeartbeat(deps.db, claim.id, deps.now().getTime()).catch(() => undefined);
  const hooks: PublishHooks = { onContainerReady: (containerId) => setContainerId(deps.db, claim.id, containerId), onProgress: beat };
  // Uploads report no progress of their own: a timer keeps the attempt visibly alive for as long as it works.
  const timer = setInterval(() => void beat(), deps.heartbeatEveryMs ?? 60_000);
  timer.unref();
  try {
    let result: PublishResult;
    try {
      result = await work(uploaded, hooks);
    } catch (err) {
      const error = errorText(err);
      if (err instanceof PublishError && err.code === "unknown_outcome") {
        await markUnknown(deps.db, claim.id, error).catch(() => log(`No se pudo guardar el resultado incierto de la publicación ${claim.id}.`));
        return { status: "unknown", error };
      }
      await markFailed(deps.db, claim.id, error).catch(() => log(`No se pudo guardar el fallo de la publicación ${claim.id}.`));
      return { status: "failed", error };
    }
    // From here on Instagram HAS the post: nothing below may ever turn this into a failure that invites a second post.
    let recorded = false;
    for (let attempt = 0; attempt <= BOOKKEEPING_RETRY_MS.length && !recorded; attempt++) {
      try {
        await markPublished(deps.db, claim.id, { mediaId: result.mediaId, permalink: result.permalink, nowMs: deps.now().getTime() });
        recorded = true;
      } catch {
        const wait = BOOKKEEPING_RETRY_MS[attempt];
        if (wait !== undefined) await sleep(wait);
      }
    }
    if (!recorded) {
      // The row stays 'publishing' with its container id: it keeps the lock and is later settled as 'unknown', never as retryable.
      log(`PUBLICADO en Instagram pero no se pudo guardar en la base. Publicación ${claim.id}, media id ${result.mediaId ?? "desconocido"}.`);
      return { status: "published", result };
    }
    await afterSuccess(result).catch(() => undefined);
    return { status: "published", result };
  } finally {
    clearInterval(timer);
    // Always, on success and on failure: the bucket must not keep the media. A failed delete is logged by key (a key alone grants nothing).
    for (const key of uploaded) await deps.storage.delete(key).catch(() => log(`No se pudo borrar el objeto ${key} del bucket R2; bórralo a mano (o deja que la regla de expiración lo limpie).`));
  }
}

async function ownAccountId(deps: PublishDeps): Promise<string | null> {
  const res = await deps.db.execute("SELECT id FROM accounts WHERE platform = 'instagram' AND is_own = 1 ORDER BY created_at LIMIT 1");
  if (res.rows[0]) return String(res.rows[0].id);
  const handle = deps.ownHandle?.replace(/^@/, "").trim();
  return handle ? upsertAccount(deps.db, { platform: "instagram", handle, isOwn: true, createdAt: deps.now().getTime() }) : null;
}

/** Records the new post and ties it to the script, so the metrics capture and attribution see it as the script's post. */
async function linkScript(deps: PublishDeps, scriptId: string, caption: string, r: PublishResult): Promise<void> {
  if (!(await getScript(deps.db, scriptId))) return;
  if (r.mediaId !== null) {
    const accountId = await ownAccountId(deps);
    if (accountId !== null) {
      const nowMs = deps.now().getTime();
      const postId = await upsertPost(deps.db, { accountId, platform: "instagram", externalId: r.mediaId, url: r.permalink, caption, publishedAt: nowMs, isPinned: false, firstSeenAt: nowMs });
      await setScriptPublishedPost(deps.db, scriptId, postId);
    }
  }
  // Without a media id the next metrics read links the post by its caption (the script is now eligible for that match).
  await setScriptStatus(deps.db, scriptId, "published");
}

const keyOf = (deps: PublishDeps): string => (deps.newKey ?? randomUUID)();

export async function executeReel(deps: PublishDeps, claim: Claim, input: { scriptId: string; videoPath: string; coverPath?: string; caption: string }): Promise<Outcome> {
  return finish(
    deps,
    claim,
    async (uploaded, hooks) => {
      const key = `${keyOf(deps)}.mp4`;
      uploaded.push(key);
      const { size } = await stat(input.videoPath);
      await deps.storage.put(key, { path: input.videoPath, size }, "video/mp4");
      const url = deps.storage.presignGet(key, MAX_PRESIGN_TTL_SEC);
      let coverUrl: string | undefined;
      if (input.coverPath !== undefined) {
        // Same helper and cleanup as the video and the carousel images: the key goes into `uploaded`, which `finish` deletes in its finally.
        const coverKey = `${keyOf(deps)}.jpg`;
        uploaded.push(coverKey);
        await deps.storage.put(coverKey, { path: input.coverPath, size: (await stat(input.coverPath)).size }, "image/jpeg");
        coverUrl = deps.storage.presignGet(coverKey, MAX_PRESIGN_TTL_SEC);
      }
      return deps.publisher.publishReel({ videoUrl: url, caption: input.caption, ...(coverUrl !== undefined && { coverUrl }) }, hooks);
    },
    (r) => linkScript(deps, input.scriptId, input.caption, r),
  );
}

export async function executeCarousel(deps: PublishDeps, claim: Claim, input: { carouselId: string; pngPaths: readonly string[]; caption: string }): Promise<Outcome> {
  return finish(
    deps,
    claim,
    async (uploaded, hooks) => {
      // Created inside the work so any failure here is recorded like every other one, and always cleaned up.
      const tmp = await mkdtemp(join(deps.tmpDir ?? tmpdir(), "motor-jpeg-"));
      try {
        const urls: string[] = [];
        for (const [i, png] of input.pngPaths.entries()) {
          const jpeg = join(tmp, `${String(i + 1).padStart(2, "0")}.jpg`);
          await deps.convertToJpeg(png, jpeg);
          const key = `${keyOf(deps)}.jpg`;
          uploaded.push(key);
          await deps.storage.put(key, { path: jpeg, size: (await stat(jpeg)).size }, "image/jpeg");
          urls.push(deps.storage.presignGet(key, MAX_PRESIGN_TTL_SEC));
        }
        // Instagram carousels need at least 2 images: a single one is a plain image post.
        if (urls.length === 1) return await deps.publisher.publishImage({ imageUrl: urls[0]!, caption: input.caption }, hooks);
        return await deps.publisher.publishCarousel({ imageUrls: urls, caption: input.caption }, hooks);
      } finally {
        await rm(tmp, { recursive: true, force: true });
      }
    },
    async () => {
      await deps.db.execute({ sql: "UPDATE carousels SET status = 'published' WHERE id = ?", args: [input.carouselId] });
    },
  );
}

/** The file types a story can carry: the JPEG that the image flow produces, or an MP4/MOV video. */
const STORY_TYPES: Record<string, { type: string; image: boolean }> = {
  ".jpg": { type: "image/jpeg", image: true },
  ".mp4": { type: "video/mp4", image: false },
  ".mov": { type: "video/quicktime", image: false },
};

export async function executeStory(deps: PublishDeps, claim: Claim, input: { storyId: string; filePath: string }): Promise<Outcome> {
  return finish(
    deps,
    claim,
    async (uploaded, hooks) => {
      const ext = extname(input.filePath).toLowerCase();
      const known = STORY_TYPES[ext];
      if (!known) throw new PublishError("invalid", "Una historia lleva una imagen JPEG o un video MP4 o MOV.");
      const key = `${keyOf(deps)}${ext}`;
      uploaded.push(key);
      await deps.storage.put(key, { path: input.filePath, size: (await stat(input.filePath)).size }, known.type);
      const url = deps.storage.presignGet(key, MAX_PRESIGN_TTL_SEC);
      return deps.publisher.publishStory(known.image ? { imageUrl: url } : { videoUrl: url }, hooks);
    },
    async () => undefined,
  );
}

export async function publishStoryNow(deps: PublishDeps, input: { storyId: string; filePath: string }): Promise<Outcome> {
  const claim = await beginPublication(deps, { kind: "story", sourceId: input.storyId, caption: "" });
  return executeStory(deps, claim, input);
}

export async function publishReelNow(deps: PublishDeps, input: { scriptId: string; videoPath: string; coverPath?: string; caption: string }): Promise<Outcome> {
  const claim = await beginPublication(deps, { kind: "reel", sourceId: input.scriptId, caption: input.caption });
  return executeReel(deps, claim, input);
}

export async function publishCarouselNow(deps: PublishDeps, input: { carouselId: string; pngPaths: readonly string[]; caption: string }): Promise<Outcome> {
  const claim = await beginPublication(deps, { kind: "carousel", sourceId: input.carouselId, caption: input.caption, itemCount: input.pngPaths.length });
  return executeCarousel(deps, claim, input);
}
