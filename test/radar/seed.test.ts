import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Client } from "@libsql/client";
import { openDb } from "../../src/db/client.ts";
import { migrate } from "../../src/db/migrate.ts";
import { listActiveAccounts } from "../../src/db/repo.ts";
import { loadCompetitorsFile, seedAccounts, seedFromEntries } from "../../src/radar/seed.ts";

let db: Client;
beforeEach(async () => {
  db = openDb(":memory:");
  await migrate(db);
});
afterEach(() => {
  db.close();
});

describe("seedAccounts", () => {
  it("is idempotent and keeps the own flag", async () => {
    await seedAccounts(db, ["a", "b"], { platform: "instagram", isOwn: false });
    await seedAccounts(db, ["a"], { platform: "instagram", isOwn: false });
    const accounts = await listActiveAccounts(db);
    expect(accounts.map((a) => a.handle)).toEqual(["a", "b"]);
    expect(accounts.every((a) => !a.isOwn)).toBe(true);
  });
});

describe("loadCompetitorsFile", () => {
  const tmp = mkdtempSync(join(tmpdir(), "radar-seed-"));

  it("returns null when the file does not exist", async () => {
    expect(await loadCompetitorsFile(join(tmp, "missing.json"))).toBeNull();
  });

  it("parses a valid file", async () => {
    const file = join(tmp, "ok.json");
    writeFileSync(file, JSON.stringify([{ platform: "instagram", handle: "x" }]));
    expect(await loadCompetitorsFile(file)).toEqual([{ platform: "instagram", handle: "x" }]);
  });

  it("rejects an invalid shape", async () => {
    const file = join(tmp, "bad.json");
    writeFileSync(file, JSON.stringify([{ handle: "x" }]));
    await expect(loadCompetitorsFile(file)).rejects.toThrow();
  });
});

describe("competitors 'use' field", () => {
  const tmp = mkdtempSync(join(tmpdir(), "radar-use-"));

  it("accepts remix and reference, and leaves entries without it untouched", async () => {
    const file = join(tmp, "use.json");
    writeFileSync(file, JSON.stringify([
      { platform: "instagram", handle: "a" },
      { platform: "instagram", handle: "b", use: "remix" },
      { platform: "instagram", handle: "c", use: "reference" },
    ]));
    const entries = (await loadCompetitorsFile(file))!;
    expect(entries.map((e) => e.use)).toEqual([undefined, "remix", "reference"]);
  });

  it("rejects an unknown use", async () => {
    const file = join(tmp, "use-bad.json");
    writeFileSync(file, JSON.stringify([{ platform: "instagram", handle: "a", use: "scrape" }]));
    await expect(loadCompetitorsFile(file)).rejects.toThrow();
  });

  it("seedFromEntries skips references, and deactivates one that was seeded before", async () => {

    await seedFromEntries(db, [{ platform: "instagram", handle: "old" }]);
    await seedFromEntries(db, [
      { platform: "instagram", handle: "r1", use: "remix" },
      { platform: "instagram", handle: "ref", use: "reference" },
      { platform: "instagram", handle: "old", use: "reference" },
    ]);
    const handles = (await listActiveAccounts(db)).map((a) => a.handle);
    expect(handles).toContain("r1");
    expect(handles).not.toContain("ref");
    expect(handles).not.toContain("old");
  });

  it.skip("the real and example config files parse; hector.serrrano is a reference and the three new ones are remix", async () => {
    const real = (await loadCompetitorsFile(join(import.meta.dirname, "..", "..", "config", "competitors.json")))!;
    const use = (h: string) => real.find((e) => e.handle === h)?.use;
    expect(use("tomasnavas.ia")).toBe("remix");
    expect(use("agustinbadt")).toBe("remix");
    expect(use("soyenriquerocha")).toBe("remix");
    expect(use("hector.serrrano")).toBe("reference");
    expect(await loadCompetitorsFile(join(import.meta.dirname, "..", "..", "config", "competitors.example.json"))).not.toBeNull();
  });
});
