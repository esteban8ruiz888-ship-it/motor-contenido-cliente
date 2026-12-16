import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, win32 } from "node:path";
import { pathToFileURL } from "node:url";
import { SLIDE_HEIGHT, SLIDE_WIDTH } from "./layout.ts";

/** Where Chrome lives on macOS. CHROME_PATH overrides it. */
export const DEFAULT_CHROME_PATH = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

/** Turns one HTML file into one PNG; rejects when the PNG could not be made. */
export type Screenshot = (htmlPath: string, pngPath: string) => Promise<void>;

/** Where Chrome usually lives on Windows, in the order they are tried. */
function windowsChromeCandidates(env: Readonly<Record<string, string | undefined>>): string[] {
  const tail = ["Google", "Chrome", "Application", "chrome.exe"];
  const roots = [env.ProgramFiles ?? "C:\\Program Files", env["ProgramFiles(x86)"] ?? "C:\\Program Files (x86)", env.LOCALAPPDATA];
  return roots.filter((r): r is string => typeof r === "string" && r.trim() !== "").map((r) => win32.join(r, ...tail));
}

/** CHROME_PATH when set; otherwise the usual install location of this operating system. */
export function chromePath(
  env: Readonly<Record<string, string | undefined>> = process.env,
  platform: NodeJS.Platform = process.platform,
  exists: (path: string) => boolean = existsSync,
): string {
  const fromEnv = env.CHROME_PATH?.trim();
  if (fromEnv) return fromEnv;
  if (platform === "darwin") return DEFAULT_CHROME_PATH;
  if (platform === "win32") {
    const candidates = windowsChromeCandidates(env);
    return candidates.find(exists) ?? candidates[0]!;
  }
  return "google-chrome";
}

/** Headless Chrome arguments that screenshot `htmlPath` at exactly 1080x1350 into `pngPath`. */
export function chromeArgs(htmlPath: string, pngPath: string, profileDir: string): string[] {
  return [
    "--headless=new",
    "--disable-gpu",
    "--hide-scrollbars",
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-extensions",
    // Its own profile: never touches (or waits on) the owner's open Chrome.
    `--user-data-dir=${profileDir}`,
    "--force-device-scale-factor=1",
    `--window-size=${SLIDE_WIDTH},${SLIDE_HEIGHT}`,
    "--virtual-time-budget=5000",
    `--screenshot=${pngPath}`,
    pathToFileURL(htmlPath).href,
  ];
}

export interface ChromeOptions {
  /** Chrome executable. Defaults to chromePath(). */
  path?: string;
  /** Kill Chrome after this long. Defaults to 45 s. */
  timeoutMs?: number;
}

/** Below this a 1080x1350 PNG is (almost) one flat colour: a blank page, not a slide. Real slides weigh 40 KB and more. */
export const MIN_SLIDE_PNG_BYTES = 20_000;
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** Why this file is not a usable slide PNG (not a PNG, not exactly 1080x1350, a single flat colour), or null when it is fine. */
export function pngProblem(png: Buffer): string | null {
  if (png.length < 24 || !png.subarray(0, 8).equals(PNG_SIGNATURE) || png.toString("latin1", 12, 16) !== "IHDR") return "no es un PNG válido";
  const width = png.readUInt32BE(16);
  const height = png.readUInt32BE(20);
  if (width !== SLIDE_WIDTH || height !== SLIDE_HEIGHT) return `mide ${width}x${height} en vez de ${SLIDE_WIDTH}x${SLIDE_HEIGHT}`;
  if (png.length < MIN_SLIDE_PNG_BYTES) return "parece una imagen vacía (un solo color plano)";
  return null;
}

/** Runs Chrome in its own process group, so a timeout kills Chrome and every helper process it started. */
function runChrome(bin: string, args: string[], timeoutMs: number): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    // Own process group (POSIX) so a timeout kills Chrome's helpers too; on Windows child.kill ends the tree's root.
    const posix = process.platform !== "win32";
    const child = spawn(bin, args, { detached: posix, windowsHide: true, stdio: ["ignore", "ignore", "pipe"] });
    let stderr = "";
    let timedOut = false;
    child.stderr?.on("data", (d: Buffer) => {
      if (stderr.length < 4096) stderr += d.toString();
    });
    const killGroup = (): void => {
      try {
        if (posix && child.pid !== undefined) process.kill(-child.pid, "SIGKILL");
        else child.kill("SIGKILL");
      } catch {
        child.kill("SIGKILL");
      }
    };
    const timer = setTimeout(() => {
      timedOut = true;
      killGroup();
    }, timeoutMs);
    child.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on("close", (code, signal) => {
      clearTimeout(timer);
      // Helpers left behind by a clean exit go too: the group is ours alone.
      killGroup();
      if (timedOut) reject(new Error(`se agotó el tiempo (${timeoutMs} ms)`));
      else if (code !== 0) reject(new Error(`terminó con ${signal ?? `código ${code}`}${stderr.trim() ? `: ${stderr.trim().split("\n")[0]}` : ""}`));
      else resolve();
    });
  });
}

/** A Screenshot backed by the locally installed Chrome, one slide (one process) at a time. */
export function chromeScreenshot(opts: ChromeOptions = {}): Screenshot {
  const bin = opts.path ?? chromePath();
  const timeout = opts.timeoutMs ?? 45_000;
  return async (htmlPath, pngPath) => {
    const before = Date.now();
    // A fresh profile per run: two renders at once never fight over one profile lock.
    const profileDir = await mkdtemp(join(tmpdir(), "motor-chrome-"));
    try {
      await runChrome(bin, chromeArgs(htmlPath, pngPath, profileDir), timeout).catch((err: Error) => {
        throw new Error(`Chrome no pudo dibujar ${htmlPath}: ${err.message.split("\n")[0]}`);
      });
    } finally {
      await rm(profileDir, { recursive: true, force: true }).catch(() => {});
    }
    // Chrome may exit 0 without writing (a crash in the renderer): check that a fresh PNG is there.
    const info = await stat(pngPath).catch(() => null);
    if (!info || info.size === 0 || info.mtimeMs < before - 1000) throw new Error(`Chrome no escribió ${pngPath}`);
    // ...and that it is a real slide: exactly 1080x1350 and not one flat colour. A failure here triggers the fallback.
    const problem = pngProblem(await readFile(pngPath));
    if (problem) throw new Error(`Chrome dibujó ${pngPath} mal: ${problem}`);
  };
}
