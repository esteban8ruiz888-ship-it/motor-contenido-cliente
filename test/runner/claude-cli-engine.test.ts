import { EventEmitter } from "node:events";
import { describe, expect, it } from "vitest";
import { createClaudeCliEngine } from "../../src/runner/claude-cli-engine.ts";

type Opts = { exitCode?: number; stdout?: string; stderr?: string; hang?: boolean };

function fakeSpawn(o: Opts = {}) {
  const calls: { cmd: string; args: string[]; opts: unknown }[] = [];
  const stdinChunks: string[] = [];
  let killed = false;
  const impl = (cmd: string, args: string[], opts?: unknown) => {
    calls.push({ cmd, args, opts });
    const child = new EventEmitter() as any;
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.stdin = {
      write: (s: string) => stdinChunks.push(s),
      end: (s?: string) => {
        if (s) stdinChunks.push(s);
        if (!o.hang) {
          queueMicrotask(() => {
            if (o.stdout) child.stdout.emit("data", Buffer.from(o.stdout));
            if (o.stderr) child.stderr.emit("data", Buffer.from(o.stderr));
            child.emit("close", o.exitCode ?? 0);
          });
        }
      },
    };
    child.kill = () => {
      killed = true;
      return true;
    };
    return child;
  };
  return { impl, calls, stdin: () => stdinChunks.join(""), killed: () => killed };
}

const req = { model: "haiku", prompt: "hello", maxTurns: 1, timeoutMs: 1000 };
const envelope = JSON.stringify({ type: "result", is_error: false, result: "hi there", num_turns: 1 });

describe("createClaudeCliEngine", () => {
  it("builds the expected args with no shell and no tools", async () => {
    const s = fakeSpawn({ stdout: envelope });
    const engine = createClaudeCliEngine({ spawnImpl: s.impl as any });
    await engine.run({ ...req, system: "be brief" });
    const c = s.calls[0]!;
    expect(c.cmd).toBe("claude");
    expect(c.args).toEqual([
      "-p",
      "--output-format", "json",
      "--model", "haiku",
      "--max-turns", "1",
      "--tools", "",
      "--no-session-persistence",
      "--disable-slash-commands",
      "--safe-mode",
      "--strict-mcp-config",
      "--system-prompt", "be brief",
    ]);
    expect(JSON.stringify(c.opts)).not.toContain('"shell":true');
  });

  it("isolates every call from the user's Claude Code setup (no CLAUDE.md, MCP, skills or hooks)", async () => {
    const s = fakeSpawn({ stdout: envelope });
    await createClaudeCliEngine({ spawnImpl: s.impl as any }).run(req);
    const args = s.calls[0]!.args;
    expect(args).toContain("--safe-mode");
    expect(args).toContain("--strict-mcp-config");
    expect(args).not.toContain("--mcp-config");
    expect(args).not.toContain("--bare");
  });

  it("omits --system-prompt when none is given and honours a custom bin", async () => {
    const s = fakeSpawn({ stdout: envelope });
    await createClaudeCliEngine({ bin: "/x/claude", spawnImpl: s.impl as any }).run(req);
    expect(s.calls[0]!.cmd).toBe("/x/claude");
    expect(s.calls[0]!.args).not.toContain("--system-prompt");
  });

  it("writes the prompt to stdin, never into args", async () => {
    const s = fakeSpawn({ stdout: envelope });
    await createClaudeCliEngine({ spawnImpl: s.impl as any }).run({ ...req, prompt: "secret $(rm -rf) prompt" });
    expect(s.stdin()).toBe("secret $(rm -rf) prompt");
    expect(s.calls[0]!.args.join(" ")).not.toContain("secret");
  });

  it("parses the JSON envelope into text and turns", async () => {
    const s = fakeSpawn({ stdout: envelope });
    const out = await createClaudeCliEngine({ spawnImpl: s.impl as any }).run(req);
    expect(out).toEqual({ text: "hi there", turns: 1 });
  });

  it("rejects on a non-zero exit with stderr in the message", async () => {
    const s = fakeSpawn({ exitCode: 2, stderr: "boom" });
    await expect(createClaudeCliEngine({ spawnImpl: s.impl as any }).run(req)).rejects.toThrow(/exit code 2.*boom/s);
  });

  it("with empty stderr, a non-zero exit reports the result field of the stdout envelope", async () => {
    const s = fakeSpawn({ exitCode: 1, stdout: JSON.stringify({ is_error: true, result: "Invalid API key · Please run /login" }) });
    await expect(createClaudeCliEngine({ spawnImpl: s.impl as any }).run(req)).rejects.toThrow(/exit code 1: .*Please run \/login/s);
  });

  it("with stream-json stdout, a non-zero exit reports the error/result line, not the init line", async () => {
    const init = JSON.stringify({ type: "system", subtype: "init", session_id: "abc", tools: ["x".repeat(600)] });
    const result = JSON.stringify({ type: "result", is_error: true, result: "Credit balance is too low" });
    const s = fakeSpawn({ exitCode: 1, stdout: `${init}\n${result}\n` });
    const err = await createClaudeCliEngine({ spawnImpl: s.impl as any }).run(req).catch((e: Error) => e);
    expect((err as Error).message).toBe("claude CLI failed with exit code 1: Credit balance is too low");
  });

  it("with stream-json stdout and an error object, a non-zero exit reports its message", async () => {
    const init = JSON.stringify({ type: "system", subtype: "init" });
    const e1 = JSON.stringify({ type: "error", error: { message: "Overloaded" } });
    const s = fakeSpawn({ exitCode: 1, stdout: `${init}\n${e1}\n` });
    await expect(createClaudeCliEngine({ spawnImpl: s.impl as any }).run(req)).rejects.toThrow("claude CLI failed with exit code 1: Overloaded");
  });

  it("with empty stderr and a non-JSON stdout, a non-zero exit reports the raw stdout truncated", async () => {
    const s = fakeSpawn({ exitCode: 1, stdout: `oops ${"x".repeat(900)}` });
    const err = await createClaudeCliEngine({ spawnImpl: s.impl as any }).run(req).catch((e: Error) => e);
    expect((err as Error).message).toMatch(/exit code 1: oops x/);
    expect((err as Error).message.length).toBeLessThan(600);
  });

  it("rejects when the envelope reports an error or is not JSON", async () => {
    const bad = fakeSpawn({ stdout: JSON.stringify({ is_error: true, result: "limit reached" }) });
    await expect(createClaudeCliEngine({ spawnImpl: bad.impl as any }).run(req)).rejects.toThrow(/limit reached/);
    const junk = fakeSpawn({ stdout: "not json" });
    await expect(createClaudeCliEngine({ spawnImpl: junk.impl as any }).run(req)).rejects.toThrow(/envelope/i);
  });

  it("kills the process and rejects on timeout", async () => {
    const s = fakeSpawn({ hang: true });
    const p = createClaudeCliEngine({ spawnImpl: s.impl as any }).run({ ...req, timeoutMs: 20 });
    await expect(p).rejects.toThrow(/timed out/i);
    expect(s.killed()).toBe(true);
  });
  it("keeps text-only requests byte-identical when images is an empty list", async () => {
    const s = fakeSpawn({ stdout: envelope });
    await createClaudeCliEngine({ spawnImpl: s.impl as any }).run({ ...req, images: [] });
    expect(s.calls[0]!.args).toEqual([
      "-p",
      "--output-format", "json",
      "--model", "haiku",
      "--max-turns", "1",
      "--tools", "",
      "--no-session-persistence",
      "--disable-slash-commands",
      "--safe-mode",
      "--strict-mcp-config",
    ]);
    expect(s.stdin()).toBe("hello");
  });
});

describe("createClaudeCliEngine with images", () => {
  const img = { mediaType: "image/jpeg" as const, base64: "QUJD" };
  const resultLine = (result: string, extra: Record<string, unknown> = {}) =>
    JSON.stringify({ type: "result", is_error: false, result, num_turns: 1, ...extra });

  it("switches to stream-json in and out, with --verbose, and keeps the isolation flags", async () => {
    const s = fakeSpawn({ stdout: resultLine("ok") + "\n" });
    await createClaudeCliEngine({ spawnImpl: s.impl as any }).run({ ...req, images: [img] });
    const args = s.calls[0]!.args;
    const at = (f: string) => args[args.indexOf(f) + 1];
    expect(at("--input-format")).toBe("stream-json");
    expect(at("--output-format")).toBe("stream-json");
    expect(args).toContain("--verbose");
    expect(args).not.toContain("json");
    expect(at("--tools")).toBe("");
    expect(args).toContain("--safe-mode");
    expect(args).toContain("--strict-mcp-config");
    expect(at("--max-turns")).toBe("1");
  });

  it("writes one JSON line to stdin: images first, then the text", async () => {
    const s = fakeSpawn({ stdout: resultLine("ok") });
    await createClaudeCliEngine({ spawnImpl: s.impl as any }).run({ ...req, images: [img, { mediaType: "image/png", base64: "REVG" }] });
    const raw = s.stdin();
    expect(raw.endsWith("\n")).toBe(true);
    expect(raw.trimEnd().split("\n")).toHaveLength(1);
    expect(JSON.parse(raw)).toEqual({
      type: "user",
      message: {
        role: "user",
        content: [
          { type: "image", source: { type: "base64", media_type: "image/jpeg", data: "QUJD" } },
          { type: "image", source: { type: "base64", media_type: "image/png", data: "REVG" } },
          { type: "text", text: "hello" },
        ],
      },
    });
  });

  it("reads the last result line and skips noise", async () => {
    const out = ["not json", JSON.stringify({ type: "system" }), resultLine("first"), resultLine('{"a":1}', { num_turns: 2 })].join("\n");
    const s = fakeSpawn({ stdout: out });
    const res = await createClaudeCliEngine({ spawnImpl: s.impl as any }).run({ ...req, images: [img] });
    expect(res).toEqual({ text: '{"a":1}', turns: 2 });
  });

  it("rejects on an error result, on no result line, and on a non-zero exit", async () => {
    const bad = fakeSpawn({ stdout: resultLine("limit reached", { is_error: true }) });
    await expect(createClaudeCliEngine({ spawnImpl: bad.impl as any }).run({ ...req, images: [img] })).rejects.toThrow(/limit reached/);
    const none = fakeSpawn({ stdout: JSON.stringify({ type: "system" }) });
    await expect(createClaudeCliEngine({ spawnImpl: none.impl as any }).run({ ...req, images: [img] })).rejects.toThrow(/returned no result/);
    const crash = fakeSpawn({ exitCode: 3, stderr: "kaput" });
    await expect(createClaudeCliEngine({ spawnImpl: crash.impl as any }).run({ ...req, images: [img] })).rejects.toThrow(/exit code 3.*kaput/s);
  });
});
