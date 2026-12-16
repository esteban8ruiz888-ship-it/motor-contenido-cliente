import { describe, expect, it } from "vitest";
import { createInstagramPublisher, isAllowedPublishRequest, PublishError, type PublishHooks } from "../../src/publish/instagram-publish.ts";

const TOKEN = "EAAB-secret-token";
const IG = "17841400000000000";
const PRESIGNED = "https://acc.r2.cloudflarestorage.com/b/k.mp4?X-Amz-Signature=deadbeef&X-Amz-Credential=AKID";

describe("isAllowedPublishRequest", () => {
  const ok = (method: string, path: string, fields?: string) => isAllowedPublishRequest({ method, path, igUserId: IG, fields });
  it("allows the two POST edges of the own user", () => {
    expect(ok("POST", `${IG}/media`)).toBe(true);
    expect(ok("POST", `${IG}/media_publish`)).toBe(true);
  });
  it("allows reading a numeric container only with the two known field sets", () => {
    expect(ok("GET", "17900000000000001", "status_code,status")).toBe(true);
    expect(ok("GET", "17900000000000001", "permalink")).toBe(true);
    expect(ok("GET", "17900000000000001", "insights")).toBe(false);
    expect(ok("GET", "17900000000000001")).toBe(false);
  });
  it("rejects other users, other edges, other methods and path tricks", () => {
    expect(ok("POST", "999/media")).toBe(false);
    expect(ok("GET", `${IG}/media`, "status_code,status")).toBe(false);
    expect(ok("DELETE", `${IG}/media`)).toBe(false);
    expect(ok("POST", `${IG}/media/../../me/adaccounts`)).toBe(false);
    expect(ok("POST", "act_123/adsets")).toBe(false);
    expect(ok("POST", `${IG}/comments`)).toBe(false);
    expect(ok("POST", "17900000000000001")).toBe(false);
    expect(ok("POST", `${IG}/media?x=1`)).toBe(false);
    expect(ok("POST", `${IG}/media_publish/`)).toBe(false);
  });
});

interface Call {
  method: string;
  url: string;
  body: URLSearchParams | null;
  headers: Record<string, string>;
}

function harness(script: (call: Call, n: number) => unknown, opts: { login?: "facebook" | "instagram" } = {}) {
  const calls: Call[] = [];
  const sleeps: number[] = [];
  let clock = 0;
  const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
    const call: Call = { method: init?.method ?? "GET", url: String(url), body: init?.body ? new URLSearchParams(String(init.body)) : null, headers: (init?.headers ?? {}) as Record<string, string> };
    calls.push(call);
    const out = script(call, calls.length - 1);
    if (out instanceof Response) return out;
    return new Response(JSON.stringify(out), { status: 200 });
  }) as typeof fetch;
  const publisher = createInstagramPublisher({
    token: TOKEN,
    igUserId: IG,
    login: opts.login ?? "facebook",
    fetchImpl,
    sleep: async (ms) => {
      sleeps.push(ms);
      clock += ms;
    },
    nowMs: () => clock,
  });
  return { calls, sleeps, publisher };
}

const reelScript = (statuses: string[]) => {
  let polls = 0;
  return (c: Call) => {
    if (c.method === "POST" && c.url.endsWith(`/${IG}/media`)) return { id: "111" };
    if (c.method === "GET" && c.url.includes("/111?") && c.url.includes("status_code")) {
      const s = statuses[Math.min(polls++, statuses.length - 1)]!;
      return s === "ERROR" ? { status_code: "ERROR", status: "Error: 2207026 unsupported format" } : { status_code: s };
    }
    if (c.method === "POST" && c.url.endsWith("/media_publish")) return { id: "999" };
    if (c.method === "GET" && c.url.includes("/999?")) return { permalink: "https://www.instagram.com/reel/abc/" };
    return new Response("{}", { status: 500 });
  };
};

describe("publishReel", () => {
  it("creates the container, waits for FINISHED and publishes", async () => {
    const h = harness(reelScript(["IN_PROGRESS", "IN_PROGRESS", "FINISHED"]));
    const r = await h.publisher.publishReel({ videoUrl: PRESIGNED, caption: "Hola #ia" });
    expect(r).toEqual({ mediaId: "999", permalink: "https://www.instagram.com/reel/abc/" });
    const create = h.calls[0]!;
    expect(create.method).toBe("POST");
    expect(create.url).toBe(`https://graph.facebook.com/v27.0/${IG}/media`);
    expect(create.url).not.toContain(TOKEN);
    expect(Object.fromEntries(create.body!)).toMatchObject({ media_type: "REELS", video_url: PRESIGNED, caption: "Hola #ia", share_to_feed: "true", access_token: TOKEN });
    const publish = h.calls.find((c) => c.url.endsWith("/media_publish"))!;
    expect(Object.fromEntries(publish.body!)).toMatchObject({ creation_id: "111", access_token: TOKEN });
    expect(h.sleeps.length).toBe(2);
    expect(h.sleeps[1]!).toBeGreaterThan(h.sleeps[0]!);
  });

  it("sends cover_url only when a cover is given", async () => {
    const withCover = harness(reelScript(["FINISHED"]));
    await withCover.publisher.publishReel({ videoUrl: PRESIGNED, caption: "x", coverUrl: "https://r2.example/c.jpg?sig" });
    expect(Object.fromEntries(withCover.calls[0]!.body!)).toMatchObject({ media_type: "REELS", cover_url: "https://r2.example/c.jpg?sig" });
    const without = harness(reelScript(["FINISHED"]));
    await without.publisher.publishReel({ videoUrl: PRESIGNED, caption: "x" });
    expect(Object.fromEntries(without.calls[0]!.body!)).not.toHaveProperty("cover_url");
  });

  it("fails on ERROR with Meta's message and never publishes", async () => {
    const h = harness(reelScript(["IN_PROGRESS", "ERROR"]));
    const err = await h.publisher.publishReel({ videoUrl: PRESIGNED, caption: "x" }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(PublishError);
    expect((err as PublishError).code).toBe("processing_error");
    expect((err as Error).message).toContain("2207026");
    expect(h.calls.some((c) => c.url.endsWith("/media_publish"))).toBe(false);
  });

  it("fails with a timeout after about ten minutes of IN_PROGRESS", async () => {
    const h = harness(reelScript(["IN_PROGRESS"]));
    const err = await h.publisher.publishReel({ videoUrl: PRESIGNED, caption: "x" }).catch((e: unknown) => e);
    expect((err as PublishError).code).toBe("timeout");
    expect(h.sleeps.reduce((a, b) => a + b, 0)).toBeGreaterThanOrEqual(600_000);
    expect(h.sleeps.reduce((a, b) => a + b, 0)).toBeLessThan(660_000);
    expect(h.calls.some((c) => c.url.endsWith("/media_publish"))).toBe(false);
  });

  it("treats EXPIRED as a processing error", async () => {
    const h = harness(reelScript(["EXPIRED"]));
    const err = await h.publisher.publishReel({ videoUrl: PRESIGNED, caption: "x" }).catch((e: unknown) => e);
    expect((err as PublishError).code).toBe("processing_error");
  });

  it("still succeeds when the permalink lookup fails", async () => {
    const base = reelScript(["FINISHED"]);
    const h = harness((c, n) => (c.url.includes("/999?") ? new Response("{}", { status: 500 }) : base(c)));
    expect(await h.publisher.publishReel({ videoUrl: PRESIGNED, caption: "x" })).toEqual({ mediaId: "999", permalink: null });
  });

  it("shows Meta's message without the token or the presigned query", async () => {
    const h = harness(() => new Response(JSON.stringify({ error: { message: `Invalid token ${TOKEN} for ${PRESIGNED}`, code: 190 } }), { status: 400 }));
    const err = (await h.publisher.publishReel({ videoUrl: PRESIGNED, caption: "x" }).catch((e: unknown) => e)) as PublishError;
    expect(err.code).toBe("meta_error");
    expect(err.message).toContain("Invalid token");
    expect(err.message).not.toContain(TOKEN);
    expect(err.message).not.toContain("X-Amz-Signature");
    expect(err.message).not.toContain("deadbeef");
  });

  it("reports a network failure without leaking the URL", async () => {
    const publisher = createInstagramPublisher({
      token: TOKEN,
      igUserId: IG,
      fetchImpl: (async () => {
        throw new Error(`connect ECONNRESET ${PRESIGNED} ${TOKEN}`);
      }) as typeof fetch,
      sleep: async () => {},
      nowMs: () => 0,
    });
    const err = (await publisher.publishReel({ videoUrl: PRESIGNED, caption: "x" }).catch((e: unknown) => e)) as Error;
    expect(err.message).not.toContain(TOKEN);
    expect(err.message).not.toContain("deadbeef");
  });

  it("uses the instagram host for Instagram Login", async () => {
    const h = harness(reelScript(["FINISHED"]), { login: "instagram" });
    await h.publisher.publishReel({ videoUrl: PRESIGNED, caption: "x" });
    expect(h.calls[0]!.url.startsWith("https://graph.instagram.com/")).toBe(true);
  });
});

const IMG = (n: number) => `https://acc.r2.cloudflarestorage.com/b/${n}.jpg?X-Amz-Signature=s${n}`;

function carouselScript(finishedAfter = 0) {
  let childId = 200;
  const polls = new Map<string, number>();
  return (c: Call) => {
    if (c.method === "POST" && c.url.endsWith(`/${IG}/media`)) {
      return c.body!.get("is_carousel_item") === "true" ? { id: String(childId++) } : { id: "300" };
    }
    if (c.method === "GET" && c.url.includes("status_code")) {
      const id = /\/(\d+)\?/.exec(c.url)![1]!;
      const n = (polls.get(id) ?? 0) + 1;
      polls.set(id, n);
      return { status_code: n > finishedAfter ? "FINISHED" : "IN_PROGRESS" };
    }
    if (c.url.endsWith("/media_publish")) return { id: "888" };
    return { permalink: "https://www.instagram.com/p/xyz/" };
  };
}

describe("publishCarousel", () => {
  it("creates children in order, then the parent with comma-joined ids, then publishes", async () => {
    const h = harness(carouselScript(1));
    const r = await h.publisher.publishCarousel({ imageUrls: [IMG(1), IMG(2), IMG(3)], caption: "Cap" });
    expect(r.mediaId).toBe("888");
    const posts = h.calls.filter((c) => c.method === "POST");
    const children = posts.slice(0, 3);
    expect(children.map((c) => c.body!.get("image_url"))).toEqual([IMG(1), IMG(2), IMG(3)]);
    for (const c of children) {
      expect(c.body!.get("is_carousel_item")).toBe("true");
      expect(c.body!.has("caption")).toBe(false);
    }
    const parent = posts[3]!;
    expect(Object.fromEntries(parent.body!)).toMatchObject({ media_type: "CAROUSEL", children: "200,201,202", caption: "Cap" });
    expect(Object.fromEntries(posts[4]!.body!)).toMatchObject({ creation_id: "300" });
    // Parent is created only after every child is ready.
    const lastChildPoll = Math.max(...h.calls.map((c, i) => (c.method === "GET" && /\/20[0-2]\?/.test(c.url) ? i : -1)));
    expect(h.calls.indexOf(parent)).toBeGreaterThan(lastChildPoll);
  });

  it.each([0, 1, 21])("rejects %i images before any request", async (n) => {
    const h = harness(carouselScript());
    const urls = Array.from({ length: n }, (_, i) => IMG(i));
    const err = (await h.publisher.publishCarousel({ imageUrls: urls, caption: "x" }).catch((e: unknown) => e)) as PublishError;
    expect(err.code).toBe("invalid");
    expect(h.calls).toHaveLength(0);
  });

  it("accepts the 2 and 20 limits", async () => {
    for (const n of [2, 20]) {
      const h = harness(carouselScript());
      await expect(h.publisher.publishCarousel({ imageUrls: Array.from({ length: n }, (_, i) => IMG(i)), caption: "x" })).resolves.toMatchObject({ mediaId: "888" });
    }
  });
});

describe("Graph GETs authenticate with a header, not the query string", () => {
  it("sends Authorization: Bearer and keeps the token out of every GET URL", async () => {
    const h = harness(reelScript(["FINISHED"]));
    await h.publisher.publishReel({ videoUrl: PRESIGNED, caption: "x" });
    const gets = h.calls.filter((c) => c.method === "GET");
    expect(gets.length).toBeGreaterThan(0);
    for (const g of gets) {
      expect(g.headers.authorization).toBe(`Bearer ${TOKEN}`);
      expect(g.url).not.toContain(TOKEN);
      expect(g.url).not.toContain("access_token");
    }
  });
});

describe("hooks", () => {
  it("saves the container id before media_publish and refreshes progress on every poll", async () => {
    const order: string[] = [];
    const script = reelScript(["IN_PROGRESS", "IN_PROGRESS", "FINISHED"]);
    const h = harness((c) => {
      if (c.url.endsWith("/media_publish")) order.push("media_publish");
      return script(c);
    });
    const hooks: PublishHooks = {
      onContainerReady: async (id) => {
        order.push(`container:${id}`);
      },
      onProgress: async () => {
        order.push("progress");
      },
    };
    await h.publisher.publishReel({ videoUrl: PRESIGNED, caption: "x" }, hooks);
    expect(order.filter((o) => o === "progress")).toHaveLength(3);
    expect(order.indexOf("container:111")).toBeGreaterThan(-1);
    expect(order.indexOf("container:111")).toBeLessThan(order.indexOf("media_publish"));
  });

  it("never calls media_publish when saving the container id fails", async () => {
    const h = harness(reelScript(["FINISHED"]));
    const err = (await h.publisher
      .publishReel({ videoUrl: PRESIGNED, caption: "x" }, {
        onContainerReady: async () => {
          throw new Error("db down");
        },
      })
      .catch((e: unknown) => e)) as Error;
    expect(err.message).toContain("db down");
    expect(h.calls.some((c) => c.url.endsWith("/media_publish"))).toBe(false);
  });
});

describe("media_publish with an unclear outcome", () => {
  /** media_publish answers `publish`; status polls answer from `statuses` in order (the last one repeats). */
  function recovery(publish: () => Response, statuses: (string | "FAIL")[]) {
    let polls = 0;
    return harness((c) => {
      if (c.method === "POST" && c.url.endsWith(`/${IG}/media`)) return { id: "111" };
      if (c.url.endsWith("/media_publish")) return publish();
      if (c.method === "GET" && c.url.includes("status_code")) {
        const s = statuses[Math.min(polls++, statuses.length - 1)]!;
        return s === "FAIL" ? new Response("{}", { status: 500 }) : { status_code: s };
      }
      return new Response("{}", { status: 500 });
    });
  }
  const drop = () => {
    throw new Error("socket hang up");
  };

  it("treats PUBLISHED as success after a dropped connection, without a media id", async () => {
    const h = recovery(drop as unknown as () => Response, ["FINISHED", "PUBLISHED"]);
    const r = await h.publisher.publishReel({ videoUrl: PRESIGNED, caption: "x" });
    expect(r).toEqual({ mediaId: null, permalink: null });
    expect(h.calls.filter((c) => c.url.endsWith("/media_publish"))).toHaveLength(1);
  });

  it("treats PUBLISHED as success after a 503", async () => {
    const h = recovery(() => new Response("oops", { status: 503 }), ["FINISHED", "PUBLISHED"]);
    expect(await h.publisher.publishReel({ videoUrl: PRESIGNED, caption: "x" })).toEqual({ mediaId: null, permalink: null });
  });

  it("reports an unknown outcome when the container never confirms either way", async () => {
    const h = recovery(() => new Response("oops", { status: 502 }), ["FINISHED"]);
    const err = (await h.publisher.publishReel({ videoUrl: PRESIGNED, caption: "x" }).catch((e: unknown) => e)) as PublishError;
    expect(err.code).toBe("unknown_outcome");
    expect(h.calls.filter((c) => c.url.endsWith("/media_publish"))).toHaveLength(1);
  });

  it("reports an unknown outcome when the status check itself fails", async () => {
    const h = recovery(drop as unknown as () => Response, ["FINISHED", "FAIL"]);
    const err = (await h.publisher.publishReel({ videoUrl: PRESIGNED, caption: "x" }).catch((e: unknown) => e)) as PublishError;
    expect(err.code).toBe("unknown_outcome");
  });

  it("is a clean failure when Meta rejects with a 4xx error body and the container is not published", async () => {
    const h = recovery(() => new Response(JSON.stringify({ error: { message: "Invalid parameter", code: 100 } }), { status: 400 }), ["FINISHED"]);
    const err = (await h.publisher.publishReel({ videoUrl: PRESIGNED, caption: "x" }).catch((e: unknown) => e)) as PublishError;
    expect(err.code).toBe("meta_error");
    expect(err.message).toContain("Invalid parameter");
  });

  it("is a clean failure when the container turns out to be in ERROR", async () => {
    const h = recovery(() => new Response("oops", { status: 500 }), ["FINISHED", "ERROR"]);
    const err = (await h.publisher.publishReel({ videoUrl: PRESIGNED, caption: "x" }).catch((e: unknown) => e)) as PublishError;
    expect(err.code).not.toBe("unknown_outcome");
  });
});

describe("carousel polling has one overall cap", () => {
  it("gives up after the total budget even with many slow children", async () => {
    const h = harness((c) => {
      if (c.method === "POST" && c.url.endsWith(`/${IG}/media`)) return { id: "200" };
      if (c.method === "GET") return { status_code: "IN_PROGRESS" };
      return new Response("{}", { status: 500 });
    });
    const err = (await h.publisher.publishCarousel({ imageUrls: Array.from({ length: 10 }, (_, i) => IMG(i)), caption: "x" }).catch((e: unknown) => e)) as PublishError;
    expect(err.code).toBe("timeout");
    const total = h.sleeps.reduce((a, b) => a + b, 0);
    expect(total).toBeLessThan(15 * 60_000 + 60_000);
  });
});

describe("publishStory", () => {
  const storyScript = (statuses: string[], permalink: boolean = true) => {
    let polls = 0;
    return (c: Call) => {
      if (c.method === "POST" && c.url.endsWith(`/${IG}/media`)) return { id: "111" };
      if (c.method === "GET" && c.url.includes("/111?") && c.url.includes("status_code")) return { status_code: statuses[Math.min(polls++, statuses.length - 1)]! };
      if (c.method === "POST" && c.url.endsWith("/media_publish")) return { id: "999" };
      if (c.method === "GET" && c.url.includes("/999?")) return permalink ? { permalink: "https://www.instagram.com/stories/x/1/" } : new Response("{}", { status: 400 });
      return new Response("{}", { status: 500 });
    };
  };
  const IMG = "https://acc.r2.cloudflarestorage.com/b/k.jpg?X-Amz-Signature=deadbeef";

  it("sends media_type=STORIES with image_url only (no caption, no video_url) and publishes", async () => {
    const h = harness(storyScript(["IN_PROGRESS", "FINISHED"]));
    const r = await h.publisher.publishStory({ imageUrl: IMG });
    expect(r).toEqual({ mediaId: "999", permalink: "https://www.instagram.com/stories/x/1/" });
    expect(Object.fromEntries(h.calls[0]!.body!)).toEqual({ media_type: "STORIES", image_url: IMG, access_token: TOKEN });
    expect(Object.fromEntries(h.calls.find((c) => c.url.endsWith("/media_publish"))!.body!)).toMatchObject({ creation_id: "111" });
  });

  it("sends video_url only for a video", async () => {
    const h = harness(storyScript(["FINISHED"]));
    await h.publisher.publishStory({ videoUrl: "https://r2.example/v.mp4?sig" });
    expect(Object.fromEntries(h.calls[0]!.body!)).toEqual({ media_type: "STORIES", video_url: "https://r2.example/v.mp4?sig", access_token: TOKEN });
  });

  it("requires exactly one of imageUrl and videoUrl, before any network call", async () => {
    const h = harness(storyScript(["FINISHED"]));
    await expect(h.publisher.publishStory({})).rejects.toMatchObject({ code: "invalid" });
    await expect(h.publisher.publishStory({ imageUrl: IMG, videoUrl: IMG })).rejects.toMatchObject({ code: "invalid" });
    expect(h.calls).toHaveLength(0);
  });

  it("a story without a permalink is still published", async () => {
    const h = harness(storyScript(["FINISHED"], false));
    expect(await h.publisher.publishStory({ imageUrl: IMG })).toEqual({ mediaId: "999", permalink: null });
  });

  it("fails on ERROR and never publishes", async () => {
    const h = harness(storyScript(["ERROR"]));
    const err = await h.publisher.publishStory({ imageUrl: IMG }).catch((e: unknown) => e);
    expect((err as PublishError).code).toBe("processing_error");
    expect(h.calls.some((c) => c.url.endsWith("/media_publish"))).toBe(false);
  });

  it("recovers an unclear media_publish through the container like every other kind", async () => {
    let polls = 0;
    const h = harness((c) => {
      if (c.method === "POST" && c.url.endsWith(`/${IG}/media`)) return { id: "111" };
      if (c.method === "GET" && c.url.includes("/111?")) return { status_code: polls++ === 0 ? "FINISHED" : "PUBLISHED" };
      if (c.method === "POST" && c.url.endsWith("/media_publish")) return new Response("oops", { status: 502 });
      return new Response("{}", { status: 500 });
    });
    expect(await h.publisher.publishStory({ imageUrl: IMG })).toEqual({ mediaId: null, permalink: null });
  });
});

describe("publishImage", () => {
  const imageScript = () => (c: Call) => {
    if (c.method === "POST" && c.url.endsWith(`/${IG}/media`)) return { id: "400" };
    if (c.method === "GET" && c.url.includes("/400?")) return { status_code: "FINISHED" };
    if (c.method === "POST" && c.url.endsWith("/media_publish")) return { id: "777" };
    if (c.method === "GET" && c.url.includes("/777?")) return { permalink: "https://www.instagram.com/p/one/" };
    return new Response("{}", { status: 500 });
  };

  it("creates one container with image_url and caption (no media_type), waits and publishes it", async () => {
    const h = harness(imageScript());
    const r = await h.publisher.publishImage({ imageUrl: "https://r2.example/one.jpg", caption: "Guárdalo" });
    expect(r).toEqual({ mediaId: "777", permalink: "https://www.instagram.com/p/one/" });
    const posts = h.calls.filter((c) => c.method === "POST");
    expect(posts).toHaveLength(2);
    expect(Object.fromEntries(posts[0]!.body!)).toMatchObject({ image_url: "https://r2.example/one.jpg", caption: "Guárdalo" });
    expect(posts[0]!.body!.has("media_type")).toBe(false);
    expect(posts[0]!.body!.has("is_carousel_item")).toBe(false);
    expect(Object.fromEntries(posts[1]!.body!)).toMatchObject({ creation_id: "400" });
  });

  it("rejects an empty image URL before any request", async () => {
    const h = harness(imageScript());
    const err = (await h.publisher.publishImage({ imageUrl: " ", caption: "x" }).catch((e: unknown) => e)) as PublishError;
    expect(err.code).toBe("invalid");
    expect(h.calls).toHaveLength(0);
  });
});
