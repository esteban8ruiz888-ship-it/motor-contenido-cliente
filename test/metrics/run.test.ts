import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Client } from "@libsql/client";
import { openDb } from "../../src/db/client.ts";
import { migrate } from "../../src/db/migrate.ts";
import { listScripts, saveScript, setScriptStatus, type ScriptStatus } from "../../src/db/repo.ts";
import { captureOwnMetrics } from "../../src/metrics/run.ts";
import type { MetricsProvider, OwnPostMetrics } from "../../src/metrics/types.ts";

const H = 3_600_000;
const PUB = new Date("2026-11-01T10:00:00Z");
const at = (hours: number) => new Date(PUB.getTime() + hours * H);

let db: Client;
beforeEach(async () => {
  db = openDb(":memory:");
  await migrate(db);
});
afterEach(() => db.close());

const post = (over: Partial<OwnPostMetrics> = {}): OwnPostMetrics => ({
  externalId: "p1",
  url: "https://www.instagram.com/reel/P1/",
  caption: "una caption cualquiera",
  publishedAt: PUB,
  kind: "reel",
  views: 100,
  likes: 10,
  ...over,
});

const providerOf = (posts: OwnPostMetrics[], badRows?: { line: number; reason: string }[]): MetricsProvider => ({
  name: "fake",
  fetchOwnPosts: async ({ limit }) => posts.slice(0, limit),
  ...(badRows && { badRows }),
});

const count = async (sql: string, args: (string | number)[] = []): Promise<number> =>
  Number((await db.execute({ sql, args })).rows[0]?.n);

async function addScript(
  id: string,
  title: string,
  status: ScriptStatus,
  hook = "Un hook larguísimo que nadie repite por casualidad",
): Promise<void> {
  await saveScript(db, { id, title, bodyMd: `# ${title}\n\n## Hook\n${hook}\n\n## CTA\nSeguime`, createdAt: 1 });
  await setScriptStatus(db, id, status);
}

const publishedPostId = async (scriptId: string): Promise<string | null> =>
  (await listScripts(db)).find((s) => s.id === scriptId)?.publishedPostId ?? null;

describe("captureOwnMetrics", () => {
  const run = (posts: OwnPostMetrics[], now: Date, extra: { badRows?: { line: number; reason: string }[] } = {}) =>
    captureOwnMetrics({ db, provider: providerOf(posts, extra.badRows), now, ownHandle: "yo" });

  it("creates the own account once, flagged is_own", async () => {
    await run([post()], at(1));
    await run([post()], at(25));
    expect(await count("SELECT COUNT(*) AS n FROM accounts WHERE handle = 'yo' AND is_own = 1")).toBe(1);
    expect(await count("SELECT COUNT(*) AS n FROM accounts")).toBe(1);
  });

  it("stores the post and a snapshot with the 1h bucket", async () => {
    const res = await run([post()], at(1));
    expect(res).toMatchObject({ posts: 1, snapshots: 1, bucketsFilled: 1, linkedScripts: 0 });
    const row = (await db.execute("SELECT age_bucket, views, likes, captured_at FROM snapshots")).rows[0]!;
    expect(row.age_bucket).toBe("1h");
    expect(Number(row.views)).toBe(100);
    expect(Number(row.captured_at)).toBe(at(1).getTime());
  });

  it("stores a null bucket outside every window", async () => {
    const res = await run([post()], at(10));
    expect(res.bucketsFilled).toBe(0);
    expect((await db.execute("SELECT age_bucket FROM snapshots")).rows[0]?.age_bucket).toBeNull();
  });

  it("is idempotent for the same now", async () => {
    const first = await run([post()], at(1));
    const second = await run([post()], at(1));
    expect(second).toEqual(first);
    expect(await count("SELECT COUNT(*) AS n FROM snapshots")).toBe(1);
    expect(await count("SELECT COUNT(*) AS n FROM posts")).toBe(1);
  });

  it("a second capture 24h later adds the 24h bucket and never duplicates 1h", async () => {
    await run([post()], at(1));
    const later = await run([post({ views: 900 })], at(25));
    expect(later.bucketsFilled).toBe(1);
    const buckets = (await db.execute("SELECT age_bucket FROM snapshots ORDER BY captured_at")).rows.map((r) => r.age_bucket);
    expect(buckets).toEqual(["1h", "24h"]);
  });

  it("a second capture inside the same window gets a null bucket", async () => {
    await run([post()], at(1));
    const again = await run([post()], at(1.5));
    expect(again.bucketsFilled).toBe(0);
    expect(await count("SELECT COUNT(*) AS n FROM snapshots WHERE age_bucket = '1h'")).toBe(1);
    expect(await count("SELECT COUNT(*) AS n FROM snapshots")).toBe(2);
  });

  it("re-running the same now after an earlier bucket keeps that snapshot's bucket", async () => {
    await run([post()], at(25));
    await run([post()], at(25));
    expect(await count("SELECT COUNT(*) AS n FROM snapshots WHERE age_bucket = '24h'")).toBe(1);
  });

  it("passes badRows through from the provider", async () => {
    const res = await run([post()], at(1), { badRows: [{ line: 3, reason: "x" }] });
    expect(res.badRows).toEqual([{ line: 3, reason: "x" }]);
    const clean = await run([post()], at(1));
    expect(clean.badRows).toBeUndefined();
  });

  describe("script linking", () => {
    it("links by marker #mc-<first 8 chars of script id>", async () => {
      await addScript("abcd1234-aaaa-bbbb", "Otro título", "published");
      const res = await run([post({ caption: "mirá esto #mc-abcd1234" })], at(1));
      expect(res.linkedScripts).toBe(1);
      const postId = String((await db.execute("SELECT id FROM posts")).rows[0]?.id);
      expect(await publishedPostId("abcd1234-aaaa-bbbb")).toBe(postId);
    });

    it("links by title when the script is filmed", async () => {
      await addScript("s-title-0001", "Cómo automatizar tus reportes", "filmed");
      const res = await run([post({ caption: "HOY: cómo automatizar tus reportes en 5 min" })], at(1));
      expect(res.linkedScripts).toBe(1);
      expect(await publishedPostId("s-title-0001")).not.toBeNull();
    });

    it("links by hook text from the script body", async () => {
      await addScript("s-hook-0001", "Título que no aparece", "filmed", "Nadie te dijo esto sobre los agentes");
      await run([post({ caption: "nadie te dijo esto sobre los agentes. Seguime." })], at(1));
      expect(await publishedPostId("s-hook-0001")).not.toBeNull();
    });

    it("does not link drafts or approved scripts by title", async () => {
      await addScript("s-draft-0001", "Cómo automatizar tus reportes", "approved");
      const res = await run([post({ caption: "cómo automatizar tus reportes" })], at(1));
      expect(res.linkedScripts).toBe(0);
      expect(await publishedPostId("s-draft-0001")).toBeNull();
    });

    it("links nothing when two scripts match by title", async () => {
      await addScript("s-amb-00001", "Cómo automatizar tus reportes", "filmed");
      await addScript("s-amb-00002", "Automatizar tus reportes", "published");
      const res = await run([post({ caption: "cómo automatizar tus reportes hoy" })], at(1));
      expect(res.linkedScripts).toBe(0);
      expect(await publishedPostId("s-amb-00001")).toBeNull();
      expect(await publishedPostId("s-amb-00002")).toBeNull();
    });

    it("links nothing when two markers match", async () => {
      await addScript("aaaa1111-x", "Uno uno uno uno", "filmed");
      await addScript("bbbb2222-x", "Dos dos dos dos", "filmed");
      const res = await run([post({ caption: "#mc-aaaa1111 #mc-bbbb2222" })], at(1));
      expect(res.linkedScripts).toBe(0);
    });

    it("a marker wins over an ambiguous title match", async () => {
      await addScript("cccc3333-x", "Cómo automatizar tus reportes", "filmed");
      await addScript("s-other-0001", "Automatizar tus reportes", "filmed");
      await run([post({ caption: "cómo automatizar tus reportes #mc-cccc3333" })], at(1));
      expect(await publishedPostId("cccc3333-x")).not.toBeNull();
      expect(await publishedPostId("s-other-0001")).toBeNull();
    });

    it("does not relink a script already linked to another post, and stays stable on rerun", async () => {
      await addScript("dddd4444-x", "Titulo largo de prueba", "filmed");
      await run([post({ externalId: "p1", caption: "#mc-dddd4444" })], at(1));
      const linked = await publishedPostId("dddd4444-x");
      const second = await run([post({ externalId: "p1", caption: "#mc-dddd4444" }), post({ externalId: "p2", caption: "#mc-dddd4444" })], at(1));
      expect(await publishedPostId("dddd4444-x")).toBe(linked);
      expect(second.linkedScripts).toBe(1);
    });
  });
});
