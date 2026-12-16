import { readdir, readFile } from "node:fs/promises";
import { extname, join } from "node:path";
import type { ImageRef } from "./layout.ts";
import type { CaptureInfo } from "./prompt.ts";

/** Folder (inside the brand folder) with the owner's photos, used as noche backgrounds. */
export const PHOTOS_DIR = "fotos";
/** Folder (inside the brand folder) with real captures of the owner's software, for screenshot visuals. */
export const CAPTURES_DIR = "capturas";
/** Optional `{ "file.png": "what it shows" }` inside the captures folder. */
export const CAPTURE_DESCRIPTIONS = "descripciones.json";

/** A file name in the form names are compared: Unicode NFC and every run of whitespace (U+202F, NBSP...) as one space. */
export function foldFileName(name: string): string {
  return name.normalize("NFC").replace(/\s+/gu, " ").trim();
}

/**
 * The real file among `files` that `name` means, or undefined. macOS screenshot names contain U+202F and may be NFD,
 * so a name the model (or the owner) typed with plain spaces still finds its file.
 */
export function matchCaptureName(name: string, files: readonly string[]): string | undefined {
  if (files.includes(name)) return name;
  const wanted = foldFileName(name);
  return files.find((f) => foldFileName(f) === wanted);
}

const IMAGE_EXTENSIONS: ReadonlySet<string> = new Set([".png", ".jpg", ".jpeg"]);

/** The PNG and JPEG files directly inside `dir`, sorted by name. A missing folder gives an empty list. */
export async function findImages(dir: string): Promise<string[]> {
  try {
    const entries = await readdir(dir, { withFileTypes: true });
    return entries
      .filter((e) => e.isFile() && IMAGE_EXTENSIONS.has(extname(e.name).toLowerCase()))
      .map((e) => join(dir, e.name))
      .sort();
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === "ENOENT" || code === "ENOTDIR") return [];
    throw err;
  }
}

/** Pixel size of a PNG or JPEG, read from its header; null for anything else. */
export function imageSize(bytes: Buffer): { width: number; height: number } | null {
  if (bytes.length >= 24 && bytes.readUInt32BE(0) === 0x89504e47) {
    return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
  }
  if (bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    let i = 2;
    while (i + 9 < bytes.length) {
      if (bytes[i] !== 0xff) return null;
      const marker = bytes[i + 1]!;
      // SOF0..SOF15 except DHT (C4), JPG (C8) and DAC (CC) carry the frame size.
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        return { height: bytes.readUInt16BE(i + 5), width: bytes.readUInt16BE(i + 7) };
      }
      i += 2 + bytes.readUInt16BE(i + 2);
    }
  }
  return null;
}

/** An image file as a data URI with its size; null when it cannot be read or is not a PNG/JPEG. */
export async function readImage(path: string): Promise<ImageRef | null> {
  let bytes: Buffer;
  try {
    bytes = await readFile(path);
  } catch {
    return null;
  }
  const size = imageSize(bytes);
  if (!size) return null;
  const mime = bytes[0] === 0x89 ? "image/png" : "image/jpeg";
  return { uri: `data:${mime};base64,${bytes.toString("base64")}`, ...size };
}

/** True when `dir` holds at least one PNG/JPEG that can actually be read (its header decodes), whatever the extensions say. */
export async function hasReadablePhotos(dir: string): Promise<boolean> {
  for (const path of await findImages(dir)) if ((await readImage(path)) !== null) return true;
  return false;
}

/** The captures in `<brandDir>/capturas`, with the description from descripciones.json when there is one. */
export async function loadCaptures(brandDir = "brand"): Promise<CaptureInfo[]> {
  const dir = join(brandDir, CAPTURES_DIR);
  const files = await findImages(dir);
  let descriptions: Record<string, unknown> = {};
  try {
    const parsed: unknown = JSON.parse(await readFile(join(dir, CAPTURE_DESCRIPTIONS), "utf8"));
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) descriptions = parsed as Record<string, unknown>;
  } catch {
    // No descriptions (or a broken file): the captures are still offered by file name.
  }
  const described = Object.keys(descriptions);
  return files.map((path) => {
    const file = path.slice(dir.length + 1);
    const key = described.find((k) => k === file) ?? described.find((k) => foldFileName(k) === foldFileName(file));
    const description = key === undefined ? undefined : descriptions[key];
    return typeof description === "string" && description.trim() !== "" ? { file, description: description.trim() } : { file };
  });
}
