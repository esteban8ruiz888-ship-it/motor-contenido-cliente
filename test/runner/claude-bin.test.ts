import { describe, expect, it } from "vitest";
import { claudeBin } from "../../src/runner/claude-cli-engine.ts";

describe("claudeBin", () => {
  it("defaults to claude on the PATH (claude.exe on Windows is found without a shell)", () => {
    expect(claudeBin({})).toBe("claude");
  });

  it("CLAUDE_BIN overrides it, trimmed", () => {
    expect(claudeBin({ CLAUDE_BIN: "  C:\\Users\\ana\\.local\\bin\\claude.exe " })).toBe("C:\\Users\\ana\\.local\\bin\\claude.exe");
    expect(claudeBin({ CLAUDE_BIN: "   " })).toBe("claude");
  });
});
