import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { COVER_NAME, MAX_COVER_BYTES, findCover } from "../../src/publish/final-video.ts";

let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "cover-"));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(100, 1)]);
async function put(id: string, bytes: Buffer): Promise<void> {
  await mkdir(join(root, id), { recursive: true });
  await writeFile(join(root, id, COVER_NAME), bytes);
}

describe("findCover", () => {
  it("accepts a JPEG next to the video", async () => {
    await put("s1", jpeg);
    const r = await findCover(root, "s1");
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.sizeBytes).toBe(jpeg.length);
  });

  it("is missing when there is no file", async () => {
    expect(await findCover(root, "s1")).toEqual({ ok: false, reason: "missing" });
  });

  it("rejects a file that is not a JPEG, in Spanish", async () => {
    await put("s1", Buffer.from("\x89PNG\r\n\x1a\n and more bytes"));
    const r = await findCover(root, "s1");
    expect(r).toMatchObject({ ok: false, reason: "invalid" });
    if (!r.ok && r.reason === "invalid") expect(r.message).toContain("JPEG");
  });

  it("rejects a cover over 8 MB", async () => {
    await put("s1", Buffer.concat([jpeg, Buffer.alloc(MAX_COVER_BYTES)]));
    const r = await findCover(root, "s1");
    expect(r).toMatchObject({ ok: false, reason: "invalid" });
    if (!r.ok && r.reason === "invalid") expect(r.message).toContain("8 MB");
  });

  it("treats traversal ids and symlinks out of the root as missing", async () => {
    await put("s1", jpeg);
    expect(await findCover(join(root, "s1"), "..")).toEqual({ ok: false, reason: "missing" });
    expect(await findCover(root, "../s1")).toEqual({ ok: false, reason: "missing" });
    expect(await findCover(root, "a/b")).toEqual({ ok: false, reason: "missing" });
    const outside = await mkdtemp(join(tmpdir(), "outside-"));
    try {
      await writeFile(join(outside, "x.jpg"), jpeg);
      await mkdir(join(root, "evil"));
      await symlink(join(outside, "x.jpg"), join(root, "evil", COVER_NAME));
      expect(await findCover(root, "evil")).toEqual({ ok: false, reason: "missing" });
    } finally {
      await rm(outside, { recursive: true, force: true });
    }
  });
});
