import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Client } from "@libsql/client";
import { openDb } from "../../src/db/client.ts";
import { migrate } from "../../src/db/migrate.ts";
import { leadCountsByPost, listLeads, saveKeywordLead, setLeadStatus, upsertAccount, upsertPost } from "../../src/db/repo.ts";

let db: Client;
let postA: string;
let postB: string;

beforeEach(async () => {
  db = openDb(":memory:");
  await migrate(db);
  const accountId = await upsertAccount(db, { platform: "instagram", handle: "me", isOwn: true, createdAt: 1 });
  const mk = (externalId: string) =>
    upsertPost(db, { accountId, platform: "instagram", externalId, url: `https://ig/p/${externalId}`, publishedAt: 1, firstSeenAt: 1 });
  postA = await mk("A");
  postB = await mk("B");
});
afterEach(() => db.close());

const lead = (over: Partial<Parameters<typeof saveKeywordLead>[1]> = {}) => ({
  commentId: "c1",
  postId: postA,
  keyword: "PH",
  offerId: "agente-ph",
  username: "ana",
  commentedAt: 1000,
  firstSeenAt: 2000,
  ...over,
});

describe("keyword lead repo", () => {
  it("saves a lead once: the second save with the same comment id is a no-op", async () => {
    expect(await saveKeywordLead(db, lead())).toBe(true);
    expect(await saveKeywordLead(db, lead({ username: "other", firstSeenAt: 9999 }))).toBe(false);
    const rows = await listLeads(db);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      commentId: "c1",
      postId: postA,
      postUrl: "https://ig/p/A",
      keyword: "PH",
      offerId: "agente-ph",
      username: "ana",
      commentedAt: 1000,
      firstSeenAt: 2000,
      status: "new",
      contactedAt: null,
    });
  });

  it("never overwrites a status set by the owner when the lead is saved again", async () => {
    await saveKeywordLead(db, lead());
    expect(await setLeadStatus(db, "c1", "contacted", 5000)).toBe(true);
    await saveKeywordLead(db, lead());
    const [row] = await listLeads(db);
    expect(row).toMatchObject({ status: "contacted", contactedAt: 5000 });
  });

  it("filters by status and by sinceMs (comment time), newest comment first", async () => {
    await saveKeywordLead(db, lead({ commentId: "c1", commentedAt: 1000 }));
    await saveKeywordLead(db, lead({ commentId: "c2", commentedAt: 3000, username: "b" }));
    await saveKeywordLead(db, lead({ commentId: "c3", commentedAt: 2000, username: "c" }));
    await setLeadStatus(db, "c3", "won", 4000);
    expect((await listLeads(db)).map((l) => l.commentId)).toEqual(["c2", "c3", "c1"]);
    expect((await listLeads(db, { status: "new" })).map((l) => l.commentId)).toEqual(["c2", "c1"]);
    expect((await listLeads(db, { sinceMs: 2000 })).map((l) => l.commentId)).toEqual(["c2", "c3"]);
    expect((await listLeads(db, { status: "won", sinceMs: 2500 }))).toEqual([]);
  });

  it("setLeadStatus keeps the first contact time on later transitions and reports unknown ids", async () => {
    await saveKeywordLead(db, lead());
    await setLeadStatus(db, "c1", "contacted", 5000);
    await setLeadStatus(db, "c1", "won", 6000);
    expect((await listLeads(db))[0]).toMatchObject({ status: "won", contactedAt: 5000 });
    expect(await setLeadStatus(db, "nope", "lost", 7000)).toBe(false);
  });

  it("counts leads per post", async () => {
    await saveKeywordLead(db, lead({ commentId: "c1" }));
    await saveKeywordLead(db, lead({ commentId: "c2", username: "b" }));
    await saveKeywordLead(db, lead({ commentId: "c3", postId: postB, username: "c" }));
    const counts = await leadCountsByPost(db);
    expect(Object.fromEntries(counts)).toEqual({ [postA]: 2, [postB]: 1 });
  });
});
