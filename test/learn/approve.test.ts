import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Client } from "@libsql/client";
import { loadBrandKit } from "../../src/brand/load.ts";
import { savePostMortem } from "../../src/db/repo.ts";
import { addLesson, approvePostMortemLesson } from "../../src/learn/approve.ts";
import { memDb } from "../runner/helpers.ts";
import { NOW, seedOwnPosts, tmpBrandDir } from "./helpers.ts";

let db: Client;
let brandDir: string;
let pmId: string;

const lessonsFile = () => readFile(join(brandDir, "lessons.md"), "utf8");
const logRows = async () => (await db.execute("SELECT * FROM lessons_log ORDER BY created_at, rowid")).rows;

beforeEach(async () => {
  db = await memDb();
  brandDir = await tmpBrandDir();
  const ids = await seedOwnPosts(db, [{ id: "p1", daysAgo: 5, comments: 400, views: 4000 }]);
  pmId = await savePostMortem(db, {
    postId: ids.p1 as string,
    kind: "breakout",
    x: 4,
    bodyMd: "body",
    proposedLessons: ["Abrir con el resultado concreto", "Evitar intros largas"],
    createdAt: NOW.getTime(),
  });
});
afterEach(() => {
  db.close();
});

describe("approvePostMortemLesson", () => {
  it("appends exactly one rule with the post URL and x as evidence, and logs it", async () => {
    const before = (await loadBrandKit(brandDir)).lessons.length;
    const res = await approvePostMortemLesson({ db, brandDir, postMortemId: pmId, lessonIndex: 0, date: "2026-11-15" });
    expect(res).toMatchObject({ added: true, rule: "Abrir con el resultado concreto" });

    const kit = await loadBrandKit(brandDir);
    expect(kit.lessons).toHaveLength(before + 1);
    const added = kit.lessons.at(-1);
    expect(added?.rule).toBe("Abrir con el resultado concreto");
    expect(added?.date).toBe("2026-11-15");
    expect(added?.evidence).toContain("https://instagram.com/p/p1");
    expect(added?.evidence).toContain("x=4");
    expect(await lessonsFile()).not.toContain("Evitar intros largas");

    const log = await logRows();
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({ rule: "Abrir con el resultado concreto", source: `post_mortem:${pmId}` });

    const status = (await db.execute({ sql: "SELECT status FROM post_mortems WHERE id = ?", args: [pmId] })).rows[0]?.status;
    expect(status).toBe("approved");
  });

  it("a second approval of the same rule adds nothing", async () => {
    await approvePostMortemLesson({ db, brandDir, postMortemId: pmId, lessonIndex: 0, date: "2026-11-15" });
    const afterFirst = await lessonsFile();
    const res = await approvePostMortemLesson({ db, brandDir, postMortemId: pmId, lessonIndex: 0, date: "2026-11-16" });
    expect(res.added).toBe(false);
    expect(await lessonsFile()).toBe(afterFirst);
    expect(await logRows()).toHaveLength(1);
  });

  it("approves a different lesson of the same post-mortem separately", async () => {
    await approvePostMortemLesson({ db, brandDir, postMortemId: pmId, lessonIndex: 0, date: "2026-11-15" });
    const res = await approvePostMortemLesson({ db, brandDir, postMortemId: pmId, lessonIndex: 1, date: "2026-11-15" });
    expect(res.added).toBe(true);
    expect(await logRows()).toHaveLength(2);
  });

  it("rejects an unknown post-mortem or an out-of-range lesson without touching lessons.md", async () => {
    const before = await lessonsFile();
    await expect(
      approvePostMortemLesson({ db, brandDir, postMortemId: "nope", lessonIndex: 0, date: "2026-11-15" }),
    ).rejects.toThrow(/no existe/i);
    await expect(
      approvePostMortemLesson({ db, brandDir, postMortemId: pmId, lessonIndex: 2, date: "2026-11-15" }),
    ).rejects.toThrow(/lección/i);
    expect(await lessonsFile()).toBe(before);
  });
});

describe("addLesson (lesson:add)", () => {
  it("appends a rule dictated by the owner immediately and logs it", async () => {
    const res = await addLesson({
      db, brandDir, rule: "Nunca prometer resultados en dinero", evidence: "Decisión del dueño", scope: "script", date: "2026-11-15",
    });
    expect(res.added).toBe(true);
    const kit = await loadBrandKit(brandDir);
    expect(kit.lessons.at(-1)).toMatchObject({ scope: "script", rule: "Nunca prometer resultados en dinero", evidence: "Decisión del dueño" });
    const log = await logRows();
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({ actor: "owner", source: "manual", scope: "script" });
  });

  it("does not duplicate an existing rule", async () => {
    await addLesson({ db, brandDir, rule: "Una sola regla", evidence: "e", date: "2026-11-15" });
    const text = await lessonsFile();
    const res = await addLesson({ db, brandDir, rule: "una sola regla.", evidence: "otra", date: "2026-11-16" });
    expect(res.added).toBe(false);
    expect(await lessonsFile()).toBe(text);
    expect(await logRows()).toHaveLength(1);
  });
});
