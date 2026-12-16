import { statSync } from "node:fs";
import path from "node:path";
import type { Availability } from "../transcribe/availability.ts";
import type { EditConfig } from "./config.ts";

export interface EditPreflightInput {
  config: EditConfig;
  platform: NodeJS.Platform;
  isFile?: (p: string) => boolean;
  pathEnv?: string;
  pathExt?: string;
}

function defaultIsFile(p: string): boolean {
  try {
    return statSync(p).isFile();
  } catch {
    return false;
  }
}

/** Looks for a program the way the operating system would: a path is checked directly, a bare name through PATH (and PATHEXT on Windows). */
function resolves(bin: string, input: Required<Pick<EditPreflightInput, "platform" | "isFile">> & { pathEnv: string; pathExt: string }): boolean {
  const win = input.platform === "win32";
  const p = win ? path.win32 : path.posix;
  const exts = win ? ["", ...input.pathExt.split(";").filter(Boolean)] : [""];
  const candidates = (base: string) => exts.map((e) => base + e);
  if (/[\\/]/.test(bin) || (win && p.isAbsolute(bin))) return candidates(bin).some((c) => input.isFile(c));
  return input.pathEnv
    .split(win ? ";" : ":")
    .filter(Boolean)
    .some((dir) => candidates(p.join(dir, bin)).some((c) => input.isFile(c)));
}

export function editPreflight(input: EditPreflightInput): Availability {
  const { config, platform } = input;
  const win = platform === "win32";
  const ctx = {
    platform,
    isFile: input.isFile ?? defaultIsFile,
    pathEnv: input.pathEnv ?? process.env.PATH ?? process.env.Path ?? "",
    pathExt: input.pathExt ?? process.env.PATHEXT ?? ".COM;.EXE;.BAT;.CMD",
  };
  const missing: string[] = [];
  const ffmpegHint = win ? "instálalo con: winget install Gyan.FFmpeg" : "instálalo con: brew install ffmpeg whisper-cpp";
  const whisperHint = win
    ? "baja whisper-cli.exe de la página de whisper.cpp, o indica su ruta en WHISPER_BIN"
    : "instálalo con: brew install whisper-cpp, o indica su ruta en WHISPER_BIN";
  if (!resolves(config.ffmpegBin, ctx)) missing.push(`no encontré «${config.ffmpegBin}» (${ffmpegHint})`);
  if (!resolves(config.ffprobeBin, ctx)) missing.push(`no encontré «${config.ffprobeBin}» (viene junto con ffmpeg: ${ffmpegHint})`);
  if (!resolves(config.whisperBin, ctx)) missing.push(`no encontré «${config.whisperBin}» (${whisperHint})`);
  if (!ctx.isFile(config.modelPath)) {
    missing.push(`falta el archivo del modelo de voz en ${config.modelPath} (descarga un modelo ggml, o indica su ruta en WHISPER_MODEL)`);
  }
  return missing.length === 0
    ? { ok: true }
    : { ok: false, reason: `Antes de editar necesito instalar algo: ${missing.join("; ")}. Guía: docs/transcripcion.md` };
}
