import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { createClient, type Client } from "@libsql/client";

export const DEFAULT_DB_URL = "file:./data/motor.db";

/** Opens a libSQL client. Local file URLs get their parent directory created. */
export function openDb(url: string = process.env.DATABASE_URL || DEFAULT_DB_URL): Client {
  if (url.startsWith("file:")) {
    const path = url.slice("file:".length).split("?")[0] ?? "";
    if (path && path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  }
  const db = createClient({ url });
  // Fire-and-forget is safe: the client serializes statements on its connection.
  void db.execute("PRAGMA foreign_keys = ON");
  return db;
}
