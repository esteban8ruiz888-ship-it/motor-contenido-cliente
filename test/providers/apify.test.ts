import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { createApifyProvider, mapApifyItems } from "../../src/providers/apify.ts";

const FIX = new URL("../fixtures/apify/instagram/", import.meta.url);
const rawA = JSON.parse(readFileSync(new URL("demo_creator_a.json", FIX), "utf8")) as unknown[];

const okResponse = (body: unknown) =>
  new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });

describe("mapApifyItems", () => {
  it("maps the fixture and counts nothing as skipped", () => {
    const { posts, skipped } = mapApifyItems(rawA);
    expect(posts).toHaveLength(9);
    expect(skipped).toBe(0);
  });

  it("maps fields of the first post", () => {
    const p = mapApifyItems(rawA).posts[0]!;
    expect(p).toMatchObject({
      externalId: "91001",
      url: "https://www.instagram.com/reel/Ax001/",
      kind: "reel",
      views: 5200,
      likes: 310,
      comments: 14,
      durationS: 28.4,
    });
    expect(p.caption).toContain("Demo caption");
    expect(p.publishedAt).toBeInstanceOf(Date);
    expect(p.publishedAt.toISOString()).toBe("2026-10-29T12:00:00.000Z");
  });

  it("maps types to kinds, pinned flag and the outlier", () => {
    const { posts } = mapApifyItems(rawA);
    expect(posts.map((p) => p.kind)).toEqual([
      "reel", "reel", "carousel", "reel", "reel", "image", "reel", "reel", "reel",
    ]);
    expect(posts.find((p) => p.isPinned)?.externalId).toBe("91008");
    const outlier = posts.find((p) => p.externalId === "91005")!;
    expect(outlier.comments).toBeGreaterThan(50);
    expect(outlier.durationS).toBeGreaterThan(12);
    expect(posts.some((p) => (p.durationS ?? 99) < 12)).toBe(true);
  });

  it("falls back to shortCode id and videoPlayCount, tolerates missing fields", () => {
    const { posts, skipped } = mapApifyItems([
      { shortCode: "Zz1", timestamp: "2026-10-01T00:00:00Z", videoPlayCount: 10, type: "Video" },
    ]);
    expect(skipped).toBe(0);
    expect(posts[0]).toMatchObject({ externalId: "Zz1", views: 10, kind: "video", caption: "" });
  });

  it("identifies carousels by productType and ignores hidden likes (-1)", () => {
    const { posts } = mapApifyItems([
      { id: "1", timestamp: "2026-10-01T00:00:00.000Z", productType: "carousel_container", likesCount: -1, commentsCount: 4 },
    ]);
    expect(posts[0]!.kind).toBe("carousel");
    expect(posts[0]!.likes).toBeUndefined();
    expect(posts[0]!.comments).toBe(4);
  });

  it("keeps videoUrl when present and leaves it undefined otherwise", () => {
    const { posts } = mapApifyItems(rawA);
    expect(posts.find((p) => p.externalId === "91005")?.videoUrl).toMatch(/^https:\/\/.+\.cdninstagram\.com\//);
    expect(posts.find((p) => p.externalId === "91007")?.videoUrl).toMatch(/^https:\/\//);
    expect(posts.find((p) => p.externalId === "91001")?.videoUrl).toBeUndefined();
    expect(posts.find((p) => p.externalId === "91001")).not.toHaveProperty("videoUrl");
  });

  it("keeps the fixture carousel documented as Sidecar + carousel_container", () => {
    const sidecar = rawA.find((r) => (r as { type?: string }).type === "Sidecar") as { productType?: string };
    expect(sidecar.productType).toBe("carousel_container");
  });

  it("skips invalid items and counts them", () => {
    const { posts, skipped } = mapApifyItems([
      ...rawA.slice(0, 2),
      null,
      "garbage",
      { id: "x1", timestamp: "not-a-date" },
      { caption: "no id at all", timestamp: "2026-10-01T00:00:00Z" },
      { id: "x2" },
    ]);
    expect(posts).toHaveLength(2);
    expect(skipped).toBe(5);
  });
});

describe("createApifyProvider", () => {
  it("sends the token in a header, never in the URL", async () => {
    const fetchImpl = vi.fn(async () => okResponse(rawA));
    const provider = createApifyProvider({ token: "SECRET-TOKEN", fetchImpl });
    const posts = await provider.fetchRecentPosts({ platform: "instagram", handle: "demo_creator_a", limit: 20 });
    expect(posts).toHaveLength(9);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(String(url)).not.toContain("SECRET-TOKEN");
    expect(String(url)).toContain("/v2/actors/apify~instagram-scraper/run-sync-get-dataset-items");
    expect(String(url)).not.toContain("/acts/");
    const sent = JSON.parse(String(init.body)) as Record<string, unknown>;
    expect(sent).toMatchObject({
      directUrls: ["https://www.instagram.com/demo_creator_a/"],
      resultsType: "posts",
      resultsLimit: 20,
    });
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer SECRET-TOKEN");
    expect(init.method).toBe("POST");
    expect(String(init.body)).toContain("demo_creator_a");
  });

  it("uses a custom actor id", async () => {
    const fetchImpl = vi.fn(async () => okResponse([]));
    const provider = createApifyProvider({ token: "t", fetchImpl, actorId: "me~my-actor" });
    await provider.fetchRecentPosts({ platform: "instagram", handle: "h", limit: 5 });
    expect(String((fetchImpl.mock.calls[0] as unknown[])[0])).toContain("me~my-actor");
  });

  it("throws a clear error on non-2xx without leaking the token", async () => {
    const fetchImpl = vi.fn(async () => new Response("denied for SECRET-TOKEN", { status: 401 }));
    const provider = createApifyProvider({ token: "SECRET-TOKEN", fetchImpl });
    const err = await provider
      .fetchRecentPosts({ platform: "instagram", handle: "h", limit: 5 })
      .then(() => null, (e: unknown) => e as Error);
    expect(err).toBeInstanceOf(Error);
    expect(err!.message).toContain("401");
    expect(err!.message).not.toContain("SECRET-TOKEN");
  });

  it("accepts 201 (the documented success status) and explains 408 run timeouts", async () => {
    const created = createApifyProvider({
      token: "t",
      fetchImpl: async () => new Response(JSON.stringify(rawA), { status: 201 }),
    });
    expect(await created.fetchRecentPosts({ platform: "instagram", handle: "h", limit: 20 })).toHaveLength(9);
    const slow = createApifyProvider({ token: "t", fetchImpl: async () => new Response("", { status: 408 }) });
    await expect(slow.fetchRecentPosts({ platform: "instagram", handle: "h", limit: 5 })).rejects.toThrow(/300 ?s/);
  });

  it("rejects unsupported platforms and non-array bodies", async () => {
    const provider = createApifyProvider({ token: "t", fetchImpl: async () => okResponse({ nope: 1 }) });
    await expect(provider.fetchRecentPosts({ platform: "tiktok", handle: "h", limit: 5 })).rejects.toThrow(/instagram/i);
    await expect(provider.fetchRecentPosts({ platform: "instagram", handle: "h", limit: 5 })).rejects.toThrow(/array/i);
  });

  it("exposes name and cost", () => {
    const provider = createApifyProvider({ token: "t", fetchImpl: async () => okResponse([]) });
    expect(provider.name).toBe("apify");
    expect(provider.costPerAccountUsd).toBeGreaterThan(0);
  });
});

describe("apify network resilience", () => {
  it("retries a 502 / network error on the run-sync call, without real waiting, and keeps a long timeout", async () => {
    let n = 0;
    const waits: number[] = [];
    const signals: (AbortSignal | null | undefined)[] = [];
    const fetchImpl = async (_u: string | URL | Request, init?: RequestInit) => {
      signals.push(init?.signal);
      n++;
      if (n === 1) throw new TypeError("fetch failed");
      if (n === 2) return new Response("", { status: 502 });
      return new Response(JSON.stringify(rawA), { status: 201 });
    };
    const p = createApifyProvider({ token: "t", fetchImpl: fetchImpl as typeof fetch, retry: { sleep: async (ms) => void waits.push(ms) } });
    expect(await p.fetchRecentPosts({ platform: "instagram", handle: "h", limit: 20 })).toHaveLength(9);
    expect(n).toBe(3);
    expect(waits).toEqual([2000, 5000]);
    expect(signals[0]).toBeInstanceOf(AbortSignal);
  });

  it("does not retry the 408 sync-limit answer", async () => {
    let n = 0;
    const p = createApifyProvider({ token: "t", fetchImpl: (async () => (n++, new Response("", { status: 408 }))) as typeof fetch, retry: { sleep: async () => {} } });
    await expect(p.fetchRecentPosts({ platform: "instagram", handle: "h", limit: 5 })).rejects.toThrow(/408/);
    expect(n).toBe(1);
  });
});
