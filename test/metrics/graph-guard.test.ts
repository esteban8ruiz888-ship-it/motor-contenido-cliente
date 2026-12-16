import { describe, expect, it, vi } from "vitest";
import { isAllowedGraphPath } from "../../src/metrics/graph-guard.ts";
import { createInstagramGraphProvider } from "../../src/metrics/instagram-graph.ts";

const IG = "17841406184246939";

describe("isAllowedGraphPath", () => {
  it("allows the three read edges the tool needs", () => {
    expect(isAllowedGraphPath(`${IG}/media`, IG)).toBe(true);
    expect(isAllowedGraphPath("18012345678901234/insights", IG)).toBe(true);
    expect(isAllowedGraphPath("18012345678901234/comments", IG)).toBe(true);
    // plus the own user node itself, for followers_count
    expect(isAllowedGraphPath(IG, IG)).toBe(true);
  });

  it("rejects ad account, campaign and ad endpoints", () => {
    expect(isAllowedGraphPath("act_123456/campaigns", IG)).toBe(false);
    expect(isAllowedGraphPath("act_123456/ads", IG)).toBe(false);
    expect(isAllowedGraphPath("me/adaccounts", IG)).toBe(false);
    expect(isAllowedGraphPath("123456/adsets", IG)).toBe(false);
  });

  it("rejects another account's media and any other edge or node", () => {
    expect(isAllowedGraphPath("999/media", IG)).toBe(false);
    expect(isAllowedGraphPath("999", IG)).toBe(false);
    expect(isAllowedGraphPath(`${IG}/tags`, IG)).toBe(false);
    expect(isAllowedGraphPath("123/insights/extra", IG)).toBe(false);
  });

  it("rejects traversal, query smuggling, encoded slashes and empty paths", () => {
    expect(isAllowedGraphPath("../act_1/ads", IG)).toBe(false);
    expect(isAllowedGraphPath("123/comments?method=post", IG)).toBe(false);
    expect(isAllowedGraphPath("123%2Fads/comments", IG)).toBe(false);
    expect(isAllowedGraphPath("", IG)).toBe(false);
  });
});

describe("instagram graph provider guard", () => {
  it("refuses a disallowed path before any network call", async () => {
    const fetchImpl = vi.fn();
    const provider = createInstagramGraphProvider({ token: "t", igUserId: IG, fetchImpl: fetchImpl as unknown as typeof fetch });
    await expect(provider.fetchComments!({ externalId: "act_1", limit: 5 })).rejects.toThrow(/not allowed/);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("only ever sends GET requests", async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ data: [] }), { status: 200 }));
    const provider = createInstagramGraphProvider({ token: "t", igUserId: IG, fetchImpl: fetchImpl as unknown as typeof fetch });
    await provider.fetchOwnPosts({ limit: 5 });
    await provider.fetchComments!({ externalId: "18012345678901234", limit: 5 });
    expect(fetchImpl).toHaveBeenCalled();
    for (const call of fetchImpl.mock.calls as unknown as [string, RequestInit | undefined][]) {
      expect(call[1]?.method).toBe("GET");
    }
  });
});
