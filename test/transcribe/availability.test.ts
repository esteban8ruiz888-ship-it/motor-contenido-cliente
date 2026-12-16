import { describe, expect, it } from "vitest";
import { whisperAvailability } from "../../src/transcribe/availability.ts";

const base = { whisperBin: "whisper-cli", modelPath: "data/models/ggml-base.bin", ffmpegBin: "ffmpeg" };

describe("whisperAvailability", () => {
  it("is ok when both binaries resolve and the model exists", () => {
    const r = whisperAvailability({ ...base, which: (b) => `/usr/bin/${b}`, exists: () => true });
    expect(r).toEqual({ ok: true });
  });

  it("names the missing whisper binary", () => {
    const r = whisperAvailability({ ...base, which: (b) => (b === "whisper-cli" ? null : `/usr/bin/${b}`), exists: () => true });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.reason).toContain("whisper-cli");
      expect(r.reason).toContain("brew install whisper-cpp");
      expect(r.reason).not.toContain("ggml-base.bin");
      expect(r.reason).not.toContain("ffmpeg");
    }
  });

  it("names the missing model file", () => {
    const r = whisperAvailability({ ...base, which: (b) => `/usr/bin/${b}`, exists: () => false });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.reason).toContain("data/models/ggml-base.bin");
      expect(r.reason).not.toContain("brew install whisper-cpp");
    }
  });

  it("names the missing ffmpeg", () => {
    const r = whisperAvailability({ ...base, which: (b) => (b === "ffmpeg" ? null : `/usr/bin/${b}`), exists: () => true });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toContain("ffmpeg");
  });

  it("lists everything that is missing at once", () => {
    const r = whisperAvailability({ ...base, which: () => null, exists: () => false });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.reason).toContain("ffmpeg");
      expect(r.reason).toContain("whisper-cli");
      expect(r.reason).toContain("ggml-base.bin");
    }
  });
});
