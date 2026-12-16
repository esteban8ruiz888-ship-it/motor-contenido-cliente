import { existsSync, statSync } from "node:fs";
import { delimiter, join } from "node:path";

export type Availability = { ok: true } | { ok: false; reason: string };

export interface AvailabilityInput {
  whisperBin: string;
  modelPath: string;
  ffmpegBin: string;
  /** Resolves a binary name or path to an executable path, or null. Injectable for tests. */
  which?: (bin: string) => string | null;
  exists?: (path: string) => boolean;
}

function isFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

function defaultWhich(bin: string): string | null {
  if (bin.includes("/")) return existsSync(bin) ? bin : null;
  for (const dir of (process.env.PATH ?? "").split(delimiter)) {
    if (dir && isFile(join(dir, bin))) return join(dir, bin);
  }
  return null;
}

/** Checks that ffmpeg, the whisper binary and the model file exist, and says in Spanish what is missing. */
export function whisperAvailability(input: AvailabilityInput): Availability {
  const which = input.which ?? defaultWhich;
  const exists = input.exists ?? existsSync;
  const missing: string[] = [];
  if (!which(input.ffmpegBin)) missing.push(`no se encontró "${input.ffmpegBin}" (instalalo con: brew install ffmpeg)`);
  if (!which(input.whisperBin)) {
    missing.push(`no se encontró "${input.whisperBin}" (instalalo con: brew install whisper-cpp, o definí WHISPER_BIN)`);
  }
  if (!exists(input.modelPath)) {
    missing.push(`falta el archivo del modelo en ${input.modelPath} (descargá un modelo ggml, o definí WHISPER_MODEL)`);
  }
  return missing.length === 0 ? { ok: true } : { ok: false, reason: `Transcripción desactivada: ${missing.join("; ")}.` };
}
