import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Client } from "@libsql/client";
import type { Pillar } from "../../src/brand/load.ts";
import { latestWeights, saveOutlier, setOutlierLabels, upsertAccount, upsertPost } from "../../src/db/repo.ts";
import { computeLearning } from "../../src/learn/run.ts";
import { planDay } from "../../src/planner/run.ts";
import { memDb } from "../runner/helpers.ts";
import { alphaWinsDataset, NOW, OWN, seedOwnPosts } from "./helpers.ts";

let db: Client;
beforeEach(async () => {
  db = await memDb();
});
afterEach(() => {
  db.close();
});

const args = () => ({ db, now: NOW, timeZone: "UTC", ownHandle: OWN });

const pillar = (id: string): Pillar => ({ id, name: id, stage: "awareness", audience: "a", promise: "p", angles: ["x"] });

describe("computeLearning", () => {
  it("persists a row and latestWeights returns it", async () => {
    await seedOwnPosts(db, alphaWinsDataset());
    expect(await latestWeights(db)).toBeNull();

    const res = await computeLearning(args());
    expect(res.ownPosts).toBe(24);
    expect(res.ownShare).toBe(1);
    expect(res.weights.pillar?.alpha).toBe(2);
    expect(res.weights.pillar?.beta).toBe(1);

    const rows = await db.execute("SELECT * FROM learned_weights");
    expect(rows.rows).toHaveLength(1);

    const stored = await latestWeights(db);
    expect(stored).not.toBeNull();
    expect(stored?.weights).toEqual(res.weights);
    expect(stored?.ownPosts).toBe(24);
    expect(stored?.ownShare).toBe(1);
    expect(stored?.computedAt).toBe(NOW.getTime());
    expect(stored?.reportMd).toBe(res.reportMd);
  });

  it("latestWeights returns the newest computation", async () => {
    await seedOwnPosts(db, alphaWinsDataset());
    await computeLearning(args());
    await computeLearning({ ...args(), now: new Date(NOW.getTime() + 1000) });
    const stored = await latestWeights(db);
    expect(stored?.computedAt).toBe(NOW.getTime() + 1000);
    expect(Number((await db.execute("SELECT COUNT(*) AS n FROM learned_weights")).rows[0]?.n)).toBe(2);
  });

  it("does not persist when persist is false", async () => {
    await seedOwnPosts(db, alphaWinsDataset());
    await computeLearning({ ...args(), persist: false });
    expect(await latestWeights(db)).toBeNull();
  });

  it("writes a Spanish Markdown report with the median, wins, GAP lines and the own share", async () => {
    await seedOwnPosts(db, alphaWinsDataset());
    const { reportMd } = await computeLearning(args());
    expect(reportMd).toMatch(/^# /);
    expect(reportMd).toContain("Mediana general");
    expect(reportMd).toContain("Lo que funciona");
    expect(reportMd).toContain("Lo que no funciona");
    expect(reportMd).toContain('pilar "alpha"');
    expect(reportMd).toMatch(/100 %/); // own share
    expect(reportMd).toContain("GAP:");
  });

  it("posts without a linked script only contribute length and slot features", async () => {
    await seedOwnPosts(
      db,
      Array.from({ length: 8 }, (_, i) => ({ id: `n${i}`, daysAgo: 3 + i, comments: 100, views: 1000 })),
    );
    const res = await computeLearning(args());
    expect(res.ownPosts).toBe(8);
    expect(Object.keys(res.weights).sort()).toEqual(["length_bucket", "slot"]);
  });

  it("falls back to competitor stats when the own account has no data", async () => {
    const accountId = await upsertAccount(db, { platform: "instagram", handle: "rival", createdAt: 1 });
    for (let i = 0; i < 6; i++) {
      const postId = await upsertPost(db, {
        accountId, platform: "instagram", externalId: `r${i}`, publishedAt: 1000 + i, firstSeenAt: 1,
      });
      await saveOutlier(db, {
        postId, x: i < 5 ? 2 + i : 9, ratios: {}, floorsMet: true, isMeme: false, reason: "Outlier", baselineN: 9, scoredAt: 5,
      });
      await setOutlierLabels(
        db, postId, { hookPattern: "list", format: "reaction", angle: "news", ctaType: "link" }, 6,
      );
    }
    const res = await computeLearning({ ...args(), ownHandle: "nobody" });
    expect(res.ownPosts).toBe(0);
    expect(res.ownShare).toBe(0);
    expect(res.weights.hook_pattern?.list).toBeDefined();
    expect(res.weights.pillar).toBeUndefined();
  });
});

describe("learned weights feed the planner", () => {
  it("planDay with the learned weights picks the winning pillar more often than neutral weights", async () => {
    await seedOwnPosts(db, alphaWinsDataset());
    await computeLearning(args());
    const learned = (await latestWeights(db))?.weights;
    expect(learned?.pillar?.alpha).toBe(2);

    const brand = { pillars: [pillar("alpha"), pillar("beta"), pillar("gamma")] };
    const countAlpha = async (weights?: Record<string, Record<string, number>>) => {
      let n = 0;
      for (let i = 0; i < 100; i++) {
        await db.execute("DELETE FROM plans");
        const now = new Date(Date.UTC(2027, 0, 1 + i, 12));
        const { plan } = await planDay({ db, brand, now, timeZone: "UTC", slots: 1, explore: 0, ...(weights ? { weights } : {}) });
        if (plan.items[0]?.pillarId === "alpha") n++;
      }
      return n;
    };

    const withLearning = await countAlpha(learned);
    const neutral = await countAlpha();
    expect(withLearning).toBeGreaterThan(neutral);
  });
});
