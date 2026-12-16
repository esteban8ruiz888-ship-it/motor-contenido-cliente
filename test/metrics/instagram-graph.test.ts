import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { createInstagramGraphProvider } from "../../src/metrics/instagram-graph.ts";
import { MediaUnavailableError } from "../../src/metrics/types.ts";

const FIX = new URL("../fixtures/instagram-graph/", import.meta.url);
const load = (name: string): string => readFileSync(new URL(name, FIX), "utf8");
const json = (body: string, status = 200) =>
  new Response(body, { status, headers: { "content-type": "application/json" } });

const TOKEN = "SECRET-TOKEN-123";

/** Routes by URL: media list, then insights per media id. */
function fakeFetch(opts: { failInsightsFor?: string[] } = {}) {
  return vi.fn(async (input: string | URL | Request, _init?: RequestInit): Promise<Response> => {
    const url = String(input);
    if (url.includes("/17900000000000001/insights")) {
      return opts.failInsightsFor?.includes("17900000000000001") ? json("{}", 400) : json(load("insights-reel.json"));
    }
    if (url.includes("/17900000000000002/insights")) {
      return opts.failInsightsFor?.includes("17900000000000002") ? json("{}", 400) : json(load("insights-carousel.json"));
    }
    if (url.includes("/insights")) return json('{"error":{"message":"unsupported"}}', 400);
    if (url.includes("/media")) return json(load("media.json"));
    return json("{}", 404);
  });
}

const make = (fetchImpl: typeof fetch, extra: { apiVersion?: string } = {}) =>
  createInstagramGraphProvider({ token: TOKEN, igUserId: "1784", fetchImpl, retry: { sleep: async () => {} }, ...extra });

describe("instagram graph provider", () => {
  it("maps the fixture: basic counts plus insights", async () => {
    const posts = await make(fakeFetch() as unknown as typeof fetch).fetchOwnPosts({ limit: 10 });
    const reel = posts.find((p) => p.externalId === "17900000000000001")!;
    expect(reel).toMatchObject({
      url: "https://www.instagram.com/reel/GrA1/",
      kind: "reel",
      likes: 310,
      comments: 14,
      views: 5200,
      reach: 4100,
      saves: 40,
      shares: 22,
    });
    expect(reel.publishedAt.toISOString()).toBe("2026-11-01T10:00:00.000Z");
    expect(reel.caption).toContain("#mc-abcd1234");

    const carousel = posts.find((p) => p.externalId === "17900000000000002")!;
    expect(carousel.kind).toBe("carousel");
    expect(carousel).toMatchObject({ views: 2600, reach: 2100, saves: 61, likes: 120 });
    expect(carousel.shares).toBeUndefined(); // malformed value is dropped, not fatal
  });

  it("keeps a media item whose insights are unavailable, with basic counts and empty caption", async () => {
    const posts = await make(fakeFetch() as unknown as typeof fetch).fetchOwnPosts({ limit: 10 });
    const image = posts.find((p) => p.externalId === "17900000000000003")!;
    expect(image).toMatchObject({ kind: "image", caption: "" });
    expect(image.likes).toBeUndefined(); // "n/a" tolerated
    expect(image.views).toBeUndefined();
  });

  it("skips media without id/timestamp and returns the rest newest first", async () => {
    const posts = await make(fakeFetch() as unknown as typeof fetch).fetchOwnPosts({ limit: 10 });
    expect(posts.map((p) => p.externalId)).toEqual(["17900000000000003", "17900000000000002", "17900000000000001"]);
  });

  it("still returns a media item when its insights call fails", async () => {
    const f = fakeFetch({ failInsightsFor: ["17900000000000001"] });
    const posts = await make(f as unknown as typeof fetch).fetchOwnPosts({ limit: 10 });
    const reel = posts.find((p) => p.externalId === "17900000000000001")!;
    expect(reel).toMatchObject({ likes: 310, comments: 14 });
    expect(reel.views).toBeUndefined();
    expect(reel.reach).toBeUndefined();
  });

  it("still returns a media item when the insights call throws", async () => {
    const f = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes("/insights")) throw new Error("socket hang up");
      return json(load("media.json"));
    });
    const posts = await make(f as unknown as typeof fetch).fetchOwnPosts({ limit: 10 });
    expect(posts).toHaveLength(3);
  });

  it("sends the token as the documented access_token query parameter, without an Authorization header", async () => {
    const f = fakeFetch();
    await make(f as unknown as typeof fetch).fetchOwnPosts({ limit: 10 });
    expect(f.mock.calls.length).toBeGreaterThan(1);
    for (const [input, init] of f.mock.calls) {
      expect(new URL(String(input)).searchParams.get("access_token")).toBe(TOKEN);
      expect(new Headers(init?.headers).get("authorization")).toBeNull();
    }
  });

  it("defaults to the Instagram Login host and can use the Facebook Login host", async () => {
    const a = fakeFetch();
    await make(a as unknown as typeof fetch).fetchOwnPosts({ limit: 10 });
    expect(String(a.mock.calls[0]?.[0])).toMatch(/^https:\/\/graph\.instagram\.com\//);
    const b = fakeFetch();
    await createInstagramGraphProvider({
      token: TOKEN,
      igUserId: "1784",
      fetchImpl: b as unknown as typeof fetch,
      login: "facebook",
    }).fetchOwnPosts({ limit: 10 });
    expect(String(b.mock.calls[0]?.[0])).toMatch(/^https:\/\/graph\.facebook\.com\//);
  });

  it("follows media pagination with the after cursor until the limit is met", async () => {
    const calls: string[] = [];
    const f = vi.fn(async (input: string | URL | Request) => {
      const url = new URL(String(input));
      calls.push(String(input));
      if (url.pathname.endsWith("/insights")) return json('{"data":[]}');
      const after = url.searchParams.get("after");
      const mk = (id: string, day: string, next: boolean) =>
        JSON.stringify({
          data: [{ id, media_type: "IMAGE", timestamp: `2026-11-${day}T10:00:00+0000`, permalink: `https://x/${id}` }],
          paging: { cursors: { after: next ? "C2" : "C3" }, ...(next ? { next: "https://ignored.example/next" } : {}) },
        });
      return json(after === "C2" ? mk("m2", "02", false) : mk("m1", "03", true));
    });
    const posts = await make(f as unknown as typeof fetch).fetchOwnPosts({ limit: 10 });
    expect(posts.map((p) => p.externalId)).toEqual(["m1", "m2"]);
    const mediaCalls = calls.filter((c) => !c.includes("/insights"));
    expect(mediaCalls).toHaveLength(2);
    // The next page is built from the cursor on our own host, never from the response's next URL.
    expect(mediaCalls.every((c) => c.startsWith("https://graph.instagram.com/"))).toBe(true);
    expect(mediaCalls[1]).toContain("after=C2");
  });

  it("redacts the token when a failure message contains the request URL", async () => {
    const f = vi.fn(async (input: string | URL | Request) => {
      throw new Error(`fetch failed for ${String(input)}`);
    });
    const err = await make(f as unknown as typeof fetch)
      .fetchOwnPosts({ limit: 5 })
      .catch((e: unknown) => e as Error);
    expect((err as Error).message).toContain("fetch failed");
    expect((err as Error).message).not.toContain(TOKEN);
  });

  it("passes the limit and uses the configured API version", async () => {
    const f = fakeFetch();
    await make(f as unknown as typeof fetch, { apiVersion: "v99.0" }).fetchOwnPosts({ limit: 7 });
    const first = String(f.mock.calls[0]?.[0]);
    expect(first).toContain("/v99.0/1784/media");
    expect(first).toContain("limit=7");
  });

  it("does not leak the token in error messages (HTTP failure)", async () => {
    const f = vi.fn(async () => json(`{"error":{"message":"bad ${TOKEN}"}}`, 401));
    const err = await make(f as unknown as typeof fetch)
      .fetchOwnPosts({ limit: 5 })
      .catch((e: unknown) => e as Error);
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).toMatch(/401/);
    expect((err as Error).message).not.toContain(TOKEN);
  });

  it("does not leak the token when fetch itself throws", async () => {
    const f = vi.fn(async () => {
      throw new Error(`connect failed with ${TOKEN}`);
    });
    const err = await make(f as unknown as typeof fetch)
      .fetchOwnPosts({ limit: 5 })
      .catch((e: unknown) => e as Error);
    expect((err as Error).message).not.toContain(TOKEN);
  });

  it("rejects a media response without a data array", async () => {
    const f = vi.fn(async () => json('{"nope":1}'));
    await expect(make(f as unknown as typeof fetch).fetchOwnPosts({ limit: 5 })).rejects.toThrow(/data/);
  });
});

describe("instagram graph comments", () => {
  const commentsFetch = () =>
    vi.fn(async (input: string | URL | Request, _init?: RequestInit): Promise<Response> => {
      const url = new URL(String(input));
      if (!url.pathname.endsWith("/17900000000000001/comments")) return json("{}", 404);
      return json(load(url.searchParams.get("after") === "CURSOR2" ? "comments-page2.json" : "comments-page1.json"));
    });

  it("maps the fixture, drops malformed comments and reads the commenter from from.username too", async () => {
    const provider = make(commentsFetch() as unknown as typeof fetch);
    const comments = await provider.fetchComments!({ externalId: "17900000000000001", limit: 100 });
    expect(comments.map((c) => c.id)).toEqual([
      "18000000000000001",
      "18000000000000002",
      "18000000000000005",
      "18000000000000006",
    ]);
    expect(comments[0]).toMatchObject({ text: "PH por favor!", username: "ana_admin" });
    expect(comments[0]!.timestamp.toISOString()).toBe("2026-11-05T12:00:00.000Z");
    expect(comments[3]!.username).toBe("sofia");
  });

  it("paginates with the after cursor on its own host and stops at the limit", async () => {
    const f = commentsFetch();
    const provider = make(f as unknown as typeof fetch);
    const all = await provider.fetchComments!({ externalId: "17900000000000001", limit: 100 });
    expect(all).toHaveLength(4);
    expect(f).toHaveBeenCalledTimes(2);
    expect(String(f.mock.calls[1]?.[0])).toMatch(/^https:\/\/graph\.instagram\.com\/.*after=CURSOR2/);

    const g = commentsFetch();
    const two = await make(g as unknown as typeof fetch).fetchComments!({ externalId: "17900000000000001", limit: 2 });
    expect(two).toHaveLength(2);
    expect(g).toHaveBeenCalledTimes(1);
  });

  it("requests the documented fields and sends the token only as access_token", async () => {
    const f = commentsFetch();
    await make(f as unknown as typeof fetch).fetchComments!({ externalId: "17900000000000001", limit: 100 });
    const first = new URL(String(f.mock.calls[0]?.[0]));
    expect(first.searchParams.get("fields")).toBe("id,text,timestamp,username");
    expect(first.searchParams.get("access_token")).toBe(TOKEN);
    expect(new Headers(f.mock.calls[0]?.[1]?.headers).get("authorization")).toBeNull();
  });

  it("reports an archived or deleted post (code 100, subcode 33) as MediaUnavailableError", async () => {
    const gone = vi.fn(async () =>
      json(`{"error":{"message":"Unsupported get request. Object with ID '9' does not exist","type":"GraphMethodException","code":100,"error_subcode":33}}`, 400),
    );
    const err = await make(gone as unknown as typeof fetch).fetchComments!({ externalId: "9", limit: 5 }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(MediaUnavailableError);

    const other = vi.fn(async () => json(`{"error":{"message":"Invalid parameter","code":100}}`, 400));
    const err2 = await make(other as unknown as typeof fetch).fetchComments!({ externalId: "9", limit: 5 }).catch((e: unknown) => e);
    expect(err2).not.toBeInstanceOf(MediaUnavailableError);
    expect(String(err2)).toMatch(/HTTP 400/);
  });

  it("does not leak the token in comment errors", async () => {
    const http = vi.fn(async () => json(`{"error":"bad ${TOKEN}"}`, 403));
    const e1 = await make(http as unknown as typeof fetch)
      .fetchComments!({ externalId: "1", limit: 5 })
      .catch((e: unknown) => e as Error);
    expect((e1 as Error).message).toMatch(/403/);
    expect((e1 as Error).message).not.toContain(TOKEN);
    const thrown = vi.fn(async (input: string | URL | Request) => {
      throw new Error(`boom ${String(input)}`);
    });
    const e2 = await make(thrown as unknown as typeof fetch)
      .fetchComments!({ externalId: "1", limit: 5 })
      .catch((e: unknown) => e as Error);
    expect((e2 as Error).message).not.toContain(TOKEN);
  });
});

describe("network resilience (reads)", () => {
  it("retries a read that failed with HTTP 503 and passes a timeout signal", async () => {
    let n = 0;
    const signals: unknown[] = [];
    const f = vi.fn(async (_input: string | URL | Request, init?: RequestInit) => {
      signals.push(init?.signal);
      if (n++ === 0) return json("{}", 503);
      return json(JSON.stringify({ followers_count: 12, media_count: 3 }));
    });
    expect(await make(f as unknown as typeof fetch).fetchFollowerCount!()).toBe(12);
    expect(f).toHaveBeenCalledTimes(2);
    expect(signals[0]).toBeInstanceOf(AbortSignal);
  });
});
