import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { FINAL_VIDEO_NAME, findFinalVideo, MAX_REEL_BYTES } from "../../src/publish/final-video.ts";
import { publishingFromEnv } from "../../src/publish/setup.ts";

const FULL = { IG_GRAPH_TOKEN: "t", IG_USER_ID: "1784", IG_LOGIN: "facebook", R2_ACCOUNT_ID: "a", R2_ACCESS_KEY_ID: "k", R2_SECRET_ACCESS_KEY: "s", R2_BUCKET: "b" };

describe("publishingFromEnv", () => {
  it("is ready when Instagram and R2 variables are all present", () => {
    const s = publishingFromEnv(FULL);
    expect(s.ok).toBe(true);
  });
  it("lists every missing variable by name, never a value", () => {
    const s = publishingFromEnv({ IG_GRAPH_TOKEN: "secret-token", R2_BUCKET: "b" });
    expect(s).toEqual({ ok: false, missing: ["IG_USER_ID", "R2_ACCOUNT_ID", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY"] });
    expect(JSON.stringify(s)).not.toContain("secret-token");
  });
});

describe("findFinalVideo", () => {
  let root: string;
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "final-"));
  });
  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  const mp4 = (extra = 16) => Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from("ftypmp42"), Buffer.alloc(extra)]);

  it("finds out/edit/<id>/FINAL.mp4", async () => {
    await mkdir(join(root, "s1"), { recursive: true });
    await writeFile(join(root, "s1", FINAL_VIDEO_NAME), mp4());
    const r = await findFinalVideo(root, "s1");
    expect(r).toMatchObject({ ok: true, sizeBytes: mp4().length });
  });
  it("reports absence", async () => {
    expect(await findFinalVideo(root, "s1")).toEqual({ ok: false, reason: "missing" });
  });
  it("rejects a file that is not a video container", async () => {
    await mkdir(join(root, "s1"), { recursive: true });
    await writeFile(join(root, "s1", FINAL_VIDEO_NAME), "hello world, not a video");
    expect(await findFinalVideo(root, "s1")).toMatchObject({ ok: false, reason: "invalid" });
  });
  it("rejects ids that are not plain names", async () => {
    expect(await findFinalVideo(root, "../x")).toEqual({ ok: false, reason: "missing" });
  });
  it("knows the 300 MB reel limit", () => {
    expect(MAX_REEL_BYTES).toBe(300 * 1024 * 1024);
  });
});
