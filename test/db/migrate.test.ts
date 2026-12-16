import { copyFile, mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Client } from "@libsql/client";
import { openDb } from "../../src/db/client.ts";
import { migrate } from "../../src/db/migrate.ts";

let db: Client;
beforeEach(() => {
  db = openDb(":memory:");
});
afterEach(() => {
  db.close();
});

const EXPECTED_TABLES = [
  "accounts",
  "carousels",
  "llm_cache",
  "llm_runs",
  "learned_weights",
  "lessons_log",
  "post_mortems",
  "outliers",
  "plans",
  "posts",
  "scripts",
  "snapshots",
  "keyword_leads",
  "tiktok_uploads",
  "follower_counts",
  "news_items",
];

describe("migrate", () => {
  it("applies pending migrations once and creates the schema", async () => {
    const applied = await migrate(db);
    expect(applied).toEqual([
      "0001_init.sql",
      "0002_snapshots_unique.sql",
      "0003_scripts_plan_slot.sql",
      "0004_learning.sql",
      "0005_leads.sql",
      "0006_post_video_url.sql",
      "0007_carousels_plan.sql",
      "0008_publications.sql",
      "0009_publications_unknown.sql",
      "0010_publications_story.sql",
      "0011_tiktok_uploads.sql",
      "0012_follower_counts.sql",
      "0013_news_items.sql",
    ]);
    const res = await db.execute(
      "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
    );
    const names = res.rows.map((r) => String(r.name));
    for (const t of EXPECTED_TABLES) expect(names).toContain(t);
    expect(names).toContain("_migrations");
  });

  it("is idempotent on a second run", async () => {
    await migrate(db);
    expect(await migrate(db)).toEqual([]);
    const res = await db.execute("SELECT COUNT(*) AS n FROM _migrations");
    expect(Number(res.rows[0]?.n)).toBe(13);
  });

  it("adds a nullable video_url column to posts", async () => {
    await migrate(db);
    const cols = (await db.execute("PRAGMA table_info(posts)")).rows.map((r) => String(r.name));
    expect(cols).toContain("video_url");
  });

  it("adds a unique plan_id to carousels (one carousel per plan)", async () => {
    await migrate(db);
    const cols = (await db.execute("PRAGMA table_info(carousels)")).rows.map((r) => String(r.name));
    expect(cols).toContain("plan_id");
    await db.execute("INSERT INTO plans (id, date, seed, items_json, created_at) VALUES ('pl','2026-11-01','s','[]',1)");
    const ins = "INSERT INTO carousels (id, title, slides_json, plan_id, created_at) VALUES (?, 't', '[]', 'pl', 1)";
    await db.execute({ sql: ins, args: ["c1"] });
    await expect(db.execute({ sql: ins, args: ["c2"] })).rejects.toThrow(/UNIQUE/i);
    await db.execute("INSERT INTO carousels (id, title, slides_json, created_at) VALUES ('c3','t','[]',1)");
    await db.execute("INSERT INTO carousels (id, title, slides_json, created_at) VALUES ('c4','t','[]',1)");
  });

  it("enforces foreign keys", async () => {
    await migrate(db);
    await expect(
      db.execute({
        sql: "INSERT INTO posts (id, account_id, platform, external_id, published_at, first_seen_at) VALUES ('p1','missing','instagram','e1',1,1)",
        args: [],
      }),
    ).rejects.toThrow(/FOREIGN KEY/i);
  });

  it("rejects an invalid lead status", async () => {
    await migrate(db);
    await db.execute("INSERT INTO accounts (id, platform, handle, created_at) VALUES ('a','instagram','me',1)");
    await db.execute(
      "INSERT INTO posts (id, account_id, platform, external_id, published_at, first_seen_at) VALUES ('p','a','instagram','e',1,1)",
    );
    await expect(
      db.execute(
        "INSERT INTO keyword_leads (comment_id, post_id, keyword, username, commented_at, first_seen_at, status) VALUES ('c','p','PH','u',1,1,'bogus')",
      ),
    ).rejects.toThrow(/CHECK/i);
  });

  it("rejects an invalid script status", async () => {
    await migrate(db);
    await expect(
      db.execute("INSERT INTO scripts (id, title, body_md, status, created_at) VALUES ('s1','t','b','bogus',1)"),
    ).rejects.toThrow(/CHECK/i);
  });
});

describe("migration 0009 (publications unknown state)", () => {
  it("keeps old rows, accepts 'unknown', and keeps the single-active-attempt lock", async () => {
    const db2 = openDb(":memory:");
    // Apply everything up to 0008, add a row, then apply 0009 like a real upgrade.
    const dir = await mkdtemp(join(tmpdir(), "mig-"));
    const all = fileURLToPath(new URL("../../src/db/migrations/", import.meta.url));
    for (const f of (await readdir(all)).filter((n) => n < "0009")) await copyFile(join(all, f), join(dir, f));
    await migrate(db2, dir);
    await db2.execute("INSERT INTO publications (id, kind, source_id, status, created_at) VALUES ('p1','reel','s1','published',5)");
    await migrate(db2);
    const row = (await db2.execute("SELECT * FROM publications WHERE id = 'p1'")).rows[0]!;
    expect(row).toMatchObject({ status: "published", heartbeat_at: 5 });
    expect(Object.keys(row)).toContain("container_id");
    await db2.execute("INSERT INTO publications (id, kind, source_id, status, created_at) VALUES ('p2','reel','s2','unknown',5)");
    await expect(db2.execute("INSERT INTO publications (id, kind, source_id, status, created_at) VALUES ('p3','reel','s2','publishing',6)")).rejects.toThrow();
    await expect(db2.execute("INSERT INTO publications (id, kind, source_id, status, created_at) VALUES ('p4','reel','s9','bogus',6)")).rejects.toThrow();
    db2.close();
    await rm(dir, { recursive: true, force: true });
  });
});

describe("migration 0010 (story publications)", () => {
  it("keeps every row and column, accepts kind 'story' and keeps the lock", async () => {
    const db2 = openDb(":memory:");
    const dir = await mkdtemp(join(tmpdir(), "mig-"));
    const all = fileURLToPath(new URL("../../src/db/migrations/", import.meta.url));
    for (const f of (await readdir(all)).filter((n) => n < "0010")) await copyFile(join(all, f), join(dir, f));
    await migrate(db2, dir);
    await db2.execute("INSERT INTO publications (id, kind, source_id, status, caption, container_id, heartbeat_at, created_at) VALUES ('p1','carousel','c1','unknown','hola','C9',7,5)");
    await migrate(db2);
    const row = (await db2.execute("SELECT * FROM publications WHERE id = 'p1'")).rows[0]!;
    expect(row).toMatchObject({ kind: "carousel", status: "unknown", caption: "hola", container_id: "C9", heartbeat_at: 7, created_at: 5 });
    await db2.execute("INSERT INTO publications (id, kind, source_id, status, created_at) VALUES ('p2','story','h1','publishing',6)");
    await expect(db2.execute("INSERT INTO publications (id, kind, source_id, status, created_at) VALUES ('p3','story','h1','publishing',7)")).rejects.toThrow();
    await expect(db2.execute("INSERT INTO publications (id, kind, source_id, status, created_at) VALUES ('p4','bogus','x','failed',7)")).rejects.toThrow(/CHECK/i);
    await expect(db2.execute("INSERT INTO publications (id, kind, source_id, status, created_at) VALUES ('p5','carousel','c1','publishing',7)")).rejects.toThrow();
    db2.close();
    await rm(dir, { recursive: true, force: true });
  });
});
