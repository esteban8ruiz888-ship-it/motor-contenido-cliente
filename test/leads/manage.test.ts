import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Client } from "@libsql/client";
import { openDb } from "../../src/db/client.ts";
import { migrate } from "../../src/db/migrate.ts";
import { listLeads, saveKeywordLead, upsertAccount, upsertPost } from "../../src/db/repo.ts";
import { formatLeads, markLead, parseMarkStatus, parseStatusFilter, showLeads } from "../../src/leads/manage.ts";

let db: Client;
beforeEach(async () => {
  db = openDb(":memory:");
  await migrate(db);
  const accountId = await upsertAccount(db, { platform: "instagram", handle: "me", isOwn: true, createdAt: 1 });
  const postId = await upsertPost(db, { accountId, platform: "instagram", externalId: "A", url: "https://ig/p/A", publishedAt: 1, firstSeenAt: 1 });
  const base = { postId, offerId: "x", firstSeenAt: 2 };
  await saveKeywordLead(db, { ...base, commentId: "c1", keyword: "PH", username: "ana", commentedAt: Date.UTC(2026, 10, 16) });
  await saveKeywordLead(db, { ...base, commentId: "c2", keyword: "SOFTWARE", username: "luis", commentedAt: Date.UTC(2026, 10, 15) });
});
afterEach(() => db.close());

const NOW = new Date("2026-11-17T12:00:00Z");

describe("lead CLI logic", () => {
  it("parses status filters and mark targets, rejecting anything else", () => {
    expect(parseStatusFilter(undefined)).toBe("new");
    expect(parseStatusFilter("won")).toBe("won");
    expect(parseStatusFilter("all")).toBe("all");
    expect(parseStatusFilter("bogus")).toBeNull();
    expect(parseMarkStatus("contacted")).toBe("contacted");
    expect(parseMarkStatus("won")).toBe("won");
    expect(parseMarkStatus("lost")).toBe("lost");
    expect(parseMarkStatus("new")).toBeNull();
    expect(parseMarkStatus(undefined)).toBeNull();
  });

  it("lists new leads by default, in Spanish, with the comment id to mark them", async () => {
    const text = await showLeads(db, undefined);
    expect(text).toContain("Leads con estado nuevo: 2");
    expect(text).toContain("[c1] @ana · PH · 2026-11-16 · https://ig/p/A");
    expect(text).toContain("[c2] @luis · SOFTWARE · 2026-11-15 · https://ig/p/A");
    expect(text).toContain("pnpm leads --mark <id> --as contacted|won|lost");
  });

  it("says so when there is nothing to list", async () => {
    expect(await showLeads(db, "won")).toBe("No hay leads con estado ganado.");
    expect(formatLeads([], "new")).toBe("No hay leads con estado nuevo.");
  });

  it("moves a lead new -> contacted -> won and each list reflects it", async () => {
    expect((await markLead(db, "c1", "contacted", NOW)).ok).toBe(true);
    expect(await showLeads(db, undefined)).not.toContain("[c1]");
    expect(await showLeads(db, "contacted")).toContain("[c1] @ana");
    const won = await markLead(db, "c1", "won", new Date(NOW.getTime() + 1000));
    expect(won).toEqual({ ok: true, message: "Lead c1 (@ana) marcado como ganado." });
    const [row] = await listLeads(db, { status: "won" });
    expect(row).toMatchObject({ commentId: "c1", status: "won", contactedAt: NOW.getTime() });
    expect(await showLeads(db, "all")).toContain("Leads con cualquier estado: 2");
  });

  it("reports an unknown comment id in Spanish without changing anything", async () => {
    const res = await markLead(db, "nope", "lost", NOW);
    expect(res).toEqual({ ok: false, message: "No existe un lead con el comentario nope. Mirá los ids con pnpm leads." });
    expect((await listLeads(db, { status: "new" })).length).toBe(2);
  });
});
