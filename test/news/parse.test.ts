import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { isAiStory, parseAnthropicNews, parseGithubSearch, parseHackerNews, parseRss } from "../../src/news/parse.ts";

const FIX = join(import.meta.dirname, "..", "fixtures", "news");
const read = (name: string) => readFileSync(join(FIX, name), "utf8");

describe("parseAnthropicNews", () => {
  const items = parseAnthropicNews(read("anthropic-news.html"));

  it("reads every post of the list with title, absolute url and date, and ignores category links", () => {
    expect(items).toHaveLength(5);
    expect(items[0]).toMatchObject({
      source: "anthropic",
      url: "https://www.anthropic.com/news/ipo-close",
      publishedAt: Date.UTC(2026, 10, 20),
    });
    expect(items[0]!.title.startsWith("Anthropic announces closing of initial public offering")).toBe(true);
    expect(items[0]!.title.endsWith(" ")).toBe(false);
    expect(items[0]!.summary).toMatch(/^Today Anthropic, PBC announced the closing/);
    expect(items.map((i) => i.url)).not.toContain("https://www.anthropic.com/news/announcements");
  });

  it("keeps posts that link outside /news (model launches)", () => {
    const launch = items.find((i) => i.title.includes("Fable 5.2"));
    expect(launch).toMatchObject({ url: "https://www.anthropic.com/claude-fable-and-mythos-5-2", publishedAt: Date.UTC(2026, 10, 9) });
  });

  it("is defensive: unknown markup gives no items instead of throwing", () => {
    expect(parseAnthropicNews("<html><body><p>nada</p></body></html>")).toEqual([]);
    expect(parseAnthropicNews("")).toEqual([]);
    // A list item without a date is kept, with no date.
    const noDate = parseAnthropicNews('<ul><li><a href="/news/x"><h3>Algo nuevo</h3></a><p>Resumen</p></li></ul>');
    expect(noDate).toEqual([{ source: "anthropic", title: "Algo nuevo", url: "https://www.anthropic.com/news/x", summary: "Resumen", publishedAt: null }]);
  });

  it("decodes entities and refuses non-http links", () => {
    const html = '<ul><li><a href="javascript:alert(1)"><h3>Malo</h3></a></li><li><a href="/news/y"><h3>Anthropic&#x27;s &amp; co</h3></a><time>Oct 21, 2026</time></li></ul>';
    expect(parseAnthropicNews(html).map((i) => i.title)).toEqual(["Anthropic's & co"]);
  });
});

describe("parseRss", () => {
  it("reads the OpenAI feed (CDATA titles and descriptions)", () => {
    const items = parseRss(read("openai-rss.xml"), "openai");
    expect(items).toHaveLength(4);
    expect(items[0]).toEqual({
      source: "openai",
      title: "Combatting adversarial distillation",
      url: "https://openai.com/index/combatting-adversarial-distillation",
      summary: expect.stringMatching(/^OpenAI’s layered approach/),
      publishedAt: Date.parse("Fri, 20 Nov 2026 10:00:00 GMT"),
    });
  });

  it("reads the Google AI feed: first title of each item, html stripped from the description", () => {
    const items = parseRss(read("google-ai-rss.xml"), "google");
    expect(items).toHaveLength(4);
    expect(items[0]!.title).toBe("Introducing Tool Retrieval in the Gemini API");
    expect(items[0]!.url).toBe("https://blog.google/innovation-and-ai/technology/developers-tools/gemini-api-tool-retrieval/");
    expect(items[0]!.summary).toBe("Give your agents access to hundreds of tools while using fewer tokens with Tool Retrieval, now in preview in the Gemini API.");
    expect(items[0]!.publishedAt).toBe(Date.parse("Thu, 19 Nov 2026 18:00:00 +0000"));
  });

  it("skips items without a title or an http link and survives garbage", () => {
    expect(parseRss("<rss><channel><item><title>x</title></item><item><link>https://a.b/c</link></item></channel></rss>", "openai")).toEqual([]);
    expect(parseRss("not xml at all", "openai")).toEqual([]);
  });
});

describe("parseHackerNews", () => {
  it("keeps only AI stories, with points as score and the story time", () => {
    const items = parseHackerNews(JSON.parse(read("hn-front-page.json")));
    const titles = items.map((i) => i.title);
    expect(titles).toContain("Language Models Can Rewrite Their Own Weights");
    expect(titles).toContain("Nasdaq erases all 2026 gains as AI sell-off dampens Anthropic’s second day");
    expect(titles).not.toContain("Clojure will affect the way you think about programming (2017)");
    expect(titles).not.toContain("Levent Alpöge claims proof of the Generalized Riemann Hypothesis [pdf]");
    const lm = items.find((i) => i.title.startsWith("Language Models"))!;
    expect(lm).toMatchObject({ source: "hackernews", url: "https://arxiv.org/abs/2611.21885", score: 439, publishedAt: 1795192146 * 1000 });
  });

  it("falls back to the HN discussion link when a story has no url, and ignores a bad shape", () => {
    const items = parseHackerNews({ hits: [{ title: "Ask HN: which AI agent do you use?", url: null, points: 10, created_at_i: 1, objectID: "42" }] });
    expect(items[0]!.url).toBe("https://news.ycombinator.com/item?id=42");
    expect(parseHackerNews({ nope: true })).toEqual([]);
    expect(parseHackerNews(null)).toEqual([]);
  });
});

describe("parseGithubSearch", () => {
  it("reads repos with stars, description and creation date", () => {
    const items = parseGithubSearch(JSON.parse(read("github-search.json")));
    expect(items).toHaveLength(6);
    expect(items[0]).toEqual({
      source: "github",
      title: "erkamyaman/rust-anything",
      url: "https://github.com/erkamyaman/rust-anything",
      summary: expect.stringMatching(/^Rewrite your whole app in Rust/),
      publishedAt: Date.parse("2026-11-16T12:10:36Z"),
      stars: 7117,
    });
  });

  it("drops forks, archived repos and non-github links", () => {
    const items = parseGithubSearch({
      items: [
        { full_name: "a/fork", html_url: "https://github.com/a/fork", fork: true, stargazers_count: 5 },
        { full_name: "a/old", html_url: "https://github.com/a/old", archived: true, stargazers_count: 5 },
        { full_name: "a/evil", html_url: "https://evil.example/a", stargazers_count: 5 },
        { full_name: "a/ok", html_url: "https://github.com/a/ok", stargazers_count: 5, description: null },
      ],
    });
    expect(items.map((i) => i.title)).toEqual(["a/ok"]);
    expect(items[0]!.summary).toBeNull();
  });
});

describe("isAiStory", () => {
  it.each([
    ["Claude Code now runs in the browser", true],
    ["Show HN: an MCP server for Postgres", true],
    ["OpenAI ships a new model", true],
    ["Vibecoding an inference chip", true],
    ["Air travel is hard", false],
    ["Said the main character", false],
    ["Clojure will affect the way you think", false],
  ])("%s -> %s", (title, expected) => {
    expect(isAiStory(title)).toBe(expected);
  });
});
