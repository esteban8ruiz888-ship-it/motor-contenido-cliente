import { readdirSync, statSync } from "node:fs";
import { rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { Availability } from "../transcribe/availability.ts";
import { ProcessError } from "./proc.ts";
import type { RunProcess } from "./proc.ts";

/** The HyperFrames version this tool was tested with. Another version stops pasada 3 instead of risking a bad render. */
export const HYPERFRAMES_VERSION = "0.9.67";

export interface HyperframesTool {
  cmd: string;
  /** Arguments that go before the real ones (the script, when node has to run it). */
  prefix: string[];
}

const SCRIPT_EXT = /\.(mjs|js)$/i;
const SHIM_EXT = /\.(cmd|bat|ps1)$/i;
/** The script a Windows shim (npm, pnpm) hands to node: `"%dp0%\\node_modules\\hyperframes\\bin\\hyperframes.mjs"`. */
const SHIM_TARGET = /%dp0%[\\/]+([^"%\r\n]+?\.m?js)/i;

/**
 * Windows cannot start a `.cmd` shim (or a bare `hyperframes`, which is one) without a shell, and a shell is never used here.
 * So the script the shim runs is found (reading the shim, or next to it) and node runs it directly.
 */
function scriptBehindShim(shim: string, a: { isFile?: (p: string) => boolean; readText?: (p: string) => string | null }): string | null {
  const w = path.win32;
  const dir = w.dirname(shim);
  const named = SHIM_EXT.test(shim) ? shim : null;
  const candidates: string[] = [];
  const text = named ? a.readText?.(named) : null;
  const target = text ? SHIM_TARGET.exec(text)?.[1] : undefined;
  if (target) candidates.push(w.join(dir, ...target.split(/[\\/]+/)));
  candidates.push(w.join(dir, "node_modules", "hyperframes", "bin", "hyperframes.mjs"));
  return candidates.find((c) => a.isFile?.(c)) ?? null;
}

export function resolveHyperframes(a: {
  platform: NodeJS.Platform;
  env: Readonly<Record<string, string | undefined>>;
  nodeBin: string;
  isFile?: (p: string) => boolean;
  /** Text of a file, or null when it cannot be read (only used for Windows shims). */
  readText?: (p: string) => string | null;
}): HyperframesTool {
  const bin = a.env.HYPERFRAMES_BIN;
  const win = a.platform === "win32";
  if (bin) {
    if (SCRIPT_EXT.test(bin)) return { cmd: a.nodeBin, prefix: [bin] };
    if (win && SHIM_EXT.test(bin)) {
      const script = scriptBehindShim(bin, a);
      if (script) return { cmd: a.nodeBin, prefix: [script] };
    }
    return { cmd: bin, prefix: [] };
  }
  if (win && a.isFile) {
    const dirs = [...(a.env.PATH ?? a.env.Path ?? "").split(";").filter(Boolean)];
    if (a.env.APPDATA) dirs.push(path.win32.join(a.env.APPDATA, "npm"));
    for (const dir of dirs) {
      const script = scriptBehindShim(path.win32.join(dir, "hyperframes.cmd"), a);
      if (script) return { cmd: a.nodeBin, prefix: [script] };
    }
  }
  return { cmd: "hyperframes", prefix: [] };
}

/** `--no-best-effort` makes a render fail when the base video or the font did not load (the default only warns and still exits 0). */
export function buildRenderArgs(a: { projectDir: string; output: string; fps: number; start?: number; end?: number; workers?: number }): string[] {
  const args = ["render", a.projectDir, "-o", a.output, "--fps", String(a.fps), "--quiet", "--no-best-effort"];
  if (a.start !== undefined && a.end !== undefined) args.push("--start", a.start.toFixed(3), "--end", a.end.toFixed(3));
  // Each worker is one browser (about 256 MB): a carousel slide passes few, so a machine short of memory keeps up.
  if (a.workers !== undefined) args.push("--workers", String(a.workers));
  return args;
}

export function parseVersion(stdout: string): string | null {
  return /\d+\.\d+\.\d+/.exec(stdout)?.[0] ?? null;
}

const INSTALL = `npm install -g hyperframes@${HYPERFRAMES_VERSION}`;

export async function hyperframesPreflight(a: { run: RunProcess; tool: HyperframesTool; platform: NodeJS.Platform }): Promise<Availability> {
  const call = (args: string[]) => a.run(a.tool.cmd, [...a.tool.prefix, ...args], { timeoutMs: 60_000 });
  let version: string | null = null;
  let broken: string | null = null;
  try {
    version = parseVersion((await call(["--version"])).stdout);
    if (!version) broken = "no me dio su versión";
  } catch (err) {
    if (err instanceof ProcessError && err.notFound) {
      return { ok: false, reason: `Para los subtítulos necesito HyperFrames. Instálalo con: ${INSTALL} (te pido permiso antes de instalarlo).` };
    }
    broken = (err instanceof Error ? err.message : String(err)).slice(0, 160);
  }
  if (!version) {
    return { ok: false, reason: `Encontré HyperFrames pero no pude ejecutarlo (${broken}). Prueba reinstalarlo con: ${INSTALL} (te pido permiso antes de instalarlo).` };
  }
  if (version !== HYPERFRAMES_VERSION) {
    return { ok: false, reason: `Tengo HyperFrames ${version} y esta herramienta se probó con ${HYPERFRAMES_VERSION}. Instálalo con: ${INSTALL}` };
  }
  let browser = "";
  try {
    browser = (await call(["browser", "path"])).stdout.trim();
  } catch {
    browser = "";
  }
  if (!browser) {
    return { ok: false, reason: "Falta el navegador con el que HyperFrames dibuja el video (unos 200 MB). Descárgalo con: hyperframes browser ensure (te pido permiso antes)." };
  }
  return { ok: true };
}

const STALL_MS = 120_000;
const WORK_DIR = /hyperframes|^hf-/i;

/**
 * A signature of the render's visible work: the output file and the temp folders HyperFrames fills with frames.
 * It only has to change while the render lives; when it stays equal for STALL_MS the render is stuck.
 */
export function renderProgress(output: string, tmp: string = tmpdir()): string {
  const parts: string[] = [];
  const stamp = (p: string) => {
    try {
      const st = statSync(p);
      return `${st.size}:${st.mtimeMs}`;
    } catch {
      return "-";
    }
  };
  parts.push(stamp(output));
  try {
    for (const name of readdirSync(tmp)) if (WORK_DIR.test(name)) parts.push(`${name}=${stamp(path.join(tmp, name))}`);
  } catch {
    /* an unreadable temp folder only means less signal */
  }
  return parts.join("|");
}

/** HyperFrames prints [WARN]/[INFO] lines even on a good render (a font it finds on its own): they say nothing about why it failed. */
function sinAvisos(text: string): string {
  return text
    .split(/\r?\n/)
    .map((l) => l.replace(/^.*falló \(código \d+\):\s*/, "").trim())
    .filter((l) => !/^\[(?:WARN|INFO)\]/.test(l))
    .join("\n");
}

const MISSING_FILE = /gsap|404|not found|no such file|enoent|cannot find/i;

export async function renderComposition(a: {
  run: RunProcess;
  tool: HyperframesTool;
  projectDir: string;
  output: string;
  fps: number;
  start?: number;
  end?: number;
  workers?: number;
  timeoutMs?: number;
  /** Silence this long (no output, no growth of the output file or of HyperFrames' temp work) counts as a stalled render. */
  stallMs?: number;
  onNotice?: (mensaje: string) => void;
}): Promise<void> {
  const opts = { timeoutMs: a.timeoutMs ?? 30 * 60_000, stallMs: a.stallMs ?? STALL_MS, progress: () => renderProgress(a.output) };
  const args = [...a.tool.prefix, ...buildRenderArgs(a)];
  try {
    try {
      await a.run(a.tool.cmd, args, opts);
    } catch (err) {
      if (!(err instanceof ProcessError && err.stalled)) throw err;
      (a.onNotice ?? ((m) => console.log(m)))("El dibujo del video se quedó trabado, lo cancelo y lo intento otra vez.");
      try {
        await a.run(a.tool.cmd, args, opts);
      } catch (again) {
        if (again instanceof ProcessError && again.stalled) {
          throw new Error("El dibujo del video se quedó trabado dos veces seguidas. Cierra otros programas pesados y vuelve a intentarlo.");
        }
        throw again;
      }
    }
  } catch (err) {
    if (err instanceof ProcessError && MISSING_FILE.test(sinAvisos(`${err.message}\n${err.stderr}`))) {
      throw new Error(`HyperFrames no encontró un archivo que la composición necesita: ${(err.stderr || err.message).slice(0, 200)}`);
    }
    throw err;
  }
}

/** A video longer than this is drawn in pieces; a piece lasts `TROZO_S` seconds. Short reels are drawn in one go, as always. */
export const TROZOS_DESDE_S = 75;
export const TROZO_S = 30;

/**
 * Draws a long video in pieces of `TROZO_S` seconds and joins them without re-encoding (video copied; the audio comes from the
 * video the composition plays, `audioDe`). One process drawing 5 minutes takes over 10 minutes and gives no sign of life for most
 * of it (a 307 s video took 11 min: 4 min capturing, 5,5 min encoding), so the stall watchdog cannot tell it from a hung one;
 * each piece takes about a minute and ends with a file on disk. The time is linear in the length either way.
 */
export async function renderPorTrozos(a: {
  run: RunProcess;
  tool: HyperframesTool;
  projectDir: string;
  output: string;
  fps: number;
  duracionS: number;
  audioDe: string;
  ffmpegBin: string;
  workers?: number;
  onNotice?: (mensaje: string) => void;
}): Promise<void> {
  const { duracionS } = a;
  if (duracionS <= TROZOS_DESDE_S) {
    await renderComposition({ run: a.run, tool: a.tool, projectDir: a.projectDir, output: a.output, fps: a.fps, ...(a.workers ? { workers: a.workers } : {}), ...(a.onNotice ? { onNotice: a.onNotice } : {}) });
    return;
  }
  const total = Math.ceil(duracionS / TROZO_S - 1e-9);
  const partes = Array.from({ length: total }, (_, k) => `${a.output}.parte-${k}.mp4`);
  const lista = `${a.output}.lista.txt`;
  const limpiar = () => Promise.all([...partes.map((f) => rm(f, { force: true })), rm(lista, { force: true })]);
  try {
    for (let k = 0; k < total; k++) {
      const start = k * TROZO_S;
      const end = Math.min(duracionS, (k + 1) * TROZO_S);
      a.onNotice?.(`Dibujando el video por partes: ${k + 1} de ${total}.`);
      await renderComposition({ run: a.run, tool: a.tool, projectDir: a.projectDir, output: partes[k]!, fps: a.fps, start, end, ...(a.workers ? { workers: a.workers } : {}), ...(a.onNotice ? { onNotice: a.onNotice } : {}) });
    }
    await writeFile(lista, partes.map((f) => `file '${f.replace(/'/g, "'\\''")}'`).join("\n") + "\n");
    await a.run(a.ffmpegBin, ["-nostdin", "-hide_banner", "-loglevel", "error", "-y", "-f", "concat", "-safe", "0", "-i", lista, "-i", a.audioDe, "-map", "0:v", "-map", "1:a?", "-c", "copy", "-movflags", "+faststart", a.output], { timeoutMs: 30 * 60_000 });
  } catch (err) {
    await rm(a.output, { force: true });
    throw err;
  } finally {
    await limpiar();
  }
}
