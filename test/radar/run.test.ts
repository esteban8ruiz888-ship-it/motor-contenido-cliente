import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Client } from "@libsql/client";
import { openDb } from "../../src/db/client.ts";
import { migrate } from "../../src/db/migrate.ts";
import { listOutliers } from "../../src/db/repo.ts";
import { createFixtureProvider } from "../../src/providers/fixtures.ts";
import type { ScrapeProvider } from "../../src/providers/types.ts";
import { runRadar } from "../../src/radar/run.ts";
import { seedAccounts } from "../../src/radar/seed.ts";

const dir = new URL("../fixtures/apify", import.meta.url).pathname;
const NOW = new Date("2026-11-01T12:00:00.000Z");

let db: Client;
beforeEach(async () => {
  db = openDb(":memory:");
  await migrate(db);
  await seedAccounts(db, ["demo_creator_a", "demo_creator_b"], { platform: "instagram", isOwn: false });
});
afterEach(() => {
  db.close();
});

const count = async (table: string): Promise<number> =>
  Number((await db.execute(`SELECT COUNT(*) AS n FROM ${table}`)).rows[0]?.n);

const base = () => ({ db, provider: createFixtureProvider(dir), now: NOW, perDay: 2, postsPerAccount: 50 });

async function outlierRows() {
  const res = await db.execute(
    `SELECT a.handle, p.external_id, o.x FROM outliers o
     JOIN posts p ON p.id = o.post_id JOIN accounts a ON a.id = p.account_id ORDER BY p.external_id`,
  );
  return res.rows.map((r) => ({ handle: String(r.handle), externalId: String(r.external_id), x: Number(r.x) }));
}

describe("runRadar", () => {
  it("finds and stores the known outlier of demo_creator_a", async () => {
    const summary = await runRadar(base());
    expect(summary.accountsScanned).toBe(2);
    expect(summary.postsSeen).toBe(17);
    expect(summary.skipped).toEqual([]);
    const rows = await outlierRows();
    expect(rows).toHaveLength(summary.outliersFound);
    const hit = rows.find((r) => r.externalId === "91005");
    expect(hit?.handle).toBe("demo_creator_a");
    expect(hit?.x).toBeGreaterThanOrEqual(2);
  });

  it("stores the video url of posts that have one", async () => {
    await runRadar(base());
    const rows = (await db.execute("SELECT external_id, video_url FROM posts WHERE video_url IS NOT NULL ORDER BY external_id")).rows;
    expect(rows.map((r) => String(r.external_id))).toEqual(["91005", "91007"]);
  });

  it("never stores the very short clip as an outlier", async () => {
    await runRadar(base());
    expect((await outlierRows()).map((r) => r.externalId)).not.toContain("91007");
  });

  it("is idempotent: a second identical run keeps the same row counts", async () => {
    await runRadar(base());
    const before = [await count("posts"), await count("snapshots"), await count("outliers")];
    const second = await runRadar(base());
    const after = [await count("posts"), await count("snapshots"), await count("outliers")];
    expect(after).toEqual(before);
    expect(before.every((n) => n > 0)).toBe(true);
    expect(second.outliersFound).toBe((await listOutliers(db)).length);
  });

  it("records a failing account in skipped and still processes the other", async () => {
    const real = createFixtureProvider(dir);
    const provider: ScrapeProvider = {
      ...real,
      async fetchRecentPosts(input) {
        if (input.handle === "demo_creator_b") throw new Error("boom");
        return real.fetchRecentPosts(input);
      },
    };
    const summary = await runRadar({ ...base(), provider });
    expect(summary.accountsScanned).toBe(1);
    expect(summary.skipped).toEqual([{ handle: "demo_creator_b", reason: "boom" }]);
    expect((await outlierRows()).map((r) => r.externalId)).toContain("91005");
  });

  it("produces no outliers when an account has fewer than 5 eligible posts", async () => {
    const summary = await runRadar({ ...base(), postsPerAccount: 4 });
    expect(summary.postsSeen).toBe(8);
    expect(summary.outliersFound).toBe(0);
    expect(await count("outliers")).toBe(0);
  });

  it("reports the budget cap through limitedBy", async () => {
    const provider: ScrapeProvider = { ...createFixtureProvider(dir), costPerAccountUsd: 0.05 };
    const summary = await runRadar({ ...base(), provider, budget: { remainingUsd: 0.05, daysLeft: 1 } });
    expect(summary.limitedBy).toBe("budget");
    expect(summary.accountsScanned).toBe(1);
  });

  it("leaves own accounts out", async () => {
    await seedAccounts(db, ["me_myself"], { platform: "instagram", isOwn: true });
    const summary = await runRadar(base());
    expect(summary.accountsScanned).toBe(2);
    expect(summary.skipped).toEqual([]);
  });
});
