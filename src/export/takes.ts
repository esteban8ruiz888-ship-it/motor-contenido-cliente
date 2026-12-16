import { readdir, stat } from "node:fs/promises";
import { extname, join } from "node:path";

export const VIDEO_EXTENSIONS = new Set([".mp4", ".mov", ".m4v"]);

export interface Take {
  path: string;
  sizeBytes: number;
}

/** Video files directly inside `dir`, sorted by name. A missing directory yields []. File contents are never read. */
export async function findTakes(dir: string): Promise<Take[]> {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT" || (err as NodeJS.ErrnoException).code === "ENOTDIR") return [];
    throw err;
  }
  const names = entries
    .filter((e) => e.isFile() && VIDEO_EXTENSIONS.has(extname(e.name).toLowerCase()))
    .map((e) => e.name)
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const takes: Take[] = [];
  for (const name of names) {
    const path = join(dir, name);
    takes.push({ path, sizeBytes: (await stat(path)).size });
  }
  return takes;
}
