import { describe, expect, it } from "vitest";
import { getOutlierSource, listScripts, saveScript, setScriptStatus } from "../../src/db/repo.ts";
import { seedOutlier } from "../classify/helpers.ts";
import { memDb } from "../runner/helpers.ts";

const input = { title: "T", bodyMd: "# T", pillar: "p", hookPattern: "list", format: "talking_head", angle: "tutorial", ctaType: "follow" };

describe("scripts repo", () => {
  it("saves as draft and lists newest first", async () => {
    const db = await memDb();
    const a = await saveScript(db, { ...input, title: "A", createdAt: 1 });
    const b = await saveScript(db, { ...input, title: "B", createdAt: 2 });
    const rows = await listScripts(db);
    expect(rows.map((r) => r.id)).toEqual([b, a]);
    expect(rows.every((r) => r.status === "draft")).toBe(true);
  });

  it("changes status, filters by it, and rejects invalid ones", async () => {
    const db = await memDb();
    const a = await saveScript(db, { ...input, createdAt: 1 });
    await saveScript(db, { ...input, createdAt: 2 });
    expect(await setScriptStatus(db, a, "approved")).toBe(true);
    expect((await listScripts(db, { status: "approved" })).map((r) => r.id)).toEqual([a]);
    expect(await setScriptStatus(db, "missing", "approved")).toBe(false);
    await expect(setScriptStatus(db, a, "bogus" as never)).rejects.toThrow();
  });

  it("reads the source of an outlier with its labels", async () => {
    const db = await memDb();
    const postId = await seedOutlier(db, "src", { caption: "hola", transcript: "mundo" });
    expect(await getOutlierSource(db, postId)).toMatchObject({ postId, caption: "hola", transcript: "mundo", hookPattern: null });
    expect(await getOutlierSource(db, "nope")).toBeNull();
  });
});
