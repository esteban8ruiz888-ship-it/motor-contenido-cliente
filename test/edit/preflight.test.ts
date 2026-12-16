import { describe, expect, it } from "vitest";
import { editConfigFromEnv } from "../../src/edit/config.ts";
import { editPreflight } from "../../src/edit/preflight.ts";

const config = editConfigFromEnv({});
const reason = (r: ReturnType<typeof editPreflight>) => (r.ok ? "" : r.reason);

describe("editPreflight", () => {
  it("todo presente en darwin", () => {
    expect(editPreflight({ config, platform: "darwin", isFile: () => true, pathEnv: "/usr/bin" })).toEqual({ ok: true });
  });
  it("nada presente en darwin", () => {
    const r = reason(editPreflight({ config, platform: "darwin", isFile: () => false, pathEnv: "/usr/bin" }));
    for (const s of ["ffmpeg", "whisper-cli", config.modelPath, "brew install ffmpeg whisper-cpp"]) expect(r).toContain(s);
  });
  it("nada presente en win32", () => {
    const r = reason(editPreflight({ config, platform: "win32", isFile: () => false, pathEnv: "C:\\bin", pathExt: ".EXE" }));
    expect(r).toContain("winget install Gyan.FFmpeg");
    expect(r).toContain("whisper-cli.exe");
    expect(r).toContain("WHISPER_BIN");
    expect(r).not.toContain("brew");
  });
  it("resuelve .exe con PATHEXT en Windows", () => {
    const present = new Set(["C:\\tools\\whisper-cli.EXE"]);
    const r = reason(
      editPreflight({ config, platform: "win32", isFile: (p) => present.has(p) || p === config.modelPath, pathEnv: "C:\\bin;C:\\tools", pathExt: ".COM;.EXE;.CMD" }),
    );
    expect(r).not.toContain("whisper-cli");
    expect(r).toContain("ffmpeg");
  });
  it("solo falta el modelo", () => {
    const r = reason(editPreflight({ config, platform: "darwin", isFile: (p) => p !== config.modelPath, pathEnv: "/usr/bin" }));
    expect(r).toContain("WHISPER_MODEL");
    expect(r).not.toContain("brew");
    expect(r).not.toContain("«ffmpeg»");
  });
});
