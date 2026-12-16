import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Client } from "@libsql/client";
import type { BrandKit } from "../../src/brand/load.ts";
import { openDb } from "../../src/db/client.ts";
import { migrate } from "../../src/db/migrate.ts";
import { listLeads, setLeadStatus, upsertAccount, upsertPost } from "../../src/db/repo.ts";
import { captureLeads } from "../../src/leads/run.ts";
import { MediaUnavailableError, type MetricsProvider, type OwnComment } from "../../src/metrics/types.ts";

const NOW = new Date("2026-11-17T12:00:00Z");
const brand = {
  offers: [
    { id: "agente-ph", name: "Agente PH", type: "saas", cta: "comment_keyword", keyword: "PH", link: "x" },
    { id: "software", name: "Software", type: "servicio", cta: "comment_keyword", keyword: "SOFTWARE", link: "x" },
    { id: "agentes", name: "Agentes", type: "servicio", cta: "comment_keyword", keyword: "AGENTE", link: "x" },
  ],
} as unknown as BrandKit;

const c = (id: string, text: string, username: string, minute = 0): OwnComment => ({
  id,
  text,
  username,
  timestamp: new Date(Date.UTC(2026, 10, 16, 10, minute)),
});

let db: Client;
let accountId: string;
beforeEach(async () => {
  db = openDb(":memory:");
  await migrate(db);
  accountId = await upsertAccount(db, { platform: "instagram", handle: "mybrand", isOwn: true, createdAt: 1 });
});
afterEach(() => db.close());

async function seedPost(externalId: string, publishedAt: number, id = accountId) {
  return upsertPost(db, {
    accountId: id,
    platform: "instagram",
    externalId,
    url: `https://ig/p/${externalId}`,
    publishedAt,
    firstSeenAt: 1,
  });
}

function provider(byPost: Record<string, OwnComment[]>) {
  const fetchComments = vi.fn(async ({ externalId }: { externalId: string; limit: number }) => byPost[externalId] ?? []);
  const p: MetricsProvider = { name: "fake", fetchOwnPosts: async () => [], fetchComments };
  return { p, fetchComments };
}

const run = (p: MetricsProvider, extra: Partial<Parameters<typeof captureLeads>[0]> = {}) =>
  captureLeads({ db, provider: p, brand, now: NOW, ownHandle: "mybrand", ...extra });

describe("captureLeads", () => {
  it("saves a lead per matching comment and summarises by keyword", async () => {
    const postId = await seedPost("A", 100);
    const { p } = provider({
      A: [c("1", "PH!", "ana", 1), c("2", "quiero SOFTWARE", "luis", 2), c("3", "qué bueno", "eva", 3), c("4", "agente", "tom", 4)],
    });
    const res = await run(p);
    expect(res).toMatchObject({ supported: true, postsChecked: 1, commentsRead: 4, newLeads: 3, byKeyword: { PH: 1, SOFTWARE: 1, AGENTE: 1 } });
    const rows = await listLeads(db);
    expect(rows).toHaveLength(3);
    expect(rows.find((r) => r.commentId === "1")).toMatchObject({
      postId,
      keyword: "PH",
      offerId: "agente-ph",
      username: "ana",
      commentedAt: Date.UTC(2026, 10, 16, 10, 1),
      firstSeenAt: NOW.getTime(),
      status: "new",
    });
    expect(res.leads.map((l) => [l.username, l.keyword, l.postUrl]).sort()).toEqual([
      ["ana", "PH", "https://ig/p/A"],
      ["luis", "SOFTWARE", "https://ig/p/A"],
      ["tom", "AGENTE", "https://ig/p/A"],
    ]);
  });

  it("skips comments written by the owner's own handle (case and @ insensitive)", async () => {
    await seedPost("A", 100);
    const { p } = provider({ A: [c("1", "PH", "MyBrand"), c("2", "PH", "@mybrand"), c("3", "PH", "ana")] });
    const res = await run(p);
    expect(res.commentsRead).toBe(3);
    expect(res.newLeads).toBe(1);
    expect((await listLeads(db)).map((l) => l.username)).toEqual(["ana"]);
  });

  it("is idempotent across runs", async () => {
    await seedPost("A", 100);
    const { p } = provider({ A: [c("1", "PH", "ana")] });
    expect((await run(p)).newLeads).toBe(1);
    const again = await run(p, { now: new Date(NOW.getTime() + 86_400_000) });
    expect(again).toMatchObject({ newLeads: 0, commentsRead: 1, leads: [] });
    expect(await listLeads(db)).toHaveLength(1);
  });

  it("counts a user once per post and keyword, keeping the earliest comment, even across runs", async () => {
    await seedPost("A", 100);
    // Provider returns newest first, like the real API.
    const first = provider({ A: [c("2", "PH otra vez", "Ana", 5), c("1", "PH", "ana", 1), c("3", "SOFTWARE", "ana", 6)] });
    const res = await run(first.p);
    expect(res.newLeads).toBe(2);
    expect(res.byKeyword).toEqual({ PH: 1, SOFTWARE: 1 });
    expect((await listLeads(db)).map((l) => l.commentId).sort()).toEqual(["1", "3"]);

    const later = provider({ A: [c("9", "ph", "ANA", 30)] });
    expect((await run(later.p)).newLeads).toBe(0);
  });

  it("the same user on two different posts is two leads", async () => {
    await seedPost("A", 100);
    await seedPost("B", 200);
    const { p } = provider({ A: [c("1", "PH", "ana")], B: [c("2", "PH", "ana")] });
    expect((await run(p)).newLeads).toBe(2);
  });

  it("never overwrites a status set by the owner", async () => {
    await seedPost("A", 100);
    const { p } = provider({ A: [c("1", "PH", "ana")] });
    await run(p);
    await setLeadStatus(db, "1", "won", 99_000);
    await run(p);
    expect((await listLeads(db))[0]).toMatchObject({ status: "won", contactedAt: 99_000 });
  });

  it("checks only the most recent maxPosts posts of the own account and asks commentsPerPost", async () => {
    await seedPost("old", 100);
    await seedPost("mid", 200);
    await seedPost("new", 300);
    const other = await upsertAccount(db, { platform: "instagram", handle: "competitor", createdAt: 1 });
    await seedPost("theirs", 999, other);
    const { p, fetchComments } = provider({ new: [c("1", "PH", "a")], mid: [c("2", "PH", "b")], old: [c("3", "PH", "c")] });
    const res = await run(p, { maxPosts: 2, commentsPerPost: 7 });
    expect(res.postsChecked).toBe(2);
    expect(fetchComments.mock.calls.map((x) => x[0])).toEqual([
      { externalId: "new", limit: 7 },
      { externalId: "mid", limit: 7 },
    ]);
    expect(res.newLeads).toBe(2);
  });

  it("uses defaults of 20 posts and 100 comments", async () => {
    for (let i = 0; i < 25; i++) await seedPost(`p${i}`, 1000 + i);
    const { p, fetchComments } = provider({});
    const res = await run(p);
    expect(res.postsChecked).toBe(20);
    expect(fetchComments.mock.calls[0]![0].limit).toBe(100);
  });

  it("returns a clear not-supported result for a provider without comments", async () => {
    await seedPost("A", 100);
    const res = await run({ name: "csv", fetchOwnPosts: async () => [] });
    expect(res).toMatchObject({ supported: false, postsChecked: 0, commentsRead: 0, newLeads: 0, byKeyword: {}, leads: [] });
    expect(res.reason).toMatch(/csv/);
    expect(res.reason).toMatch(/no soporta/i);
  });

  it("keeps going when one post fails and reports the error without throwing", async () => {
    await seedPost("A", 200);
    await seedPost("B", 100);
    const fetchComments = vi.fn(async ({ externalId }: { externalId: string }) => {
      if (externalId === "A") throw new Error("HTTP 500");
      return [c("1", "PH", "ana")];
    });
    const res = await run({ name: "fake", fetchOwnPosts: async () => [], fetchComments });
    expect(res).toMatchObject({ postsChecked: 1, newLeads: 1 });
    expect(res.errors).toEqual(["A: HTTP 500"]);
  });

  it("skips an archived or deleted post silently: it is not an error", async () => {
    await seedPost("GONE", 200);
    await seedPost("B", 100);
    const fetchComments = vi.fn(async ({ externalId }: { externalId: string }) => {
      if (externalId === "GONE") throw new MediaUnavailableError("GONE");
      return [c("1", "PH", "ana")];
    });
    const res = await run({ name: "fake", fetchOwnPosts: async () => [], fetchComments });
    expect(res).toMatchObject({ postsChecked: 1, newLeads: 1, errors: [] });
  });

  it("does nothing when there are no keywords or no own posts", async () => {
    const { p, fetchComments } = provider({});
    expect((await run(p)).postsChecked).toBe(0);
    await seedPost("A", 100);
    const res = await captureLeads({ db, provider: p, brand: { offers: [] } as unknown as BrandKit, now: NOW, ownHandle: "mybrand" });
    expect(res).toMatchObject({ postsChecked: 0, newLeads: 0 });
    expect(fetchComments).not.toHaveBeenCalled();
  });
});
