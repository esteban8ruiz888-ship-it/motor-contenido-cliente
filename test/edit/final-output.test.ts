import { existsSync } from "node:fs";
import { mkdtemp, readFile, readdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { FINAL_SOURCES, settleFinal, wroteFinalVideo } from "../../src/edit/final-output.ts";
import type { EditState } from "../../src/edit/schemas.ts";
import { approve, markGenerated, markValidated, newState, redo, skip } from "../../src/edit/state.ts";

const NOW = new Date("2026-12-09T10:00:00.000Z");
const toma = { archivo: "toma.mp4", duracionS: 10, ancho: 1080, alto: 1920, tieneAudio: true };

/** Passes 1..upTo approved (2 omitted); `final` is the pass whose approval lists FINAL.mp4 (the tool wrote it). */
function approvedUpTo(upTo: number, final: boolean[] = [true, true, true]): EditState {
  let s = newState({ scriptId: "f1", toma, now: NOW });
  const ok = (st: EditState, n: number, archivos: string[]) =>
    approve(markValidated(markGenerated(st, n, { now: NOW, archivos, huellaPlan: null }), n, { now: NOW, archivos, huellaPlan: "h", avisos: [] }), n, { now: NOW, huellaPlan: "h" });
  s = ok(s, 1, ["cortado.mp4"]);
  s = skip(s, 2, { now: NOW, aviso: "x" });
  const files: Record<number, string> = { 3: "subtitulado.mp4", 4: "graficado.mp4", 5: "sonorizado.mp4" };
  for (let n = 3; n <= upTo; n++) s = ok(s, n, [files[n]!, ...(final[n - 3] ? ["FINAL.mp4"] : [])]);
  return s;
}

async function folder(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "final-"));
  await writeFile(join(dir, "subtitulado.mp4"), "sub");
  await writeFile(join(dir, "graficado.mp4"), "graf");
  await writeFile(join(dir, "sonorizado.mp4"), "son");
  await writeFile(join(dir, "FINAL.mp4"), "son");
  return dir;
}

const finalOf = (dir: string) => readFile(join(dir, "FINAL.mp4"), "utf8");

describe("wroteFinalVideo", () => {
  it("mira las pasadas 3, 4 y 5", () => {
    const s = approvedUpTo(5, [false, false, true]);
    expect(wroteFinalVideo(s)).toBe(true);
    expect(wroteFinalVideo(approvedUpTo(5, [false, false, false]))).toBe(false);
    expect(wroteFinalVideo(null)).toBe(false);
  });
});

describe("settleFinal", () => {
  it("FINAL_SOURCES va de la pasada más alta a la más baja", () => {
    expect(FINAL_SOURCES).toEqual([
      { pasada: 5, archivo: "sonorizado.mp4" },
      { pasada: 4, archivo: "graficado.mp4" },
      { pasada: 3, archivo: "subtitulado.mp4" },
    ]);
  });

  it("rehacer la 5 deja FINAL.mp4 igual a graficado.mp4", async () => {
    const dir = await folder();
    const before = approvedUpTo(5);
    await settleFinal(dir, before, redo(before, 5, NOW));
    expect(await finalOf(dir)).toBe("graf");
    expect(existsSync(join(dir, "FINAL.mp4.tmp"))).toBe(false);
  });

  it("rehacer la 4 lo deja igual a subtitulado.mp4", async () => {
    const dir = await folder();
    const before = approvedUpTo(5);
    await settleFinal(dir, before, redo(before, 4, NOW));
    expect(await finalOf(dir)).toBe("sub");
  });

  it("rehacer la 3 lo borra (no queda nada aprobado que lo tenga)", async () => {
    const dir = await folder();
    const before = approvedUpTo(5);
    await settleFinal(dir, before, redo(before, 3, NOW));
    expect(existsSync(join(dir, "FINAL.mp4"))).toBe(false);
  });

  it("un FINAL.mp4 que no escribió la herramienta nunca se toca", async () => {
    const dir = await folder();
    const before = approvedUpTo(5, [false, false, false]);
    await settleFinal(dir, before, redo(before, 5, NOW));
    expect(await finalOf(dir)).toBe("son");
    await settleFinal(dir, before, redo(before, 3, NOW));
    expect(await finalOf(dir)).toBe("son");
  });

  it("si falta graficado.mp4 cae a subtitulado.mp4", async () => {
    const dir = await folder();
    const { rm } = await import("node:fs/promises");
    await rm(join(dir, "graficado.mp4"));
    const before = approvedUpTo(5);
    await settleFinal(dir, before, redo(before, 5, NOW));
    expect(await finalOf(dir)).toBe("sub");
  });

  it("una copia que falla deja el FINAL.mp4 viejo y ningún .tmp", async () => {
    const dir = await folder();
    const before = approvedUpTo(5);
    const after = redo(before, 5, NOW);
    // graficado.mp4 is a folder: it "exists" but cannot be copied as a file
    const { rm, mkdir } = await import("node:fs/promises");
    await rm(join(dir, "graficado.mp4"));
    await mkdir(join(dir, "graficado.mp4"));
    await expect(settleFinal(dir, before, after)).rejects.toThrow();
    expect(await finalOf(dir)).toBe("son");
    expect((await readdir(dir)).some((f) => f.endsWith(".tmp"))).toBe(false);
  });
});
