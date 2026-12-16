import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { ProcessError, type RunProcess } from "./proc.ts";
import type { Segmenter, SegmenterAvailability } from "./segmenter.ts";

const BIN = "segmentar-persona";

export const FALTA_HERRAMIENTAS_APPLE =
  "hacen falta las herramientas para desarrolladores de Apple, que este Mac no tiene. Si las quieres, instálalas tú con: xcode-select --install (cerca de 1 GB; tu Mac te pide permiso antes)";

/**
 * Whether Apple's developer tools are installed, asked WITHOUT running `swiftc`: on a Mac without them, /usr/bin/swiftc
 * is a stub that opens Apple's install window. `xcode-select -p` only prints the tools folder, or fails if there is none.
 */
export async function appleToolsPresent(run: RunProcess, xcodeSelectBin = "xcode-select"): Promise<boolean> {
  try {
    const { stdout } = await run(xcodeSelectBin, ["-p"], { timeoutMs: 30_000 });
    const dir = stdout.trim();
    return dir.length > 0 && existsSync(dir);
  } catch {
    return false;
  }
}

/**
 * macOS: our own Swift CLI over Apple's Vision person segmentation. Nothing is downloaded: the Swift file in the repo is
 * compiled once with the `swiftc` already on the Mac, and again only when that file changes.
 */
export function createVisionSegmenter(d: {
  run: RunProcess;
  platform: NodeJS.Platform;
  cacheDir: string;
  swiftBin: string;
  sourcePath: string;
  xcodeSelectBin?: string;
}): Segmenter & { prepare(): Promise<string> } {
  const bin = join(d.cacheDir, BIN);
  const hashFile = join(d.cacheDir, `${BIN}.sha256`);

  async function prepare(): Promise<string> {
    const source = await readFile(d.sourcePath);
    const hash = createHash("sha256").update(source).digest("hex");
    let saved: string | null = null;
    try {
      saved = (await readFile(hashFile, "utf8")).trim();
      await readFile(bin);
    } catch {
      saved = null;
    }
    if (saved === hash) return bin;
    await mkdir(d.cacheDir, { recursive: true });
    const tmp = `${bin}.tmp`;
    try {
      await d.run(d.swiftBin, ["-O", d.sourcePath, "-o", tmp], { timeoutMs: 5 * 60_000 });
      await rename(tmp, bin);
    } catch (err) {
      await rm(tmp, { force: true });
      throw err;
    }
    await writeFile(hashFile, `${hash}\n`);
    return bin;
  }

  return {
    id: "vision",
    nombre: "Vision de Apple",
    prepare,
    async availability(): Promise<SegmenterAvailability> {
      if (d.platform !== "darwin") return { id: "vision", listo: false, falta: ["el recorte de Apple solo existe en Mac"], preparable: false };
      // Only the person can install Apple's tools: `recorte:preparar` cannot, so it is not offered.
      if (!(await appleToolsPresent(d.run, d.xcodeSelectBin))) return { id: "vision", listo: false, falta: [FALTA_HERRAMIENTAS_APPLE], preparable: false };
      try {
        await d.run(d.swiftBin, ["--version"], { timeoutMs: 30_000 });
      } catch (err) {
        if (err instanceof ProcessError && err.notFound) return { id: "vision", listo: false, falta: ["falta el compilador de Apple (swiftc)"] };
        return { id: "vision", listo: false, falta: ["el compilador de Apple (swiftc) no responde"] };
      }
      return { id: "vision", listo: true, falta: [] };
    },
    async run(i) {
      const program = await prepare();
      await d.run(program, [i.framesDir, i.masksDir, i.calidad], { timeoutMs: 60 * 60_000 });
    },
  };
}
