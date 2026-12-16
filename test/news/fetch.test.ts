import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { fetchNews, githubSearchUrl, NEWS_URLS } from "../../src/news/fetch.ts";

const FIX = join(import.meta.dirname, "..", "fixtures", "news");
const read = (name: string) => readFileSync(join(FIX, name), "utf8");
const NOW = new Date("2026-11-21T11:00:00Z");

const BODIES: Record<string, string> = {
  [NEWS_URLS.anthropic]: read("anthropic-news.html"),
  [NEWS_URLS.openai]: read("openai-rss.xml"),
  [NEWS_URLS.google]: read("google-ai-rss.xml"),
  [NEWS_URLS.hackernews]: read("hn-front-page.json"),
};

function fakeFetch(over: Record<string, () => Response | Promise<Response>> = {}) {
  const calls: { url: string; headers: Record<string, string> }[] = [];
  const impl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, headers: Object.fromEntries(new Headers(init?.headers).entries()) });
    const key = Object.keys(over).find((k) => url.startsWith(k));
    if (key) return over[key]!();
    if (url.startsWith("https://api.github.com/")) return new Response(read("github-search.json"), { status: 200 });
    const body = BODIES[url];
    return body === undefined ? new Response("no", { status: 404 }) : new Response(body, { status: 200 });
  }) as typeof fetch;
  return { impl, calls };
}

const noWait = { sleep: async () => undefined };

describe("githubSearchUrl", () => {
  it("asks for AI-agent repos created in the last 7 days, most stars first", () => {
    const url = new URL(githubSearchUrl(NOW));
    expect(url.origin + url.pathname).toBe("https://api.github.com/search/repositories");
    expect(url.searchParams.get("q")).toContain("created:>2026-11-14");
    expect(url.searchParams.get("q")).toMatch(/claude/i);
    expect(url.searchParams.get("q")).toMatch(/mcp/i);
    expect(url.searchParams.get("sort")).toBe("stars");
    expect(url.searchParams.get("order")).toBe("desc");
    expect(url.searchParams.get("per_page")).toBe("20");
  });
});

describe("fetchNews", () => {
  it("reads every source through the injected fetch", async () => {
    const { impl, calls } = fakeFetch();
    const res = await fetchNews({ fetchImpl: impl, now: NOW, retry: noWait });
    expect(res.errors).toEqual([]);
    expect(res.bySource).toMatchObject({ anthropic: 5, openai: 4, google: 4, github: 6 });
    expect(res.bySource.hackernews).toBeGreaterThan(0);
    expect(res.items.length).toBe(Object.values(res.bySource).reduce((a, b) => a + b, 0));
    expect(calls).toHaveLength(5);
    expect(calls.every((c) => c.headers["user-agent"])).toBe(true);
  });

  it("one failing source never stops the others", async () => {
    const { impl } = fakeFetch({
      [NEWS_URLS.openai]: () => new Response("caído", { status: 503 }),
      [NEWS_URLS.anthropic]: () => {
        throw new TypeError("fetch failed");
      },
    });
    const res = await fetchNews({ fetchImpl: impl, now: NOW, retry: { ...noWait, retries: 0 } });
    expect(res.errors.map((e) => e.source).sort()).toEqual(["anthropic", "openai"]);
    expect(res.errors.find((e) => e.source === "openai")?.reason).toContain("503");
    expect(res.bySource).toMatchObject({ anthropic: 0, openai: 0, google: 4, github: 6 });
  });

  it("reports a source whose answer cannot be parsed into anything", async () => {
    const { impl } = fakeFetch({ [NEWS_URLS.hackernews]: () => new Response("{not json", { status: 200 }) });
    const res = await fetchNews({ fetchImpl: impl, now: NOW, retry: noWait });
    expect(res.errors).toEqual([{ source: "hackernews", reason: expect.any(String) }]);
  });

  it("sends GITHUB_TOKEN as Bearer only to GitHub", async () => {
    const { impl, calls } = fakeFetch();
    await fetchNews({ fetchImpl: impl, now: NOW, githubToken: "tok-123", retry: noWait });
    const gh = calls.find((c) => c.url.startsWith("https://api.github.com/"))!;
    expect(gh.headers.authorization).toBe("Bearer tok-123");
    expect(calls.filter((c) => c.headers.authorization !== undefined)).toHaveLength(1);
  });

  it("without a token GitHub is called unauthenticated", async () => {
    const { impl, calls } = fakeFetch();
    await fetchNews({ fetchImpl: impl, now: NOW, retry: noWait });
    expect(calls.some((c) => c.headers.authorization !== undefined)).toBe(false);
  });

  it("never puts the token in an error message", async () => {
    const { impl } = fakeFetch({ "https://api.github.com/": () => new Response("bad credentials tok-123", { status: 401 }) });
    const res = await fetchNews({ fetchImpl: impl, now: NOW, githubToken: "tok-123", retry: noWait });
    const err = res.errors.find((e) => e.source === "github")!;
    expect(err.reason).toContain("401");
    expect(err.reason).not.toContain("tok-123");
  });
});
