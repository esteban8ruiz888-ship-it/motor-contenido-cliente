import { copyFile, mkdir, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";

const FONTS_DIR = "assets/fonts";

/**
 * Lays out the folder HyperFrames renders from: `index.html` plus the fonts inside it, so the render never goes to the internet.
 * Everything is checked before the first byte is written, and nothing else in `dir` is touched.
 */
export async function prepareRenderProject(a: {
  dir: string;
  html: string;
  fontSource: string;
  fontFileName: string;
  extraFonts?: { source: string; fileName: string }[];
}): Promise<{ files: string[] }> {
  const fonts = [{ source: a.fontSource, fileName: a.fontFileName }, ...(a.extraFonts ?? [])];
  for (const f of fonts) {
    if (/[\\/]/.test(f.fileName) || f.fileName.includes("..")) throw new Error("El nombre de la letra no puede tener rutas.");
  }
  for (const f of fonts) {
    try {
      if (!(await stat(f.source)).isFile()) throw new Error("not a file");
    } catch {
      throw new Error(`No encuentro ${f.fileName} para armar el video con subtítulos.`);
    }
  }
  await mkdir(join(a.dir, FONTS_DIR), { recursive: true });
  await writeFile(join(a.dir, "index.html"), a.html);
  const files = ["index.html"];
  for (const f of fonts) {
    const rel = `${FONTS_DIR}/${f.fileName}`;
    if (files.includes(rel)) continue;
    await copyFile(f.source, join(a.dir, rel));
    files.push(rel);
  }
  return { files };
}
