import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { IDIOMAS, idiomaDelProyecto } from "../../src/edit/idioma.ts";

const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((d) => rm(d, { recursive: true, force: true })));
});
async function proyecto(json?: string): Promise<string> {
  const d = await mkdtemp(join(tmpdir(), "idioma-"));
  dirs.push(d);
  if (json !== undefined) await writeFile(join(d, "proyecto.json"), json);
  return d;
}

describe("idiomaDelProyecto", () => {
  it("lee el idioma que la persona eligió para este video", async () => {
    expect(await idiomaDelProyecto(await proyecto(JSON.stringify({ nombre: "x", idioma: "en" })))).toBe("en");
  });
  it("sin idioma, sin archivo o con un valor raro no manda: devuelve null (vale el de siempre)", async () => {
    expect(await idiomaDelProyecto(await proyecto(JSON.stringify({ nombre: "x" })))).toBeNull();
    expect(await idiomaDelProyecto(await proyecto())).toBeNull();
    expect(await idiomaDelProyecto(await proyecto(JSON.stringify({ idioma: "klingon; rm -rf" })))).toBeNull();
    expect(await idiomaDelProyecto(await proyecto("{roto"))).toBeNull();
  });
  it("ofrece español, inglés, portugués y detectar solo", () => {
    expect(IDIOMAS.map((i) => i.id)).toEqual(["es", "en", "pt", "auto"]);
  });
});
