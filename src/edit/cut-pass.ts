import { createHash, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { copyFile, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { SAFE_SCRIPT_ID } from "../publish/final-video.ts";
import { BudgetExceededError, InvalidOutputError } from "../runner/errors.ts";
import type { Runner } from "../runner/runner.ts";
import { clasificarTomas } from "./apoyo-plan.ts";
import { TIPOS_TOMAS_JSON, escribirTiposTomas } from "./apoyo-pass.ts";
import { analyzeAudio, encodeWav16, parseWav16 } from "./audio.ts";
import type { EditConfig } from "./config.ts";
import { buildCutPlan, normalizeRemovals, proposeCuts, validateCutPlan } from "./cut-plan.ts";
import { removeFinalIfOurs } from "./final-output.ts";
import { ENTRADAS_CORTE_JSON, cambiosDeEntradas, entradasDeCorte, enumerar, escribirEntradasDeCorte, leerEntradasDeCorte } from "./huella-entradas.ts";
import type { EntradasDeCorte } from "./huella-entradas.ts";
import { renderCut } from "./cut-render.ts";
import { ENSAMBLE_MP4, TOMAS_JSON, VOZ_WAV, ensamblar } from "./ensamble.ts";
import type { LienzoUnion } from "./ensamble.ts";
import { computeJoinRemovals, computeKeepSegments, computeRemovals, ajustarPalabrasAVacios, removalsForGaps, tramosDeVacios } from "./cuts.ts";
import type { Interval } from "./interval.ts";
import { mergeIntervals, overlapS, totalS } from "./interval.ts";
import { detectPauses } from "./pauses.ts";
import { computeSilencios, cortarVoz, protegerSilencios, silenciarVoz, vaciosDeVoz } from "./silencios.ts";
import { SAMPLE_RATE, toPcm16 } from "./sound-dsp.ts";
import { probeTake } from "./probe.ts";
import type { RunProcess } from "./proc.ts";
import type { RunTranscriber } from "./run-transcriber.ts";
import { buildTramos, remapWords, restoreWords, verifyWords } from "./remap.ts";
import { CutPlanSchema, WordsFileSchema } from "./schemas.ts";
import type { EditState, Removal, Word } from "./schemas.ts";
import { refineWordTimes } from "./word-times.ts";
import { nivelesDePalabras, vozDeFondo } from "./voz-fondo.ts";
import type { NotasDePasada } from "./reglas.ts";
import { backupPath } from "./style-import.ts";
import { resolveCamaraDeLado, resolveTomasTipos } from "./take.ts";
import { approve, markGenerated, markValidated, newState, readState, redo, writeState } from "./state.ts";

export class NoSpeechError extends Error {
  constructor(variasTomas = false) {
    super(
      variasTomas
        ? "No escuché a nadie hablando en ninguna de las tomas. Para editar necesito al menos una toma donde hables a la cámara. Si ya la subiste y sí se oye, márcala como «Hablando» en el paso de las tomas."
        : "No escuché a nadie hablando en este video. Revisa que tenga voz y vuelve a intentar.",
    );
    this.name = "NoSpeechError";
  }
}

export class InvalidPlanError extends Error {
  errores: string[];
  constructor(errores: string[]) {
    super(`El plan de cortes no es válido:\n${errores.map((e) => `- ${e}`).join("\n")}`);
    this.name = "InvalidPlanError";
    this.errores = errores;
  }
}

export class VacioEnVozError extends Error {
  constructor(vacios: { inicio: number; fin: number }[], palabra?: string) {
    const coma = (n: number) => n.toFixed(1).replace(".", ",");
    const primero = vacios[0]!;
    super(
      `Después de cortar queda un tramo sin voz de ${coma(primero.fin - primero.inicio)} s en el segundo ${coma(primero.inicio)} del video` +
        `${vacios.length > 1 ? ` (y ${vacios.length - 1} más)` : ""}; el máximo es 0,45 s. ` +
        (palabra
          ? `La palabra «${palabra}» ocupa ese tramo y se queda en el video, así que no la puedo cortar. Revisa si Whisper la estiró de más y corrige su inicio o su fin en words.original.json, o agrega ese tramo como pausa en plan-cortes.json y vuelve a correr la pasada.`
          : "Seguramente ahí hay ruido o habla muy baja entre dos frases. Agrega ese tramo como pausa en plan-cortes.json y vuelve a correr la pasada."),
    );
    this.name = "VacioEnVozError";
  }
}

export class VozFaltanteError extends Error {
  constructor() {
    super("Falta voz.wav, el audio limpio de esta toma. Para rehacerlo corre: pnpm run edit <id> --pasada 1");
    this.name = "VozFaltanteError";
  }
}

export class TakeChangedError extends Error {
  constructor(scriptId: string, current: string, wanted: string) {
    super(
      `Los cortes de este guion se hicieron con otra toma (${current}), no con ${wanted}. ` +
        `Para empezar de nuevo con la toma nueva, corre: pnpm run edit ${scriptId} --toma ${wanted} --pasada 1`,
    );
    this.name = "TakeChangedError";
  }
}

export class UnsafeScriptIdError extends Error {
  constructor(id: string) {
    super(`El id de guion «${id}» no es válido. Usa solo letras, números, punto, guion y guion bajo.`);
    this.name = "UnsafeScriptIdError";
  }
}

export interface CutPassDeps {
  run: RunProcess;
  transcriber: RunTranscriber;
  runner: Pick<Runner, "runJson">;
  config: EditConfig;
  now: () => Date;
  /** Called once, only when there is real work to do (not when the cuts are already done or approved). */
  onStart?: () => void;
  /** The person's notes and kept rules for the cuts planner (same shape as the graphics pass's `NotasProvider`). */
  notas?: (pasada: 1 | 4, opciones?: { sinReglas?: boolean }) => Promise<NotasDePasada | null>;
  /** The canvas of the style: the joined takes are brought to this size and frame rate (turned upright if filmed sideways). */
  lienzo?: LienzoUnion;
  /**
   * Seconds added at the end of the cut video for the brand's closing card (`colaDeCierreS`): the last frame holds and the
   * voice is silent. 0 or nothing: the video ends on the last word, as always.
   */
  colaCierreS?: number;
}

export interface CutSummary {
  palabras: number;
  pausasQuitadas: number;
  palabrasQuitadas: number;
  duracionOriginalS: number;
  duracionFinalS: number;
  avisos: string[];
  /** Relative to the script folder. */
  archivos: string[];
  /** Ids of this video's notes that reached a Claude call whose answer was used. */
  notasUsadas: string[];
}

export type CutPassResult =
  | { kind: "validada"; dir: string; resumen: CutSummary }
  | { kind: "ya-validada"; dir: string }
  | { kind: "ya-aprobada"; dir: string };

const WORDS_ORIGINAL = "words.original.json";
const PLAN = "plan-cortes.json";
const CUT_VIDEO = "cortado.mp4";
const WORDS_CUT = "words.json";
const CUT_VIDEO_TMP = "cortado.tmp.mp4";
const WORDS_CUT_TMP = "words.json.tmp";
/** The cut voice (PCM mono 48 kHz, silences applied) on the same timeline as `cortado.mp4`. Later passes read this, not the MP4's audio. */
export const VOZ_CORTADA_WAV = "voz-cortada.wav";
const VOZ_CORTADA_TMP = "voz-cortada.tmp.wav";
/** What the support-takes pass wrote (spelled out here: `apoyo-pass.ts` imports this file). Redoing the cuts invalidates all of it. */
const APOYO_FILES = ["apoyo-estado.json", "apoyos.json", "apoyo.mp4"];
const OWN_FILES = [WORDS_ORIGINAL, PLAN, ENTRADAS_CORTE_JSON, CUT_VIDEO, WORDS_CUT, VOZ_CORTADA_WAV];
/**
 * The last rung of the cut plan, when nothing else comes out valid: only the silences and the background speech; and if
 * even that leaves no words, only the silences (`sinFondo`). Pure: Claude is not asked again.
 */
export function planDeRespaldo(a: { toma: { archivo: string; duracionS: number }; pausas: Parameters<typeof buildCutPlan>[0]["pausas"]; fondo: Removal[]; words: Word[] }): {
  plan: ReturnType<typeof buildCutPlan>;
  check: ReturnType<typeof validateCutPlan>;
  sinFondo: boolean;
} {
  const con = buildCutPlan({ toma: a.toma, pausas: a.pausas, quitar: normalizeRemovals([...a.fondo], a.words.length).quitar });
  const checkCon = validateCutPlan(con, a.words, a.toma.duracionS);
  if (checkCon.ok || a.fondo.length === 0) return { plan: con, check: checkCon, sinFondo: false };
  const sin = buildCutPlan({ toma: a.toma, pausas: a.pausas, quitar: [] });
  const checkSin = validateCutPlan(sin, a.words, a.toma.duracionS);
  return checkSin.ok ? { plan: sin, check: checkSin, sinFondo: true } : { plan: con, check: checkCon, sinFondo: false };
}

const REMOVE_ALL_AVISO = "Claude proponía quitar todo lo que dijiste; lo ignoré y solo quité silencios. Puedes editar plan-cortes.json.";
const FALLBACK_AVISO = "No pude revisar tomas repetidas con Claude; solo quité silencios.";
/** Warnings that are recomputed every time the plan is applied (so they are not carried over from the state). */
const DERIVED_AVISO = /^(Se quita más del 40 %|El video final pasa de 90 s|Conservé la palabra|Quité \d+ tramos? sin voz)/;
const MAX_RESTORES = 3;
const MAX_VACIOS = 3;
const NOTAS_ILEGIBLES_AVISO = "No pude leer tus notas ni tus reglas guardadas; hice los cortes sin ellas.";
const SIN_NOTAS_AVISO = "Con tus notas los cortes no salían válidos, así que los hice sin tus notas. Míralas con --notas.";
const sinReglasAviso = (reglas: string[]) =>
  `No pude cumplir una regla guardada en los cortes, así que los hice sin las reglas guardadas${reglas.length > 0 ? ` (${reglas.map((r) => `«${r}»`).join(", ")})` : ""}. Revisa: pnpm run estilo:reglas.`;

export function folderOf(config: EditConfig, scriptId: string): string {
  if (!SAFE_SCRIPT_ID.test(scriptId) || scriptId === "." || scriptId === "..") throw new UnsafeScriptIdError(scriptId);
  return join(config.outRoot, scriptId);
}

const sha256 = (data: string | Buffer) => createHash("sha256").update(data).digest("hex");
const toJson = (v: unknown) => `${JSON.stringify(v, null, 2)}\n`;

/** Runs `fn` with a temporary WAV path in the tmp folder and always removes the file afterwards. */
async function withTempWav<T>(config: EditConfig, fn: (wav: string) => Promise<T>): Promise<T> {
  await mkdir(config.tmpDir, { recursive: true });
  const wav = join(config.tmpDir, `edit-${randomUUID()}.wav`);
  try {
    return await fn(wav);
  } finally {
    await rm(wav, { force: true });
  }
}

/** `tomas.json` (what `ensamblar` wrote), or null when there is none. */
async function leerTomas(dir: string): Promise<{ archivo: string; ini: number; fin: number; nivelDb?: number | null }[] | null> {
  try {
    return JSON.parse(await readFile(join(dir, TOMAS_JSON), "utf8")) as { archivo: string; ini: number; fin: number; nivelDb?: number | null }[];
  } catch {
    return null;
  }
}

/** The takes the joined video was made from (`tomas.json`), or null when there is none. */
async function tomasEnsambladas(dir: string): Promise<string[] | null> {
  // `tomas.json` only lists the talking takes; `tipos-tomas.json` lists every take the person gave.
  try {
    const todas = JSON.parse(await readFile(join(dir, TIPOS_TOMAS_JSON), "utf8")) as { archivo: string }[];
    return todas.map((t) => resolve(t.archivo));
  } catch {
    return (await leerTomas(dir))?.map((t) => resolve(t.archivo)) ?? null;
  }
}

/** The clean voice `ensamblar` wrote (`voz.wav`, mono 48 kHz) as floats. */
async function leerVoz(dir: string): Promise<Float32Array> {
  let buf: Buffer;
  try {
    buf = await readFile(join(dir, VOZ_WAV));
  } catch {
    throw new VozFaltanteError();
  }
  const { sampleRate, samples } = parseWav16(buf);
  if (sampleRate !== SAMPLE_RATE) throw new VozFaltanteError();
  return Float32Array.from(samples, (v) => v / 32768);
}

/** The inputs of the cut plan as they are now (see `huella-entradas.ts`). */
function entradasDe(deps: Pick<CutPassDeps, "config" | "lienzo" | "colaCierreS">, dir: string, scriptId: string, tomas: readonly string[]): Promise<EntradasDeCorte> {
  return entradasDeCorte({ dir, scriptId, outRoot: deps.config.outRoot, tomas, idioma: deps.config.language, modelo: basename(deps.config.modelPath), lienzo: deps.lienzo, colaCierreS: deps.colaCierreS });
}

/**
 * What changed since the cut plan of this project was made (in plain words), or nothing: no plan yet, a plan from before
 * fingerprints existed, or the same inputs. The command line asks this before resuming a later pass.
 */
export async function cambiosDesdeLosCortes(deps: Pick<CutPassDeps, "config" | "lienzo" | "colaCierreS">, input: { scriptId: string; tomas: readonly string[] }): Promise<string[]> {
  const dir = folderOf(deps.config, input.scriptId);
  const state = await readState(dir).catch(() => null);
  const estado = state?.pasadas[0]?.estado;
  if (!estado || estado === "pendiente") return [];
  return cambiosDeEntradas(await leerEntradasDeCorte(dir), await entradasDe(deps, dir, input.scriptId, input.tomas));
}

export async function runCutPass(
  deps: CutPassDeps,
  input: { scriptId: string; tomaPath: string; /** Several takes: they are joined first and the cuts are made on the joined video. */ tomasPaths?: string[]; rehacer?: boolean },
): Promise<CutPassResult> {
  const dir = folderOf(deps.config, input.scriptId);
  let state = await readState(dir);
  const varias = input.tomasPaths !== undefined && input.tomasPaths.length > 1 ? input.tomasPaths : null;
  const entradas = await entradasDe(deps, dir, input.scriptId, input.tomasPaths !== undefined && input.tomasPaths.length > 0 ? input.tomasPaths : [input.tomaPath]);
  // With several takes the pass works on the joined video, which lives in the script's folder.
  if (varias) input = { ...input, tomaPath: join(dir, ENSAMBLE_MP4) };

  const prevEstado = state?.pasadas[0]?.estado;
  if (state && !input.rehacer && prevEstado && prevEstado !== "pendiente" && resolve(state.toma.archivo) !== resolve(input.tomaPath)) {
    throw new TakeChangedError(input.scriptId, state.toma.archivo, input.tomaPath);
  }
  if (varias && state && !input.rehacer && prevEstado && prevEstado !== "pendiente") {
    const hechas = await tomasEnsambladas(dir);
    if (hechas && hechas.join("|") !== varias.map((t) => resolve(t)).join("|")) {
      throw new TakeChangedError(input.scriptId, hechas.join(" + "), varias.join(" + "));
    }
  }
  // The plan on disk was made with other inputs (the person marked a take as «Casa», added a name, turned a take…): it is
  // stale, and so is everything made from it. Resuming would repeat the same result (or the same error), so the cuts start over.
  let avisoCambio: string | null = null;
  if (state && !input.rehacer && prevEstado && prevEstado !== "pendiente") {
    const cambios = cambiosDeEntradas(await leerEntradasDeCorte(dir), entradas);
    if (cambios.length > 0) {
      avisoCambio = `Desde que armé los cortes cambió ${enumerar(cambios)}: los hice de nuevo desde el principio.`;
      input = { ...input, rehacer: true };
    }
  }
  if (state?.pasadas[0]?.estado === "aprobada" && !input.rehacer) return { kind: "ya-aprobada", dir };
  let respaldo: string | null = null;
  if (input.rehacer) {
    // Once the pass validated a hand edit cannot be detected, so a forced redo always keeps a dated copy of the plan.
    const planPath = join(dir, PLAN);
    if (existsSync(planPath)) {
      const copia = backupPath(planPath, deps.now());
      await copyFile(planPath, copia);
      respaldo = `Guardé una copia de tu plan anterior en ${basename(copia)}.`;
    }
    if (state) {
      await removeFinalIfOurs(dir, state);
      state = redo(state, 1, deps.now());
      await writeState(dir, state);
    }
    await Promise.all([...OWN_FILES, ENSAMBLE_MP4, VOZ_WAV, TOMAS_JSON, TIPOS_TOMAS_JSON, ...APOYO_FILES].map((f) => rm(join(dir, f), { force: true })));
  }

  let notasUsadas: string[] = [];
  if (!state || state.pasadas[0]?.estado === "pendiente") {
    deps.onStart?.();
    ({ state, notasUsadas } = await generate(deps, dir, state, input, [respaldo, avisoCambio].filter((x): x is string => x !== null), varias, entradas));
  } else if (state.pasadas[0]?.estado === "validada") {
    const current = sha256(await readFile(join(dir, PLAN)));
    if (current === state.pasadas[0].huellaPlan) return { kind: "ya-validada", dir };
    deps.onStart?.();
  } else deps.onStart?.();
  return apply(deps, dir, state, notasUsadas);
}

async function generate(
  deps: CutPassDeps,
  dir: string,
  previous: EditState | null,
  input: { scriptId: string; tomaPath: string },
  avisosPrevios: string[],
  varias: string[] | null,
  entradas: EntradasDeCorte,
): Promise<{ state: EditState; notasUsadas: string[] }> {
  const { config, now } = deps;
  const avisosEnsamble: string[] = [];
  const transcribirAudio = (archivo: string, durationS: number) =>
    withTempWav(config, async (wav) => {
      const audio = await analyzeAudio({ run: deps.run, ffmpegBin: config.ffmpegBin, input: archivo, wav, durationS });
      const times = await refineWordTimes(
        { transcriber: deps.transcriber, language: config.language, tmpDir: config.tmpDir, dtwPreset: config.dtwPreset, modelFile: basename(config.modelPath) },
        { samples: audio.samples, sampleRate: audio.sampleRate, energy: audio.energy, durationS },
      );
      return { energy: audio.energy, silences: audio.silences, timed: times };
    });
  const lienzo = deps.lienzo ? { lienzo: deps.lienzo } : {};
  const lado = await resolveCamaraDeLado({ scriptId: input.scriptId, outRoot: config.outRoot });
  const ensamble = { run: deps.run, ffmpegBin: config.ffmpegBin, ffprobeBin: config.ffprobeBin, dir, tmpDir: config.tmpDir, lado, ...lienzo };
  // Telling the talking takes from the support ones needs only the voice: decode and transcribe the audio of every
  // take (cheap), and join the VIDEO only once, for the talking ones, at the canvas size.
  if (varias) {
    const previa = await ensamblar({ ...ensamble, tomas: varias, soloAudio: true });
    const { timed: tPrevia } = await transcribirAudio(join(dir, VOZ_WAV), previa.duracionS);
    const juntas = (await leerTomas(dir)) ?? [];
    const palabrasToma = tPrevia.palabras.map((w, i) => ({ i, texto: w.texto, inicio: w.inicio, fin: w.fin }));
    const tipos = clasificarTomas({ tomas: juntas, palabras: palabrasToma, forzar: await resolveTomasTipos({ scriptId: input.scriptId, outRoot: config.outRoot }) });
    await escribirTiposTomas(dir, tipos);
    const hablando = tipos.filter((t) => t.tipo === "hablando").map((t) => t.archivo);
    if (hablando.length === 0) throw new NoSpeechError(true);
    if (hablando.length < tipos.length) {
      const apoyo = tipos.filter((t) => t.tipo === "apoyo").map((t) => `«${basename(t.archivo)}»`);
      avisosEnsamble.push(`Usé como tomas de apoyo (sin voz en el video) ${apoyo.join(", ")}.`);
    }
    // The editor never guesses in silence: a take it is not sure about is named, with what it did with it.
    for (const t of tipos.filter((x) => x.dudosa)) {
      avisosEnsamble.push(`Revisa «${basename(t.archivo)}»: la usé como ${t.tipo === "hablando" ? "«Hablando»" : "«Casa»"}, pero no estoy seguro. ${t.motivo ?? ""} Si no es así, márcala en el paso de las tomas.`.replace(/\s+/g, " "));
    }
    const ens = await ensamblar({ ...ensamble, tomas: hablando });
    avisosEnsamble.push(...ens.avisos);
  }
  let info = await probeTake({ run: deps.run, ffprobeBin: config.ffprobeBin, path: input.tomaPath });
  let state!: EditState;
  const guardarToma = async () => {
    const toma = { archivo: input.tomaPath, duracionS: info.duracionS, ancho: info.ancho, alto: info.alto, tieneAudio: info.tieneAudio, fps: info.fps };
    state = previous ? { ...previous, toma } : newState({ scriptId: input.scriptId, toma, now: now() });
    await mkdir(dir, { recursive: true });
    await writeState(dir, state);
  };
  await guardarToma();
  if (!info.tieneAudio) throw new NoSpeechError();

  const transcribir = () => transcribirAudio(input.tomaPath, info.duracionS);
  const { energy, silences, timed } = await transcribir();
  if (timed.palabras.length === 0) throw new NoSpeechError();


  let prev = 0;
  const words: Word[] = [];
  const sinDuracion: string[] = [];
  for (const w of timed.palabras) {
    const inicio = Math.min(info.duracionS, Math.max(prev, w.inicio, 0));
    prev = inicio;
    const fin = Math.min(info.duracionS, Math.max(w.fin, inicio));
    // A word that ends up with no length (e.g. Whisper put it past the end of the video) cannot be heard or restored.
    if (fin <= inicio) sinDuracion.push(`«${w.texto}»`);
    else words.push({ i: words.length, texto: w.texto, inicio, fin });
  }
  if (words.length === 0) throw new NoSpeechError();
  if (!varias) {
    // One take also goes through the join: it is what writes the clean voice (voz.wav) and tomas.json. The cut still reads the take itself.
    const ens = await ensamblar({ run: deps.run, ffmpegBin: config.ffmpegBin, ffprobeBin: config.ffprobeBin, tomas: [input.tomaPath], dir, tmpDir: config.tmpDir });
    avisosEnsamble.push(...ens.avisos);
  }
  const original = WordsFileSchema.parse({ version: 1, linea: "original", duracionS: info.duracionS, idioma: config.language, metodo: timed.metodo, palabras: words });
  await writeFile(join(dir, WORDS_ORIGINAL), toJson(original));

  const pausas = detectPauses({ silences, energy, words, durationS: info.duracionS });
  const avisos = [...avisosPrevios, ...avisosEnsamble, ...info.avisos, ...timed.avisos];
  if (sinDuracion.length > 0) avisos.push(`Descarté ${sinDuracion.length === 1 ? "una palabra" : `${sinDuracion.length} palabras`} sin duración que Whisper puso fuera del video: ${sinDuracion.join(", ")}.`);
  const leerNotas = async (opciones?: { sinReglas?: boolean }): Promise<NotasDePasada | null> => {
    try {
      return (await deps.notas?.(1, opciones)) ?? null;
    } catch {
      avisos.push(NOTAS_ILEGIBLES_AVISO);
      return null;
    }
  };
  // Speech far below the main voice of its take (a countdown behind the camera, a chat in the back) is not the presenter's:
  // it goes out of the plan whatever Claude answers, so it never becomes voice or captions.
  const fondo = vozDeFondo({ palabras: words, nivelesDb: nivelesDePalabras(await leerVoz(dir), SAMPLE_RATE, words), tomas: (await leerTomas(dir)) ?? [] });
  const planToma = { archivo: input.tomaPath, duracionS: info.duracionS };
  // Kept rules never block a pass: an impossible plan is tried again without the rules, then without any notes, then
  // only the silences are cut (the same ladder as the graphics pass).
  let notas = await leerNotas();
  let conReglas = notas !== null && notas.reglas > 0;
  let notasUsadas: string[] = [];
  let plan: ReturnType<typeof buildCutPlan>;
  let check: ReturnType<typeof validateCutPlan>;
  let sinFondo = false;
  for (;;) {
    let quitar: Awaited<ReturnType<typeof proposeCuts>> = [];
    let claude = true;
    try {
      quitar = await proposeCuts({ runner: deps.runner, words, pausas, notas: notas?.texto, fondo });
    } catch (err) {
      if (err instanceof BudgetExceededError || !(err instanceof InvalidOutputError)) throw err;
      avisos.push(FALLBACK_AVISO);
      claude = false;
    }
    const normalized = normalizeRemovals([...fondo, ...quitar], words.length);
    plan = buildCutPlan({ toma: planToma, pausas, quitar: normalized.quitar });
    check = validateCutPlan(plan, words, info.duracionS);
    if (check.ok) {
      avisos.push(...normalized.avisos);
      notasUsadas = claude && notas ? notas.notaIds : [];
      break;
    }
    // Whatever Claude proposed cannot be applied (e.g. it removes every word): ask again with less. When Claude proposed
    // nothing there is nothing to ask again for (the plan is only the silences and the background speech): straight to the last rung.
    if (quitar.length > 0 && notas !== null && conReglas) {
      avisos.push(sinReglasAviso(notas.reglasTextos));
      notas = await leerNotas({ sinReglas: true });
      conReglas = false;
      continue;
    }
    if (quitar.length > 0 && notas !== null) {
      avisos.push(SIN_NOTAS_AVISO);
      notas = null;
      continue;
    }
    avisos.push(...normalized.avisos);
    if (quitar.length > 0) avisos.push(REMOVE_ALL_AVISO);
    ({ plan, check, sinFondo } = planDeRespaldo({ toma: planToma, pausas, fondo, words }));
    break;
  }
  if (fondo.length > 0) {
    const frases = fondo.map((q) => `«${words.filter((w) => w.i >= q.desde && w.i <= q.hasta).map((w) => w.texto).join(" ")}»`);
    avisos.push(
      sinFondo
        ? `Hay ${fondo.length === 1 ? "una frase que se oye" : `${fondo.length} frases que se oyen`} mucho más bajo que tu voz (${frases.join(", ")}), pero no las quité: sin ellas el video quedaba sin palabras. Revisa el video.`
        : `Quité ${fondo.length === 1 ? "una frase que se oye" : `${fondo.length} frases que se oyen`} mucho más bajo que tu voz (alguien hablando de fondo o detrás de la cámara): ${frases.join(", ")}.`,
    );
  }
  if (!check.ok) throw new InvalidPlanError(check.errores);

  const text = toJson(plan);
  await writeFile(join(dir, PLAN), text);
  // Next to the plan, what it was made from: a later run with other inputs knows this plan no longer holds.
  await escribirEntradasDeCorte(dir, entradas);
  state = markGenerated(state, 1, { now: now(), archivos: [WORDS_ORIGINAL, PLAN], huellaPlan: sha256(text), avisos });
  await writeState(dir, state);
  return { state, notasUsadas };
}

/** The first word that stays and lies inside a stretch of the cut voice (cut time), found through the kept segments. */
function palabraQueBloquea(vacio: Interval, keep: Interval[], words: Word[], removedIdx: ReadonlySet<number>): string | undefined {
  let off = 0;
  for (const seg of keep) {
    const largo = seg.fin - seg.inicio;
    const ini = Math.max(vacio.inicio, off);
    const fin = Math.min(vacio.fin, off + largo);
    if (fin > ini) {
      const pieza = { inicio: seg.inicio + (ini - off), fin: seg.inicio + (fin - off) };
      const w = words.find((x) => !removedIdx.has(x.i) && overlapS(pieza, x) > 0);
      if (w) return w.texto;
    }
    off += largo;
  }
  return undefined;
}

async function apply(deps: CutPassDeps, dir: string, state: EditState, notasUsadas: string[] = []): Promise<CutPassResult> {
  const { config, now } = deps;
  const durationS = state.toma.duracionS;

  const planBytes = await readFile(join(dir, PLAN));
  let planJson: unknown;
  try {
    planJson = JSON.parse(planBytes.toString("utf8"));
  } catch {
    throw new InvalidPlanError(["plan-cortes.json no es un JSON válido. Revisa que no falte ninguna coma o comilla."]);
  }
  const wordsFile = WordsFileSchema.safeParse(JSON.parse(await readFile(join(dir, WORDS_ORIGINAL), "utf8")));
  if (!wordsFile.success) throw new Error("words.original.json está dañado. Corre pnpm run edit con --pasada 1 para rehacer la pasada.");
  const palabrasLeidas = wordsFile.data.palabras;

  const check = validateCutPlan(planJson, palabrasLeidas, durationS);
  if (!check.ok) throw new InvalidPlanError(check.errores);
  const plan = CutPlanSchema.parse(planJson);

  const voz = await leerVoz(dir);
  const tomas = await leerTomas(dir);
  const { energy } = await withTempWav(config, (wav) =>
    analyzeAudio({ run: deps.run, ffmpegBin: config.ffmpegBin, input: state.toma.archivo, wav, durationS }),
  );

  let words = palabrasLeidas;

  const removedIdx = new Set<number>();
  for (const q of plan.quitar) for (let i = q.desde; i <= q.hasta; i++) removedIdx.add(i);

  const avisos = [...(state.pasadas[0]?.avisos ?? []).filter((a) => !DERIVED_AVISO.test(a)), ...check.avisos];
  const uniones = tomas && tomas.length > 1 ? computeJoinRemovals(tomas, words) : [];
  let removals: Interval[] = computeRemovals({ plan, words, energy, durationS, uniones });
  let keep = computeKeepSegments(durationS, removals, undefined, state.toma.fps);
  let mapped = remapWords(words, buildTramos(keep), undefined, removedIdx);
  let verification = verifyWords(words, removedIdx, mapped.perdidas);
  for (let attempt = 0; !verification.ok && attempt < MAX_RESTORES; attempt++) {
    removals = restoreWords(removals, words, verification.faltantes);
    for (const i of verification.faltantes) avisos.push(`Conservé la palabra «${words[i]?.texto ?? i}» porque el corte la dejaba partida.`);
    keep = computeKeepSegments(durationS, removals, undefined, state.toma.fps);
    mapped = remapWords(words, buildTramos(keep), undefined, removedIdx);
    verification = verifyWords(words, removedIdx, mapped.perdidas);
  }
  if (!verification.ok) throw new Error(verification.mensaje);

  // From here on the outputs get overwritten: the state must stop saying "validada" first, so a crash can
  // never leave an approvable state pointing at a truncated video.
  await writeState(dir, markGenerated(state, 1, { now: now(), archivos: [WORDS_ORIGINAL, PLAN], huellaPlan: sha256(planBytes), avisos }));

  // The gaps between words become digital silence; if even so a stretch without voice stays too long the pass stops here,
  // before any output is overwritten (the state already says "generada").
  const cortarLaVoz = (k: Interval[]) => cortarVoz(silenciarVoz(voz, [...computeSilencios({ words, removedIdx, keep: k }), ...protegerSilencios(plan.silencios, words, removedIdx)]), k);
  let vozCortada = cortarLaVoz(keep);
  let vacios = vaciosDeVoz(vozCortada);
  // A stretch without voice that nobody marked as a pause is removed too (up to MAX_VACIOS rounds, each one may uncover another).
  let tramosQuitados = 0;
  const quitarVacios = () => {
    for (let ronda = 0; vacios.length > 0 && ronda < MAX_VACIOS; ronda++) {
      const extra = removalsForGaps({ vacios, keep, words, removedIdx, energy });
      if (extra.length === 0) break;
      const sigRemovals = mergeIntervals([...removals, ...extra]);
      const sigKeep = computeKeepSegments(durationS, sigRemovals, undefined, state.toma.fps);
      const sigMapped = remapWords(words, buildTramos(sigKeep), undefined, removedIdx);
      // Words are checked as they were read, not as shortened: a cut that eats the real voice of a word must not pass because the word was made smaller.
      if (!verifyWords(palabrasLeidas, removedIdx, remapWords(palabrasLeidas, buildTramos(sigKeep), undefined, removedIdx).perdidas).ok) break;
      removals = sigRemovals;
      keep = sigKeep;
      mapped = sigMapped;
      tramosQuitados += extra.length;
      vozCortada = cortarLaVoz(keep);
      vacios = vaciosDeVoz(vozCortada);
    }
  };
  quitarVacios();
  // What is left is silence under a word Whisper stretched over it: the word is shortened to where the voice is and the silence goes too.
  if (vacios.length > 0) {
    const ajustadas = ajustarPalabrasAVacios(words, removedIdx, tramosDeVacios(vacios, keep), { energy });
    if (ajustadas.some((w, k) => w !== words[k])) {
      words = ajustadas;
      for (const q of vacios) avisos.push(`Acorté una palabra que se estiraba sobre un silencio (cerca del segundo ${q.inicio.toFixed(1).replace(".", ",")} del video).`);
      mapped = remapWords(words, buildTramos(keep), undefined, removedIdx);
      quitarVacios();
    }
  }
  if (vacios.length > 0) throw new VacioEnVozError(vacios, palabraQueBloquea(vacios[0]!, keep, words, removedIdx));
  if (tramosQuitados > 0) avisos.push(`Quité ${tramosQuitados} ${tramosQuitados === 1 ? "tramo" : "tramos"} sin voz que no estaban marcados como pausa, para que no quede aire muerto.`);

  // The closing card's tail: the voice gets that much digital silence and the picture holds its last frame, so the video,
  // the voice and `duracionS` stay the same length for every later pass.
  const colaS = deps.colaCierreS !== undefined && deps.colaCierreS > 0 ? deps.colaCierreS : 0;
  if (colaS > 0) {
    const conCola = new Float32Array(vozCortada.length + Math.round(colaS * SAMPLE_RATE));
    conCola.set(vozCortada);
    vozCortada = conCola;
  }
  const finalS = totalS(keep) + colaS;
  const cut = WordsFileSchema.parse({ version: 1, linea: "cortado", duracionS: finalS, idioma: wordsFile.data.idioma, metodo: wordsFile.data.metodo, ...(colaS > 0 ? { colaCierreS: colaS } : {}), palabras: mapped.palabras });
  const tmpVideo = join(dir, CUT_VIDEO_TMP);
  const tmpVoz = join(dir, VOZ_CORTADA_TMP);
  try {
    await writeFile(tmpVoz, encodeWav16(toPcm16(vozCortada), SAMPLE_RATE));
    await renderCut({ run: deps.run, ffmpegBin: config.ffmpegBin, input: state.toma.archivo, output: tmpVideo, keep, fps: state.toma.fps ?? null, audio: tmpVoz, ...(colaS > 0 ? { colaS } : {}) });
    await writeFile(join(dir, WORDS_CUT_TMP), toJson(cut));
    await rename(tmpVideo, join(dir, CUT_VIDEO));
    await rename(tmpVoz, join(dir, VOZ_CORTADA_WAV));
    await rename(join(dir, WORDS_CUT_TMP), join(dir, WORDS_CUT));
  } catch (err) {
    await Promise.all([rm(tmpVideo, { force: true }), rm(tmpVoz, { force: true }), rm(join(dir, WORDS_CUT_TMP), { force: true })]);
    throw err;
  }

  const archivos = [WORDS_ORIGINAL, PLAN, CUT_VIDEO, WORDS_CUT, VOZ_CORTADA_WAV];
  const next = markValidated(state, 1, { now: now(), archivos, avisos, huellaPlan: sha256(planBytes) });
  await writeState(dir, next);
  return {
    kind: "validada",
    dir,
    resumen: {
      palabras: words.length,
      pausasQuitadas: plan.pausas.length,
      palabrasQuitadas: removedIdx.size,
      duracionOriginalS: durationS,
      duracionFinalS: finalS,
      avisos,
      archivos,
      notasUsadas,
    },
  };
}

export async function approveCutPass(deps: Pick<CutPassDeps, "config" | "now">, input: { scriptId: string }): Promise<EditState> {
  const dir = folderOf(deps.config, input.scriptId);
  const state = await readState(dir);
  if (!state) throw new Error("Todavía no hay cortes para este guion. Corre pnpm run edit <id> primero.");
  let huella: string;
  try {
    huella = sha256(await readFile(join(dir, PLAN)));
  } catch {
    throw new Error("Todavía no hay cortes para este guion. Corre pnpm run edit <id> primero.");
  }
  const next = approve(state, 1, { now: deps.now(), huellaPlan: huella });
  await writeState(dir, next);
  return next;
}
