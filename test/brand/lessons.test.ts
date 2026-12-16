import { copyFile, mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadBrandKit } from "../../src/brand/load.ts";
import { appendLesson } from "../../src/brand/lessons.ts";

const FIX = join(import.meta.dirname, "..", "fixtures", "brand");

async function tmpKit(): Promise<{ dir: string; path: string }> {
  const dir = await mkdtemp(join(tmpdir(), "lessons-"));
  for (const f of ["voice", "pillars", "offers", "proof", "lessons"]) {
    await copyFile(join(FIX, "complete", `${f}.md`), join(dir, `${f}.md`));
  }
  return { dir, path: join(dir, "lessons.md") };
}

describe("appendLesson", () => {
  it("appends a rule in the documented format and it parses back", async () => {
    const { dir, path } = await tmpKit();
    const res = await appendLesson(path, { date: "2026-03-01", scope: "hook", rule: "Evitar saludos largos", evidence: "Retención baja" });
    expect(res).toEqual({ added: true });
    expect(await readFile(path, "utf8")).toContain("- 2026-03-01 · [hook] Evitar saludos largos · Retención baja\n");
    const kit = await loadBrandKit(dir);
    expect(kit.lessons).toHaveLength(3);
    expect(kit.lessons[2]?.rule).toBe("Evitar saludos largos");
  });

  it("uses the general scope when none is given", async () => {
    const { dir, path } = await tmpKit();
    await appendLesson(path, { date: "2026-03-01", rule: "Regla sin scope", evidence: "ev" });
    const kit = await loadBrandKit(dir);
    expect(kit.lessons.at(-1)?.scope).toBe("general");
  });

  it("does not add the same rule twice, ignoring case, spacing and final period", async () => {
    const { path } = await tmpKit();
    const base = { date: "2026-03-01", evidence: "ev" };
    expect((await appendLesson(path, { ...base, rule: "Evitar saludos largos" })).added).toBe(true);
    for (const rule of ["evitar saludos largos", "  Evitar   SALUDOS  largos. ", "Evitar saludos largos!"]) {
      expect((await appendLesson(path, { ...base, rule })).added).toBe(false);
    }
    const text = await readFile(path, "utf8");
    expect(text.match(/saludos largos/gi)).toHaveLength(1);
  });

  it("refuses a duplicate of a rule already in the file", async () => {
    const { path } = await tmpKit();
    const res = await appendLesson(path, { date: "2026-03-01", rule: "pedir una sola acción por video.", evidence: "otra" });
    expect(res).toEqual({ added: false });
  });

  it("works on an empty rules section", async () => {
    const { dir, path } = await tmpKit();
    await copyFile(join(FIX, "placeholders", "lessons.md"), path);
    expect((await appendLesson(path, { date: "2026-03-01", rule: "Una regla", evidence: "ev" })).added).toBe(true);
    expect((await loadBrandKit(dir)).lessons).toHaveLength(1);
  });
});
