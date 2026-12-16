import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import type { EditConfig } from "./config.ts";
import { APOYOS_JSON, videoBaseDe } from "./apoyo-pass.ts";
import { folderOf } from "./cut-pass.ts";
import { settleFinal, sha256File } from "./final-output.ts";
import {
  MUESTRA,
  MateFileSchema,
  buildEncodeMateArgs,
  buildExtractFramesArgs,
  buildMateFilter,
  buildPreviewArgs,
  buildSampleRowsArgs,
  buildVideoFactsArgs,
  headBoxes,
  parseVideoFacts,
  rowsFromRaw,
  validateMate,
  type MateFile,
  type VideoFacts,
} from "./matte.ts";
import { grayPng } from "./png.ts";
import type { RunProcess } from "./proc.ts";
import type { EditState } from "./schemas.ts";
import { chooseSegmenter, type Segmenter, type SegmenterId } from "./segmenter.ts";
import { approve, markGenerated, markValidated, readState, skip, writeState } from "./state.ts";
import { huellaRecorte, type EstiloVideo } from "./style.ts";

export const CUT_VIDEO = "cortado.mp4";
export const MATE_VIDEO = "mate.mp4";
export const MATE_JSON = "mate.json";
export const VISTA_RECORTE = "vista-recorte.mp4";
export const RECORTE_TMP = "recorte-tmp";
const ARCHIVOS = [MATE_VIDEO, MATE_JSON, VISTA_RECORTE];
const PREVIEW_COLOR = "#FF00FF";

export const AVISO_ESTILO_SIN_RECORTE = "Este estilo no usa texto detrás de la cabeza.";
const AVISO_SIN_PERSONA = "No encontré a ninguna persona en el video: el recorte quedó vacío y no sirve para poner texto detrás.";
const REABRE = "Esto vuelve a abrir los subtítulos, los gráficos y el sonido, que ya estaban aprobados. Si quieres seguir, corre lo mismo con --rehacer.";

export class CutsNotApprovedForMatteError extends Error {
  constructor(scriptId: string) {
    super(`Primero aprueba los cortes: pnpm run edit ${scriptId} --aprobar.`);
    this.name = "CutsNotApprovedForMatteError";
  }
}

export class MateInvalidError extends Error {
  errores: string[];
  constructor(errores: string[]) {
    super(`El recorte no quedó bien:\n${errores.map((e) => `- ${e}`).join("\n")}`);
    this.name = "MateInvalidError";
    this.errores = errores;
  }
}

export class ReopensLaterPassesError extends Error {
  constructor() {
    super(REABRE);
    this.name = "ReopensLaterPassesError";
  }
}

export interface MattePassDeps {
  config: Pick<EditConfig, "ffmpegBin" | "ffprobeBin" | "outRoot">;
  run: RunProcess;
  segmenters: Segmenter[];
  platform: NodeJS.Platform;
  now: () => Date;
  estilo: EstiloVideo;
  /** Called once, only when the cutout is really about to run. */
  onStart?: () => void;
}

export type MattePassResult =
  | { estado: "omitida"; motivo: "estilo-sin-recorte" | "sin-modelo"; mensaje: string; comando?: string }
  | { estado: "validada"; motor: SegmenterId; cuadros: number; avisos: string[]; archivos: string[]; segundos: number }
  | { estado: "ya-validada" }
  | { estado: "ya-aprobada" };

const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const toJson = (v: unknown) => `${JSON.stringify(v, null, 2)}\n`;
const huellaPlanOf = (huellaCortado: string, estilo: EstiloVideo, motor: SegmenterId) => sha(`${huellaCortado}\n${huellaRecorte(estilo)}\n${motor}`);

/**
 * Used by pass 3 before it starts: when pass 2 was never run and the style does not use the cutout, mark it skipped
 * so the passes after it can run. Any other state is left as it is (the state machine then says what to approve).
 */
export function skipMatteIfUnused(state: EditState, estilo: EstiloVideo, now: Date): EditState {
  if (state.pasadas[1]?.estado !== "pendiente" || estilo.recorte.activo) return state;
  return skip(state, 2, { now, aviso: AVISO_ESTILO_SIN_RECORTE });
}

const canSkip = (s: EditState) => s.pasadas[1]?.estado === "pendiente" || s.pasadas[1]?.estado === "omitida";

async function videoFacts(deps: MattePassDeps, path: string): Promise<VideoFacts> {
  const { stdout } = await deps.run(deps.config.ffprobeBin, buildVideoFactsArgs(path));
  return parseVideoFacts(stdout);
}

/** Frame numbers (1-based) of `video` that fall inside the support-take spans: the person is not in them. */
async function cuadrosDeApoyo(dir: string, video: string, fps: number, cuadros: number): Promise<Set<number>> {
  const out = new Set<number>();
  // Only when the base video is the one with the support takes laid over it.
  if (basename(video) === CUT_VIDEO) return out;
  let spans: { ini: number; fin: number }[];
  try {
    spans = JSON.parse(await readFile(join(dir, APOYOS_JSON), "utf8")) as { ini: number; fin: number }[];
  } catch {
    return out;
  }
  for (const p of spans) {
    const desde = Math.round(p.ini * fps);
    const hasta = Math.min(cuadros, Math.round(p.fin * fps));
    for (let k = desde; k < hasta; k++) out.add(k + 1);
  }
  return out;
}

/** Width and height of a PNG, from its header. */
const pngSize = (png: Buffer) => ({ ancho: png.readUInt32BE(16), alto: png.readUInt32BE(20) });

async function removeOutputs(dir: string): Promise<void> {
  for (const f of [...ARCHIVOS, `${MATE_VIDEO}.tmp`, `${VISTA_RECORTE}.tmp`, `${MATE_JSON}.tmp`]) await rm(join(dir, f), { force: true });
}

export async function runMattePass(deps: MattePassDeps, input: { scriptId: string; rehacer?: boolean }): Promise<MattePassResult> {
  const { estilo, now } = deps;
  const dir = folderOf(deps.config as EditConfig, input.scriptId);
  let state = await readState(dir);
  if (!state || state.pasadas[0]?.estado !== "aprobada") throw new CutsNotApprovedForMatteError(input.scriptId);
  const p2 = state.pasadas[1]!;
  if (p2.estado === "aprobada" && !input.rehacer) return { estado: "ya-aprobada" };

  // (1) the style decides: off means no segmenter is even asked whether it is installed.
  if (!estilo.recorte.activo) {
    if (canSkip(state)) await writeState(dir, skip(state, 2, { now: now(), aviso: AVISO_ESTILO_SIN_RECORTE }));
    return { estado: "omitida", motivo: "estilo-sin-recorte", mensaje: AVISO_ESTILO_SIN_RECORTE };
  }

  // (2) a backend that is ready, or a plain message of what to approve. Nothing is downloaded here.
  const available = await Promise.all(deps.segmenters.map((s) => s.availability()));
  const choice = chooseSegmenter({ platform: deps.platform, motor: estilo.recorte.motor, available });
  if (choice.elegido === null) {
    if (canSkip(state)) await writeState(dir, skip(state, 2, { now: now(), aviso: choice.mensaje }));
    return { estado: "omitida", motivo: "sin-modelo", mensaje: choice.mensaje, ...(choice.comando ? { comando: choice.comando } : {}) };
  }
  const segmenter = deps.segmenters.find((s) => s.id === choice.elegido)!;

  // (3) same inputs, same matte: nothing to do.
  // The video the later passes start from: the one with the support takes once approved, else the cut.
  const video = await videoBaseDe(dir);
  const huellaCortado = await sha256File(video);
  const huellaPlan = huellaPlanOf(huellaCortado, estilo, segmenter.id);
  if (!input.rehacer && p2.estado === "validada" && p2.huellaPlan === huellaPlan && ARCHIVOS.every((f) => existsSync(join(dir, f)))) return { estado: "ya-validada" };

  // (4) a new matte reopens passes 3–5: only when the person says so.
  if (state.pasadas.slice(2).some((p) => p.estado === "aprobada") && !input.rehacer) throw new ReopensLaterPassesError();

  const facts = await videoFacts(deps, video);
  deps.onStart?.();
  const started = Date.now();
  const before = state;
  // From here the outputs get overwritten: the state must stop saying "validada" first.
  state = markGenerated(state, 2, { now: now(), archivos: [], huellaPlan, avisos: [] });
  await writeState(dir, state);
  await settleFinal(dir, before, state);
  await removeOutputs(dir);

  const tmp = join(dir, RECORTE_TMP);
  const framesDir = join(tmp, "cuadros");
  const masksDir = join(tmp, "mascaras");
  const avisos: string[] = [];
  let mate: MateFile;
  try {
    await rm(tmp, { recursive: true, force: true });
    await mkdir(framesDir, { recursive: true });
    await mkdir(masksDir, { recursive: true });
    await deps.run(deps.config.ffmpegBin, buildExtractFramesArgs({ video, framesDir, fps: facts.fps, ancho: facts.ancho, alto: facts.alto }));
    // Support takes show no person: those frames are not segmented, their mask is empty.
    const apoyo = await cuadrosDeApoyo(dir, video, facts.fps, facts.cuadros);
    for (const k of apoyo) await rm(join(framesDir, `f-${String(k).padStart(6, "0")}.jpg`), { force: true });
    if (apoyo.size < facts.cuadros) await segmenter.run({ framesDir, masksDir, calidad: estilo.recorte.calidad, total: facts.cuadros - apoyo.size });
    if (apoyo.size > 0) {
      const hechas = (await readdir(masksDir)).filter((f) => /^m-\d{6}\.png$/.test(f)).sort();
      const { ancho, alto } = hechas[0] ? pngSize(await readFile(join(masksDir, hechas[0]))) : { ancho: 8, alto: 8 };
      const vacia = grayPng(ancho, alto, 0);
      for (const k of apoyo) await writeFile(join(masksDir, `m-${String(k).padStart(6, "0")}.png`), vacia);
    }
    const masks = (await readdir(masksDir)).filter((f) => /^m-\d{6}\.png$/.test(f)).length;
    if (masks === 0) throw new MateInvalidError(["el programa de recorte no devolvió ninguna máscara"]);
    if (masks < facts.cuadros) avisos.push(`Al recorte le faltaron ${facts.cuadros - masks} cuadros al final: repetí el último.`);

    const mateTmp = join(dir, `${MATE_VIDEO}.tmp`);
    const filter = buildMateFilter(estilo.recorte, { ancho: facts.ancho, alto: facts.alto });
    await deps.run(deps.config.ffmpegBin, buildEncodeMateArgs({ masksDir, out: mateTmp, fps: facts.fps, filter, frames: facts.cuadros, masks: Math.min(masks, facts.cuadros) }));
    const got = await videoFacts(deps, mateTmp);

    const raw = join(tmp, "muestras.raw");
    await deps.run(deps.config.ffmpegBin, buildSampleRowsArgs({ mate: mateTmp, out: raw }));
    const cabezas = existsSync(raw) ? headBoxes(rowsFromRaw(await readFile(raw), MUESTRA.ancho, MUESTRA.alto)) : [];
    if (cabezas.length === 0) avisos.push(AVISO_SIN_PERSONA);

    mate = { version: 1, motor: segmenter.id, calidad: estilo.recorte.calidad, ...got, huellaCortado, huellaRecorte: huellaRecorte(estilo), cabezas };
    const check = validateMate(mate, { ...facts, huellaCortado }, estilo);
    if (!check.ok) throw new MateInvalidError(check.errores);
    await rename(mateTmp, join(dir, MATE_VIDEO));
    await writeFile(join(dir, `${MATE_JSON}.tmp`), toJson(mate));
    await rename(join(dir, `${MATE_JSON}.tmp`), join(dir, MATE_JSON));

    const vistaTmp = join(dir, `${VISTA_RECORTE}.tmp`);
    await deps.run(deps.config.ffmpegBin, buildPreviewArgs({ video, mate: join(dir, MATE_VIDEO), out: vistaTmp, color: PREVIEW_COLOR }));
    await rename(vistaTmp, join(dir, VISTA_RECORTE));
  } catch (err) {
    await removeOutputs(dir);
    throw err;
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }

  state = markValidated(state, 2, { now: now(), archivos: ARCHIVOS, huellaPlan, avisos });
  await writeState(dir, state);
  return { estado: "validada", motor: segmenter.id, cuadros: mate.cuadros, avisos, archivos: ARCHIVOS, segundos: (Date.now() - started) / 1000 };
}

/**
 * Reads `mate.json` and checks it still matches `cortado.mp4` and the style; null when there is no file. A damaged file
 * (cut-off JSON, wrong fields, or `mate.mp4` gone) comes back as a plain error with `mate: null`, never as a crash.
 */
export async function readMate(deps: Pick<MattePassDeps, "config" | "run" | "estilo">, dir: string): Promise<{ mate: MateFile | null; errores: string[] } | null> {
  let raw: string;
  try {
    raw = await readFile(join(dir, MATE_JSON), "utf8");
  } catch {
    return null;
  }
  const rehacer = `vuelve a hacer el recorte con pnpm run edit ${basename(dir)} --pasada 2 --rehacer`;
  const danado = { mate: null, errores: [`mate.json está dañado: ${rehacer}`] };
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return danado;
  }
  const parsed = MateFileSchema.safeParse(json);
  if (!parsed.success) return danado;
  if (!existsSync(join(dir, MATE_VIDEO))) return { mate: null, errores: [`falta mate.mp4: ${rehacer}`] };
  const video = await videoBaseDe(dir);
  const huellaCortado = await sha256File(video);
  const { stdout } = await deps.run(deps.config.ffprobeBin, buildVideoFactsArgs(video));
  return { mate: parsed.data, errores: validateMate(parsed.data, { ...parseVideoFacts(stdout), huellaCortado }, deps.estilo).errores };
}

export async function approveMattePass(deps: Pick<MattePassDeps, "config" | "run" | "now" | "estilo">, input: { scriptId: string }): Promise<{ estado: EditState }> {
  const dir = folderOf(deps.config as EditConfig, input.scriptId);
  const state = await readState(dir);
  if (!state || state.pasadas[1]?.estado !== "validada") {
    throw new MateInvalidError([`el recorte tiene que estar «validada» antes de aprobarlo (ahora está «${state?.pasadas[1]?.estado ?? "pendiente"}»)`]);
  }
  const read = await readMate(deps, dir);
  if (!read) throw new MateInvalidError(["no encuentro mate.json"]);
  if (read.errores.length > 0 || !read.mate) throw new MateInvalidError(read.errores);
  const next = approve(state, 2, { now: deps.now(), huellaPlan: huellaPlanOf(read.mate.huellaCortado, deps.estilo, read.mate.motor) });
  await writeState(dir, next);
  return { estado: next };
}
