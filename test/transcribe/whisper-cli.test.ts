import { EventEmitter } from "node:events";
import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createWhisperTranscriber } from "../../src/transcribe/whisper-cli.ts";

const URL_OK = "https://scontent-mia3-1.cdninstagram.com/v/t50/secret-path/clip.mp4?token=SECRETTOKEN";

interface Step {
  exitCode?: number;
  stdout?: string;
  stderr?: string;
  hang?: boolean;
  /** Write a file at the last ffmpeg arg, like the real tool would. */
  writeOutput?: boolean;
  error?: Error;
}

function fakeSpawn(steps: Step[]) {
  const calls: { cmd: string; args: string[]; opts: unknown }[] = [];
  const kills: string[] = [];
  const impl = (cmd: string, args: string[], opts?: unknown) => {
    const step = steps[calls.length] ?? {};
    calls.push({ cmd, args, opts });
    const child = new EventEmitter() as any;
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.kill = (sig?: string) => {
      kills.push(sig ?? "SIGTERM");
      return true;
    };
    queueMicrotask(async () => {
      if (step.error) {
        child.emit("error", step.error);
        return;
      }
      if (step.writeOutput) await writeFile(args[args.length - 1] as string, "RIFF");
      if (step.hang) return;
      if (step.stdout) child.stdout.emit("data", Buffer.from(step.stdout));
      if (step.stderr) child.stderr.emit("data", Buffer.from(step.stderr));
      child.emit("close", step.exitCode ?? 0);
    });
    return child;
  };
  return { impl, calls, kills };
}

let tmpDir: string;
beforeEach(async () => {
  tmpDir = await mkdtemp(join(tmpdir(), "whisper-test-"));
});
afterEach(async () => {
  await rm(tmpDir, { recursive: true, force: true });
});

const make = (spawn: ReturnType<typeof fakeSpawn>, extra: Record<string, unknown> = {}) =>
  createWhisperTranscriber({
    modelPath: "/models/ggml-base.bin",
    tmpDir,
    spawnImpl: spawn.impl as any,
    ...extra,
  });

describe("createWhisperTranscriber: video without an audio track", () => {
  it("returns an empty transcript instead of failing, and never runs whisper", async () => {
    const spawn = fakeSpawn([
      { exitCode: 234, stderr: "[out#0/wav @ 0x1] Output file does not contain any stream\nError opening output file x.wav." },
    ]);
    const text = await make(spawn).transcribe({ videoUrl: URL_OK, maxSeconds: 90 });
    expect(text).toBe("");
    expect(spawn.calls).toHaveLength(1);
    expect(await readdir(tmpDir)).toEqual([]);
  });

  it("still fails on other ffmpeg errors", async () => {
    const spawn = fakeSpawn([{ exitCode: 1, stderr: "Server returned 403 Forbidden" }]);
    await expect(make(spawn).transcribe({ videoUrl: URL_OK, maxSeconds: 90 })).rejects.toThrow(/403/);
  });
});

describe("createWhisperTranscriber", () => {
  it("builds ffmpeg and whisper args as arrays and returns the trimmed transcript", async () => {
    const s = fakeSpawn([{ writeOutput: true }, { stdout: "  Hola   mundo\n\n esto es  un test \n" }]);
    const t = make(s, { whisperBin: "/opt/whisper-cli" });
    const text = await t.transcribe({ videoUrl: URL_OK, maxSeconds: 90 });
    expect(text).toBe("Hola mundo esto es un test");
    expect(t.name).toBe("whisper-cli");

    expect(s.calls).toHaveLength(2);
    const [ff, wh] = s.calls;
    const wav = ff!.args[ff!.args.length - 1]!;
    expect(ff!.cmd).toBe("ffmpeg");
    expect(ff!.args).toEqual([
      "-nostdin", "-loglevel", "error", "-t", "90", "-i", URL_OK, "-vn", "-ac", "1", "-ar", "16000", "-f", "wav", wav,
    ]);
    expect(wav.startsWith(tmpDir)).toBe(true);
    expect(wav.endsWith(".wav")).toBe(true);
    expect(wh!.cmd).toBe("/opt/whisper-cli");
    expect(wh!.args).toEqual(["-m", "/models/ggml-base.bin", "-f", wav, "-l", "es", "-nt", "-np"]);
    expect(JSON.stringify(s.calls.map((c) => c.opts))).not.toContain('"shell":true');
  });

  it("honours language, ffmpegBin and maxSeconds", async () => {
    const s = fakeSpawn([{ writeOutput: true }, { stdout: "hello" }]);
    const t = make(s, { language: "en", ffmpegBin: "/opt/ffmpeg" });
    await t.transcribe({ videoUrl: URL_OK, maxSeconds: 30 });
    expect(s.calls[0]!.cmd).toBe("/opt/ffmpeg");
    expect(s.calls[0]!.args.slice(3, 5)).toEqual(["-t", "30"]);
    expect(s.calls[1]!.args).toContain("en");
  });

  it("refuses a disallowed URL before spawning anything", async () => {
    const s = fakeSpawn([]);
    const t = make(s);
    await expect(t.transcribe({ videoUrl: "https://evil.com/clip.mp4", maxSeconds: 90 })).rejects.toThrow(/evil\.com/);
    await expect(t.transcribe({ videoUrl: "file:///etc/passwd", maxSeconds: 90 })).rejects.toThrow();
    expect(s.calls).toHaveLength(0);
  });

  it("removes the temp wav after success", async () => {
    const s = fakeSpawn([{ writeOutput: true }, { stdout: "ok" }]);
    await make(s).transcribe({ videoUrl: URL_OK, maxSeconds: 90 });
    expect(await readdir(tmpDir)).toEqual([]);
  });

  it("removes the temp wav after a failure and never leaks the full URL", async () => {
    const s = fakeSpawn([{ writeOutput: true, exitCode: 1, stderr: `error opening ${URL_OK}: 403 Forbidden` }]);
    const err = await make(s)
      .transcribe({ videoUrl: URL_OK, maxSeconds: 90 })
      .then(() => null, (e: unknown) => e as Error);
    expect(err).toBeInstanceOf(Error);
    expect(err!.message).toContain("scontent-mia3-1.cdninstagram.com");
    expect(err!.message).toContain("403");
    expect(err!.message).not.toContain("SECRETTOKEN");
    expect(err!.message).not.toContain("secret-path");
    expect(await readdir(tmpDir)).toEqual([]);
    expect(s.calls).toHaveLength(1);
  });

  it("fails when whisper exits non-zero and still cleans up", async () => {
    const s = fakeSpawn([{ writeOutput: true }, { exitCode: 2, stderr: "model not found" }]);
    await expect(make(s).transcribe({ videoUrl: URL_OK, maxSeconds: 90 })).rejects.toThrow(/whisper.*2.*model not found/s);
    expect(await readdir(tmpDir)).toEqual([]);
  });

  it("kills a hanging process on timeout and cleans up", async () => {
    const s = fakeSpawn([{ writeOutput: true, hang: true }]);
    const err = await make(s, { timeoutMs: 20 })
      .transcribe({ videoUrl: URL_OK, maxSeconds: 90 })
      .then(() => null, (e: unknown) => e as Error);
    expect(err).toBeInstanceOf(Error);
    expect(err!.message).toMatch(/tiempo/i);
    expect(err!.message).not.toContain("SECRETTOKEN");
    expect(s.kills).toEqual(["SIGKILL"]);
    expect(s.calls).toHaveLength(1);
    expect(await readdir(tmpDir)).toEqual([]);
  });

  it("turns a spawn error (binary missing) into a clear error", async () => {
    const s = fakeSpawn([{ error: new Error("spawn ffmpeg ENOENT") }]);
    await expect(make(s).transcribe({ videoUrl: URL_OK, maxSeconds: 90 })).rejects.toThrow(/ffmpeg.*ENOENT/s);
    expect(await readdir(tmpDir)).toEqual([]);
  });

  it("returns an empty string when whisper prints nothing", async () => {
    const s = fakeSpawn([{ writeOutput: true }, { stdout: "  \n " }]);
    expect(await make(s).transcribe({ videoUrl: URL_OK, maxSeconds: 90 })).toBe("");
  });
});
