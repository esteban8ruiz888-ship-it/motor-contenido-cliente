import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { existsSync } from "node:fs";
import { copyFile, rm, rename, stat } from "node:fs/promises";
import { join } from "node:path";
import { FINAL_VIDEO_NAME } from "../publish/final-video.ts";
import type { EditState } from "./schemas.ts";

/** Passes 3, 4 and 5 list `FINAL.mp4` among their files only when this tool wrote it (when the person approved them). */
export function wroteFinalVideo(state: EditState | null): boolean {
  return [2, 3, 4].some((k) => state?.pasadas[k]?.archivos.includes(FINAL_VIDEO_NAME) ?? false);
}

/**
 * Removes `FINAL.mp4` when this tool made it and the pass behind it is being redone, so the panel can never offer a
 * video that no longer matches the cuts or subtitles. A `FINAL.mp4` this tool did not write is left alone.
 */
export async function removeFinalIfOurs(dir: string, state: EditState | null): Promise<void> {
  if (wroteFinalVideo(state)) await rm(join(dir, FINAL_VIDEO_NAME), { force: true });
}

/** `FINAL.mp4` is always the video of the highest approved pass: these are the candidates, highest first. */
export const FINAL_SOURCES: { pasada: number; archivo: string }[] = [
  { pasada: 5, archivo: "sonorizado.mp4" },
  { pasada: 4, archivo: "graficado.mp4" },
  { pasada: 3, archivo: "subtitulado.mp4" },
];

/**
 * After a redo, puts `FINAL.mp4` back to the video of the highest pass still approved in `after` (or removes it when
 * none is), so it is never missing nor stale. Only when this tool wrote it (`before`). The copy goes to a `.tmp` and is
 * renamed over the old one: a failed copy leaves the old `FINAL.mp4` as it was.
 */
export async function settleFinal(dir: string, before: EditState | null, after: EditState): Promise<void> {
  if (!wroteFinalVideo(before)) return;
  const final = join(dir, FINAL_VIDEO_NAME);
  const source = FINAL_SOURCES.find((f) => after.pasadas[f.pasada - 1]?.estado === "aprobada" && existsSync(join(dir, f.archivo)));
  if (!source) {
    await rm(final, { force: true });
    return;
  }
  const tmp = `${final}.tmp`;
  try {
    await copyFile(join(dir, source.archivo), tmp);
    await rename(tmp, final);
  } catch (err) {
    await rm(tmp, { force: true, recursive: true });
    throw err;
  }
}

/** Removes `FINAL.mp4` only when its bytes are those of `video` (so a FINAL.mp4 that is another pass's video stays). */
export async function removeFinalIfEquals(dir: string, video: string): Promise<void> {
  const final = join(dir, FINAL_VIDEO_NAME);
  if (await sameFile(final, video)) await rm(final, { force: true });
}

export function sha256File(path: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash("sha256");
    createReadStream(path).on("data", (c) => hash.update(c)).on("error", reject).on("end", () => resolve(hash.digest("hex")));
  });
}

/** Whether two files have the same bytes (false when either is missing). */
export async function sameFile(a: string, b: string): Promise<boolean> {
  try {
    const [sa, sb] = await Promise.all([stat(a), stat(b)]);
    if (sa.size !== sb.size) return false;
    return (await sha256File(a)) === (await sha256File(b));
  } catch {
    return false;
  }
}
