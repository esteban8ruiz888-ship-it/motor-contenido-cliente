import { describe, expect, it } from "vitest";
import { converterFor, ffmpegToJpegWith, sipsToJpeg } from "../../src/publish/jpeg.ts";

describe("JPEG conversion per operating system", () => {
  it("macOS keeps sips; every other system uses ffmpeg", () => {
    expect(converterFor("darwin")).toBe(sipsToJpeg);
    expect(converterFor("win32")).not.toBe(sipsToJpeg);
    expect(converterFor("linux")).not.toBe(sipsToJpeg);
  });

  it("ffmpeg gets the paths as separate arguments, high quality, overwriting the output", async () => {
    const calls: { file: string; args: string[] }[] = [];
    await ffmpegToJpegWith(async (file, args) => {
      calls.push({ file, args });
    })("C:\\out\\slide 1.png", "C:\\out\\slide 1.jpg");
    expect(calls).toHaveLength(1);
    expect(calls[0]!.file).toBe("ffmpeg");
    expect(calls[0]!.args).toEqual(["-y", "-v", "error", "-i", "C:\\out\\slide 1.png", "-q:v", "2", "-pix_fmt", "yuvj420p", "C:\\out\\slide 1.jpg"]);
  });

  it("a missing ffmpeg says how to fix it", async () => {
    const missing = ffmpegToJpegWith(async () => {
      throw Object.assign(new Error("spawn ffmpeg ENOENT"), { code: "ENOENT" });
    });
    await expect(missing("a.png", "a.jpg")).rejects.toThrow(/ffmpeg/);
  });
});
