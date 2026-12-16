import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { mapApifyItems } from "./apify.ts";
import { PLATFORMS, type ScrapeProvider } from "./types.ts";

const SAFE_HANDLE = /^(?!\.+$)[A-Za-z0-9._-]+$/;

/** Reads `<dir>/<platform>/<handle>.json` in the raw Apify shape. */
export function createFixtureProvider(dir: string): ScrapeProvider {
  return {
    name: "fixtures",
    costPerAccountUsd: 0,
    async fetchRecentPosts({ platform, handle, limit }) {
      if (!PLATFORMS.includes(platform)) throw new Error(`Unknown platform "${platform}"`);
      if (!SAFE_HANDLE.test(handle)) throw new Error(`Invalid handle "${handle}"`);
      const file = join(dir, platform, `${handle}.json`);
      let text: string;
      try {
        text = await readFile(file, "utf8");
      } catch {
        throw new Error(`No fixture for ${platform}/${handle} at ${file}`);
      }
      const raw: unknown = JSON.parse(text);
      if (!Array.isArray(raw)) throw new Error(`Fixture ${file} is not an array`);
      return mapApifyItems(raw).posts.slice(0, limit);
    },
  };
}
