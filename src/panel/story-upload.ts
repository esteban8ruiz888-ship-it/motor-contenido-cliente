import { execFile } from "node:child_process";
import { mkdir, open, rename, rm, type FileHandle } from "node:fs/promises";
import type http from "node:http";
import { extname, join } from "node:path";
import { boundaryFromContentType, MultipartError, parseMultipart } from "./multipart.ts";
import { hasFtypBox, UploadError } from "./takes-upload.ts";

export interface StoryLimits {
  imageBytes: number;
  videoBytes: number;
}

/** Instagram's limits for story media are larger; these keep the phone upload quick and the R2 object small. */
export const STORY_LIMITS: StoryLimits = { imageBytes: 8 * 1024 * 1024, videoBytes: 100 * 1024 * 1024 };

export const STORY_IMAGE_EXTENSIONS: readonly string[] = [".jpg", ".jpeg", ".png"];
export const STORY_VIDEO_EXTENSIONS: readonly string[] = [".mp4", ".mov"];

/** Instagram cuts a story video at 60 seconds. */
export const STORY_MAX_VIDEO_SECONDS = 60;
const PROBE_TIMEOUT_MS = 5_000;

/**
 * The video's duration in seconds read with `ffprobe` (execFile, no shell, short timeout), or null when ffprobe is
 * missing, fails or answers nothing usable: the caller then accepts the video as before. Never throws.
 */
export function probeVideoSeconds(path: string, opts: { bin?: string; timeoutMs?: number } = {}): Promise<number | null> {
  return new Promise((resolve) => {
    try {
      execFile(
        opts.bin ?? "ffprobe",
        ["-v", "error", "-show_entries", "format=duration", "-of", "default=noprint_wrappers=1:nokey=1", path],
        { timeout: opts.timeoutMs ?? PROBE_TIMEOUT_MS, killSignal: "SIGKILL", maxBuffer: 64 * 1024, windowsHide: true },
        (err, stdout) => {
          if (err) return resolve(null);
          const seconds = Number.parseFloat(String(stdout).trim());
          resolve(Number.isFinite(seconds) && seconds > 0 ? seconds : null);
        },
      );
    } catch {
      resolve(null);
    }
  });
}

export interface ReceivedStory {
  kind: "image" | "video";
  /** Normalized extension of the stored file: .jpg, .png, .mp4 or .mov. */
  ext: ".jpg" | ".png" | ".mp4" | ".mov";
  /** `<dir>/story<ext>`, already renamed from its `.part`. */
  path: string;
}

const HEADER_SLACK_BYTES = 1024 * 1024;
const MAGIC_BYTES = 8;
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const mb = (bytes: number): string => `${Number((bytes / 1024 ** 2).toFixed(1))} MB`;

const isJpeg = (head: Buffer): boolean => head.length >= 3 && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff;
const isPng = (head: Buffer): boolean => head.length >= MAGIC_BYTES && head.subarray(0, MAGIC_BYTES).equals(PNG_MAGIC);

const isClientGone = (err: unknown): boolean => {
  const code = (err as NodeJS.ErrnoException | undefined)?.code;
  return code === "ERR_STREAM_PREMATURE_CLOSE" || code === "ECONNRESET" || code === "ABORT_ERR";
};

async function writeAll(handle: FileHandle, data: Buffer): Promise<void> {
  let offset = 0;
  while (offset < data.length) {
    const { bytesWritten } = await handle.write(data, offset, data.length - offset);
    offset += bytesWritten;
  }
}

/**
 * Streams ONE image (jpg/png) or video (mp4/mov) of a multipart request into `<dir>/story<ext>`. The bytes go to `<name>.part`
 * and are renamed only when the whole request succeeded; on any error `dir` (created by this call for this story) is removed.
 * The type is decided by the file's magic bytes (JPEG, PNG, or the `ftyp` box), never by the client's name alone.
 */
export async function receiveStory(req: http.IncomingMessage, dir: string, limits: StoryLimits): Promise<ReceivedStory> {
  const boundary = boundaryFromContentType(req.headers["content-type"]);
  if (!boundary) throw new UploadError(400, "El envío no es un formulario con archivos.");
  const ceiling = Math.max(limits.imageBytes, limits.videoBytes);
  if (Number(req.headers["content-length"] ?? 0) > ceiling + HEADER_SLACK_BYTES) throw new UploadError(413, `El archivo supera el máximo de ${mb(limits.videoBytes)}.`);

  let started = false;
  let mode: "field" | "skip" | "file" = "field";
  let cur: { ext: string; kind: "image" | "video"; limit: number; size: number; head: Buffer[]; headBytes: number; handle: FileHandle | null } | null = null;
  let stored: { ext: ReceivedStory["ext"]; kind: ReceivedStory["kind"]; part: string; final: string } | null = null;
  let total = 0;

  const tooBig = (kind: "image" | "video"): UploadError =>
    new UploadError(413, kind === "image" ? `La imagen supera el máximo de ${mb(limits.imageBytes)}.` : `El video supera el máximo de ${mb(limits.videoBytes)}.`);

  const source: AsyncIterable<Buffer> = { [Symbol.asyncIterator]: () => req.iterator({ destroyOnReturn: false }) };
  try {
    for await (const ev of parseMultipart(source, boundary)) {
      if (ev.type === "start") {
        cur = null;
        if (ev.filename === null) {
          mode = "field";
        } else if (ev.filename === "") {
          mode = "skip";
        } else {
          if (started) throw new UploadError(400, "Sube una sola imagen o un solo video por historia.");
          const ext = extname(ev.filename).toLowerCase();
          const kind = STORY_IMAGE_EXTENSIONS.includes(ext) ? "image" : STORY_VIDEO_EXTENSIONS.includes(ext) ? "video" : null;
          if (kind === null) throw new UploadError(400, `Solo se aceptan imágenes ${STORY_IMAGE_EXTENSIONS.join(", ")} o videos ${STORY_VIDEO_EXTENSIONS.join(", ")}.`);
          started = true;
          mode = "file";
          cur = { ext, kind, limit: kind === "image" ? limits.imageBytes : limits.videoBytes, size: 0, head: [], headBytes: 0, handle: null };
        }
      } else if (ev.type === "data") {
        total += ev.data.length;
        if (total > ceiling + HEADER_SLACK_BYTES) throw new UploadError(413, `El envío supera el máximo de ${mb(limits.videoBytes)}.`);
        if (mode !== "file" || !cur) continue;
        cur.size += ev.data.length;
        if (cur.size > cur.limit) throw tooBig(cur.kind);
        if (cur.handle) {
          await writeAll(cur.handle, ev.data);
          continue;
        }
        cur.head.push(Buffer.from(ev.data));
        cur.headBytes += ev.data.length;
        if (cur.headBytes >= MAGIC_BYTES) {
          const head = Buffer.concat(cur.head);
          const png = cur.ext === ".png";
          const valid = cur.kind === "video" ? hasFtypBox(head) : png ? isPng(head) : isJpeg(head);
          if (!valid) throw new UploadError(400, cur.kind === "video" ? "El archivo no parece un video MP4 o MOV válido." : png ? "El archivo no parece un PNG válido." : "El archivo no parece un JPEG válido.");
          const finalExt: ReceivedStory["ext"] = cur.kind === "video" ? (cur.ext === ".mov" ? ".mov" : ".mp4") : png ? ".png" : ".jpg";
          const final = join(dir, `story${finalExt}`);
          await mkdir(dir, { recursive: true });
          const part = `${final}.part`;
          cur.handle = await open(part, "wx", 0o600);
          stored = { ext: finalExt, kind: cur.kind, part, final };
          await writeAll(cur.handle, head);
          cur.head = [];
        }
      } else if (mode === "file" && cur) {
        if (!cur.handle) throw new UploadError(400, "El archivo está vacío o no parece una imagen o un video válido.");
        await cur.handle.close();
        cur = null;
      }
    }
    if (!stored) throw new UploadError(400, "Elige una imagen o un video para la historia.");
    await rename(stored.part, stored.final);
    return { kind: stored.kind, ext: stored.ext, path: stored.final };
  } catch (err) {
    await (cur as { handle: FileHandle | null } | null)?.handle?.close().catch(() => undefined);
    await rm(dir, { recursive: true, force: true });
    if (err instanceof UploadError) throw err;
    if (err instanceof MultipartError) throw new UploadError(400, err.message);
    if (isClientGone(err)) throw new UploadError(400, "Se cortó la conexión durante el envío.");
    throw err;
  }
}
