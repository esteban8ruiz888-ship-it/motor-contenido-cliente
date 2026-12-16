import { execFile } from "node:child_process";
import { promisify } from "node:util";

const run = promisify(execFile);

/** Converts one image file to JPEG at `dest`. Injected so tests never spawn a process. */
export type ImageConverter = (src: string, dest: string) => Promise<void>;

/** Runs a program without a shell; paths travel as separate arguments. */
export type RunFile = (file: string, args: string[]) => Promise<unknown>;

/** macOS `sips`, called without a shell: paths travel as separate arguments. */
export const sipsToJpeg: ImageConverter = async (src, dest) => {
  try {
    await run("sips", ["-s", "format", "jpeg", "-s", "formatOptions", "92", src, "--out", dest], { timeout: 60_000 });
  } catch (err) {
    const e = err as NodeJS.ErrnoException;
    if (e.code === "ENOENT") throw new Error("No se encontró `sips`: convertir las diapositivas a JPEG solo funciona en macOS.");
    throw new Error("No se pudo convertir una diapositiva a JPEG.");
  }
};

/** `ffmpeg` (Windows and Linux), called without a shell. */
export function ffmpegToJpegWith(exec: RunFile): ImageConverter {
  return async (src, dest) => {
    try {
      await exec("ffmpeg", ["-y", "-v", "error", "-i", src, "-q:v", "2", "-pix_fmt", "yuvj420p", dest]);
    } catch (err) {
      const e = err as NodeJS.ErrnoException;
      if (e.code === "ENOENT") throw new Error("No se encontró `ffmpeg`: instálalo (en Windows: winget install Gyan.FFmpeg) para publicar carruseles.");
      throw new Error("No se pudo convertir una diapositiva a JPEG.");
    }
  };
}

export const ffmpegToJpeg: ImageConverter = ffmpegToJpegWith((file, args) => run(file, args, { timeout: 60_000, windowsHide: true }));

/** sips on macOS (always there), ffmpeg everywhere else. */
export function converterFor(platform: NodeJS.Platform): ImageConverter {
  return platform === "darwin" ? sipsToJpeg : ffmpegToJpeg;
}

/** The converter for the system this runs on. */
export const defaultToJpeg: ImageConverter = converterFor(process.platform);
