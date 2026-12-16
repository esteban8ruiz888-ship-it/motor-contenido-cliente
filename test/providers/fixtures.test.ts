import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { mapApifyItems } from "../../src/providers/apify.ts";
import { createFixtureProvider } from "../../src/providers/fixtures.ts";

const dir = new URL("../fixtures/apify", import.meta.url).pathname;

describe("createFixtureProvider", () => {
  const provider = createFixtureProvider(dir);

  it("costs nothing and returns the same shape as the mapper", async () => {
    expect(provider.costPerAccountUsd).toBe(0);
    const posts = await provider.fetchRecentPosts({ platform: "instagram", handle: "demo_creator_b", limit: 50 });
    const raw = JSON.parse(readFileSync(`${dir}/instagram/demo_creator_b.json`, "utf8")) as unknown[];
    expect(posts).toEqual(mapApifyItems(raw).posts);
    expect(posts).toHaveLength(8);
  });

  it("respects the limit, newest first", async () => {
    const posts = await provider.fetchRecentPosts({ platform: "instagram", handle: "demo_creator_a", limit: 3 });
    expect(posts).toHaveLength(3);
    expect(posts[0]!.publishedAt.getTime()).toBeGreaterThan(posts[2]!.publishedAt.getTime());
  });

  it("throws a clear error for an unknown handle", async () => {
    await expect(
      provider.fetchRecentPosts({ platform: "instagram", handle: "nobody", limit: 5 }),
    ).rejects.toThrow(/nobody/);
  });

  it("rejects path traversal in handle", async () => {
    await expect(
      provider.fetchRecentPosts({ platform: "instagram", handle: "../x", limit: 5 }),
    ).rejects.toThrow();
  });
});
