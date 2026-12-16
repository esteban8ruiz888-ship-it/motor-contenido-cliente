import { describe, expect, it } from "vitest";
import { slideToStoryWith, type Exec } from "../../src/publish/story-image.ts";

function fakeExec(pixel: Buffer | Error) {
  const calls: { file: string; args: readonly string[] }[] = [];
  const exec: Exec = async (file, args) => {
    calls.push({ file, args });
    if (args.includes("rawvideo")) {
      if (pixel instanceof Error) throw pixel;
      return { stdout: pixel };
    }
    return { stdout: Buffer.alloc(0) };
  };
  return { exec, calls };
}

describe("slideToStory", () => {
  it("reads the top-left pixel, then pads the slide onto a 1080x1920 canvas of that color and writes a JPEG", async () => {
    const f = fakeExec(Buffer.from([0x0a, 0xbc, 0xff]));
    await slideToStoryWith(f.exec)("/out/c1/01.png", "/out/historias/h1/story.jpg");
    expect(f.calls).toHaveLength(2);
    expect(f.calls[0]).toMatchObject({ file: "ffmpeg" });
    expect(f.calls[0]!.args).toEqual(expect.arrayContaining(["-i", "/out/c1/01.png", "-vf", "crop=1:1:0:0", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"]));
    expect(f.calls[1]).toMatchObject({ file: "ffmpeg" });
    const a = f.calls[1]!.args;
    expect(a[a.indexOf("-i") + 1]).toBe("/out/c1/01.png");
    const filter = a[a.indexOf("-vf") + 1]!;
    expect(filter).toContain("pad=1080:1920:(ow-iw)/2:(oh-ih)/2:color=0x0ABCFF");
    expect(filter).toContain("scale=1080:1920:force_original_aspect_ratio=decrease");
    expect(a.at(-1)).toBe("/out/historias/h1/story.jpg");
    expect(a).toContain("-y");
  });

  it("never goes through a shell: paths are separate arguments, even with odd characters", async () => {
    const f = fakeExec(Buffer.from([0, 0, 0]));
    await slideToStoryWith(f.exec)("/out/a b;rm -rf x/01.png", "/o/h $1/story.jpg");
    expect(f.calls[1]!.args).toContain("/out/a b;rm -rf x/01.png");
    expect(f.calls[1]!.args).toContain("/o/h $1/story.jpg");
  });

  it("fails clearly when the pixel cannot be read or ffmpeg is missing", async () => {
    await expect(slideToStoryWith(fakeExec(Buffer.from([1])).exec)("a.png", "b.jpg")).rejects.toThrow(/color/i);
    const missing = Object.assign(new Error("spawn ffmpeg ENOENT"), { code: "ENOENT" });
    await expect(slideToStoryWith(fakeExec(missing).exec)("a.png", "b.jpg")).rejects.toThrow(/ffmpeg/);
  });
});
