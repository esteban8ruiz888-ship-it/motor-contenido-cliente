import { whisperConfigFromEnv, WHISPER_TMP_DIR } from "../transcribe/config.ts";
import { dtwPresetFor } from "./word-weights.ts";

export interface EditConfig {
  ffmpegBin: string;
  ffprobeBin: string;
  whisperBin: string;
  modelPath: string;
  language: string;
  outRoot: string;
  tmpDir: string;
  /** `-dtw` preset for whisper-cli (accurate word times), or null when the model is not recognised or DTW is off. */
  dtwPreset: string | null;
  estiloPath: string;
  /** Folders searched, in order, for the font files a style names. */
  fontRoots: string[];
  hyperframesBin: string | undefined;
}

export function editConfigFromEnv(env: NodeJS.ProcessEnv = process.env): EditConfig {
  const whisper = whisperConfigFromEnv(env);
  return {
    ffmpegBin: env.FFMPEG_BIN || "ffmpeg",
    ffprobeBin: env.FFPROBE_BIN || "ffprobe",
    whisperBin: whisper.whisperBin,
    modelPath: whisper.modelPath,
    language: env.WHISPER_LANG || "es",
    outRoot: "out/edit",
    tmpDir: WHISPER_TMP_DIR,
    dtwPreset: env.WHISPER_DTW === "off" ? null : env.WHISPER_DTW || dtwPresetFor(whisper.modelPath),
    estiloPath: "brand/estilo-video.json",
    fontRoots: ["brand/recursos/fuentes", "assets/fonts"],
    hyperframesBin: env.HYPERFRAMES_BIN || undefined,
  };
}

/** The same configuration with another style file (`--estilo`); `undefined` leaves it as it is. */
export function withEstiloPath(config: EditConfig, estilo: string | undefined): EditConfig {
  return estilo === undefined ? config : { ...config, estiloPath: estilo };
}
