import { spawn } from "node:child_process";
import type { LlmEngine, LlmRequest, LlmResponse } from "./engine.ts";

/** Minimal child-process surface the engine needs (satisfied by node's ChildProcess). */
export interface SpawnedProcess {
  stdin: { write(chunk: string): unknown; end(chunk?: string): unknown };
  stdout: { on(event: "data", cb: (chunk: Buffer | string) => void): unknown };
  stderr: { on(event: "data", cb: (chunk: Buffer | string) => void): unknown };
  on(event: "close", cb: (code: number | null) => void): unknown;
  on(event: "error", cb: (err: Error) => void): unknown;
  kill(signal?: string): unknown;
}

export type SpawnImpl = (cmd: string, args: string[], opts?: { shell?: false }) => SpawnedProcess;

const defaultSpawn: SpawnImpl = (cmd, args) =>
  spawn(cmd, args, { stdio: ["pipe", "pipe", "pipe"], shell: false, windowsHide: true }) as unknown as SpawnedProcess;

function hasImages(req: LlmRequest): boolean {
  return (req.images?.length ?? 0) > 0;
}

export function buildClaudeArgs(req: LlmRequest): string[] {
  // Images only travel through stream-json input, which the CLI accepts only with stream-json output,
  // and stream output needs --verbose. Text-only requests keep the plain `json` envelope, unchanged.
  const format = hasImages(req)
    ? ["--input-format", "stream-json", "--output-format", "stream-json", "--verbose"]
    : ["--output-format", "json"];
  const args = [
    "-p",
    ...format,
    "--model", req.model,
    "--max-turns", String(req.maxTurns),
    "--tools", "",
    "--no-session-persistence",
    "--disable-slash-commands",
    // Isolation: without these, every call loads the user's whole Claude Code setup (global CLAUDE.md,
    // skills, plugins, hooks and MCP servers), measured at ~158k tokens and 0.63 USD equivalent for a
    // one-line answer; with them, ~840 tokens. --safe-mode keeps OAuth, so the subscription still applies
    // (--bare would require ANTHROPIC_API_KEY).
    "--safe-mode",
    "--strict-mcp-config",
  ];
  if (req.system) args.push("--system-prompt", req.system);
  return args;
}

function parseEnvelope(raw: string): LlmResponse {
  let env: unknown;
  try {
    env = JSON.parse(raw);
  } catch {
    throw new Error(`claude CLI returned an unparseable envelope: ${raw.slice(0, 200)}`);
  }
  if (typeof env !== "object" || env === null) throw new Error("claude CLI envelope is not an object");
  const e = env as { is_error?: unknown; result?: unknown; num_turns?: unknown };
  if (e.is_error === true) throw new Error(`claude CLI reported an error: ${String(e.result ?? "unknown")}`);
  if (typeof e.result !== "string") throw new Error("claude CLI envelope has no text result");
  return { text: e.result, turns: typeof e.num_turns === "number" ? e.num_turns : null };
}

/** The answer of a stream-json run: the last line whose JSON has `type: "result"`; other lines are skipped. */
type ResultLine = { is_error?: unknown; result?: unknown; num_turns?: unknown };

export function parseStreamResult(raw: string): LlmResponse {
  let found: ResultLine | null = null;
  for (const line of raw.split(/\r?\n/)) {
    const t = line.trim();
    if (!t) continue;
    try {
      const v = JSON.parse(t) as unknown;
      if (typeof v === "object" && v !== null && (v as { type?: unknown }).type === "result") found = v as ResultLine;
    } catch {
      // progress or noise: not a result line
    }
  }
  const last = found as ResultLine | null;
  if (!last) throw new Error("claude CLI returned no result");
  if (last.is_error === true) throw new Error(`claude CLI reported an error: ${String(last.result ?? "unknown")}`);
  if (typeof last.result !== "string") throw new Error("claude CLI result has no text");
  return { text: last.result, turns: typeof last.num_turns === "number" ? last.num_turns : null };
}

/** The single stdin line of a stream-json request: the images, then the prompt text. */
function streamInput(req: LlmRequest): string {
  const content = [
    ...(req.images ?? []).map((im) => ({ type: "image", source: { type: "base64", media_type: im.mediaType, data: im.base64 } })),
    { type: "text", text: req.prompt },
  ];
  return JSON.stringify({ type: "user", message: { role: "user", content } }) + "\n";
}

/** The error text a JSON line carries: its `result`, its `error` (text or `{ message }`) or its `message`. */
function messageOf(v: unknown): string | null {
  if (typeof v !== "object" || v === null) return null;
  const o = v as { result?: unknown; error?: unknown; message?: unknown };
  for (const x of [o.result, o.error, (o.error as { message?: unknown } | null)?.message, o.message]) {
    if (typeof x === "string" && x.trim()) return x.trim();
  }
  return null;
}

/**
 * Why a failed run failed: stderr when there is any; else, from the JSON the CLI prints on stdout (one envelope, or
 * stream-json lines read from the last: the result or error line, never the init line); else the raw stdout.
 */
function failureDetail(stderr: string, stdout: string): string {
  const fromErr = stderr.trim();
  if (fromErr) return fromErr.slice(0, 500);
  const raw = stdout.trim();
  const lines = raw.split(/\r?\n/).map((l) => l.trim()).filter((l) => l.length > 0);
  for (let k = lines.length - 1; k >= 0; k--) {
    try {
      const v = JSON.parse(lines[k] as string) as { type?: unknown };
      if (lines.length > 1 && v?.type !== "result" && v?.type !== "error") continue;
      const m = messageOf(v);
      if (m) return m.slice(0, 500);
    } catch {
      // not JSON: try the line before
    }
  }
  return raw.slice(0, 500);
}

/** The Claude Code executable: CLAUDE_BIN when set, else `claude` on the PATH (on Windows that finds claude.exe without a shell). */
export function claudeBin(env: Readonly<Record<string, string | undefined>> = process.env): string {
  const fromEnv = env.CLAUDE_BIN?.trim();
  return fromEnv ? fromEnv : "claude";
}

export function createClaudeCliEngine(opts: { bin?: string; spawnImpl?: SpawnImpl } = {}): LlmEngine {
  const bin = opts.bin ?? claudeBin();
  const spawnImpl = opts.spawnImpl ?? defaultSpawn;
  return {
    name: "claude-cli",
    run(req) {
      const stream = hasImages(req);
      return new Promise<LlmResponse>((resolve, reject) => {
        const child = spawnImpl(bin, buildClaudeArgs(req), { shell: false });
        let out = "";
        let err = "";
        let settled = false;
        const finish = (fn: () => void) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          fn();
        };
        const timer = setTimeout(() => {
          finish(() => {
            child.kill("SIGKILL");
            reject(new Error(`claude CLI timed out after ${req.timeoutMs}ms`));
          });
        }, req.timeoutMs);
        child.stdout.on("data", (c) => (out += c.toString()));
        child.stderr.on("data", (c) => (err += c.toString()));
        child.on("error", (e: Error) => finish(() => reject(e)));
        child.on("close", (code: number | null) =>
          finish(() => {
            if (code !== 0) {
              reject(new Error(`claude CLI failed with exit code ${code}: ${failureDetail(err, out)}`));
              return;
            }
            try {
              resolve(stream ? parseStreamResult(out) : parseEnvelope(out));
            } catch (e) {
              reject(e);
            }
          }),
        );
        child.stdin.end(stream ? streamInput(req) : req.prompt);
      });
    },
  };
}
