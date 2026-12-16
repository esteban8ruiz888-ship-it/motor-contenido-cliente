import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { ImageConverter } from "./jpeg.ts";

export type Exec = (file: string, args: readonly string[]) => Promise<{ stdout: Buffer }>;

const run = promisify(execFile);
const realExec: Exec = async (file, args) => {
  const { stdout } = await run(file, [...args], { timeout: 60_000, encoding: "buffer", maxBuffer: 1024 * 1024 });
  return { stdout };
};

export const STORY_WIDTH = 1080;
export const STORY_HEIGHT = 1920;

/**
 * Turns a carousel slide (PNG, 1080x1350) into a Story JPEG (1080x1920): the slide is centered on a canvas of the
 * slide's own top-left pixel color, so the extra bands blend in. Uses `ffmpeg` without a shell (paths are separate arguments).
 */
export function slideToStoryWith(exec: Exec): ImageConverter {
  return async (src, dest) => {
    try {
      const pixel = await exec("ffmpeg", ["-v", "error", "-i", src, "-vf", "crop=1:1:0:0", "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"]);
      if (pixel.stdout.length < 3) throw new Error("No se pudo leer el color de fondo de la diapositiva.");
      const [r, g, b] = pixel.stdout;
      const color = `0x${[r, g, b].map((v) => v!.toString(16).padStart(2, "0")).join("").toUpperCase()}`;
      const filter = `scale=${STORY_WIDTH}:${STORY_HEIGHT}:force_original_aspect_ratio=decrease,pad=${STORY_WIDTH}:${STORY_HEIGHT}:(ow-iw)/2:(oh-ih)/2:color=${color}`;
      await exec("ffmpeg", ["-y", "-v", "error", "-i", src, "-vf", filter, "-frames:v", "1", "-q:v", "2", "-pix_fmt", "yuvj420p", dest]);
    } catch (err) {
      const e = err as NodeJS.ErrnoException;
      if (e.code === "ENOENT") throw new Error("No se encontró `ffmpeg`: instálalo para crear historias desde una diapositiva.");
      if (e.message.startsWith("No se pudo leer el color")) throw e;
      throw new Error("No se pudo convertir la diapositiva en historia.");
    }
  };
}

export const slideToStory: ImageConverter = slideToStoryWith(realExec);
