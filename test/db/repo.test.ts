import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Client } from "@libsql/client";
import { openDb } from "../../src/db/client.ts";
import { migrate } from "../../src/db/migrate.ts";
import {
  addSnapshot,
  latestSnapshotsForAccount,
  listActiveAccounts,
  listOutliers,
  saveOutlier,
  upsertAccount,
  upsertPost,
} from "../../src/db/repo.ts";

let db: Client;
beforeEach(async () => {
  db = openDb(":memory:");
  await migrate(db);
});
afterEach(() => {
  db.close();
});

const T0 = 1_700_000_000_000;

async function seedPost(externalId = "e1") {
  const accountId = await upsertAccount(db, { platform: "instagram", handle: "acme", createdAt: T0 });
  const postId = await upsertPost(db, {
    accountId,
    platform: "instagram",
    externalId,
    publishedAt: T0,
    firstSeenAt: T0,
  });
  return { accountId, postId };
}

const score = (postId: string, over: Record<string, unknown> = {}) => ({
  postId,
  x: 2.5,
  ratios: { comments: 3, views: 1.5 },
  floorsMet: true,
  isMeme: false,
  reason: "Outlier",
  baselineN: 8,
  scoredAt: T0 + 1000,
  ...over,
});

describe("accounts", () => {
  it("upserts idempotently and lists only active accounts", async () => {
    const a = await upsertAccount(db, { platform: "instagram", handle: "a", createdAt: T0 });
    const again = await upsertAccount(db, { platform: "instagram", handle: "a", createdAt: T0 + 5 });
    expect(again).toBe(a);
    await upsertAccount(db, { platform: "instagram", handle: "b", active: false, createdAt: T0 });
    const list = await listActiveAccounts(db);
    expect(list.map((x) => x.handle)).toEqual(["a"]);
    expect(list[0]).toMatchObject({ platform: "instagram", isOwn: false, active: true });
  });

  it("validates input at the boundary", async () => {
    await expect(upsertAccount(db, { platform: "", handle: "a", createdAt: T0 })).rejects.toThrow();
  });
});

describe("upsertPost", () => {
  it("twice yields one row and the same id, updating mutable fields", async () => {
    const { accountId, postId } = await seedPost();
    const second = await upsertPost(db, {
      accountId,
      platform: "instagram",
      externalId: "e1",
      caption: "new caption",
      publishedAt: T0,
      firstSeenAt: T0 + 99,
    });
    expect(second).toBe(postId);
    const rows = await db.execute("SELECT caption, first_seen_at FROM posts");
    expect(rows.rows).toHaveLength(1);
    expect(rows.rows[0]?.caption).toBe("new caption");
    expect(Number(rows.rows[0]?.first_seen_at)).toBe(T0);
  });

  it("stores video_url and a later upsert without one does not erase it", async () => {
    const { accountId } = await seedPost();
    const base = { accountId, platform: "instagram", externalId: "e1", publishedAt: T0, firstSeenAt: T0 };
    await upsertPost(db, { ...base, videoUrl: "https://x.cdninstagram.com/v.mp4" });
    await upsertPost(db, base);
    const read = async () => (await db.execute("SELECT video_url FROM posts")).rows[0]?.video_url;
    expect(await read()).toBe("https://x.cdninstagram.com/v.mp4");
    await upsertPost(db, { ...base, videoUrl: "https://y.cdninstagram.com/new.mp4" });
    expect(await read()).toBe("https://y.cdninstagram.com/new.mp4");
  });
});

describe("latestSnapshotsForAccount", () => {
  it("returns only the newest snapshot per post, shaped for PostSample", async () => {
    const { accountId, postId } = await seedPost();
    const other = await upsertPost(db, {
      accountId,
      platform: "instagram",
      externalId: "e2",
      publishedAt: T0 + 10,
      durationS: 30,
      isPinned: true,
      firstSeenAt: T0,
    });
    await addSnapshot(db, { postId, capturedAt: T0 + 100, views: 10, comments: 1 });
    await addSnapshot(db, { postId, capturedAt: T0 + 300, views: 30, comments: 3, ageBucket: "24h" });
    await addSnapshot(db, { postId, capturedAt: T0 + 200, views: 20, comments: 2 });
    await addSnapshot(db, { postId: other, capturedAt: T0 + 50, views: 5 });

    const rows = await latestSnapshotsForAccount(db, accountId);
    expect(rows).toHaveLength(2);
    const main = rows.find((r) => r.postId === postId);
    expect(main).toMatchObject({ views: 30, comments: 3, capturedAt: T0 + 300 });
    expect(main?.publishedAt).toEqual(new Date(T0));
    const pinned = rows.find((r) => r.postId === other);
    expect(pinned).toMatchObject({ isPinned: true, durationS: 30, views: 5, likes: null });
  });
});

describe("outliers", () => {
  it("re-scoring keeps existing classification labels", async () => {
    const { postId } = await seedPost();
    await saveOutlier(db, score(postId));
    await db.execute({
      sql: "UPDATE outliers SET hook_pattern='question', format='talking_head', angle='contrarian', cta_type='comment', classified_at=? WHERE post_id=?",
      args: [T0 + 2000, postId],
    });
    await saveOutlier(db, score(postId, { x: 4, scoredAt: T0 + 3000, reason: "Re-scored" }));

    const [row] = await listOutliers(db);
    expect(row).toMatchObject({
      postId,
      x: 4,
      reason: "Re-scored",
      scoredAt: T0 + 3000,
      hookPattern: "question",
      format: "talking_head",
      angle: "contrarian",
      ctaType: "comment",
      classifiedAt: T0 + 2000,
      ratios: { comments: 3, views: 1.5 },
      floorsMet: true,
      isMeme: false,
    });
    expect(await listOutliers(db)).toHaveLength(1);
  });

  it("filters by sinceMs and unclassifiedOnly", async () => {
    const a = (await seedPost("a")).postId;
    const b = (await seedPost("b")).postId;
    await saveOutlier(db, score(a, { scoredAt: T0 + 100 }));
    await saveOutlier(db, score(b, { scoredAt: T0 + 900 }));
    await db.execute({ sql: "UPDATE outliers SET classified_at=? WHERE post_id=?", args: [T0, b] });

    expect((await listOutliers(db)).map((o) => o.postId).sort()).toEqual([a, b].sort());
    expect((await listOutliers(db, { sinceMs: T0 + 500 })).map((o) => o.postId)).toEqual([b]);
    expect((await listOutliers(db, { unclassifiedOnly: true })).map((o) => o.postId)).toEqual([a]);
    expect(await listOutliers(db, { sinceMs: T0 + 500, unclassifiedOnly: true })).toEqual([]);
  });
});

describe("getScriptBrief on an old or broken plan row", () => {
  it("returns null instead of throwing when the stored slate does not parse", async () => {
    const { saveScript, attachScriptToPlan, getScriptBrief } = await import("../../src/db/repo.ts");
    await db.execute({ sql: "INSERT INTO plans (id, date, seed, items_json, created_at) VALUES ('p1', '2026-01-01', 's', ?, 1)", args: [JSON.stringify({ items: [{ slot: 0, bogus: true }], notes: 7 })] });
    const id = await saveScript(db, { title: "T", bodyMd: "b", createdAt: T0 });
    await attachScriptToPlan(db, id, "p1", 0);
    await expect(getScriptBrief(db, id)).resolves.toBeNull();
    await db.execute("UPDATE plans SET items_json = 'not json' WHERE id = 'p1'");
    await expect(getScriptBrief(db, id)).resolves.toBeNull();
  });
});

describe("content type on stored plans", () => {
  const item = { slot: 1, pillarId: "p", kind: "original", hookPattern: "h", format: "f", angle: "a", mix: "historia", why: "w" };
  it("stores and returns contentType, and old plans without it still parse", async () => {
    const { saveScript, attachScriptToPlan, getScriptBrief, savePlan, getPlanByDate } = await import("../../src/db/repo.ts");
    await savePlan(db, { date: "2026-11-17", seed: "s", items: [{ ...item, contentType: "caso_exito" } as never], notes: [], createdAt: 1 });
    await savePlan(db, { date: "2026-11-16", seed: "s", items: [item as never], notes: [], createdAt: 1 });
    expect((await getPlanByDate(db, "2026-11-17"))?.items[0]?.contentType).toBe("caso_exito");
    expect((await getPlanByDate(db, "2026-11-16"))?.items[0]?.contentType).toBeUndefined();
    const plan = (await getPlanByDate(db, "2026-11-17"))!;
    const id = await saveScript(db, { title: "T", bodyMd: "b", createdAt: T0 });
    await attachScriptToPlan(db, id, plan.id, 1);
    expect((await getScriptBrief(db, id))?.contentType).toBe("caso_exito");
  });
});
