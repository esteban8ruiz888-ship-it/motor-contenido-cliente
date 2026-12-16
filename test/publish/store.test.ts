import type { Client } from "@libsql/client";
import { beforeEach, describe, expect, it } from "vitest";
import {
  claimPublication,
  HEARTBEAT_STALE_MS,
  latestPublication,
  markFailed,
  markPublished,
  markUnknown,
  reapStalePublications,
  resolveUnknownAsFailed,
  setContainerId,
  touchHeartbeat,
} from "../../src/publish/store.ts";
import { memDb } from "../runner/helpers.ts";

let db: Client;
beforeEach(async () => {
  db = await memDb();
});

describe("publications store", () => {
  it("claims a free source and shows it as publishing", async () => {
    const r = await claimPublication(db, { kind: "reel", sourceId: "s1", caption: "c", nowMs: 1000 });
    expect(r.ok).toBe(true);
    expect((await latestPublication(db, "reel", "s1"))?.status).toBe("publishing");
  });

  it("refuses a second claim while publishing, and after it was published", async () => {
    const a = await claimPublication(db, { kind: "reel", sourceId: "s1", caption: "c", nowMs: 1000 });
    expect((await claimPublication(db, { kind: "reel", sourceId: "s1", caption: "c", nowMs: 1001 })).ok).toBe(false);
    if (!a.ok) throw new Error("unreachable");
    await markPublished(db, a.id, { mediaId: "m1", permalink: "https://x/p", nowMs: 2000 });
    const again = await claimPublication(db, { kind: "reel", sourceId: "s1", caption: "c", nowMs: 3000 });
    expect(again).toMatchObject({ ok: false, existing: { status: "published", igMediaId: "m1" } });
  });

  it("allows only one winner among concurrent claims", async () => {
    const results = await Promise.all(Array.from({ length: 8 }, (_, i) => claimPublication(db, { kind: "carousel", sourceId: "c1", caption: "c", nowMs: 1000 + i })));
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    const n = await db.execute("SELECT COUNT(*) AS n FROM publications");
    expect(Number(n.rows[0]?.n)).toBe(1);
  });

  it("lets a failed source be retried, keeping the failed row as history", async () => {
    const a = await claimPublication(db, { kind: "reel", sourceId: "s1", caption: "c", nowMs: 1000 });
    if (!a.ok) throw new Error("unreachable");
    await markFailed(db, a.id, "boom");
    const b = await claimPublication(db, { kind: "reel", sourceId: "s1", caption: "c", nowMs: 2000 });
    expect(b.ok).toBe(true);
    const n = await db.execute("SELECT COUNT(*) AS n FROM publications");
    expect(Number(n.rows[0]?.n)).toBe(2);
  });

  it("different kinds or sources do not block each other", async () => {
    expect((await claimPublication(db, { kind: "reel", sourceId: "x", caption: "c", nowMs: 1 })).ok).toBe(true);
    expect((await claimPublication(db, { kind: "carousel", sourceId: "x", caption: "c", nowMs: 1 })).ok).toBe(true);
    expect((await claimPublication(db, { kind: "reel", sourceId: "y", caption: "c", nowMs: 1 })).ok).toBe(true);
  });

  it("does not reap a publication whose heartbeat is fresh, however old the attempt is", async () => {
    const a = await claimPublication(db, { kind: "reel", sourceId: "s1", caption: "c", nowMs: 0 });
    if (!a.ok) throw new Error("unreachable");
    await setContainerId(db, a.id, "555");
    await touchHeartbeat(db, a.id, 40 * 60_000);
    expect(await reapStalePublications(db, 40 * 60_000 + HEARTBEAT_STALE_MS - 1)).toBe(0);
    const again = await claimPublication(db, { kind: "reel", sourceId: "s1", caption: "c", nowMs: 40 * 60_000 + 1000 });
    expect(again.ok).toBe(false);
    expect((await latestPublication(db, "reel", "s1"))?.status).toBe("publishing");
  });

  it("reaps a silent attempt that never reached media_publish as a safe failure", async () => {
    await claimPublication(db, { kind: "reel", sourceId: "s1", caption: "c", nowMs: 1000 });
    expect(await reapStalePublications(db, 1000 + HEARTBEAT_STALE_MS - 1)).toBe(0);
    expect(await reapStalePublications(db, 1000 + HEARTBEAT_STALE_MS + 1)).toBe(1);
    const last = await latestPublication(db, "reel", "s1");
    expect(last?.status).toBe("failed");
    expect(last?.error).toMatch(/interrump/i);
    expect((await claimPublication(db, { kind: "reel", sourceId: "s1", caption: "c", nowMs: 1000 + HEARTBEAT_STALE_MS + 2 })).ok).toBe(true);
  });

  it("reaps a silent attempt that already had a container as 'unknown', which keeps the lock", async () => {
    const a = await claimPublication(db, { kind: "reel", sourceId: "s1", caption: "c", nowMs: 1000 });
    if (!a.ok) throw new Error("unreachable");
    await setContainerId(db, a.id, "555");
    expect(await reapStalePublications(db, 1000 + HEARTBEAT_STALE_MS + 1)).toBe(1);
    const last = await latestPublication(db, "reel", "s1");
    expect(last).toMatchObject({ status: "unknown", containerId: "555" });
    const again = await claimPublication(db, { kind: "reel", sourceId: "s1", caption: "c", nowMs: 1000 + HEARTBEAT_STALE_MS + 2 });
    expect(again).toMatchObject({ ok: false, existing: { status: "unknown" } });
  });

  it("markUnknown keeps the lock, and only an explicit resolve moves unknown to failed", async () => {
    const a = await claimPublication(db, { kind: "reel", sourceId: "s1", caption: "c", nowMs: 1 });
    if (!a.ok) throw new Error("unreachable");
    await markUnknown(db, a.id, "no se sabe");
    expect((await claimPublication(db, { kind: "reel", sourceId: "s1", caption: "c", nowMs: 2 })).ok).toBe(false);
    expect(await resolveUnknownAsFailed(db, "reel", "s1")).toBe(true);
    expect(await latestPublication(db, "reel", "s1")).toMatchObject({ status: "failed" });
    expect(await resolveUnknownAsFailed(db, "reel", "s1")).toBe(false);
    expect((await claimPublication(db, { kind: "reel", sourceId: "s1", caption: "c", nowMs: 3 })).ok).toBe(true);
  });

  it("does not resolve a published or publishing row as failed", async () => {
    const a = await claimPublication(db, { kind: "reel", sourceId: "s1", caption: "c", nowMs: 1 });
    if (!a.ok) throw new Error("unreachable");
    expect(await resolveUnknownAsFailed(db, "reel", "s1")).toBe(false);
    await markPublished(db, a.id, { mediaId: null, permalink: null, nowMs: 2 });
    expect(await resolveUnknownAsFailed(db, "reel", "s1")).toBe(false);
    expect(await latestPublication(db, "reel", "s1")).toMatchObject({ status: "published", igMediaId: null });
  });

  it("persists the container id before publishing", async () => {
    const a = await claimPublication(db, { kind: "reel", sourceId: "s1", caption: "c", nowMs: 1 });
    if (!a.ok) throw new Error("unreachable");
    await setContainerId(db, a.id, "17900000000000001");
    expect((await latestPublication(db, "reel", "s1"))?.containerId).toBe("17900000000000001");
  });

  it("stores the error text", async () => {
    const a = await claimPublication(db, { kind: "reel", sourceId: "s1", caption: "c", nowMs: 1 });
    if (!a.ok) throw new Error("unreachable");
    await markFailed(db, a.id, "Instagram dijo no");
    expect(await latestPublication(db, "reel", "s1")).toMatchObject({ status: "failed", error: "Instagram dijo no" });
  });
});

describe("writes from a reaped attempt", () => {
  it("setContainerId refuses (throws) once the attempt is no longer publishing", async () => {
    const a = await claimPublication(db, { kind: "reel", sourceId: "s9", caption: "c", nowMs: 1000 });
    if (!a.ok) throw new Error("unreachable");
    await reapStalePublications(db, 1000 + HEARTBEAT_STALE_MS + 1);
    await expect(setContainerId(db, a.id, "C1")).rejects.toThrow();
    expect((await latestPublication(db, "reel", "s9"))?.containerId).toBeNull();
  });

  it("markFailed only moves publishing/unknown rows; it never turns a published row into failed", async () => {
    const a = await claimPublication(db, { kind: "reel", sourceId: "s8", caption: "c", nowMs: 1000 });
    if (!a.ok) throw new Error("unreachable");
    await markPublished(db, a.id, { mediaId: "m", permalink: null, nowMs: 2000 });
    await markFailed(db, a.id, "late failure");
    expect((await latestPublication(db, "reel", "s8"))?.status).toBe("published");
  });

  it("markPublished still records the truth after the reaper settled the row as unknown", async () => {
    const a = await claimPublication(db, { kind: "reel", sourceId: "s7", caption: "c", nowMs: 1000 });
    if (!a.ok) throw new Error("unreachable");
    await setContainerId(db, a.id, "C1");
    await reapStalePublications(db, 1000 + HEARTBEAT_STALE_MS + 1);
    await markPublished(db, a.id, { mediaId: "m", permalink: null, nowMs: 2000 });
    expect((await latestPublication(db, "reel", "s7"))?.status).toBe("published");
  });
});
