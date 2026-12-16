import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Client } from "@libsql/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadCarouselConfig } from "../../src/carousel/config.ts";
import { listFollowerCounts, listOwnPostShares, recordFollowerCount } from "../../src/growth/store.ts";
import { recordSnapshot, upsertAccount, upsertPost } from "../../src/db/repo.ts";
import { memDb } from "../runner/helpers.ts";

let db: Client;
beforeEach(async () => {
  db = await memDb();
});
afterEach(() => db.close());

describe("follower_counts", () => {
  it("keeps one number per platform and day; the last reading of the day wins", async () => {
    await recordFollowerCount(db, "instagram", "2026-11-20", 1000);
    await recordFollowerCount(db, "instagram", "2026-11-20", 1012);
    await recordFollowerCount(db, "instagram", "2026-11-19", 990);
    await recordFollowerCount(db, "tiktok", "2026-11-20", 55);
    expect(await listFollowerCounts(db, "instagram")).toEqual([
      { day: "2026-11-19", count: 990 },
      { day: "2026-11-20", count: 1012 },
    ]);
    expect(await listFollowerCounts(db, "tiktok")).toEqual([{ day: "2026-11-20", count: 55 }]);
  });

  it("rejects negative or non-integer counts before touching the table", async () => {
    await expect(recordFollowerCount(db, "tiktok", "2026-11-20", -1)).rejects.toThrow();
    await expect(recordFollowerCount(db, "tiktok", "2026-11-20", 1.5)).rejects.toThrow();
    await expect(recordFollowerCount(db, "tiktok", "20-11-2026", 5)).rejects.toThrow();
    expect(await listFollowerCounts(db, "tiktok")).toEqual([]);
  });

  it("can limit to the last N days", async () => {
    for (const [d, n] of [["2026-10-01", 1], ["2026-11-19", 2], ["2026-11-20", 3]] as const) await recordFollowerCount(db, "instagram", d, n);
    expect((await listFollowerCounts(db, "instagram", "2026-11-01")).map((r) => r.day)).toEqual(["2026-11-19", "2026-11-20"]);
  });
});

describe("listOwnPostShares", () => {
  it("returns own Instagram posts with their newest snapshot", async () => {
    const own = await upsertAccount(db, { platform: "instagram", handle: "yo", isOwn: true, createdAt: 1 });
    const other = await upsertAccount(db, { platform: "instagram", handle: "otro", isOwn: false, createdAt: 1 });
    const mk = (accountId: string, externalId: string) =>
      upsertPost(db, { accountId, platform: "instagram", externalId, url: `https://x/${externalId}`, caption: externalId, publishedAt: 5, durationS: null, isPinned: false, firstSeenAt: 1 });
    const a = await mk(own, "a");
    await mk(other, "z");
    await recordSnapshot(db, { postId: a, capturedAt: 10, ageBucket: null, views: 1, likes: 1, comments: 0, shares: 1, saves: 1, reach: 10 });
    await recordSnapshot(db, { postId: a, capturedAt: 20, ageBucket: null, views: 2, likes: 2, comments: 0, shares: 4, saves: 5, reach: 30 });
    const rows = await listOwnPostShares(db);
    expect(rows).toEqual([{ postId: a, url: "https://x/a", caption: "a", publishedAt: 5, shares: 4, saves: 5, reach: 30 }]);
  });
});

describe("growth goal config", () => {
  it("defaults to 10,000 by 2026-12-31 and can be changed in carrusel.json", async () => {
    const dir = await mkdtemp(join(tmpdir(), "goal-"));
    expect((await loadCarouselConfig(dir)).growthGoal).toEqual({ followers: 10000, by: "2026-12-31" });
    await writeFile(join(dir, "carrusel.json"), JSON.stringify({ growthGoal: { followers: 5000, by: "2027-03-01" } }));
    expect((await loadCarouselConfig(dir)).growthGoal).toEqual({ followers: 5000, by: "2027-03-01" });
    await writeFile(join(dir, "carrusel.json"), JSON.stringify({ growthGoal: { followers: 5000 } }));
    expect((await loadCarouselConfig(dir)).growthGoal).toEqual({ followers: 5000, by: "2026-12-31" });
    await writeFile(join(dir, "carrusel.json"), JSON.stringify({ growthGoal: { followers: 0, by: "mañana" } }));
    await expect(loadCarouselConfig(dir)).rejects.toThrow(/growthGoal/);
  });
});
