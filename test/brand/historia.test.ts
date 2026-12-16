import { cp, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { isKitReady, loadBrandKit } from "../../src/brand/load.ts";

const FIX = join(import.meta.dirname, "..", "fixtures", "brand", "complete");
const ROOT = join(import.meta.dirname, "..", "..");

async function kitWith(historia?: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "brand-hist-"));
  await cp(FIX, dir, { recursive: true });
  if (historia !== undefined) await writeFile(join(dir, "historia.md"), historia);
  return dir;
}

describe("brand/historia.md (optional)", () => {
  it("missing file: nothing changes", async () => {
    const kit = await loadBrandKit(await kitWith());
    expect(kit.historia).toBeUndefined();
    expect(kit.placeholdersLeft.map((p) => p.file)).not.toContain("historia.md");
  });
  it("present: loaded as free markdown", async () => {
    const kit = await loadBrandKit(await kitWith("## Cómo empecé\nVendía desde casa.\n"));
    expect(kit.historia).toContain("Vendía desde casa");
    expect(isKitReady(kit)).toBe(true);
  });
  it("present with placeholders: not usable yet, so it is skipped (never blocks the day) and the marks are reported", async () => {
    const kit = await loadBrandKit(await kitWith("## Cómo empecé\n<<COMPLETAR: algo>>\n<<COMPLETAR: otro>>\n"));
    expect(kit.historia).toBeUndefined();
    expect(kit.placeholdersLeft.map((p) => p.file)).not.toContain("historia.md");
    expect(kit.historiaPending).toBe(2);
    expect(isKitReady(kit)).toBe(true);
  });
  it("the example file has the five sections and hints, and is not loaded as the real one", async () => {
    const { readFile } = await import("node:fs/promises");
    const text = await readFile(join(ROOT, "brand", "historia.example.md"), "utf8");
    for (const h of ["Cómo empecé", "El momento más difícil", "Por qué hago esto", "Un error que cometí", "Mi día a día"]) {
      expect(text).toContain(`## ${h}`);
    }
    expect(text).toContain("<<COMPLETAR");
  });
});
