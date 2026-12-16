import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { getScript } from "../../src/db/repo.ts";
import { NEWS_URLS } from "../../src/news/fetch.ts";
import { newsBriefOf, runNewsDesk, writeNewsScript } from "../../src/news/run.ts";
import { getNewsByScript, listRecentNews, saveNewsItems } from "../../src/news/store.ts";
import { createFakeEngine } from "../../src/runner/fake-engine.ts";
import { createRunner } from "../../src/runner/runner.ts";
import { memDb } from "../runner/helpers.ts";
import { completeKit, validScriptForPrompt } from "../scripting/helpers.ts";

const FIX = join(import.meta.dirname, "..", "fixtures", "news");
const read = (name: string) => readFileSync(join(FIX, name), "utf8");
const NOW = new Date("2026-11-21T11:00:00Z");
const H = 3_600_000;

const fixtureFetch = (() => {
  const bodies: Record<string, string> = {
    [NEWS_URLS.anthropic]: read("anthropic-news.html"),
    [NEWS_URLS.openai]: read("openai-rss.xml"),
    [NEWS_URLS.google]: read("google-ai-rss.xml"),
    [NEWS_URLS.hackernews]: read("hn-front-page.json"),
  };
  return (async (input: string | URL | Request) => {
    const url = String(input);
    if (url.startsWith("https://api.github.com/")) return new Response(read("github-search.json"));
    return new Response(bodies[url] ?? "", { status: bodies[url] ? 200 : 404 });
  }) as typeof fetch;
})();

function engineFor(pickTitle: string | null) {
  return createFakeEngine((req) => {
    if (req.system?.includes("You pick AI news")) {
      const m = pickTitle ? new RegExp(`<item id="([^"]+)">(?:(?!<item )[\\s\\S])*?<title>${pickTitle}`).exec(req.prompt) : null;
      return { text: JSON.stringify({ picks: m ? [{ id: m[1], why: "Tu negocio puede usarlo hoy.", angle: "Lo que cambia para tu tienda." }] : [] }), turns: 1 };
    }
    return { text: JSON.stringify(validScriptForPrompt(req.prompt)), turns: 1 };
  });
}

describe("newsBriefOf", () => {
  it("says hoy / ayer / hace unos días in the owner's time zone", () => {
    const row = { id: "n", source: "openai" as const, title: "T", url: "https://a.b", summary: null, publishedAt: null, fetchedAt: NOW.getTime(), stars: null, score: null, pickedAt: null, pickWhy: "w", pickAngle: "a", scriptId: null };
    expect(newsBriefOf({ ...row, publishedAt: NOW.getTime() - H }, NOW, "UTC").when).toBe("hoy");
    expect(newsBriefOf({ ...row, publishedAt: NOW.getTime() - 20 * H }, NOW, "UTC").when).toBe("ayer");
    expect(newsBriefOf({ ...row, publishedAt: NOW.getTime() - 60 * H }, NOW, "UTC").when).toBe("hace unos días");
    expect(newsBriefOf(row, NOW, "UTC")).toMatchObject({ itemId: "n", source: "OpenAI", why: "w", angle: "a", when: "hoy" });
  });
});

describe("runNewsDesk", () => {
  it("fetches, stores only the last 30 days, prunes and picks", async () => {
    const db = await memDb();
    const engine = engineFor("Combatting adversarial distillation");
    const runner = createRunner({ db, engine, now: () => NOW, timeZone: "UTC" });
    const res = await runNewsDesk({ db, runner, now: NOW, timeZone: "UTC", fetchImpl: fixtureFetch, retry: { sleep: async () => undefined } });
    expect(res.fetchErrors).toEqual([]);
    expect(res.saved).toBeGreaterThan(10);
    expect(res.picks.map((p) => p.title)).toEqual(["Combatting adversarial distillation"]);
    expect((await listRecentNews(db, 0)).every((r) => (r.publishedAt ?? r.fetchedAt) >= NOW.getTime() - 30 * 24 * H)).toBe(true);
  });

  it("without a fetch (dry run, fixtures) it never touches the network and still picks from what is stored", async () => {
    const db = await memDb();
    await saveNewsItems(db, [{ source: "openai", title: "Old news", url: "https://a.test/x", summary: null, publishedAt: NOW.getTime() - H }], NOW.getTime());
    const engine = engineFor("Old news");
    const runner = createRunner({ db, engine, now: () => NOW, timeZone: "UTC" });
    const res = await runNewsDesk({ db, runner, now: NOW, timeZone: "UTC" });
    expect(res.fetched).toBe(false);
    expect(res.picks).toHaveLength(1);
  });

  it("a dry run only estimates the pick call", async () => {
    const db = await memDb();
    await saveNewsItems(db, [{ source: "openai", title: "T", url: "https://a.test/x", summary: null, publishedAt: NOW.getTime() - H }], NOW.getTime());
    const engine = engineFor(null);
    const dryRunner = createRunner({ db, engine, now: () => NOW, timeZone: "UTC", dryRun: true });
    const res = await runNewsDesk({ db, dryRunner, now: NOW, timeZone: "UTC" });
    expect(res.wouldCall).toBe(1);
    expect(res.picks).toEqual([]);
    expect(engine.requests).toHaveLength(0);
  });

  it("a failing pick is reported, the stored news stay", async () => {
    const db = await memDb();
    const engine = createFakeEngine(() => {
      throw new Error("engine caído");
    });
    const runner = createRunner({ db, engine, now: () => NOW, timeZone: "UTC" });
    const res = await runNewsDesk({ db, runner, now: NOW, timeZone: "UTC", fetchImpl: fixtureFetch, retry: { sleep: async () => undefined } });
    expect(res.pickError).toContain("engine caído");
    expect(res.saved).toBeGreaterThan(0);
  });
});

describe("writeNewsScript", () => {
  it("writes a noticia script for one item on demand and links it", async () => {
    const db = await memDb();
    await saveNewsItems(db, [{ source: "anthropic", title: "Claude ahora agenda citas", url: "https://www.anthropic.com/news/x", summary: "Agenda citas.", publishedAt: NOW.getTime() - H }], NOW.getTime());
    const row = (await listRecentNews(db, 0))[0]!;
    const engine = engineFor(null);
    const runner = createRunner({ db, engine, now: () => NOW, timeZone: "UTC" });
    const res = await writeNewsScript({ db, runner, brand: await completeKit(), now: NOW, timeZone: "UTC", itemId: row.id });
    expect(res?.ok).toBe(true);
    if (!res?.ok) return;
    expect(engine.requests[0]!.prompt).toContain("<news_title>Claude ahora agenda citas</news_title>");
    expect(engine.requests[0]!.prompt).toContain("Source name: Anthropic");
    expect((await getNewsByScript(db, res.scriptId))?.id).toBe(row.id);
    expect(await getScript(db, res.scriptId)).not.toBeNull();
  });

  it("unknown item: null", async () => {
    const db = await memDb();
    const runner = createRunner({ db, engine: engineFor(null), now: () => NOW, timeZone: "UTC" });
    expect(await writeNewsScript({ db, runner, brand: await completeKit(), now: NOW, timeZone: "UTC", itemId: "nope" })).toBeNull();
  });
});
