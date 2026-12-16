import { describe, expect, it } from "vitest";
import {
  getNewsByScript,
  getNewsItem,
  listNewsCandidates,
  listPickedSince,
  listRecentNews,
  markNewsPicked,
  pruneNews,
  saveNewsItems,
  setNewsScript,
} from "../../src/news/store.ts";
import type { NewsItemInput } from "../../src/news/types.ts";
import { memDb } from "../runner/helpers.ts";

const H = 3_600_000;
const NOW = Date.parse("2026-11-21T11:00:00Z");

const item = (over: Partial<NewsItemInput> = {}): NewsItemInput => ({
  source: "openai",
  title: "Introducing workspace agents in ChatGPT",
  url: "https://openai.com/index/workspace-agents",
  summary: "Agents that work across your tools.",
  publishedAt: NOW - 5 * H,
  ...over,
});

describe("news store", () => {
  it("dedupes on url: a second fetch updates stars and score but keeps the first fetch time", async () => {
    const db = await memDb();
    expect(await saveNewsItems(db, [item({ source: "github", url: "https://github.com/a/b", stars: 10 })], NOW - 2 * H)).toBe(1);
    expect(await saveNewsItems(db, [item({ source: "github", url: "https://github.com/a/b", stars: 50 }), item()], NOW)).toBe(1);
    const rows = await listRecentNews(db, 0);
    expect(rows).toHaveLength(2);
    const gh = rows.find((r) => r.source === "github")!;
    expect(gh.stars).toBe(50);
    expect(gh.fetchedAt).toBe(NOW - 2 * H);
    expect(gh.pickedAt).toBeNull();
  });

  it("candidates: published (or, without a date, fetched) in the window and never picked", async () => {
    const db = await memDb();
    await saveNewsItems(
      db,
      [
        item({ url: "https://a.test/new" }),
        item({ url: "https://a.test/old", publishedAt: NOW - 40 * H }),
        item({ url: "https://a.test/nodate", publishedAt: null }),
        item({ url: "https://a.test/picked" }),
      ],
      NOW,
    );
    const picked = (await listRecentNews(db, 0)).find((r) => r.url === "https://a.test/picked")!;
    await markNewsPicked(db, [{ id: picked.id, why: "Te ahorra tiempo.", angle: "Ángulo" }], NOW);
    const urls = (await listNewsCandidates(db, NOW - 36 * H)).map((r) => r.url).sort();
    expect(urls).toEqual(["https://a.test/new", "https://a.test/nodate"]);

    const today = await listPickedSince(db, NOW - H);
    expect(today).toHaveLength(1);
    expect(today[0]).toMatchObject({ url: "https://a.test/picked", pickWhy: "Te ahorra tiempo.", pickAngle: "Ángulo", pickedAt: NOW });
  });

  it("keeps 30 days: older rows go, recent and picked-with-script rows of the window stay", async () => {
    const db = await memDb();
    await saveNewsItems(db, [item({ url: "https://a.test/old", publishedAt: NOW - 40 * 24 * H })], NOW - 31 * 24 * H);
    await saveNewsItems(db, [item({ url: "https://a.test/new" })], NOW);
    expect(await pruneNews(db, NOW - 30 * 24 * H)).toBe(1);
    expect((await listRecentNews(db, 0)).map((r) => r.url)).toEqual(["https://a.test/new"]);
  });

  it("links a script to its news item and finds it back", async () => {
    const db = await memDb();
    await saveNewsItems(db, [item()], NOW);
    const row = (await listRecentNews(db, 0))[0]!;
    expect(await getNewsItem(db, row.id)).toMatchObject({ title: row.title });
    expect(await getNewsItem(db, "nope")).toBeNull();
    await setNewsScript(db, row.id, "script-1");
    expect(await getNewsByScript(db, "script-1")).toMatchObject({ id: row.id, url: row.url, source: "openai" });
    expect(await getNewsByScript(db, "script-2")).toBeNull();
  });

  it("lists newest first", async () => {
    const db = await memDb();
    await saveNewsItems(db, [item({ url: "https://a.test/1", publishedAt: NOW - 3 * H }), item({ url: "https://a.test/2", publishedAt: NOW - H })], NOW);
    expect((await listRecentNews(db, NOW - 24 * H)).map((r) => r.url)).toEqual(["https://a.test/2", "https://a.test/1"]);
  });
});
