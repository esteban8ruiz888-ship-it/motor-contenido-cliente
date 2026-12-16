import type { Client } from "@libsql/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { listFollowerCounts } from "../../src/growth/store.ts";
import { isAllowedGraphPath } from "../../src/metrics/graph-guard.ts";
import { createInstagramGraphProvider } from "../../src/metrics/instagram-graph.ts";
import { captureOwnMetrics } from "../../src/metrics/run.ts";
import type { MetricsProvider } from "../../src/metrics/types.ts";
import { memDb } from "../runner/helpers.ts";

const IG = "17841406184246939";
const TOKEN = "EAAB-secret-token";

const json = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

describe("graph guard allows exactly the own user node", () => {
  it("allows <own id> and nothing else single-segment", () => {
    expect(isAllowedGraphPath(IG, IG)).toBe(true);
    expect(isAllowedGraphPath("999", IG)).toBe(false);
    expect(isAllowedGraphPath("me", IG)).toBe(false);
    expect(isAllowedGraphPath("act_123", IG)).toBe(false);
  });
});

describe("fetchFollowerCount", () => {
  it("is one read-only GET of <own id>?fields=followers_count,media_count", async () => {
    const fetchImpl = vi.fn(async () => json({ followers_count: 1234, media_count: 80, id: IG }));
    const provider = createInstagramGraphProvider({ token: TOKEN, igUserId: IG, fetchImpl: fetchImpl as unknown as typeof fetch });
    expect(await provider.fetchFollowerCount!()).toBe(1234);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    const parsed = new URL(url);
    expect(parsed.host).toBe("graph.instagram.com");
    expect(parsed.pathname.endsWith(`/${IG}`)).toBe(true);
    expect(parsed.searchParams.get("fields")).toBe("followers_count,media_count");
    expect(init.method).toBe("GET");
  });

  it("throws a token-free error on HTTP failure and on a response without a count", async () => {
    const bad = createInstagramGraphProvider({ token: TOKEN, igUserId: IG, fetchImpl: (async () => json({ error: { message: `bad ${TOKEN}` } }, 400)) as unknown as typeof fetch });
    await expect(bad.fetchFollowerCount!()).rejects.toThrow(/HTTP 400/);
    await expect(bad.fetchFollowerCount!()).rejects.not.toThrow(new RegExp(TOKEN));
    const odd = createInstagramGraphProvider({ token: TOKEN, igUserId: IG, fetchImpl: (async () => json({ id: IG })) as unknown as typeof fetch });
    await expect(odd.fetchFollowerCount!()).rejects.toThrow(/followers_count/);
    const neg = createInstagramGraphProvider({ token: TOKEN, igUserId: IG, fetchImpl: (async () => json({ followers_count: -3 })) as unknown as typeof fetch });
    await expect(neg.fetchFollowerCount!()).rejects.toThrow(/followers_count/);
  });
});

describe("captureOwnMetrics records followers", () => {
  let db: Client;
  beforeEach(async () => {
    db = await memDb();
  });
  afterEach(() => db.close());

  const base = (over: Partial<MetricsProvider>): MetricsProvider => ({ name: "fake", fetchOwnPosts: async () => [], ...over });
  const NOW = new Date("2026-11-21T03:30:00Z"); // still 2026-11-20 in Bogotá

  it("stores today's count under the owner's local day", async () => {
    const summary = await captureOwnMetrics({ db, provider: base({ fetchFollowerCount: async () => 4321 }), now: NOW, ownHandle: "yo", timeZone: "America/Bogota" });
    expect(await listFollowerCounts(db, "instagram")).toEqual([{ day: "2026-11-20", count: 4321 }]);
    expect(summary.followers).toBe(4321);
  });

  it("a provider without the call (CSV) just skips it", async () => {
    const summary = await captureOwnMetrics({ db, provider: base({}), now: NOW, ownHandle: "yo" });
    expect(await listFollowerCounts(db, "instagram")).toEqual([]);
    expect(summary.followers).toBeUndefined();
  });

  it("a failing follower call never breaks the job: posts are still captured and the problem is reported", async () => {
    const provider = base({
      fetchFollowerCount: async () => {
        throw new Error("Instagram Graph followers request failed with HTTP 500");
      },
      fetchOwnPosts: async () => [{ externalId: "p1", url: "u", caption: "c", publishedAt: new Date("2026-11-19T10:00:00Z"), kind: "reel", views: 5 }],
    });
    const summary = await captureOwnMetrics({ db, provider, now: NOW, ownHandle: "yo" });
    expect(summary.posts).toBe(1);
    expect(summary.followers).toBeUndefined();
    expect(summary.followersError).toMatch(/HTTP 500/);
    expect(await listFollowerCounts(db, "instagram")).toEqual([]);
  });

  it("runs the follower call even if the posts call fails, then rethrows nothing extra", async () => {
    const provider = base({ fetchFollowerCount: async () => 10, fetchOwnPosts: async () => { throw new Error("posts down"); } });
    await expect(captureOwnMetrics({ db, provider, now: NOW, ownHandle: "yo" })).rejects.toThrow(/posts down/);
    expect(await listFollowerCounts(db, "instagram")).toEqual([{ day: "2026-11-20", count: 10 }]);
  });
});
