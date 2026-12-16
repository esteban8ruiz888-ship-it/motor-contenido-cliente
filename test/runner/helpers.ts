import type { Client } from "@libsql/client";
import { openDb } from "../../src/db/client.ts";
import { migrate } from "../../src/db/migrate.ts";

export async function memDb(): Promise<Client> {
  const db = openDb(":memory:");
  await migrate(db);
  return db;
}

export async function runRows(db: Client) {
  const r = await db.execute("SELECT * FROM llm_runs ORDER BY created_at, rowid");
  return r.rows;
}

export async function cacheCount(db: Client): Promise<number> {
  const r = await db.execute("SELECT COUNT(*) AS n FROM llm_cache");
  return Number(r.rows[0]?.n);
}
