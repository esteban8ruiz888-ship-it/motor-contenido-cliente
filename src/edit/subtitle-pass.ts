import { existsSync } from "node:fs";
import { copyFile, mkdir, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { FINAL_VIDEO_NAME } from "../publish/final-video.ts";
import type { EditConfig } from "./config.ts";
import { videoBaseDe } from "./apoyo-pass.ts";
import { folderOf } from "./cut-pass.ts";
import { removeFinalIfOurs, sameFile, wroteFinalVideo } from "./final-output.ts";
import { hyperframesPreflight, renderComposition, renderPorTrozos } from "./hyperframes.ts";
import type { HyperframesTool } from "./hyperframes.ts";
import { renderSubtitulosHtml } from "./piezas/subtitulos-palabra.ts";
import type { RunProcess } from "./proc.ts";
import { prepareRenderProject } from "./render-project.ts";
import { WordsFileSchema } from "./schemas.ts";
import type { EditState, Word } from "./schemas.ts";
import { skipMatteIfUnused } from "./matte-pass.ts";
import { approve, markGenerated, markValidated, readState, redo, writeState } from "./state.ts";
import { cargarVocabularioProyecto } from "./vocabulario.ts";
import type { Vocabulario } from "./vocabulario.ts";
import { loadEstilo, resolveFontFile } from "./style.ts";
import type { EstiloVideo } from "./style.ts";
import { buildSubtitlePlan, sha256Hex, SubtitlePlanSchema, validateSubtitlePlan } from "./subtitle-plan.ts";
import type { SubtitlePlan } from "./subtitle-plan.ts";

export class CutsNotApprovedError extends Error {
  constructor(scriptId: string) {
    super(`Primero aprueba los cortes: pnpm run edit ${scriptId} --aprobar.`);
    this.name = "CutsNotApprovedError";
  }
}

export class WordsTooOldError extends Error {
  constructor(scriptId: string) {
    super(
      "Los tiempos de las palabras de este guion son de una versión anterior y no alcanzan para subtítulos. " +
        `Rehaz los cortes: pnpm run edit ${scriptId} --pasada 1`,
    );
    this.name = "WordsTooOldError";
  }
}

export class InvalidSubtitlePlanError extends Error {
  errores: string[];
  constructor(errores: string[]) {
    super(`El plan de subtítulos no es válido:\n${errores.map((e) => `- ${e}`).join("\n")}`);
    this.name = "InvalidSubtitlePlanError";
    this.errores = errores;
  }
}

export class HyperframesNotReadyError extends Error {
  reason: string;
  constructor(reason: string) {
    super(reason);
    this.name = "HyperframesNotReadyError";
    this.reason = reason;
  }
}

export interface SubtitlePassDeps {
  run: RunProcess;
  config: EditConfig;
  now: () => Date;
  tool: HyperframesTool;
  platform: NodeJS.Platform;
  /** Called once, only when a render is really about to happen. */
  onStart?: () => void;
}

export interface SubtitleSummary {
  palabras: number;
  eventos: number;
  fusionadas: number;
  omitidas: number;
  duracionS: number;
  avisos: string[];
  /** Relative to the script folder. */
  archivos: string[];
}

export type SubtitlePassResult =
  | { kind: "validada"; dir: string; resumen: SubtitleSummary }
  | { kind: "ya-validada"; dir: string }
  | { kind: "ya-aprobada"; dir: string }
  | { kind: "tramo"; dir: string; archivo: string };

const PLAN = "subtitulos.json";
const VIDEO = "subtitulado.mp4";
const VIDEO_TMP = "subtitulado.tmp.mp4";
const RENDER_DIR = "render-subtitulos";
/** Previews of one span (`--tramo`) are drawn here, so they never touch the composition of the real render. */
const PREVIEW_DIR = "render-tramo";
const CUT_VIDEO = "cortado.mp4";
const WORDS = "words.json";
const toJson = (v: unknown) => `${JSON.stringify(v, null, 2)}\n`;

function parseJsonOrNull(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

async function readOptional(path: string): Promise<Buffer | null> {
  try {
    return await readFile(path);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw err;
  }
}

async function removeOwnOutputs(dir: string): Promise<void> {
  const extra = (await readdir(dir).catch(() => [] as string[])).filter((f) => /^tramo-.*\.mp4$/.test(f));
  await Promise.all([PLAN, VIDEO, VIDEO_TMP, ...extra].map((f) => rm(join(dir, f), { force: true })));
  await Promise.all([RENDER_DIR, PREVIEW_DIR].map((d) => rm(join(dir, d), { recursive: true, force: true })));
}

interface Inputs {
  words: Word[];
  duracionS: number;
  wordsHash: string;
  estilo: EstiloVideo;
  estiloHuella: string;
  avisos: string[];
  /** File name (inside the folder of the take) of the video the passes start from: the one with the support takes, once approved, else the cut. */
  videoBase: string;
  /** The brand's names and the ones typed for this project. */
  vocabulario: Vocabulario;
}

async function loadInputs(deps: SubtitlePassDeps, dir: string, scriptId: string): Promise<Inputs> {
  const bytes = await readOptional(join(dir, WORDS));
  if (!bytes) throw new Error(`No encuentro words.json. Rehaz los cortes: pnpm run edit ${scriptId} --pasada 1`);
  const parsed = WordsFileSchema.safeParse(JSON.parse(bytes.toString("utf8")));
  if (!parsed.success) throw new Error(`words.json está dañado. Rehaz los cortes: pnpm run edit ${scriptId} --pasada 1`);
  if (!parsed.data.metodo) throw new WordsTooOldError(scriptId);
  if (parsed.data.palabras.length === 0) throw new Error("No hay palabras para subtitular.");
  if (!(await stat(join(dir, CUT_VIDEO)).then((s) => s.isFile(), () => false))) {
    throw new Error(`No encuentro ${CUT_VIDEO}. Rehaz los cortes: pnpm run edit ${scriptId} --pasada 1`);
  }
  const loaded = await loadEstilo(deps.config.estiloPath);
  const avisos = loaded.origen === "defecto" ? ["No encontré brand/estilo-video.json; usé el estilo por defecto."] : [];
  return { words: parsed.data.palabras, duracionS: parsed.data.duracionS, wordsHash: sha256Hex(bytes), estilo: loaded.estilo, estiloHuella: loaded.huella, avisos, videoBase: basename(await videoBaseDe(dir)), vocabulario: cargarVocabularioProyecto(dir) };
}

function checkPlan(plan: unknown, inp: Inputs): { plan: SubtitlePlan; avisos: string[] } {
  const check = validateSubtitlePlan(plan, inp.words, inp.duracionS, inp.estilo);
  if (!check.ok) throw new InvalidSubtitlePlanError(check.errores);
  return { plan: SubtitlePlanSchema.parse(plan), avisos: check.avisos };
}

interface ChosenPlan {
  plan: SubtitlePlan;
  planText: string;
  regenerated: boolean;
  /** Warnings about the plan itself (durations, font sizes). */
  planAvisos: string[];
  /** Warnings about why the plan was made again. */
  avisos: string[];
  /** The plan file has to be written: it is new, or its fingerprints were brought up to date. */
  write: boolean;
}

/**
 * Which plan to draw: the one the person left on disk (edited by hand, or still current), or a new one.
 * A plan the person edited is always kept; an untouched one is made again only when the style or the cuts changed.
 */
function choosePlan(inp: Inputs, existing: Buffer | null, palabrasHuella: string, stateHash: string | null, pending: boolean): ChosenPlan {
  const fresh = (avisos: string[]): ChosenPlan => {
    const built = buildSubtitlePlan({ words: inp.words, duracionS: inp.duracionS, estilo: inp.estilo, estiloHuella: inp.estiloHuella, palabrasHuella, vocabulario: inp.vocabulario });
    const checked = checkPlan(built.plan, inp);
    return { plan: checked.plan, planText: toJson(checked.plan), regenerated: true, planAvisos: checked.avisos, avisos, write: true };
  };
  if (!existing || pending) return fresh([]);
  const text = existing.toString("utf8");
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new InvalidSubtitlePlanError(["subtitulos.json no es un JSON válido. Revisa que no falte ninguna coma o comilla."]);
  }
  const edited = sha256Hex(existing) !== stateHash;
  const current = SubtitlePlanSchema.safeParse(parsed);
  const stale = current.success && (current.data.estiloHuella !== inp.estiloHuella || current.data.palabrasHuella !== palabrasHuella);
  if (!edited && stale) return fresh(["El estilo o los cortes cambiaron: rehice los subtítulos."]);
  const checked = checkPlan(parsed, inp);
  if (stale) {
    // The person's edited plan is kept, but it is drawn again with the current style and cuts, so its fingerprints say so.
    const plan = { ...checked.plan, estiloHuella: inp.estiloHuella, palabrasHuella };
    return { plan, planText: toJson(plan), regenerated: false, planAvisos: checked.avisos, avisos: ["El estilo o los cortes cambiaron: volví a dibujar tu plan editado con lo nuevo."], write: true };
  }
  return { plan: checked.plan, planText: text, regenerated: false, planAvisos: checked.avisos, avisos: [], write: false };
}

const sharedWords = (plan: SubtitlePlan) => plan.eventos.reduce((n, e) => n + (e.palabras.length > 1 ? e.palabras.length : 0), 0);

export async function runSubtitlePass(
  deps: SubtitlePassDeps,
  input: { scriptId: string; rehacer?: boolean; tramo?: { desdeS: number; hastaS: number } },
): Promise<SubtitlePassResult> {
  const { config, now } = deps;
  const dir = folderOf(config, input.scriptId);
  let state = await readState(dir);
  if (!state || state.pasadas[0]?.estado !== "aprobada") throw new CutsNotApprovedError(input.scriptId);
  // A preview of one span only looks: it works on an approved pass too and never deletes or redoes anything.
  const rehacer = input.rehacer && !input.tramo;
  if (state.pasadas[2]?.estado === "aprobada" && !rehacer && !input.tramo) return { kind: "ya-aprobada", dir };
  if (rehacer) {
    await removeFinalIfOurs(dir, state);
    state = redo(state, 3, now());
    await writeState(dir, state);
    await removeOwnOutputs(dir);
  }

  const inp = await loadInputs(deps, dir, input.scriptId);
  const palabrasHuella = inp.wordsHash;
  const existing = await readOptional(join(dir, PLAN));

  if (input.tramo) {
    const p3 = state.pasadas[2];
    return renderTramo(deps, dir, inp, { existing, palabrasHuella, stateHash: p3?.estado === "pendiente" ? null : (p3?.huellaPlan ?? null), pending: p3?.estado === "pendiente" }, input.tramo);
  }

  // (3) pasada 2 is optional: a style without the cutout skips it here, so the numbers and files stay valid.
  state = skipMatteIfUnused(state, inp.estilo, now());

  // (6) decide which plan to use, without writing anything yet.
  const p3 = state.pasadas[2];
  const chosen = choosePlan(inp, existing, palabrasHuella, p3?.estado === "pendiente" ? null : (p3?.huellaPlan ?? null), p3?.estado === "pendiente");
  const { plan, planText, regenerated, planAvisos } = chosen;
  const avisos = [...inp.avisos, ...chosen.avisos];
  const planHash = sha256Hex(planText);

  // (7) nothing to do when the plan is exactly the one that was already drawn
  if (!regenerated && p3?.estado === "validada" && p3.huellaPlan === planHash) return { kind: "ya-validada", dir };

  const pre = await hyperframesPreflight({ run: deps.run, tool: deps.tool, platform: deps.platform });
  if (!pre.ok) throw new HyperframesNotReadyError(pre.reason);
  const fontFile = await resolveFontFile({ archivo: inp.estilo.subtitulos.tipografia.archivo, roots: config.fontRoots });
  deps.onStart?.();

  await mkdir(dir, { recursive: true });
  if (chosen.write) await writeFile(join(dir, PLAN), planText);
  // From here the outputs get overwritten: the state must stop saying "validada" first.
  state = markGenerated(state, 3, { now: now(), archivos: [PLAN], huellaPlan: planHash, avisos: [] });
  await writeState(dir, state);

  const { html } = renderSubtitulosHtml({ plan, estilo: inp.estilo, videoSrc: `../${inp.videoBase}`, fontFileName: inp.estilo.subtitulos.tipografia.archivo, duracionS: inp.duracionS, words: inp.words });
  const projectDir = join(dir, RENDER_DIR);
  await prepareRenderProject({ dir: projectDir, html, fontSource: fontFile, fontFileName: inp.estilo.subtitulos.tipografia.archivo });
  const tmp = join(dir, VIDEO_TMP);
  try {
    await renderPorTrozos({ run: deps.run, tool: deps.tool, projectDir, output: tmp, fps: inp.estilo.lienzo.fps, duracionS: inp.duracionS, audioDe: join(dir, inp.videoBase), ffmpegBin: config.ffmpegBin });
    await rename(tmp, join(dir, VIDEO));
  } catch (err) {
    await rm(tmp, { force: true });
    throw err;
  }

  const { lienzo } = inp.estilo;
  const toma = state.toma;
  if (Math.abs(toma.ancho * lienzo.alto - toma.alto * lienzo.ancho) > 0.01 * (toma.alto * lienzo.ancho)) {
    avisos.push("La toma no es vertical: la recorté al centro.");
  }
  avisos.push(...planAvisos);
  const archivos = [PLAN, VIDEO, `${RENDER_DIR}/index.html`];
  state = markValidated(state, 3, { now: now(), archivos, huellaPlan: planHash, avisos });
  await writeState(dir, state);
  return {
    kind: "validada",
    dir,
    resumen: {
      palabras: inp.words.length,
      eventos: plan.eventos.length,
      fusionadas: sharedWords(plan),
      omitidas: plan.omitidas.length,
      duracionS: inp.duracionS,
      avisos,
      archivos,
    },
  };
}

/**
 * Preview of one span: renders it from the plan the full render would use (see `choosePlan`: the person's edited plan, or
 * one made on the spot when the style or the cuts changed) and changes no state and no file of the pass.
 */
async function renderTramo(
  deps: SubtitlePassDeps,
  dir: string,
  inp: Inputs,
  which: { existing: Buffer | null; palabrasHuella: string; stateHash: string | null; pending: boolean },
  tramo: { desdeS: number; hastaS: number },
): Promise<SubtitlePassResult> {
  if (tramo.desdeS >= inp.duracionS) throw new Error(`El tramo empieza después del final del video (dura ${inp.duracionS.toFixed(1).replace(".", ",")} s).`);
  const { plan } = choosePlan(inp, which.existing, which.palabrasHuella, which.stateHash, which.pending);
  const pre = await hyperframesPreflight({ run: deps.run, tool: deps.tool, platform: deps.platform });
  if (!pre.ok) throw new HyperframesNotReadyError(pre.reason);
  const archivoTipo = inp.estilo.subtitulos.tipografia.archivo;
  const fontFile = await resolveFontFile({ archivo: archivoTipo, roots: deps.config.fontRoots });
  deps.onStart?.();

  const { html } = renderSubtitulosHtml({ plan, estilo: inp.estilo, videoSrc: `../${inp.videoBase}`, fontFileName: archivoTipo, duracionS: inp.duracionS, words: inp.words });
  const projectDir = join(dir, PREVIEW_DIR);
  await prepareRenderProject({ dir: projectDir, html, fontSource: fontFile, fontFileName: archivoTipo });
  const archivo = join(dir, `tramo-${Math.round(tramo.desdeS)}-${Math.round(tramo.hastaS)}.mp4`);
  try {
    await renderComposition({
      run: deps.run,
      tool: deps.tool,
      projectDir,
      output: archivo,
      fps: inp.estilo.lienzo.fps,
      start: tramo.desdeS,
      end: Math.min(tramo.hastaS, inp.duracionS),
    });
  } catch (err) {
    await rm(archivo, { force: true });
    throw err;
  }
  return { kind: "tramo", dir, archivo };
}

export async function approveSubtitlePass(deps: Pick<SubtitlePassDeps, "config" | "now">, input: { scriptId: string }): Promise<{ estado: EditState; final: string }> {
  const dir = folderOf(deps.config, input.scriptId);
  const state = await readState(dir);
  const notYet = new Error(`Todavía no hay subtítulos para revisar. Corre pnpm run edit ${input.scriptId} primero.`);
  if (!state) throw notYet;
  const estado = state.pasadas[2]?.estado;
  if (estado === "aprobada") throw new Error("Los subtítulos ya estaban aprobados.");
  if (estado !== "validada") throw notYet;
  const planBytes = await readOptional(join(dir, PLAN));
  if (!planBytes) throw notYet;
  // The video on disk was drawn with the style and cuts the plan names: if either changed since, it is out of date.
  const drawnWith = SubtitlePlanSchema.safeParse(parseJsonOrNull(planBytes.toString("utf8")));
  const loaded = await loadEstilo(deps.config.estiloPath);
  const words = await readOptional(join(dir, WORDS));
  if (drawnWith.success && (drawnWith.data.estiloHuella !== loaded.huella || (words && drawnWith.data.palabrasHuella !== sha256Hex(words)))) {
    throw new Error(`El estilo o los cortes cambiaron después de dibujar los subtítulos, así que ese video quedó viejo. Corre pnpm run edit ${input.scriptId} para dibujarlo de nuevo.`);
  }
  const final = join(dir, FINAL_VIDEO_NAME);
  // A FINAL.mp4 this tool did not write may be the person's own video: it is never overwritten behind their back.
  if (existsSync(final) && !wroteFinalVideo(state) && !(await sameFile(final, join(dir, VIDEO)))) {
    throw new Error(`Ya hay un ${FINAL_VIDEO_NAME} en esta carpeta y no lo hizo esta herramienta. Cámbiale el nombre o muévelo, y vuelve a aprobar.`);
  }
  const next = approve(state, 3, { now: deps.now(), huellaPlan: sha256Hex(planBytes), archivos: [...(state.pasadas[2]?.archivos ?? []), FINAL_VIDEO_NAME] });

  const tmp = `${final}.tmp`;
  try {
    await copyFile(join(dir, VIDEO), tmp);
    await rename(tmp, final);
  } catch (err) {
    await rm(tmp, { force: true });
    throw err;
  }
  await writeState(dir, next);
  return { estado: next, final };
}
