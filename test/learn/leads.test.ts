import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Client } from "@libsql/client";
import { saveKeywordLead } from "../../src/db/repo.ts";
import { computeLearning } from "../../src/learn/run.ts";
import { renderLearningReport } from "../../src/learn/report.ts";
import { memDb } from "../runner/helpers.ts";
import { alphaWinsDataset, NOW, OWN, seedOwnPosts } from "./helpers.ts";

let db: Client;
beforeEach(async () => {
  db = await memDb();
});
afterEach(() => db.close());

const args = () => ({ db, now: NOW, timeZone: "UTC", ownHandle: OWN });

async function lead(commentId: string, postId: string, username = commentId) {
  await saveKeywordLead(db, { commentId, postId, keyword: "PH", offerId: "agente-ph", username, commentedAt: 1, firstSeenAt: 2 });
}

describe("learning report: leads", () => {
  it("shows leads per post and per pillar (through the linked script) in Spanish", async () => {
    const ids = await seedOwnPosts(db, alphaWinsDataset());
    await lead("c1", ids.a0!);
    await lead("c2", ids.a0!);
    await lead("c3", ids.a1!);
    await lead("c4", ids.b0!);

    const { reportMd } = await computeLearning(args());
    expect(reportMd).toContain("## Leads");
    expect(reportMd).toContain("Leads en total: 4");
    expect(reportMd).toContain("- https://instagram.com/p/a0: 2");
    expect(reportMd).toContain("- https://instagram.com/p/a1: 1");
    expect(reportMd).toContain("- https://instagram.com/p/b0: 1");
    expect(reportMd).toContain("- alpha: 3");
    expect(reportMd).toContain("- beta: 1");
    expect(reportMd).not.toContain("- gamma");
    // Personal data never goes into the learning report.
    expect(reportMd).not.toContain("c1");
  });

  it("groups leads of posts without a linked script under 'sin pilar'", async () => {
    const ids = await seedOwnPosts(db, [{ id: "x", daysAgo: 5, comments: 10, views: 100 }]);
    await lead("c1", ids.x!);
    const { reportMd } = await computeLearning(args());
    expect(reportMd).toContain("- sin pilar: 1");
  });

  it("leaves the report unchanged when there are no leads", async () => {
    await seedOwnPosts(db, alphaWinsDataset());
    const { reportMd } = await computeLearning({ ...args(), persist: false });
    expect(reportMd).not.toContain("Leads");
  });

  it("does not change the weights", async () => {
    const ids = await seedOwnPosts(db, alphaWinsDataset());
    const before = await computeLearning({ ...args(), persist: false });
    for (let i = 0; i < 5; i++) await lead(`k${i}`, ids.c0!);
    const after = await computeLearning({ ...args(), persist: false });
    expect(after.weights).toEqual(before.weights);
    expect(after.ownShare).toBe(before.ownShare);
  });

  it("renderLearningReport caps the per-post list at 10 lines", () => {
    const perPost = Array.from({ length: 14 }, (_, i) => ({ label: `post${i}`, count: 14 - i }));
    const text = renderLearningReport({
      own: { stats: [], n: 0, overallMedian: null },
      competitor: { stats: [], n: 0, overallMedian: null },
      ownPosts: 0,
      ownShare: 0,
      leads: { total: 105, perPost, perPillar: [{ label: "alpha", count: 105 }] },
    } as unknown as Parameters<typeof renderLearningReport>[0]);
    expect(text).toContain("- post9: 5");
    expect(text).not.toContain("- post10:");
    expect(text).toContain("... y 4 más");
  });
});
