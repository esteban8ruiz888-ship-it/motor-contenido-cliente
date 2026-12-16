import { readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { renderProgress, type HyperframesTool } from "./hyperframes.ts";
import type { RunProcess } from "./proc.ts";
import { prepareRenderProject } from "./render-project.ts";
import { resolveFontFile } from "./style.ts";

// The cutout render in two stages: (A) HyperFrames draws only the behind words as a transparent WebM; (B) ffmpeg joins
// the cut video, that layer and the person (the cut video with the matte as alpha) into `con-recorte.mp4`. Pass 4 then
// uses `con-recorte.mp4` as its base, so the person keeps the original pixels.

export const DETRAS_WEBM = "detras.webm";
export const CON_RECORTE = "con-recorte.mp4";
const CON_RECORTE_JSON = "con-recorte.json";
const DETRAS_TMP = "detras.tmp.webm";
const CON_RECORTE_TMP = "con-recorte.tmp.mp4";
const RENDER_DIR = "render-detras";

const QUIET = ["-nostdin", "-hide_banner", "-loglevel", "error", "-y"];

export function buildDetrasRenderArgs(a: { projectDir: string; output: string; fps: number }): string[] {
  return ["render", a.projectDir, "-o", a.output, "--fps", String(a.fps), "--format", "webm", "--quiet", "--no-best-effort"];
}

/** Brings any picture to the canvas like pass 4's `object-fit:cover`: scaled to cover it, then cropped at the centre. */
const cover = (ancho: number, alto: number) => `scale=${ancho}:${alto}:force_original_aspect_ratio=increase:flags=lanczos,crop=${ancho}:${alto},setsar=1`;

/**
 * Background, then the behind layer, then the person on top. The layer MUST be read with the libvpx-vp9 decoder:
 * ffmpeg's native VP9 decoder silently drops the alpha and the layer would cover the whole video.
 * The layer is drawn at the canvas size (`ancho`x`alto`); the cut video and its matte can be any size, so both are
 * first brought to the canvas the same way, and everything after lines up.
 */
export function buildJoinArgs(a: { video: string; detras: string; mate: string; out: string; ancho: number; alto: number; crf?: number }): string[] {
  const c = cover(a.ancho, a.alto);
  const graph = [
    `[0:v]${c},split[fondo][frente]`,
    `[2:v]${c},format=gray[m]`,
    "[frente][m]alphamerge[p]",
    // The output ends with the cut video: a shorter layer lets the video through, a longer one is cut off.
    "[fondo][1:v]overlay=eof_action=pass[bg]",
    "[bg][p]overlay=shortest=1,format=yuv420p[v]",
  ].join(";");
  return [
    ...QUIET,
    "-i",
    a.video,
    "-c:v",
    "libvpx-vp9",
    "-i",
    a.detras,
    "-i",
    a.mate,
    "-filter_complex",
    graph,
    "-map",
    "[v]",
    "-map",
    "0:a?",
    "-c:v",
    "libx264",
    "-crf",
    String(a.crf ?? 14),
    "-preset",
    "veryfast",
    "-pix_fmt",
    "yuv420p",
    "-c:a",
    "copy",
    "-movflags",
    "+faststart",
    "-f",
    "mp4",
    a.out,
  ];
}

export class ConRecorteStaleError extends Error {
  constructor() {
    super("El video con el texto detrás quedó viejo (cambió el recorte, el corte o la palabra): hay que volver a armarlo.");
    this.name = "ConRecorteStaleError";
  }
}

const mtime = async (p: string) => (await stat(p)).mtimeMs;

/** Throws when `con-recorte.mp4` is missing, older than `mate.mp4` or `cortado.mp4`, or made from other inputs (`huella`). */
export async function assertConRecorteFresh(dir: string, huella: string): Promise<void> {
  try {
    const t = await mtime(join(dir, CON_RECORTE));
    const saved = JSON.parse(await readFile(join(dir, CON_RECORTE_JSON), "utf8")) as { huella?: string };
    if (saved.huella !== huella) throw new ConRecorteStaleError();
    for (const f of ["mate.mp4", "cortado.mp4"]) if ((await mtime(join(dir, f))) > t) throw new ConRecorteStaleError();
  } catch (err) {
    if (err instanceof ConRecorteStaleError) throw err;
    throw new ConRecorteStaleError();
  }
}

export interface ConRecorteDeps {
  run: RunProcess;
  tool: HyperframesTool;
  ffmpegBin: string;
  fontRoots: string[];
}

export async function renderConRecorte(
  deps: ConRecorteDeps,
  input: { dir: string; html: string; fuentes: { archivo: string }[]; duracionS: number; fps: number; ancho: number; alto: number; huella: string },
): Promise<{ output: string }> {
  const { dir } = input;
  const [first, ...rest] = input.fuentes;
  if (!first) throw new Error("La palabra de detrás no tiene letra para dibujarse.");
  const projectDir = join(dir, RENDER_DIR);
  const fontSource = await resolveFontFile({ archivo: first.archivo, roots: deps.fontRoots });
  const extraFonts = [];
  for (const f of rest) extraFonts.push({ source: await resolveFontFile({ archivo: f.archivo, roots: deps.fontRoots }), fileName: f.archivo });

  const outs = [DETRAS_WEBM, CON_RECORTE, CON_RECORTE_JSON, DETRAS_TMP, CON_RECORTE_TMP].map((f) => join(dir, f));
  for (const f of outs) await rm(f, { force: true });
  try {
    await prepareRenderProject({ dir: projectDir, html: input.html, fontSource, fontFileName: first.archivo, extraFonts });
    await deps.run(deps.tool.cmd, [...deps.tool.prefix, ...buildDetrasRenderArgs({ projectDir, output: join(dir, DETRAS_TMP), fps: input.fps })], { timeoutMs: 30 * 60_000, stallMs: 120_000, progress: () => renderProgress(join(dir, DETRAS_TMP)) });
    await deps.run(
      deps.ffmpegBin,
      buildJoinArgs({ video: join(dir, "cortado.mp4"), detras: join(dir, DETRAS_TMP), mate: join(dir, "mate.mp4"), out: join(dir, CON_RECORTE_TMP), ancho: input.ancho, alto: input.alto }),
      { timeoutMs: 30 * 60_000 },
    );
    await rename(join(dir, DETRAS_TMP), join(dir, DETRAS_WEBM));
    await rename(join(dir, CON_RECORTE_TMP), join(dir, CON_RECORTE));
    await writeFile(join(dir, CON_RECORTE_JSON), `${JSON.stringify({ huella: input.huella })}\n`);
  } catch (err) {
    for (const f of outs) await rm(f, { force: true });
    throw err;
  }
  return { output: join(dir, CON_RECORTE) };
}
