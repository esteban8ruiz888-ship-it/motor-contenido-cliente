/**
 * Pass 5, «sonido»: code (no model) places our own effects on the cuts, the hook's exit and the figures, adds a music
 * bed under the voice and masters the result to the style's loudness. The person listens to `sonorizado.mp4` and
 * approves it; the approval writes `FINAL.mp4`. The plan (`plan-sonido.json`) can be edited by hand like the others.
 */
import { aplicarSonidoAlEstilo, entradaDeSonido, leerSonidoDelProyecto, type SonidoProyecto } from "./sonido-proyecto.ts";
import { existsSync } from "node:fs";
import { copyFile, mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { FINAL_VIDEO_NAME } from "../publish/final-video.ts";
import { z } from "zod";
import { fronteras, planearSegmentos } from "./apoyo-render.ts";
import { ArnesFalloError, correrArnes } from "./audio-arnes.ts";
import type { ArnesResultado } from "./audio-arnes.ts";
import type { EditConfig } from "./config.ts";
import { VOZ_CORTADA_WAV, folderOf } from "./cut-pass.ts";
import { sameFile, settleFinal, wroteFinalVideo } from "./final-output.ts";
import { AprobacionSchema, readAprobacion } from "./graphics-pass.ts";
import { GraphicsPlanSchema, resolvePieces } from "./graphics-plan.ts";
import type { RunProcess } from "./proc.ts";
import { WordsFileSchema } from "./schemas.ts";
import type { EditState, Word } from "./schemas.ts";
import { planSoundEvents, SoundPlanSchema, validateSoundPlan } from "./sound-events.ts";
import type { EventoTipo, SoundPlan } from "./sound-events.ts";
import { MedicionSchema, MusicReadError, VozCortadaFaltaError, renderSound } from "./sound-render.ts";
import type { Medicion, MusicSource } from "./sound-render.ts";
import { eventosDeTransicion } from "./transiciones.ts";
import { approve, markGenerated, markValidated, readState, redo, writeState } from "./state.ts";
import { huellaGraficos, huellaSonido, loadEstilo } from "./style.ts";
import type { EstiloVideo } from "./style.ts";
import { sha256Hex } from "./subtitle-plan.ts";

export class GraphicsNotApprovedError extends Error {
  constructor(scriptId: string) {
    super(`Primero aprueba los gráficos: pnpm run edit ${scriptId} --aprobar.`);
    this.name = "GraphicsNotApprovedError";
  }
}

export class SoundPlanInvalidError extends Error {
  errores: string[];
  constructor(errores: string[]) {
    super(`El plan de sonido no es válido:\n${errores.map((e) => `- ${e}`).join("\n")}`);
    this.name = "SoundPlanInvalidError";
    this.errores = errores;
  }
}

export class MasterNotMetError extends Error {
  constructor(scriptId: string, motivos: string[]) {
    super(`El sonido no cumple lo que pide el máster (${motivos.join(" ")}). Rehazlo con pnpm run edit ${scriptId} --pasada 5.`);
    this.name = "MasterNotMetError";
  }
}

export class SoundInputsChangedError extends Error {
  constructor(scriptId: string, message?: string) {
    super(message ?? `Los cortes, los gráficos o el estilo cambiaron después de sonorizar: corre pnpm run edit ${scriptId} para hacerlo de nuevo.`);
    this.name = "SoundInputsChangedError";
  }
}

export interface SoundPassDeps {
  run: RunProcess;
  config: EditConfig;
  now: () => Date;
  /** Called once, only when a render is really about to happen. */
  onStart?: () => void;
  /** The audio harness; tests pass a stub. Defaults to the real one. */
  arnes?: (a: Parameters<typeof correrArnes>[0]) => Promise<ArnesResultado>;
}

export interface SoundPassInput {
  scriptId: string;
  rehacer?: boolean;
  musica?: string;
  sinMusica?: boolean;
}

export interface SoundSummary {
  eventos: { t: number; tipo: EventoTipo }[];
  musica: SoundPlan["musica"];
  vozLufs: number;
  final: { i: number; tp: number; lra: number };
  cumple: boolean;
  motivos: string[];
  avisos: string[];
  /** What the master asked for (from the style). */
  master?: { lufs: number; picoMaxDb: number };
}

export type SoundPassResult =
  | { kind: "validada"; dir: string; resumen: SoundSummary }
  | { kind: "ya-validada"; dir: string }
  | { kind: "ya-aprobada"; dir: string };

const PLAN = "plan-sonido.json";
const PLAN_ANTERIOR = "plan-sonido.anterior.json";
const VIDEO = "sonorizado.mp4";
const VIDEO_TMP = "sonorizado.tmp.mp4";
const MEDICION = "medicion-sonido.json";
const EVENTOS_PCM = "eventos.json";
const RENDER_DIR = "render-sonido";
const INPUT_VIDEO = "graficado.mp4";
const WORDS = "words.json";
const APOYOS_JSON = "apoyos.json";
const PLAN_GRAFICOS = "plan-graficos.json";
const STALE_AVISO = "Los cortes, los gráficos, el estilo o la música cambiaron: rehice el plan de sonido.";
const EDITED_STALE_AVISO = "Los cortes, los gráficos, el estilo o la música cambiaron: conservé tu plan de sonido editado y lo revisé con lo nuevo.";
const AUDIO_EXT = [".mp3", ".wav", ".m4a", ".aac", ".flac", ".ogg"];
/** `--musica estilo` forgets an earlier `--musica`/`--sin-musica` and goes back to what the style says. */
export const MUSICA_DEL_ESTILO = "estilo";
const toJson = (v: unknown) => `${JSON.stringify(v, null, 2)}\n`;

/** Which music this run uses. Pure. */
export function chooseMusic(a: {
  modo: "auto" | "sintetizada" | "ninguna";
  musicaArg?: string;
  sinMusica: boolean;
  archivosCarpeta: string[] | null;
}): { fuente: "propia" | "sintetizada" | "ninguna"; archivo: string | null } {
  if (a.sinMusica || a.modo === "ninguna") return { fuente: "ninguna", archivo: null };
  if (a.musicaArg !== undefined) return { fuente: "propia", archivo: a.musicaArg };
  if (a.modo === "sintetizada" || a.archivosCarpeta === null) return { fuente: "sintetizada", archivo: null };
  const audio = a.archivosCarpeta
    .filter((f) => AUDIO_EXT.some((e) => f.toLowerCase().endsWith(e)))
    .sort((x, y) => x.toLowerCase().localeCompare(y.toLowerCase()));
  return audio[0] !== undefined ? { fuente: "propia", archivo: audio[0] } : { fuente: "sintetizada", archivo: null };
}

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

function parseJsonOrNull(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

async function listFolder(path: string): Promise<string[] | null> {
  try {
    return await readdir(path);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === "ENOENT" || code === "ENOTDIR") return null;
    throw err;
  }
}

async function musicSha(archivo: string): Promise<string> {
  const bytes = await readOptional(archivo).catch(() => null);
  if (!bytes) throw new MusicReadError(archivo);
  return sha256Hex(bytes);
}

interface Inputs {
  words: Word[];
  duracionS: number;
  /** Seconds of closing card at the end (silence on purpose). */
  colaCierreS: number;
  estilo: EstiloVideo;
  gancho: number | null;
  planGraficos: ReturnType<typeof GraphicsPlanSchema.parse>;
  huellas: { palabras: string; graficos: string; apoyos: string | null };
  /** Whoosh at each picture change onto a support take (empty without `apoyos.json`). */
  transiciones: { id: string; t: number }[];
  avisos: string[];
}

/** The places the picture changes onto a support take, from `apoyos.json`: the same frames the support video was cut at. */
function transicionesDe(bytes: Buffer | null, estilo: EstiloVideo, duracionS: number): { id: string; t: number }[] {
  if (!bytes) return [];
  const apoyos = z.array(z.object({ ini: z.number().min(0), fin: z.number().min(0), archivo: z.string(), desde: z.number().min(0) })).safeParse(parseJsonOrNull(bytes.toString("utf8")));
  if (!apoyos.success) return [];
  const fps = estilo.lienzo.fps;
  const tipo = estilo.transiciones.tipo;
  const segs = planearSegmentos({ apoyos: apoyos.data, duracionS, fps, transicion: tipo });
  return eventosDeTransicion(fronteras(segs), segs, fps, tipo).map((e) => ({ id: e.id, t: e.t }));
}

async function loadInputs(config: EditConfig, dir: string, scriptId: string, state: EditState): Promise<Inputs> {
  const bytes = await readOptional(join(dir, WORDS));
  if (!bytes) throw new Error(`No encuentro words.json. Rehaz los cortes: pnpm run edit ${scriptId} --pasada 1`);
  const words = WordsFileSchema.safeParse(parseJsonOrNull(bytes.toString("utf8")));
  if (!words.success || words.data.linea !== "cortado") throw new Error(`words.json está dañado. Rehaz los cortes: pnpm run edit ${scriptId} --pasada 1`);
  const graficosCambiaron = new SoundInputsChangedError(scriptId, `Los gráficos cambiaron después de aprobarlos. Revísalos de nuevo: pnpm run edit ${scriptId} --pasada 4`);
  const planBytes = await readOptional(join(dir, PLAN_GRAFICOS));
  const huella4 = state.pasadas[3]?.huellaPlan;
  if (!planBytes || !huella4 || sha256Hex(planBytes) !== huella4) throw graficosCambiaron;
  const plan = GraphicsPlanSchema.safeParse(parseJsonOrNull(planBytes.toString("utf8")));
  if (!plan.success) throw graficosCambiaron;
  const aprob = await readAprobacion(dir);
  if (!aprob || !AprobacionSchema.safeParse(aprob).success || aprob.planHuella !== huella4) throw graficosCambiaron;
  if (!existsSync(join(dir, VOZ_CORTADA_WAV))) throw new VozCortadaFaltaError(`: pnpm run edit ${scriptId} --pasada 1`);
  if (!existsSync(join(dir, INPUT_VIDEO))) throw new Error(`No encuentro ${INPUT_VIDEO}. Rehaz los gráficos: pnpm run edit ${scriptId} --pasada 4`);
  const loaded = await loadEstilo(config.estiloPath);
  // The sound this video's owner chose (manifest.json → sonido): how loud the music is, effects on or off. Approving reads it the same way.
  const sonidoElegido = await leerSonidoDelProyecto(dir);
  if (sonidoElegido !== null) loaded.estilo = aplicarSonidoAlEstilo(loaded.estilo, sonidoElegido);
  const apoyosBytes = await readOptional(join(dir, APOYOS_JSON));
  const avisos = loaded.origen === "defecto" ? ["No encontré brand/estilo-video.json; usé el estilo por defecto."] : [];
  return {
    words: words.data.palabras,
    duracionS: words.data.duracionS,
    colaCierreS: words.data.colaCierreS ?? 0,
    estilo: loaded.estilo,
    gancho: aprob.gancho,
    planGraficos: plan.data,
    huellas: { palabras: sha256Hex(bytes), graficos: huella4, apoyos: apoyosBytes ? sha256Hex(apoyosBytes) : null },
    transiciones: sonidoElegido?.efectos === false ? [] : transicionesDe(apoyosBytes, loaded.estilo, words.data.duracionS),
    avisos,
  };
}

type Eleccion = "--musica" | "--sin-musica";
type Musica = { fuente: "propia" | "sintetizada" | "ninguna"; archivo: string | null; elegidaCon?: Eleccion };

/** The music of this run: a flag wins; without flags an earlier flag choice is kept (if its file is still there); else the style. */
async function resolveMusic(a: { input: SoundPassInput; previa: SoundPlan["musica"] | null; estilo: EstiloVideo; avisos: string[] }): Promise<Musica> {
  const { input, previa } = a;
  if (input.sinMusica) return { fuente: "ninguna", archivo: null, elegidaCon: "--sin-musica" };
  if (input.musica !== undefined && input.musica !== MUSICA_DEL_ESTILO) return { fuente: "propia", archivo: input.musica, elegidaCon: "--musica" };
  if (input.musica === undefined && previa?.elegidaCon === "--sin-musica") return { fuente: "ninguna", archivo: null, elegidaCon: "--sin-musica" };
  if (input.musica === undefined && previa?.elegidaCon === "--musica" && previa.archivo !== null) {
    if (existsSync(previa.archivo)) return { fuente: "propia", archivo: previa.archivo, elegidaCon: "--musica" };
    a.avisos.push(`Ya no encuentro tu música «${basename(previa.archivo)}» (la elegiste con --musica), así que usé la que dice tu estilo. Para usar otra: --musica <archivo>.`);
  }
  const carpeta = a.estilo.sonido.musica.carpeta;
  const elegida = chooseMusic({ modo: a.estilo.sonido.musica.modo, sinMusica: false, archivosCarpeta: await listFolder(carpeta) });
  return elegida.fuente === "propia" && elegida.archivo !== null ? { ...elegida, archivo: join(carpeta, elegida.archivo) } : elegida;
}

function entradaHuella(inp: Inputs, musica: { fuente: string; archivo: string | null; sha: string | null; elegidaCon?: Eleccion | undefined }): string {
  return sha256Hex(
    JSON.stringify({
      palabras: inp.huellas.palabras,
      graficos: inp.huellas.graficos,
      // Only when there are support takes, so a video without them keeps the fingerprint it always had.
      ...(inp.huellas.apoyos ? { apoyos: inp.huellas.apoyos } : {}),
      gancho: inp.gancho,
      estilo: huellaSonido(inp.estilo),
      graficosEstilo: huellaGraficos(inp.estilo),
      musica,
    }),
  );
}

const planMusica = (m: Musica, e: EstiloVideo): SoundPlan["musica"] => ({
  fuente: m.fuente,
  archivo: m.archivo,
  bpm: m.fuente === "sintetizada" ? e.sonido.musica.bpm : null,
  ...(m.elegidaCon !== undefined ? { elegidaCon: m.elegidaCon } : {}),
});

const sourceOf = (m: SoundPlan["musica"]): MusicSource =>
  m.fuente === "propia" && m.archivo !== null ? { tipo: "propia", archivo: m.archivo } : m.fuente === "ninguna" ? { tipo: "ninguna" } : { tipo: "sintetizada" };

async function removeOwnOutputs(dir: string): Promise<void> {
  await Promise.all([PLAN, VIDEO, VIDEO_TMP, MEDICION, `${MEDICION}.tmp`].map((f) => rm(join(dir, f), { force: true })));
  await rm(join(dir, RENDER_DIR), { recursive: true, force: true });
}

function checkPlan(plan: unknown, inp: Inputs): SoundPlan {
  const r = validateSoundPlan(plan, { duracionS: inp.duracionS, estilo: inp.estilo });
  if (!r.ok) throw new SoundPlanInvalidError(r.errores);
  return SoundPlanSchema.parse(plan);
}

function parsePlanText(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw new SoundPlanInvalidError([`${PLAN} no es un JSON válido. Revisa que no falte ninguna coma o comilla.`]);
  }
}

/** A flag of the command line wins; without one, the music the owner chose for this video (manifest.json) is used. */
function conMusicaDelProyecto(input: SoundPassInput, elegido: SonidoProyecto | null, carpeta: string): SoundPassInput {
  if (elegido === null || input.sinMusica || input.musica !== undefined) return input;
  return { ...input, ...entradaDeSonido(elegido, carpeta) };
}

export async function runSoundPass(deps: SoundPassDeps, rawInput: SoundPassInput): Promise<SoundPassResult> {
  const { config, now } = deps;
  const dir = folderOf(config, rawInput.scriptId);
  let state = await readState(dir);
  if (!state || state.pasadas[3]?.estado !== "aprobada") throw new GraphicsNotApprovedError(rawInput.scriptId);
  if (state.pasadas[4]?.estado === "aprobada" && !rawInput.rehacer) return { kind: "ya-aprobada", dir };

  // Inputs first: a missing or changed input stops the pass before anything is touched.
  const inp = await loadInputs(config, dir, rawInput.scriptId, state);
  const input = conMusicaDelProyecto(rawInput, await leerSonidoDelProyecto(dir), inp.estilo.sonido.musica.carpeta);
  const avisos = [...inp.avisos];
  // The music chosen with a flag lives in the plan on disk: read it before a redo removes the plan.
  const planPrevio = SoundPlanSchema.safeParse(parseJsonOrNull((await readOptional(join(dir, PLAN)))?.toString("utf8") ?? ""));
  const musica = await resolveMusic({ input, previa: planPrevio.success ? planPrevio.data.musica : null, estilo: inp.estilo, avisos });
  const sha = musica.fuente === "propia" && musica.archivo !== null ? await musicSha(musica.archivo) : null;
  const huella = entradaHuella(inp, { fuente: musica.fuente, archivo: musica.archivo, sha, elegidaCon: musica.elegidaCon });

  if (input.rehacer) {
    const previo = await readOptional(join(dir, PLAN));
    const h5 = state.pasadas[4]?.huellaPlan;
    if (previo && h5 && sha256Hex(previo) !== h5) {
      await writeAtomic(join(dir, PLAN_ANTERIOR), previo.toString("utf8"));
      avisos.push(`Tu plan de sonido editado a mano quedó guardado en ${PLAN_ANTERIOR}.`);
    }
    // FINAL.mp4 goes back to the highest pass still approved (the graphics video) at once: never missing, never stale.
    const after = redo(state, 5, now());
    await settleFinal(dir, state, after);
    state = after;
    await writeState(dir, state);
    await removeOwnOutputs(dir);
  }

  // Which plan: a new one, the one on disk, or the one on disk refreshed with the new inputs.
  const p5 = state.pasadas[4];
  const pending = !p5 || p5.estado === "pendiente";
  const existing = await readOptional(join(dir, PLAN));
  const build = (extra: string[]): { plan: SoundPlan; text: string } => {
    const concretas = resolvePieces(inp.planGraficos, { gancho: inp.gancho }, inp.estilo);
    const r = planSoundEvents({ words: inp.words, concretas, estilo: inp.estilo, duracionS: inp.duracionS, transiciones: inp.transiciones });
    avisos.push(...extra, ...r.avisos);
    const plan: SoundPlan = { version: 1, entradaHuella: huella, duracionS: inp.duracionS, musica: planMusica(musica, inp.estilo), eventos: r.eventos };
    return { plan, text: toJson(plan) };
  };
  let planText: string;
  let plan: SoundPlan;
  let nuevo = false;
  if (!existing || pending) {
    ({ plan, text: planText } = build([]));
    nuevo = true;
  } else {
    const text = existing.toString("utf8");
    const parsed = parsePlanText(text);
    const edited = sha256Hex(existing) !== p5.huellaPlan;
    const current = SoundPlanSchema.safeParse(parsed);
    const stale = current.success && current.data.entradaHuella !== huella;
    if (!edited && stale) {
      ({ plan, text: planText } = build([STALE_AVISO]));
      nuevo = true;
    } else if (stale) {
      const refreshed = { ...(parsed as object), entradaHuella: huella, duracionS: inp.duracionS, musica: planMusica(musica, inp.estilo) };
      plan = checkPlan(refreshed, inp);
      planText = toJson(plan);
      avisos.push(EDITED_STALE_AVISO);
      nuevo = true;
    } else {
      plan = checkPlan(parsed, inp);
      planText = text;
    }
  }
  const planHash = sha256Hex(planText);
  if (!nuevo && p5?.estado === "validada" && p5.huellaPlan === planHash) return { kind: "ya-validada", dir };

  // Render: the state goes down before any output is touched, so a crash never leaves an approvable state.
  deps.onStart?.();
  if (nuevo) await writeAtomic(join(dir, PLAN), planText);
  state = markGenerated(state, 5, { now: now(), archivos: [PLAN], huellaPlan: planHash, avisos });
  await writeState(dir, state);
  await Promise.all([VIDEO, MEDICION].map((f) => rm(join(dir, f), { force: true })));
  const workDir = join(dir, RENDER_DIR);
  await rm(workDir, { recursive: true, force: true });
  await mkdir(workDir, { recursive: true });
  const tmp = join(dir, VIDEO_TMP);
  let medicion: Medicion;
  try {
    const { pcm, ...m } = await renderSound({
      run: deps.run,
      ffmpegBin: config.ffmpegBin,
      video: join(dir, INPUT_VIDEO),
      vozWav: join(dir, VOZ_CORTADA_WAV),
      ayudaPasada1: `: pnpm run edit ${input.scriptId} --pasada 1`,
      workDir,
      output: tmp,
      duracionS: inp.duracionS,
      eventos: plan.eventos,
      musica: sourceOf(plan.musica),
      estilo: inp.estilo,
    });
    medicion = m;
    // The harness listens to the mastered PCM (what is about to be encoded): echo, doubled voice, noise off the effects.
    await writeFile(join(workDir, EVENTOS_PCM), toJson(pcm.eventos));
    const arnes = await (deps.arnes ?? correrArnes)({
      mezclaWav: pcm.mezclaWav,
      vozWav: pcm.vozWav,
      eventos: pcm.eventos,
      conMusica: pcm.musicaWav !== null,
      musicaWav: pcm.musicaWav,
      ...(inp.colaCierreS > 0 ? { colaS: inp.colaCierreS } : {}),
    });
    if (!arnes.ok) throw new ArnesFalloError(arnes.chequeos.filter((c) => !c.ok));
    await rename(tmp, join(dir, VIDEO));
  } catch (err) {
    await rm(tmp, { force: true });
    throw err;
  }
  await writeAtomic(join(dir, MEDICION), toJson(medicion));
  const todos = [...avisos, ...medicion.avisos];
  const archivos = [PLAN, VIDEO, MEDICION, `${RENDER_DIR}/mezcla-final.wav`, `${RENDER_DIR}/efectos.wav`, ...(plan.musica.fuente !== "ninguna" ? [`${RENDER_DIR}/musica.wav`] : [])];
  state = markValidated(state, 5, { now: now(), archivos, huellaPlan: planHash, avisos: todos });
  await writeState(dir, state);
  return {
    kind: "validada",
    dir,
    resumen: {
      eventos: plan.eventos.map((e) => ({ t: e.t, tipo: e.tipo })),
      musica: plan.musica,
      vozLufs: medicion.vozLufs,
      final: medicion.final,
      cumple: medicion.cumple,
      motivos: medicion.motivos,
      avisos: todos,
      master: { lufs: inp.estilo.sonido.master.lufs, picoMaxDb: inp.estilo.sonido.master.picoMaxDb },
    },
  };
}

export async function approveSoundPass(deps: Pick<SoundPassDeps, "config" | "now">, input: { scriptId: string }): Promise<{ estado: EditState; final: string }> {
  const dir = folderOf(deps.config, input.scriptId);
  const state = await readState(dir);
  const notYet = new Error(`Todavía no hay sonido para revisar. Corre pnpm run edit ${input.scriptId} primero.`);
  if (!state) throw notYet;
  const p5 = state.pasadas[4];
  if (p5?.estado === "aprobada") throw new Error("El sonido ya estaba aprobado.");
  if (p5?.estado !== "validada") throw notYet;
  const changed = new SoundInputsChangedError(input.scriptId);
  const bytes = await readOptional(join(dir, PLAN));
  if (!bytes) throw notYet;
  if (sha256Hex(bytes) !== p5.huellaPlan) throw changed;
  const plan = SoundPlanSchema.safeParse(parseJsonOrNull(bytes.toString("utf8")));
  if (!plan.success) throw changed;

  const medicion = MedicionSchema.safeParse(parseJsonOrNull((await readOptional(join(dir, MEDICION)))?.toString("utf8") ?? ""));
  if (!medicion.success) throw notYet;
  if (!medicion.data.cumple) throw new MasterNotMetError(input.scriptId, medicion.data.motivos);

  let inp: Inputs;
  try {
    inp = await loadInputs(deps.config, dir, input.scriptId, state);
  } catch {
    throw changed;
  }
  const m = plan.data.musica;
  let sha: string | null = null;
  if (m.fuente === "propia" && m.archivo !== null) {
    try {
      sha = await musicSha(m.archivo);
    } catch {
      throw changed;
    }
  }
  if (entradaHuella(inp, { fuente: m.fuente, archivo: m.archivo, sha, elegidaCon: m.elegidaCon }) !== plan.data.entradaHuella) throw changed;

  const video = join(dir, VIDEO);
  if (!existsSync(video)) throw notYet;
  const final = join(dir, FINAL_VIDEO_NAME);
  // A FINAL.mp4 this tool did not write may be the person's own video: it is never overwritten behind their back.
  if (existsSync(final) && !wroteFinalVideo(state) && !(await sameFile(final, video))) {
    throw new Error(`Ya hay un ${FINAL_VIDEO_NAME} en esta carpeta y no lo hizo esta herramienta. Cámbiale el nombre o muévelo, y vuelve a aprobar.`);
  }
  const next = approve(state, 5, { now: deps.now(), huellaPlan: p5.huellaPlan, archivos: [...p5.archivos, FINAL_VIDEO_NAME] });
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

/** Runs the audio harness on a finished sound pass (`pnpm edit:arnes <id>`), from the files the pass left in `render-sonido/`. */
export async function correrArnesDeProyecto(config: EditConfig, scriptId: string): Promise<ArnesResultado> {
  const dir = folderOf(config, scriptId);
  const work = join(dir, RENDER_DIR);
  const mezclaWav = join(work, "mezcla-final.wav");
  if (!existsSync(mezclaWav) || !existsSync(join(dir, VOZ_CORTADA_WAV))) throw new Error(`Todavía no hay sonido que revisar. Corre pnpm run edit ${scriptId} --pasada 5.`);
  const eventos = await readOptional(join(work, EVENTOS_PCM));
  const musicaWav = join(work, "musica.wav");
  const conMusica = existsSync(musicaWav);
  const words = WordsFileSchema.safeParse(parseJsonOrNull((await readOptional(join(dir, WORDS)))?.toString("utf8") ?? ""));
  const colaS = words.success ? (words.data.colaCierreS ?? 0) : 0;
  return correrArnes({
    ...(colaS > 0 ? { colaS } : {}),
    mezclaWav,
    vozWav: join(dir, VOZ_CORTADA_WAV),
    eventos: eventos ? (JSON.parse(eventos.toString("utf8")) as { inicioS: number; duracionS: number }[]) : [],
    conMusica,
    musicaWav: conMusica ? musicaWav : null,
  });
}
