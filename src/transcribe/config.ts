/** Where the temporary wav files go (inside the git-ignored data/ folder). */
export const WHISPER_TMP_DIR = "data/tmp";

export const DEFAULT_WHISPER_MODEL = "data/models/ggml-base.bin";

export interface WhisperConfig {
  ffmpegBin: string;
  whisperBin: string;
  modelPath: string;
}

/** Binary and model locations from the environment (WHISPER_BIN, WHISPER_MODEL), with local defaults. */
export function whisperConfigFromEnv(env: NodeJS.ProcessEnv = process.env): WhisperConfig {
  return {
    ffmpegBin: "ffmpeg",
    whisperBin: env.WHISPER_BIN || "whisper-cli",
    modelPath: env.WHISPER_MODEL || DEFAULT_WHISPER_MODEL,
  };
}
