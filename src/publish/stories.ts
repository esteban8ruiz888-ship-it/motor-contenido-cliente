import { readdir, realpath, stat } from "node:fs/promises";
import { join, sep } from "node:path";

const SAFE_ID = /^[A-Za-z0-9._-]+$/;

/** The one media file of a story folder, by name: `story.jpg` (already JPEG), `story.mp4` or `story.mov`. */
const FILES: readonly { name: string; contentType: string; kind: "image" | "video" }[] = [
  { name: "story.jpg", contentType: "image/jpeg", kind: "image" },
  { name: "story.mp4", contentType: "video/mp4", kind: "video" },
  { name: "story.mov", contentType: "video/quicktime", kind: "video" },
];

export interface StoryMedia {
  id: string;
  path: string;
  kind: "image" | "video";
  contentType: string;
  sizeBytes: number;
  mtimeMs: number;
}

/** A story's media, only from a plain-named folder inside `root`; null when missing or anything looks off. */
export async function findStory(root: string, id: string): Promise<StoryMedia | null> {
  if (!SAFE_ID.test(id) || id === "." || id === "..") return null;
  try {
    const realRoot = await realpath(root);
    for (const f of FILES) {
      let path: string;
      try {
        path = await realpath(join(root, id, f.name));
      } catch {
        continue;
      }
      if (!path.startsWith(realRoot + sep)) return null;
      const info = await stat(path);
      if (info.isFile()) return { id, path, kind: f.kind, contentType: f.contentType, sizeBytes: info.size, mtimeMs: info.mtimeMs };
    }
  } catch {
    return null;
  }
  return null;
}

/** Newest stories first (by file time). */
export async function listStories(root: string, limit = 20): Promise<StoryMedia[]> {
  let names: string[];
  try {
    names = await readdir(root);
  } catch {
    return [];
  }
  const found = await Promise.all(names.map((n) => findStory(root, n)));
  return found.filter((s): s is StoryMedia => s !== null).sort((a, b) => b.mtimeMs - a.mtimeMs || b.id.localeCompare(a.id)).slice(0, limit);
}
