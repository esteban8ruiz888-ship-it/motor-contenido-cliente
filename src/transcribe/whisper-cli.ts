import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import type { Transcriber } from "./types.ts";
import { hostOf, isAllowedVideoUrl } from "./url.ts";

/** Minimal child-process surface needed here (satisfied by node's ChildProcess). */
export interface SpawnedProcess {
  stdout: { on(event: "data", cb: (chunk: Buffer | string) => void): unknown };
  stderr: { on(event: "data", cb: (chunk: Buffer | string) => void): unknown };
  on(event: "close", cb: (code: number | null) => void): unknown;
  on(event: "error", cb: (err: Error) => void): unknown;
  kill(signal?: string): unknown;
}

export type SpawnImpl = (cmd: string, args: string[], opts?: { shell?: false }) => SpawnedProcess;

const defaultSpawn: SpawnImpl = (cmd, args) =>
  spawn(cmd, args, { stdio: ["ignore", "pipe", "pipe"], shell: false }) as unknown as SpawnedProcess;

export interface WhisperTranscriberOptions {
  ffmpegBin?: string;
  whisperBin?: string;
  modelPath: string;
  language?: string;
  /** Directory for the temporary wav files (created when missing). */
  tmpDir: string;
  /** Per-process timeout; the process is killed when it expires. Default 120 s. */
  timeoutMs?: number;
  spawnImpl?: SpawnImpl;
}

interface ProcessResult {
  stdout: string;
  stderr: string;
}

const STDERR_MAX = 300;

/** Scraped URLs can carry tokens: keep only the host of any URL echoed by a tool. */
function scrub(text: string): string {
  const t = text.replace(/https?:\/\/[^\s/]+\S*/gi, (u) => `[url de ${hostOf(u)}]`).replace(/\s+/g, " ").trim();
  return t.length > STDERR_MAX ? `${t.slice(0, STDERR_MAX)}…` : t;
}

export function createWhisperTranscriber(options: WhisperTranscriberOptions): Transcriber {
  const {
    ffmpegBin = "ffmpeg",
    whisperBin = process.env.WHISPER_BIN ?? "whisper-cli",
    modelPath,
    language = "es",
    tmpDir,
    timeoutMs = 120_000,
    spawnImpl = defaultSpawn,
  } = options;

  function run(label: string, cmd: string, args: string[]): Promise<ProcessResult> {
    return new Promise<ProcessResult>((resolve, reject) => {
      let settled = false;
      let stdout = "";
      let stderr = "";
      const child = spawnImpl(cmd, args, { shell: false });
      const finish = (fn: () => void) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        fn();
      };
      const timer = setTimeout(() => {
        finish(() => {
          child.kill("SIGKILL");
          reject(new Error(`${label} superó el tiempo límite de ${Math.round(timeoutMs / 1000)} s y se canceló`));
        });
      }, timeoutMs);
      child.stdout.on("data", (c) => (stdout += c.toString()));
      child.stderr.on("data", (c) => (stderr += c.toString()));
      child.on("error", (e: Error) => finish(() => reject(new Error(`no se pudo ejecutar ${label}: ${scrub(e.message)}`))));
      child.on("close", (code: number | null) =>
        finish(() => {
          if (code !== 0) {
            const detail = scrub(stderr);
            reject(new Error(`${label} falló (código ${code})${detail ? `: ${detail}` : ""}`));
            return;
          }
          resolve({ stdout, stderr });
        }),
      );
    });
  }

  return {
    name: "whisper-cli",
    async transcribe({ videoUrl, maxSeconds }) {
      if (!isAllowedVideoUrl(videoUrl)) {
        throw new Error(`URL de video no permitida (host: ${hostOf(videoUrl)}); solo se aceptan cdninstagram.com y fbcdn.net por https`);
      }
      await mkdir(tmpDir, { recursive: true });
      const wav = join(tmpDir, `${randomUUID()}.wav`);
      try {
        try {
          await run(`ffmpeg (video de ${hostOf(videoUrl)})`, ffmpegBin, [
            "-nostdin", "-loglevel", "error",
            "-t", String(maxSeconds),
            "-i", videoUrl,
            "-vn", "-ac", "1", "-ar", "16000",
            "-f", "wav",
            wav,
          ]);
        } catch (err) {
          // A reel without an audio track has nothing to transcribe: return an empty transcript so it is
          // saved and never retried, instead of failing every day.
          if (err instanceof Error && /does not contain any stream/i.test(err.message)) return "";
          throw err;
        }
        const { stdout } = await run(whisperBin, whisperBin, ["-m", modelPath, "-f", wav, "-l", language, "-nt", "-np"]);
        return stdout.replace(/\s+/g, " ").trim();
      } finally {
        await rm(wav, { force: true });
      }
    },
  };
}
