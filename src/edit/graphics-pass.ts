import { existsSync } from "node:fs";
import { copyFile, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { z } from "zod";
import { FINAL_VIDEO_NAME } from "../publish/final-video.ts";
import { BudgetExceededError } from "../runner/errors.ts";
import type { Runner } from "../runner/runner.ts";
import type { EditConfig } from "./config.ts";
import {
  appendFallo, appendRonda, canReview, describeCritico, extractFrames, MAX_RONDAS_CRITICO, pickFrameTimes, PREGUNTAS_CRITICO, readRondas, reglasPara, reviewFrames, veredictoDe,
} from "./critic.ts";
import type { Critico } from "./critic.ts";
import { videoBaseDe } from "./apoyo-pass.ts";
import { folderOf } from "./cut-pass.ts";
import { sameFile, settleFinal, sha256File, wroteFinalVideo } from "./final-output.ts";
import { proposeGraphics } from "./graphics-propose.ts";
import type { TramoApoyo } from "./graphics-propose.ts";
import { cargarCierreTexto } from "./piezas/cierre.ts";
import { cargarVocabularioProyecto } from "./vocabulario.ts";
import { aplicarContrasteAFondo, aplicarContrasteASubtitulos, avisoDeMuestreo, muestreoFfmpeg, muestreoVigilado } from "./contraste-fondo.ts";
import type { MuestreoLuma } from "./contraste-fondo.ts";
import { GraphicsPlanSchema, resolvePieces, validateGraphicsPlan } from "./graphics-plan.ts";
import type { GraphicsPlan, PiezaConcreta } from "./graphics-plan.ts";
import type { NotasDePasada } from "./reglas.ts";
import { backupPath } from "./style-import.ts";
import { hyperframesPreflight, renderPorTrozos } from "./hyperframes.ts";
import type { HyperframesTool } from "./hyperframes.ts";
import { renderDetrasHtml, renderGraficosHtml } from "./piezas/graficos.ts";
import { splitByLayer } from "./piezas/registro.ts";
import type { RunProcess } from "./proc.ts";
import { prepareRenderProject } from "./render-project.ts";
import { WordsFileSchema } from "./schemas.ts";
import type { EditState, Word } from "./schemas.ts";
import { approve, markGenerated, markValidated, readState, redo, writeState } from "./state.ts";
import { huellaGraficos, huellaRecorte, loadEstilo, resolveFontFile } from "./style.ts";
import { assertConRecorteFresh, CON_RECORTE, DETRAS_WEBM, renderConRecorte } from "./layer-render.ts";
import { MATE_JSON, MATE_VIDEO } from "./matte-pass.ts";
import { MateFileSchema, type Cabeza } from "./matte.ts";
import type { EstiloVideo } from "./style.ts";
import { HyperframesNotReadyError } from "./subtitle-pass.ts";
import { sha256Hex, SubtitlePlanSchema } from "./subtitle-plan.ts";
import type { SubtitlePlan } from "./subtitle-plan.ts";
import { seg } from "./piezas/util.ts";

export class GraphicsPlanInvalidError extends Error {
  errores: string[];
  constructor(errores: string[]) {
    super(`El plan de gráficos no es válido:\n${errores.map((e) => `- ${e}`).join("\n")}`);
    this.name = "GraphicsPlanInvalidError";
    this.errores = errores;
  }
}

export class GraphicsPlanNotApprovedError extends Error {
  constructor(scriptId: string) {
    super(`Primero aprueba el plan de gráficos: pnpm run edit ${scriptId} --aprobar --gancho N.`);
    this.name = "GraphicsPlanNotApprovedError";
  }
}

export class MatteNotApprovedError extends Error {
  constructor(scriptId: string) {
    super(`Para poner texto detrás de la cabeza primero hay que aprobar el recorte: pnpm run edit ${scriptId} --pasada 2.`);
    this.name = "MatteNotApprovedError";
  }
}

const SIN_RECORTE = "El texto detrás de la cabeza necesita el recorte de la persona, y este video no lo tiene.";

export class SubtitlesNotApprovedError extends Error {
  constructor(scriptId: string) {
    super(`Primero aprueba los subtítulos: pnpm run edit ${scriptId} --aprobar.`);
    this.name = "SubtitlesNotApprovedError";
  }
}

const listaGanchos = (n: number): string => {
  const ks = Array.from({ length: n }, (_, k) => String(k + 1));
  return ks.length <= 1 ? (ks[0] ?? "1") : `${ks.slice(0, -1).join(", ")} o ${ks[ks.length - 1]}`;
};

export class ChooseHookError extends Error {
  opciones: number;
  /** `pedido` set: the person asked for a hook number that does not exist. */
  constructor(opciones: number, pedido?: number) {
    super(pedido !== undefined ? `Ese gancho no existe: hay ${opciones}.` : `Hay ${opciones} ganchos: elige uno con --gancho ${listaGanchos(opciones)}.`);
    this.name = "ChooseHookError";
    this.opciones = opciones;
  }
}

export interface GraphicsPassDeps {
  run: RunProcess;
  config: EditConfig;
  now: () => Date;
  tool: HyperframesTool;
  platform: NodeJS.Platform;
  runner: Pick<Runner, "runJson">;
  /** Called once, only when a render is really about to happen. */
  onStart?: () => void;
  /** The person's notes and kept rules for a planner; the pass knows nothing about the files they come from. */
  notas?: NotasProvider;
  /** Test seam: the planner that asks Claude. Defaults to `proposeGraphics`. */
  proponer?: typeof proposeGraphics;
  /** Test seam: mean luma of the base video behind a block (the contrast guard). Defaults to one ffmpeg frame grab per block. */
  muestrearLuma?: MuestreoLuma;
  /** Fine edits: nobody reviews the frames with a model (and nothing is asked of one). */
  sinCritico?: boolean;
}

/** What a planner (pass 1 or 4) reads as the person's notes. `sinReglas`: only this video's notes, no kept rules. */
export type NotasProvider = (pasada: 1 | 4, opciones?: { sinReglas?: boolean }) => Promise<NotasDePasada | null>;

/** Copies a plan before a forced redo, never over an older copy. Returns the aviso, or null when there was no plan. */
export async function copiarPlanAnterior(path: string, now: Date): Promise<string | null> {
  const previo = await readOptional(path);
  if (!previo) return null;
  const copia = backupPath(path, now);
  await writeFile(copia, previo);
  return `Guardé una copia de tu plan anterior en ${basename(copia)}.`;
}

export interface GraphicsPlanSummary {
  ganchos: { texto: string; inicio: number; fin: number }[];
  cifras: { valor: string; unidad: string; inicio: number; fin: number }[];
  avisos: string[];
  claude: boolean;
  /** Ids of this video's notes that reached a Claude call that answered. */
  notasUsadas: string[];
}

export type GraphicsDoneSummary = GraphicsPlanSummary & {
  duracionS: number;
  ocultas: number;
  critico: { veredicto: "ok" | "corregir" | "sin-revisar"; lineas: string[]; hoja: string | null };
};

export type GraphicsPassResult =
  | { kind: "plan"; dir: string; resumen: GraphicsPlanSummary }
  | { kind: "plan-pendiente"; dir: string; resumen: GraphicsPlanSummary }
  | { kind: "validada"; dir: string; resumen: GraphicsDoneSummary }
  | { kind: "ya-validada"; dir: string }
  | { kind: "ya-aprobada"; dir: string };

export const AprobacionSchema = z.object({
  version: z.literal(1),
  planHuella: z.string(),
  gancho: z.number().int().min(1).nullable(),
  fecha: z.string(),
});
export type Aprobacion = z.infer<typeof AprobacionSchema>;

const PLAN = "plan-graficos.json";
const APROBACION = "aprobacion-graficos.json";
const VIDEO = "graficado.mp4";
const VIDEO_TMP = "graficado.tmp.mp4";
const RENDER_DIR = "render-graficos";
const CRITICO_DIR = "critico";
const RONDAS = "critico-graficos.json";
const SUBS = "subtitulos.json";
const CUT_VIDEO = "cortado.mp4";
const WORDS = "words.json";
const STALE_AVISO = "Los cortes, los subtítulos o el estilo cambiaron: rehice el plan.";
const EDITED_STALE_AVISO = "Los cortes, los subtítulos o el estilo cambiaron: conservé tu plan editado y lo revisé con lo nuevo.";
const SIN_REVISAR_AVISO = "No pude revisar los cuadros con Claude: mira la hoja de cuadros (critico/hoja.jpg) y responde las 6 preguntas tú.";
const LIMITE_AVISO = `Ya revisé este video ${MAX_RONDAS_CRITICO} veces con Claude; mira la hoja tú.`;
const NOTAS_ILEGIBLES_AVISO = "No pude leer tus notas ni tus reglas guardadas; hice el plan sin ellas. Míralas con: pnpm run edit <id> --notas.";
const SIN_NOTAS_AVISO = "Con tus notas el plan no salía válido, así que lo hice sin tus notas. Míralas con --notas.";
const sinReglasAviso = (reglas: string[]) =>
  `No pude cumplir una regla guardada con tu estilo, así que hice el plan sin las reglas guardadas${reglas.length > 0 ? ` (${reglas.map((r) => `«${r}»`).join(", ")})` : ""}. Revisa: pnpm run estilo:reglas.`;
const toJson = (v: unknown) => `${JSON.stringify(v, null, 2)}\n`;

async function readOptional(path: string): Promise<Buffer | null> {
  try {
    return await readFile(path);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw err;
  }
}

async function writeAtomic(path: string, text: string): Promise<void> {
  const tmp = `${path}.tmp`;
  await writeFile(tmp, text);
  await rename(tmp, path);
}

interface MateCtx {
  disponible: boolean;
  cabezas: Cabeza[];
  /** Fingerprint of the approved matte and the cut it was made from; null without one. */
  huella: string | null;
}

/** The approved matte of pass 2, when the style uses it and it still matches `cortado.mp4` and the style. */
async function mateCtx(dir: string, state: EditState, estilo: EstiloVideo): Promise<MateCtx> {
  const off: MateCtx = { disponible: false, cabezas: [], huella: null };
  if (!estilo.recorte.activo || state.pasadas[1]?.estado !== "aprobada") return off;
  const bytes = await readOptional(join(dir, MATE_JSON));
  if (!bytes || !existsSync(join(dir, MATE_VIDEO))) return off;
  const m = MateFileSchema.safeParse(parseJsonOrNull(bytes.toString("utf8")));
  if (!m.success) return off;
  const huellaCortado = await sha256File(join(dir, CUT_VIDEO));
  if (m.data.huellaCortado !== huellaCortado || m.data.huellaRecorte !== huellaRecorte(estilo)) return off;
  return { disponible: true, cabezas: m.data.cabezas, huella: sha256Hex(`${bytes.toString("utf8")}\n${huellaCortado}`) };
}

interface Inputs {
  scriptId: string;
  mate: MateCtx;
  words: Word[];
  duracionS: number;
  subs: SubtitlePlan;
  estilo: EstiloVideo;
  huellas: { palabras: string; subtitulos: string; estilo: string };
  avisos: string[];
  /** File name of the video the passes start from: the one with the support takes once approved, else the cut. */
  videoBase: string;
}

async function loadInputs(config: EditConfig, dir: string, scriptId: string, state: EditState): Promise<Inputs> {
  const bytes = await readOptional(join(dir, WORDS));
  if (!bytes) throw new Error(`No encuentro words.json. Rehaz los cortes: pnpm run edit ${scriptId} --pasada 1`);
  const parsed = WordsFileSchema.safeParse(parseJsonOrNull(bytes.toString("utf8")));
  if (!parsed.success) throw new Error(`words.json está dañado. Rehaz los cortes: pnpm run edit ${scriptId} --pasada 1`);
  if (!existsSync(join(dir, CUT_VIDEO))) throw new Error(`No encuentro ${CUT_VIDEO}. Rehaz los cortes: pnpm run edit ${scriptId} --pasada 1`);
  const subsBytes = await readOptional(join(dir, SUBS));
  const cambiaron = new Error(`Los subtítulos cambiaron después de aprobarlos. Revísalos de nuevo: pnpm run edit ${scriptId} --pasada 3`);
  if (!subsBytes || sha256Hex(subsBytes) !== state.pasadas[2]?.huellaPlan) throw cambiaron;
  const subs = SubtitlePlanSchema.safeParse(parseJsonOrNull(subsBytes.toString("utf8")));
  if (!subs.success) throw cambiaron;
  const loaded = await loadEstilo(config.estiloPath);
  if (subs.data.estiloHuella !== loaded.huella) {
    throw new Error(`El estilo de los subtítulos cambió después de aprobarlos. Rehazlos: pnpm run edit ${scriptId} --pasada 3`);
  }
  const avisos = loaded.origen === "defecto" ? ["No encontré brand/estilo-video.json; usé el estilo por defecto."] : [];
  return {
    scriptId,
    mate: await mateCtx(dir, state, loaded.estilo),
    words: parsed.data.palabras,
    duracionS: parsed.data.duracionS,
    subs: subs.data,
    estilo: loaded.estilo,
    huellas: { palabras: sha256Hex(bytes), subtitulos: sha256Hex(subsBytes), estilo: huellaGraficos(loaded.estilo) },
    avisos,
    videoBase: basename(await videoBaseDe(dir)),
  };
}

function parseJsonOrNull(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** `gancho`: the approved hook option, when the approval is for this very plan (then only its warnings are shown). */
function checkPlan(plan: unknown, inp: Inputs, gancho?: number | null): { plan: GraphicsPlan; avisos: string[] } {
  const r = validateGraphicsPlan(plan, inp.words, inp.duracionS, inp.estilo, { gancho, mate: inp.mate });
  if (!r.ok) {
    // A behind word without an approved matte: say what to do, not only what is wrong.
    if (inp.estilo.recorte.activo && r.errores.includes(SIN_RECORTE)) throw new MatteNotApprovedError(inp.scriptId);
    throw new GraphicsPlanInvalidError(r.errores);
  }
  return { plan: GraphicsPlanSchema.parse(plan), avisos: r.avisos };
}

function parsePlanText(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw new GraphicsPlanInvalidError([`${PLAN} no es un JSON válido. Revisa que no falte ninguna coma o comilla.`]);
  }
}

/** The B-roll spans of the cut (`apoyos.json`), if pass 5's plan exists and reads; a broken file just means no spans. */
async function leerApoyos(dir: string): Promise<TramoApoyo[]> {
  const bytes = await readOptional(join(dir, "apoyos.json"));
  const json = bytes ? parseJsonOrNull(bytes.toString("utf8")) : null;
  if (!Array.isArray(json)) return [];
  return json
    .filter((t): t is { ini: number; fin: number } => typeof t === "object" && t !== null && typeof t.ini === "number" && typeof t.fin === "number" && t.fin > t.ini)
    .map((t) => ({ ini: t.ini, fin: t.fin }));
}

/** The end card text from `brand/` (cierre.json, then the offers); a brand folder that does not read just means no card. */
function leerCierre(): ReturnType<typeof cargarCierreTexto> | null {
  try {
    return cargarCierreTexto(".");
  } catch {
    return null;
  }
}

/** The proper names of the brand's vocabulary; a missing or broken file just means none. */
function leerNombres(dir: string): string[] {
  try {
    return cargarVocabularioProyecto(dir).nombres;
  } catch {
    return [];
  }
}

const isStale = (p: GraphicsPlan, inp: Inputs) =>
  p.palabrasHuella !== inp.huellas.palabras || p.subtitulosHuella !== inp.huellas.subtitulos || p.estiloHuella !== inp.huellas.estilo;

function summary(plan: GraphicsPlan, avisos: string[], claude: boolean, notasUsadas: string[] = []): GraphicsPlanSummary {
  const ganchos: GraphicsPlanSummary["ganchos"] = [];
  const cifras: GraphicsPlanSummary["cifras"] = [];
  for (const p of plan.piezas) {
    if (p.tipo === "gancho-apilado") for (const op of p.opciones) ganchos.push({ texto: op.lineas.map((l) => l.texto).join(" "), inicio: op.inicio, fin: op.fin });
    else if (p.tipo === "cifra-gigante") cifras.push({ valor: p.valor, unidad: p.unidad.texto, inicio: p.inicio, fin: p.fin });
  }
  return { ganchos, cifras, avisos, claude, notasUsadas };
}

const hookCount = (plan: GraphicsPlan): number => {
  const g = plan.piezas.find((p) => p.tipo === "gancho-apilado");
  return g && g.tipo === "gancho-apilado" ? g.opciones.length : 0;
};

const conRecorteHuella = (html: string, mate: MateCtx) => sha256Hex(`${html}\n${mate.huella ?? ""}`);

async function removeOwnOutputs(dir: string): Promise<void> {
  await Promise.all([PLAN, APROBACION, RONDAS, VIDEO, VIDEO_TMP, CON_RECORTE, DETRAS_WEBM, "con-recorte.json"].map((f) => rm(join(dir, f), { force: true })));
  await Promise.all([RENDER_DIR, CRITICO_DIR, "render-detras"].map((d) => rm(join(dir, d), { recursive: true, force: true })));
}

export async function readAprobacion(dir: string): Promise<Aprobacion | null> {
  const bytes = await readOptional(join(dir, APROBACION));
  if (!bytes) return null;
  const parsed = AprobacionSchema.safeParse(parseJsonOrNull(bytes.toString("utf8")));
  return parsed.success ? parsed.data : null;
}

export async function runGraphicsPass(deps: GraphicsPassDeps, input: { scriptId: string; rehacer?: boolean }): Promise<GraphicsPassResult> {
  const { config, now } = deps;
  const dir = folderOf(config, input.scriptId);
  let state = await readState(dir);
  if (!state || state.pasadas[2]?.estado !== "aprobada") throw new SubtitlesNotApprovedError(input.scriptId);
  if (state.pasadas[3]?.estado === "aprobada" && !input.rehacer) return { kind: "ya-aprobada", dir };
  let respaldo: string | null = null;
  if (input.rehacer) {
    // Once a pass validated, a hand edit cannot be told apart from the tool's own plan: a forced redo always keeps a copy.
    respaldo = await copiarPlanAnterior(join(dir, PLAN), now());
    // FINAL.mp4 goes back to the highest pass still approved (pass 3's video), never left stale nor missing.
    const after = redo(state, 4, now());
    await settleFinal(dir, state, after);
    state = after;
    await writeState(dir, state);
    await removeOwnOutputs(dir);
  }

  const inp = await loadInputs(config, dir, input.scriptId, state);
  const p4 = state.pasadas[3];
  const pending = !p4 || p4.estado === "pendiente";
  const existing = await readOptional(join(dir, PLAN));

  // (3) which plan: a new one from Claude, the one on disk, or the one on disk with fresh fingerprints.
  let plan: GraphicsPlan;
  let planText: string;
  let avisos = [...(respaldo ? [respaldo] : []), ...inp.avisos];
  let claude: boolean;
  let nuevo = false;
  let notasUsadas: string[] = [];
  const proponer = deps.proponer ?? proposeGraphics;
  const leerNotas = async (opciones: { sinReglas?: boolean } | undefined, avisosNotas: string[]): Promise<NotasDePasada | null> => {
    if (!deps.notas) return null;
    try {
      return await deps.notas(4, opciones);
    } catch {
      avisosNotas.push(NOTAS_ILEGIBLES_AVISO);
      return null;
    }
  };
  const propose = async (extra: string[]) => {
    // Kept rules never block a pass: an invalid plan is tried again without the rules, then without any notes.
    const avisosNotas: string[] = [];
    let notas = await leerNotas(undefined, avisosNotas);
    let conReglas = notas !== null && notas.reglas > 0;
    const apoyos = await leerApoyos(dir);
    const cierre = leerCierre();
    for (;;) {
      const r = await proponer({
        runner: deps.runner,
        words: inp.words,
        duracionS: inp.duracionS,
        estilo: inp.estilo,
        huellas: { palabras: inp.huellas.palabras, subtitulos: inp.huellas.subtitulos },
        ...(notas ? { notas: notas.texto } : {}),
        ...(apoyos.length > 0 ? { apoyos } : {}),
        ...(cierre ? { cierre } : {}),
        nombres: leerNombres(dir),
        // Claude may only propose a behind word when the style uses it and the matte is approved.
        ...(inp.estilo.recorte.activo && inp.mate.disponible ? { detras: { mate: { disponible: true, cabezas: inp.mate.cabezas } } } : {}),
      });
      // The contrast guard: a block over a bright picture is drawn white with a stronger shadow.
      const vigilado = muestreoVigilado(deps.muestrearLuma ?? muestreoFfmpeg({ run: deps.run, ffmpegBin: deps.config.ffmpegBin, video: join(dir, inp.videoBase) }));
      const muestrear = vigilado.muestrear;
      const guardado = await aplicarContrasteAFondo({ plan: r.plan, estilo: inp.estilo, muestrear });
      r.plan = guardado.plan;
      // The same check for the small captions: the ones over a bright shot get a stronger shadow.
      const subsFuertes = await aplicarContrasteASubtitulos({ eventos: inp.subs.eventos, estilo: inp.estilo, muestrear });
      if (subsFuertes.ids.length > 0) r.plan = { ...r.plan, subtitulosFuertes: subsFuertes.ids };
      const avisoMuestreo = avisoDeMuestreo(vigilado.estado());
      r.avisos = [...r.avisos, ...guardado.avisos, ...(avisoMuestreo ? [avisoMuestreo] : [])];
      let checked: { plan: GraphicsPlan; avisos: string[] };
      try {
        checked = checkPlan(r.plan, inp);
      } catch (err) {
        if (!(err instanceof GraphicsPlanInvalidError) || notas === null) throw err;
        if (conReglas) {
          avisosNotas.push(sinReglasAviso(notas.reglasTextos));
          notas = await leerNotas({ sinReglas: true }, avisosNotas);
          conReglas = false;
        } else {
          avisosNotas.push(SIN_NOTAS_AVISO);
          notas = null;
        }
        continue;
      }
      notasUsadas = r.claude && notas ? notas.notaIds : [];
      return { plan: checked.plan, text: toJson(checked.plan), avisos: [...extra, ...avisosNotas, ...r.avisos, ...checked.avisos], claude: r.claude };
    }
  };
  if (!existing || pending) {
    const r = await propose([]);
    ({ plan, text: planText, claude } = r);
    avisos.push(...r.avisos);
    nuevo = true;
  } else {
    const text = existing.toString("utf8");
    const parsed = parsePlanText(text);
    const edited = sha256Hex(existing) !== p4.huellaPlan;
    const current = GraphicsPlanSchema.safeParse(parsed);
    const stale = current.success && isStale(current.data, inp);
    if (!edited && stale) {
      const r = await propose([STALE_AVISO]);
      ({ plan, text: planText, claude } = r);
      avisos.push(...r.avisos);
      nuevo = true;
    } else if (stale) {
      const refreshed = { ...(parsed as object), palabrasHuella: inp.huellas.palabras, subtitulosHuella: inp.huellas.subtitulos, estiloHuella: inp.huellas.estilo };
      const checked = checkPlan(refreshed, inp);
      plan = checked.plan;
      planText = toJson(checked.plan);
      avisos.push(EDITED_STALE_AVISO, ...checked.avisos);
      claude = hookCount(plan) > 0;
      nuevo = true;
    } else {
      const aprob = await readAprobacion(dir);
      const elegido = aprob && aprob.planHuella === sha256Hex(existing) ? aprob.gancho : undefined;
      const checked = checkPlan(parsed, inp, elegido);
      plan = checked.plan;
      planText = text;
      avisos.push(...checked.avisos);
      claude = hookCount(plan) > 0;
    }
  }
  const planHash = sha256Hex(planText);

  // (4) the person has to approve this exact plan before anything is drawn.
  const aprobacion = await readAprobacion(dir);
  const approved = aprobacion !== null && aprobacion.planHuella === planHash;
  if (nuevo || !approved) {
    if (nuevo) await writeFile(join(dir, PLAN), planText);
    if (nuevo || p4?.estado !== "generada" || p4.huellaPlan !== planHash) {
      state = markGenerated(state, 4, { now: now(), archivos: [PLAN], huellaPlan: planHash, avisos });
      await writeState(dir, state);
    }
    return { kind: nuevo ? "plan" : "plan-pendiente", dir, resumen: summary(plan, avisos, claude, notasUsadas) };
  }
  if (p4?.estado === "validada" && p4.huellaPlan === planHash) return { kind: "ya-validada", dir };

  // (5) draw it.
  const concretas = resolvePieces(plan, { gancho: aprobacion.gancho }, inp.estilo);
  const hayDetras = splitByLayer(concretas.map((c) => c.pieza)).detras.length > 0;
  if (hayDetras && !inp.mate.disponible) throw new MatteNotApprovedError(input.scriptId);
  const pre = await hyperframesPreflight({ run: deps.run, tool: deps.tool, platform: deps.platform });
  if (!pre.ok) throw new HyperframesNotReadyError(pre.reason);
  const subFont = inp.estilo.subtitulos.tipografia.archivo;
  const videoSrc = hayDetras ? `../${CON_RECORTE}` : `../${inp.videoBase}`;
  const apoyosZoom = inp.estilo.graficos.zoomSuave ? await leerApoyos(dir) : [];
  const built = renderGraficosHtml({ plan: inp.subs, estilo: inp.estilo, concretas, acento: plan.acento, videoSrc, duracionS: inp.duracionS, words: inp.words, apoyos: apoyosZoom, subtitulosFuertes: plan.subtitulosFuertes });
  const detrasBuilt = hayDetras ? renderDetrasHtml({ piezas: concretas, estilo: inp.estilo, duracionS: inp.duracionS, words: inp.words }) : null;
  const fontSource = await resolveFontFile({ archivo: subFont, roots: config.fontRoots });
  const extraFonts: { source: string; fileName: string }[] = [];
  for (const f of built.fuentes) {
    if (f.archivo === subFont || extraFonts.some((x) => x.fileName === f.archivo)) continue;
    extraFonts.push({ source: await resolveFontFile({ archivo: f.archivo, roots: config.fontRoots }), fileName: f.archivo });
  }
  deps.onStart?.();

  // From here the outputs get overwritten: the state must stop saying "validada" first.
  state = markGenerated(state, 4, { now: now(), archivos: [PLAN], huellaPlan: planHash, avisos: [] });
  await writeState(dir, state);
  // Stages A and B: the behind word, then the person in front of it, into the base of this composition.
  if (detrasBuilt) {
    await renderConRecorte(
      { run: deps.run, tool: deps.tool, ffmpegBin: config.ffmpegBin, fontRoots: config.fontRoots },
      { dir, html: detrasBuilt.html, fuentes: detrasBuilt.fuentes, duracionS: inp.duracionS, fps: inp.estilo.lienzo.fps, ancho: inp.estilo.lienzo.ancho, alto: inp.estilo.lienzo.alto, huella: conRecorteHuella(detrasBuilt.html, inp.mate) },
    );
  }
  const projectDir = join(dir, RENDER_DIR);
  await prepareRenderProject({ dir: projectDir, html: built.html, fontSource, fontFileName: subFont, extraFonts });
  const tmp = join(dir, VIDEO_TMP);
  try {
    await renderPorTrozos({ run: deps.run, tool: deps.tool, projectDir, output: tmp, fps: inp.estilo.lienzo.fps, duracionS: inp.duracionS, audioDe: join(dir, inp.videoBase), ffmpegBin: config.ffmpegBin });
    await rename(tmp, join(dir, VIDEO));
  } catch (err) {
    await rm(tmp, { force: true });
    throw err;
  }

  // (6) the critic: it only reports, and nothing it does can stop the pass.
  const critico: CriticOutcome = deps.sinCritico
    ? { veredicto: "sin-revisar", lineas: [], hoja: null, avisos: [], resultado: null, tiempos: [] }
    : await runCritic(deps, dir, { concretas, inp, plan, planHash });
  const bloqueos = critico.resultado ? describeCritico(soloBloqueos(critico.resultado), critico.tiempos).map((l) => `Revisar: ${l}`) : [];
  avisos = [...bloqueos, ...avisos, ...critico.avisos];

  // (7) validated.
  const archivos = [PLAN, VIDEO, `${RENDER_DIR}/index.html`, ...(critico.hoja ? [`${CRITICO_DIR}/hoja.jpg`] : [])];
  state = markValidated(state, 4, { now: now(), archivos, huellaPlan: planHash, avisos });
  await writeState(dir, state);
  return {
    kind: "validada",
    dir,
    resumen: {
      ...summary(plan, avisos, claude),
      duracionS: inp.duracionS,
      ocultas: built.ocultas.length,
      critico: { veredicto: critico.veredicto, lineas: critico.lineas, hoja: critico.hoja },
    },
  };
}

const soloBloqueos = (c: Critico): Critico => ({
  cuadros: c.cuadros.map((q) => ({ ...q, problemas: q.problemas.filter((p) => p.gravedad === "bloquea") })),
  sugerencias: [],
});

function resumenPlan(concretas: PiezaConcreta[]): string {
  const partes = concretas.map((c) => {
    const p = c.pieza;
    if (p.tipo === "gancho-apilado") {
      const op = p.opciones[c.opcion];
      return `gancho de ${op?.lineas.length ?? 0} palabras «${op?.lineas.map((l) => l.texto).join(" ") ?? ""}» ${seg(c.ventana.inicio)}–${seg(c.ventana.fin)} s`;
    }
    if (p.tipo === "palabra-detras") return `palabra detrás de la cabeza «${p.texto}» ${seg(p.inicio)}–${seg(p.fin)} s`;
    if (p.tipo === "palabras-clave") return `palabra clave «${p.lineas.map((l) => l.texto).join(" ")}» ${seg(p.inicio)}–${seg(p.fin)} s`;
    if (p.tipo === "cierre") return `cierre «${p.lineas.map((l) => l.texto).join(" ")}» ${seg(p.inicio)}–${seg(p.fin)} s`;
    return `cifra ${p.valor} ${p.unidad.texto} ${seg(p.inicio)}–${seg(p.fin)} s`;
  });
  return partes.length > 0 ? partes.join("; ") : "ningún gráfico (solo subtítulos)";
}

interface CriticOutcome {
  veredicto: "ok" | "corregir" | "sin-revisar";
  lineas: string[];
  hoja: string | null;
  avisos: string[];
  resultado: Critico | null;
  tiempos: number[];
}


async function runCritic(
  deps: GraphicsPassDeps,
  dir: string,
  a: { concretas: PiezaConcreta[]; inp: Inputs; plan: GraphicsPlan; planHash: string },
): Promise<CriticOutcome> {
  const { entrada } = a.inp.estilo.graficos;
  const tiempos = pickFrameTimes(a.concretas, a.inp.duracionS, undefined, { words: a.inp.words, popS: entrada.popS, adelantoS: entrada.adelantoS });
  const detras = a.concretas.some((c) => c.pieza.capa === "detras");
  const preguntas = reglasPara(detras).map((r) => PREGUNTAS_CRITICO[r]);
  const sinRevisar = (hoja: string | null, aviso: string): CriticOutcome => ({ veredicto: "sin-revisar", lineas: preguntas, hoja, avisos: [aviso], resultado: null, tiempos });
  const rondas = readRondas(dir);
  let frames: Awaited<ReturnType<typeof extractFrames>>;
  try {
    frames = await extractFrames({ run: deps.run, ffmpegBin: deps.config.ffmpegBin, video: join(dir, VIDEO), outDir: join(dir, CRITICO_DIR), tiempos });
  } catch {
    return sinRevisar(null, SIN_REVISAR_AVISO);
  }
  if (!canReview(rondas)) return sinRevisar(frames.hoja, LIMITE_AVISO);
  let outcome: CriticOutcome;
  let falla: string | null = null;
  try {
    const cuadros = await Promise.all(frames.cuadros.map(async (c) => ({ n: c.n, t: c.t, jpg: await readFile(c.archivo) })));
    const resultado = await reviewFrames({ runner: deps.runner, cuadros, resumenPlan: resumenPlan(a.concretas), planHuella: a.planHash, ...(detras ? { detras } : {}) });
    outcome = { veredicto: veredictoDe(resultado), lineas: describeCritico(resultado, tiempos), hoja: frames.hoja, avisos: [], resultado, tiempos };
  } catch (err) {
    // Any failure, the daily budget included: the person still gets the sheet and the questions.
    outcome = sinRevisar(frames.hoja, SIN_REVISAR_AVISO);
    falla = err instanceof Error ? err.message.slice(0, 300) : String(err).slice(0, 300);
  }
  try {
    // Only a review Claude completed uses up a round; a failure is kept apart and blocks nothing.
    const fecha = deps.now().toISOString();
    if (falla !== null || !outcome.resultado) await appendFallo(dir, { fecha, planHuella: a.planHash, motivo: falla ?? "sin resultado" });
    else await appendRonda(dir, { fecha, planHuella: a.planHash, veredicto: outcome.veredicto, cuadros: outcome.resultado.cuadros, sugerencias: outcome.resultado.sugerencias });
  } catch {
    // the rounds file is bookkeeping: never fatal
  }
  return outcome;
}

export async function approveGraphicsPlan(deps: Pick<GraphicsPassDeps, "config" | "now">, input: { scriptId: string; gancho?: number; /** Graphics already approved: take the approval back to choose another hook of the same plan (the passes after it start over). */ reabrir?: boolean }): Promise<{ gancho: number | null }> {
  const dir = folderOf(deps.config, input.scriptId);
  let state = await readState(dir);
  const notYet = new Error(`Todavía no hay plan de gráficos. Corre pnpm run edit ${input.scriptId} primero.`);
  if (!state) throw notYet;
  if (state.pasadas[2]?.estado !== "aprobada") throw new SubtitlesNotApprovedError(input.scriptId);
  const p4 = state.pasadas[3];
  if (p4?.estado === "aprobada" && !input.reabrir) throw new Error("Los gráficos ya estaban aprobados.");
  if (p4?.estado !== "generada" && p4?.estado !== "validada" && p4?.estado !== "aprobada") throw notYet;
  const bytes = await readOptional(join(dir, PLAN));
  if (!bytes) throw notYet;
  const inp = await loadInputs(deps.config, dir, input.scriptId, state);
  const { plan } = checkPlan(parsePlanText(bytes.toString("utf8")), inp);

  const n = hookCount(plan);
  let gancho: number | null;
  if (n === 0) gancho = null;
  else if (input.gancho === undefined) {
    if (n > 1) throw new ChooseHookError(n);
    gancho = 1;
  } else {
    if (!Number.isInteger(input.gancho) || input.gancho < 1 || input.gancho > n) throw new ChooseHookError(n, input.gancho);
    gancho = input.gancho;
  }

  const planHuella = sha256Hex(bytes);
  const previa = await readAprobacion(dir);
  const aprobacion: Aprobacion = { version: 1, planHuella, gancho, fecha: deps.now().toISOString() };
  await writeAtomic(join(dir, APROBACION), toJson(aprobacion));
  // A video drawn with another hook (or another plan) is out of date now.
  if (p4.estado === "aprobada" || (p4.estado === "validada" && (previa?.gancho !== gancho || previa?.planHuella !== planHuella))) {
    state = markGenerated(state, 4, { now: deps.now(), archivos: [PLAN], huellaPlan: p4.huellaPlan, avisos: [] });
    await writeState(dir, state);
  }
  return { gancho };
}

/**
 * `--gancho N` once there is a plan (drawn or not): approves option N of that same plan, hand edits included, and draws
 * it again. Claude is not asked for a new plan.
 */
export async function changeHook(deps: GraphicsPassDeps, input: { scriptId: string; gancho: number; reabrir?: boolean }): Promise<GraphicsPassResult> {
  await approveGraphicsPlan(deps, input);
  return runGraphicsPass(deps, { scriptId: input.scriptId });
}

export async function approveGraphicsPass(deps: Pick<GraphicsPassDeps, "config" | "now">, input: { scriptId: string }): Promise<{ estado: EditState; final: string }> {
  const dir = folderOf(deps.config, input.scriptId);
  const state = await readState(dir);
  const notYet = new Error(`Todavía no hay gráficos para revisar. Corre pnpm run edit ${input.scriptId} primero.`);
  if (!state) throw notYet;
  const p4 = state.pasadas[3];
  if (p4?.estado === "aprobada") throw new Error("Los gráficos ya estaban aprobados.");
  if (p4?.estado !== "validada") throw notYet;
  const bytes = await readOptional(join(dir, PLAN));
  if (!bytes) throw notYet;
  const planHuella = sha256Hex(bytes);
  const aprobacion = await readAprobacion(dir);
  if (planHuella !== p4.huellaPlan || aprobacion?.planHuella !== planHuella) {
    throw new Error(`El plan cambió después de validarlo. Corre pnpm run edit ${input.scriptId} para revisarlo de nuevo.`);
  }
  const plan = GraphicsPlanSchema.safeParse(parseJsonOrNull(bytes.toString("utf8")));
  const viejo = new Error(
    `Los cortes, los subtítulos o el estilo cambiaron después de dibujar los gráficos, así que ese video quedó viejo. Corre pnpm run edit ${input.scriptId} para dibujarlo de nuevo.`,
  );
  if (!plan.success) throw viejo;
  const wordsBytes = await readOptional(join(dir, WORDS));
  const subs = await readOptional(join(dir, SUBS));
  const loaded = await loadEstilo(deps.config.estiloPath);
  if (!wordsBytes || !subs || plan.data.palabrasHuella !== sha256Hex(wordsBytes) || plan.data.subtitulosHuella !== sha256Hex(subs) || plan.data.estiloHuella !== huellaGraficos(loaded.estilo)) {
    throw viejo;
  }
  // A behind word was drawn over the matte: that matte and that join must still be the current ones.
  if (plan.data.piezas.some((p) => p.capa === "detras")) {
    const words = WordsFileSchema.safeParse(parseJsonOrNull(wordsBytes.toString("utf8")));
    const mate = await mateCtx(dir, state, loaded.estilo);
    if (!words.success || !mate.disponible) throw viejo;
    const concretas = resolvePieces(plan.data, { gancho: aprobacion?.gancho ?? null }, loaded.estilo);
    const detrasHtml = renderDetrasHtml({ piezas: concretas, estilo: loaded.estilo, duracionS: words.data.duracionS, words: words.data.palabras }).html;
    try {
      await assertConRecorteFresh(dir, conRecorteHuella(detrasHtml, mate));
    } catch {
      throw viejo;
    }
  }
  const video = join(dir, VIDEO);
  if (!existsSync(video)) throw notYet;
  const final = join(dir, FINAL_VIDEO_NAME);
  // A FINAL.mp4 this tool did not write may be the person's own video: it is never overwritten behind their back.
  if (existsSync(final) && !wroteFinalVideo(state) && !(await sameFile(final, video))) {
    throw new Error(`Ya hay un ${FINAL_VIDEO_NAME} en esta carpeta y no lo hizo esta herramienta. Cámbiale el nombre o muévelo, y vuelve a aprobar.`);
  }
  const next = approve(state, 4, { now: deps.now(), huellaPlan: planHuella, archivos: [...p4.archivos, FINAL_VIDEO_NAME] });
  await mkdir(dir, { recursive: true });
  const tmp = `${final}.tmp`;
  try {
    await copyFile(video, tmp);
    await rename(tmp, final);
  } catch (err) {
    await rm(tmp, { force: true });
    throw err;
  }
  await writeState(dir, next);
  return { estado: next, final };
}
