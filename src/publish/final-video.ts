import { open, realpath, stat } from "node:fs/promises";
import { join, sep } from "node:path";

/** Where the finished reel goes: `<exportRoot>/<scriptId>/FINAL.mp4` (out/edit by default). It is left there by the editor (`pnpm run edit`) or by any external tool. */
export const FINAL_VIDEO_NAME = "FINAL.mp4";
/** Instagram's documented reel file size limit. */
export const MAX_REEL_BYTES = 300 * 1024 * 1024;

export const SAFE_SCRIPT_ID = /^[A-Za-z0-9._-]+$/;

export type FinalVideo = { ok: true; path: string; sizeBytes: number } | { ok: false; reason: "missing" } | { ok: false; reason: "invalid"; message: string };

/** The finished video of a script, validated: a real file inside the export folder, an MP4/MOV container, within Instagram's size limit. */
export async function findFinalVideo(exportRoot: string, scriptId: string): Promise<FinalVideo> {
  if (!SAFE_SCRIPT_ID.test(scriptId) || scriptId === "." || scriptId === "..") return { ok: false, reason: "missing" };
  try {
    const [root, path] = await Promise.all([realpath(exportRoot), realpath(join(exportRoot, scriptId, FINAL_VIDEO_NAME))]);
    if (!path.startsWith(root + sep)) return { ok: false, reason: "missing" };
    const info = await stat(path);
    if (!info.isFile()) return { ok: false, reason: "missing" };
    if (info.size > MAX_REEL_BYTES) return { ok: false, reason: "invalid", message: "El video pesa más de 300 MB, el máximo de Instagram para reels." };
    const handle = await open(path, "r");
    try {
      const head = Buffer.alloc(12);
      await handle.read(head, 0, 12, 0);
      if (head.subarray(4, 8).toString("latin1") !== "ftyp") return { ok: false, reason: "invalid", message: "FINAL.mp4 no parece un video MP4 o MOV." };
    } finally {
      await handle.close();
    }
    return { ok: true, path, sizeBytes: info.size };
  } catch {
    return { ok: false, reason: "missing" };
  }
}

/** The reel's cover image, next to the video: `<exportRoot>/<scriptId>/PORTADA.jpg`. */
export const COVER_NAME = "PORTADA.jpg";
/** Instagram rejects cover images over 8 MB. */
export const MAX_COVER_BYTES = 8 * 1024 * 1024;

export type Cover = { ok: true; path: string; sizeBytes: number } | { ok: false; reason: "missing" } | { ok: false; reason: "invalid"; message: string };

/** The cover of a script, validated like the video: a real file inside the export folder, a JPEG, within the size limit. */
export async function findCover(exportRoot: string, scriptId: string): Promise<Cover> {
  if (!SAFE_SCRIPT_ID.test(scriptId) || scriptId === "." || scriptId === "..") return { ok: false, reason: "missing" };
  try {
    const [root, path] = await Promise.all([realpath(exportRoot), realpath(join(exportRoot, scriptId, COVER_NAME))]);
    if (!path.startsWith(root + sep)) return { ok: false, reason: "missing" };
    const info = await stat(path);
    if (!info.isFile()) return { ok: false, reason: "missing" };
    if (info.size > MAX_COVER_BYTES) return { ok: false, reason: "invalid", message: "La portada pesa más de 8 MB, el máximo de Instagram." };
    const handle = await open(path, "r");
    try {
      const head = Buffer.alloc(3);
      await handle.read(head, 0, 3, 0);
      if (!head.equals(Buffer.from([0xff, 0xd8, 0xff]))) return { ok: false, reason: "invalid", message: "PORTADA.jpg no parece una imagen JPEG." };
    } finally {
      await handle.close();
    }
    return { ok: true, path, sizeBytes: info.size };
  } catch {
    return { ok: false, reason: "missing" };
  }
}
