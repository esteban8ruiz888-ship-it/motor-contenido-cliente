import { readFile } from "node:fs/promises";
import type { Client } from "@libsql/client";
import { z } from "zod";
import { deactivateAccount, upsertAccount } from "../db/repo.ts";
import { PLATFORMS } from "../providers/types.ts";

const CompetitorsFile = z.array(z.object({
    platform: z.enum(PLATFORMS),
    handle: z.string().min(1),
    /** "remix" (default): scraped by the daily radar. "reference": format reference only, never scraped. */
    use: z.enum(["remix", "reference"]).optional(),
  }),);
export type CompetitorEntry = z.infer<typeof CompetitorsFile>[number];

export interface SeedOptions {
  platform: string;
  isOwn: boolean;
  /** Creation timestamp (ms) for new accounts. Defaults to the current time. */
  now?: number;
}

/** Upserts one account per handle. Safe to call repeatedly. */
export async function seedAccounts(db: Client, handles: readonly string[], opts: SeedOptions): Promise<void> {
  const createdAt = opts.now ?? Date.now();
  for (const handle of handles) {
    await upsertAccount(db, { platform: opts.platform, handle, isOwn: opts.isOwn, createdAt });
  }
}

/** Reads and validates a competitors JSON file. Returns null when the file does not exist. */
export async function loadCompetitorsFile(path: string): Promise<CompetitorEntry[] | null> {
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw err;
  }
  return CompetitorsFile.parse(JSON.parse(text));
}

/** Seeds competitor accounts (not own), grouped by platform. Entries with use "reference" are not scraped: they are skipped and deactivated if seeded before. */
export async function seedFromEntries(db: Client, entries: readonly CompetitorEntry[], now?: number): Promise<void> {
  for (const platform of PLATFORMS) {
    for (const e of entries) if (e.platform === platform && e.use === "reference") await deactivateAccount(db, platform, e.handle);
    const handles = entries.filter((e) => e.platform === platform && e.use !== "reference").map((e) => e.handle);
    if (handles.length) await seedAccounts(db, handles, { platform, isOwn: false, ...(now !== undefined && { now }) });
  }
}
