import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { findTakes } from "../../src/export/takes.ts";

const dirs: string[] = [];
async function tmp(): Promise<string> {
  const d = await mkdtemp(join(tmpdir(), "takes-"));
  dirs.push(d);
  return d;
}
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((d) => rm(d, { recursive: true, force: true })));
});

describe("findTakes", () => {
  it("lists video files only, case-insensitive, sorted by name, with sizes", async () => {
    const d = await tmp();
    await writeFile(join(d, "b.MOV"), "12345");
    await writeFile(join(d, "a.mp4"), "123");
    await writeFile(join(d, "c.M4V"), "1");
    await writeFile(join(d, "notes.txt"), "x");
    await writeFile(join(d, "clip.avi"), "x");
    const takes = await findTakes(d);
    expect(takes).toEqual([
      { path: join(d, "a.mp4"), sizeBytes: 3 },
      { path: join(d, "b.MOV"), sizeBytes: 5 },
      { path: join(d, "c.M4V"), sizeBytes: 1 },
    ]);
  });

  it("does not recurse into subdirectories", async () => {
    const d = await tmp();
    await mkdir(join(d, "sub"));
    await writeFile(join(d, "sub", "deep.mp4"), "x");
    await mkdir(join(d, "folder.mp4"));
    expect(await findTakes(d)).toEqual([]);
  });

  it("returns an empty list for a missing directory", async () => {
    const d = await tmp();
    expect(await findTakes(join(d, "nope"))).toEqual([]);
  });
});
