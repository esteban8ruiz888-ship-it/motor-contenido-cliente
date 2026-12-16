import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Client } from "@libsql/client";
import { loadBrandKit, type BrandKit } from "../../src/brand/load.ts";
import { buildPostMortemRequest, writePostMortems } from "../../src/learn/post-mortems.ts";
import { createFakeEngine, type FakeEngine } from "../../src/runner/fake-engine.ts";
import { createRunner } from "../../src/runner/runner.ts";
import { memDb } from "../runner/helpers.ts";
import { NOW, OWN, seedOwnPosts, tmpBrandDir, type SeedPost } from "./helpers.ts";

const PM = {
  whatHappened: "Este reel superó la mediana propia.",
  why: [{ reason: "El gancho nombró un resultado concreto.", confidence: "likely" }],
  repeat: ["Abrir con el resultado"],
  change: ["Acortar la intro"],
  lessons: ["Abrir con el resultado concreto", "Evitar intros largas"],
};

const DATASET: SeedPost[] = [
  ...Array.from({ length: 6 }, (_, i) => ({ id: `base${i}`, daysAgo: 15 - i, comments: 100, views: 1000 })),
  { id: "huge", daysAgo: 9, comments: 800, views: 8000 },
  { id: "big", daysAgo: 5, comments: 400, views: 4000, labels: { pillar: "alpha" } },
  { id: "dud", daysAgo: 3, comments: 10, views: 1000 },
];

let db: Client;
let engine: FakeEngine;
let brandDir: string;
let brand: BrandKit;
let ids: Record<string, string>;

const runner = () => createRunner({ db, engine, now: () => NOW, timeZone: "UTC" });
const rows = async () =>
  (await db.execute("SELECT p.external_id, m.* FROM post_mortems m JOIN posts p ON p.id = m.post_id ORDER BY p.published_at DESC")).rows;

beforeEach(async () => {
  db = await memDb();
  engine = createFakeEngine(() => ({ text: JSON.stringify(PM), turns: 1 }));
  brandDir = await tmpBrandDir();
  brand = await loadBrandKit(brandDir);
  ids = await seedOwnPosts(db, DATASET);
});
afterEach(() => {
  db.close();
});

describe("writePostMortems", () => {
  it("writes proposed post-mortems for breakout, flop and new_best posts, newest first, within the limit", async () => {
    const res = await writePostMortems({ db, runner: runner(), brand, now: NOW, timeZone: "UTC", ownHandle: OWN, limit: 3 });
    expect(res.written).toBe(3);
    const r = await rows();
    expect(r.map((x) => `${x.external_id}:${x.kind}:${x.status}`)).toEqual([
      "dud:flop:proposed",
      "big:breakout:proposed",
      "huge:new_best:proposed",
    ]);
    expect(Number(r[0]?.x)).toBeCloseTo(0.37, 2);
    expect(JSON.parse(String(r[0]?.proposed_lessons_json))).toEqual(PM.lessons);
    expect(String(r[0]?.body_md)).toContain(PM.whatHappened);
    expect(engine.requests).toHaveLength(3);
  });

  it("writes each post once: a second run only adds what is left", async () => {
    const first = await writePostMortems({ db, runner: runner(), brand, now: NOW, limit: 3 });
    const second = await writePostMortems({ db, runner: runner(), brand, now: NOW, limit: 3 });
    const third = await writePostMortems({ db, runner: runner(), brand, now: NOW, limit: 3 });
    expect([first.written, second.written, third.written]).toEqual([3, 1, 0]);
    expect((await rows()).map((x) => x.external_id)).toEqual(["dud", "big", "huge", "base0"]);
    expect(engine.requests).toHaveLength(4);
  });

  it("never touches brand/lessons.md nor the lessons log", async () => {
    const before = await readFile(join(brandDir, "lessons.md"), "utf8");
    await writePostMortems({ db, runner: runner(), brand, now: NOW, limit: 10 });
    expect(await readFile(join(brandDir, "lessons.md"), "utf8")).toBe(before);
    expect(Number((await db.execute("SELECT COUNT(*) AS n FROM lessons_log")).rows[0]?.n)).toBe(0);
  });

  it("skips posts younger than 48 hours", async () => {
    await seedOwnPosts(db, [{ id: "fresh", daysAgo: 1, comments: 5000, views: 50000 }]);
    await writePostMortems({ db, runner: runner(), brand, now: NOW, limit: 10 });
    expect((await rows()).map((x) => x.external_id)).not.toContain("fresh");
  });

  it("an invalid answer or engine failure writes nothing for that post and keeps going", async () => {
    let calls = 0;
    engine = createFakeEngine(() => {
      calls++;
      if (calls <= 2) return { text: JSON.stringify({ ...PM, lessons: ["a", "b", "c", "d"] }), turns: 1 }; // 4 lessons: invalid, retried once
      return { text: JSON.stringify(PM), turns: 1 };
    });
    const res = await writePostMortems({ db, runner: runner(), brand, now: NOW, limit: 10 });
    expect(res.failed).toBe(1);
    expect(res.written).toBe(3);
    expect((await rows()).map((x) => x.external_id)).not.toContain("dud");
  });

  it("dry run calls no engine and writes nothing", async () => {
    const dryRunner = createRunner({ db, engine, now: () => NOW, timeZone: "UTC", dryRun: true });
    const res = await writePostMortems({ db, runner: runner(), dryRunner, brand, now: NOW, limit: 10 });
    expect(res.written).toBe(0);
    expect(res.wouldWrite).toBe(4);
    expect(engine.requests).toHaveLength(0);
    expect(await rows()).toHaveLength(0);
  });

  it("the prompt carries the numbers and the guard rails", async () => {
    await writePostMortems({ db, runner: runner(), brand, now: NOW, limit: 10 });
    const big = engine.requests.find((r) => r.prompt.includes("alpha"));
    expect(big).toBeDefined();
    expect(big?.prompt).toContain("breakout");
    expect(big?.prompt).toContain("x=4");
    expect(big?.prompt).toContain("GAP:"); // every feature of a single post is thin evidence
    expect(big?.system).toMatch(/no other numbers/i);
    expect(big?.system).toMatch(/audience/i);
    expect(big?.system).toMatch(/algorithm/i);
    expect(big?.system).toMatch(/thin/i);
    expect(big?.system).toMatch(/Spanish/);
    expect(ids.big).toBeDefined();
  });
});

describe("buildPostMortemRequest", () => {
  it("contains no numbers besides the ones computed in code", () => {
    const { system, prompt } = buildPostMortemRequest({
      kind: "flop",
      x: 0.37,
      pillarName: "Herramientas",
      metrics: { views: 1000, likes: 10, comments: 10, shares: null, saves: null, reach: null },
      baseline: { views: 1000, comments: 100, n: 9 },
      stats: [
        { dimension: "format", value: "talking_head", n: 7, medianX: 1.2, lift: 1.1, ci: { lo: 0.9, hi: 1.4 }, verdict: "flat", line: "Plano: formato \"talking_head\" n=7." },
        { dimension: "slot", value: "night", n: 2, medianX: 0.4, lift: 0.4, ci: null, verdict: "gap", line: "GAP: horario \"night\" solo 2 posts." },
      ],
    });
    expect(system).not.toMatch(/\d/);
    const numbers = new Set(prompt.match(/\d+(?:\.\d+)?/g));
    expect([...numbers].sort()).toEqual(["0.37", "1000", "10", "100", "2", "7", "9"].sort());
    expect(prompt).toContain("GAP:");
  });
});
