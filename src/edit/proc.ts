import { spawn } from "node:child_process";
import type { SpawnedProcess } from "../transcribe/whisper-cli.ts";

export interface ProcessResult {
  stdout: string;
  stderr: string;
}

export interface RunOptions {
  timeoutMs?: number;
  /** Cancel the process when nothing moves for this long: no output and `progress()` returns the same text. */
  stallMs?: number;
  /** A signature of the work done so far (output size, temp folders…). Polled while the process runs. */
  progress?: () => string | Promise<string>;
}

export type RunProcess = (cmd: string, args: string[], opts?: RunOptions) => Promise<ProcessResult>;

/** Same shape as the transcriber's SpawnImpl, with the options this runner passes. */
export type EditSpawnImpl = (
  cmd: string,
  args: string[],
  opts: { shell: false; windowsHide: true; stdio: ["ignore", "pipe", "pipe"]; detached?: boolean },
) => SpawnedProcess & { pid?: number };

/** Kills the process and everything it started (a render leaves Chrome children that a plain kill orphans). */
export type KillTree = (child: { pid?: number; kill(signal?: string): unknown }) => void;

export const defaultKillTree: KillTree = (child) => {
  const pid = child.pid;
  if (pid === undefined) {
    child.kill("SIGKILL");
    return;
  }
  try {
    if (process.platform === "win32") {
      // taskkill /T walks the tree; argv, never a shell.
      const k = spawn("taskkill", ["/pid", String(pid), "/T", "/F"], { stdio: "ignore", windowsHide: true, shell: false });
      k.on("error", () => child.kill("SIGKILL"));
    } else {
      process.kill(-pid, "SIGKILL"); // the child leads its own group (detached)
    }
  } catch {
    child.kill("SIGKILL");
  }
};

export class ProcessError extends Error {
  code: number | null;
  stderr: string;
  notFound: boolean;
  /** The process was cancelled for making no progress (not just for being slow). */
  stalled: boolean;
  constructor(message: string, init: { code?: number | null; stderr?: string; notFound?: boolean; stalled?: boolean } = {}) {
    super(message);
    this.name = "ProcessError";
    this.code = init.code ?? null;
    this.stderr = init.stderr ?? "";
    this.notFound = init.notFound ?? false;
    this.stalled = init.stalled ?? false;
  }
}

const STDERR_MAX = 300;
const DEFAULT_TIMEOUT_MS = 10 * 60_000;

/** Tools can echo URLs that carry tokens: never put them in a message. */
function scrub(text: string): string {
  const t = text.replace(/https?:\/\/\S+/gi, "[url]").replace(/\s+/g, " ").trim();
  return t.length > STDERR_MAX ? `${t.slice(0, STDERR_MAX)}…` : t;
}

const defaultSpawn: EditSpawnImpl = (cmd, args, opts) => spawn(cmd, args, opts) as unknown as SpawnedProcess;

export function createRunProcess(spawnImpl: EditSpawnImpl = defaultSpawn, killTree: KillTree = defaultKillTree): RunProcess {
  return (cmd, args, opts = {}) =>
    new Promise<ProcessResult>((resolve, reject) => {
      const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
      let settled = false;
      let stdout = "";
      let stderr = "";
      const watching = opts.stallMs !== undefined && opts.progress !== undefined;
      const child = spawnImpl(cmd, args, { shell: false, windowsHide: true, stdio: ["ignore", "pipe", "pipe"], ...(watching && process.platform !== "win32" ? { detached: true } : { detached: false }) });
      let lastMove = Date.now();
      let lastSig: string | null | undefined = null;
      let poll: ReturnType<typeof setInterval> | undefined;
      const finish = (fn: () => void) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (poll) clearInterval(poll);
        fn();
      };
      const timer = setTimeout(() => {
        finish(() => {
          killTree(child);
          reject(new ProcessError(`${cmd} superó el tiempo límite de ${Math.round(timeoutMs / 1000)} s y se canceló`));
        });
      }, timeoutMs);
      if (watching) {
        const stallMs = opts.stallMs as number;
        poll = setInterval(() => {
          void Promise.resolve(opts.progress?.())
            .catch(() => null)
            .then((sig) => {
              if (settled) return;
              if (sig !== lastSig) {
                lastSig = sig;
                lastMove = Date.now();
              } else if (Date.now() - lastMove >= stallMs) {
                finish(() => {
                  killTree(child);
                  reject(new ProcessError(`${cmd} se quedó sin avanzar durante ${Math.round(stallMs / 1000)} s y se canceló`, { stalled: true }));
                });
              }
            });
        }, Math.max(10, Math.min(5000, Math.floor(stallMs / 4))));
      }
      child.stdout.on("data", (c) => {
        lastMove = Date.now();
        stdout += c.toString();
      });
      child.stderr.on("data", (c) => {
        lastMove = Date.now();
        stderr += c.toString();
      });
      child.on("error", (e: Error) =>
        finish(() => {
          if ((e as NodeJS.ErrnoException).code === "ENOENT") {
            reject(new ProcessError(`no se encontró «${cmd}»`, { notFound: true }));
          } else {
            reject(new ProcessError(`no se pudo ejecutar ${cmd}: ${scrub(e.message)}`));
          }
        }),
      );
      child.on("close", (code: number | null) =>
        finish(() => {
          if (code !== 0) {
            const detail = scrub(stderr);
            reject(new ProcessError(`${cmd} falló (código ${code})${detail ? `: ${detail}` : ""}`, { code, stderr: detail }));
            return;
          }
          resolve({ stdout, stderr });
        }),
      );
    });
}
