import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import type { Runner } from "../runner/runner.ts";
import { clasificarTomas, extenderUltimoApoyo, proposeApoyos, validarApoyos } from "./apoyo-plan.ts";
import type { Apoyo, TipoToma, TomaApoyo, TomaClasificada } from "./apoyo-plan.ts";
import { APOYO_MP4, fronteras, planearSegmentos, renderApoyos } from "./apoyo-render.ts";
import type { InfoApoyo } from "./apoyo-render.ts";
import type { EditConfig } from "./config.ts";
import { folderOf } from "./cut-pass.ts";
import { TOMAS_JSON } from "./ensamble.ts";
import { probeTake } from "./probe.ts";
import { ladoDeToma } from "./ensamble.ts";
import { resolveCamaraDeLado } from "./take.ts";
import type { RunProcess } from "./proc.ts";
import { WordsFileSchema } from "./schemas.ts";
import { readState } from "./state.ts";
import { huellaApoyo } from "./style.ts";
import type { EstiloVideo } from "./style.ts";

/**
 * Support takes pass: it sits between the cuts (pass 1) and the cutout (pass 2) but has no number of its own, so the
 * five numbered passes and their state stay as they are; its state lives in `apoyo-estado.json`. It needs the cuts
 * approved, lays the support takes over the voice (`apoyos.json` → `apoyo.mp4`) and the person approves it with
 * `--aprobar`. Without support takes (or with the section off) it is approved on the spot and does nothing.
 */

export const APOYOS_JSON = "apoyos.json";
export const APOYO_ESTADO = "apoyo-estado.json";
export const TIPOS_TOMAS_JSON = "tipos-tomas.json";
const WORDS_CUT = "words.json";
const WORDS_ORIGINAL = "words.original.json";
const CUT_VIDEO = "cortado.mp4";

export class CutsNotApprovedForApoyoError extends Error {
  constructor(scriptId: string) {
    super(`Primero aprueba los cortes: pnpm run edit ${scriptId} --aprobar.`);
    this.name = "CutsNotApprovedForApoyoError";
  }
}

export class ApoyoInvalidoError extends Error {
  errores: string[];
  constructor(errores: string[]) {
    super(`El plan de tomas de apoyo no es válido:\n${errores.map((e) => `- ${e}`).join("\n")}`);
    this.name = "ApoyoInvalidoError";
    this.errores = errores;
  }
}

export class ApoyoNoGeneradoError extends Error {
  constructor() {
    super("Las tomas de apoyo todavía no están listas para aprobar.");
    this.name = "ApoyoNoGeneradoError";
  }
}

const ApoyosSchema = z.array(z.object({ ini: z.number().min(0), fin: z.number().min(0), archivo: z.string().min(1), desde: z.number().min(0) }));
const TiposSchema = z.array(z.object({ archivo: z.string(), tipo: z.enum(["hablando", "apoyo"]), palabrasPorSegundo: z.number(), forzado: z.boolean(), tramoConVoz: z.number().optional(), bajoLaVozDb: z.number().optional(), dudosa: z.boolean().optional(), motivo: z.string().optional() }));
const EstadoSchema = z.object({
  version: z.literal(1),
  estado: z.enum(["generada", "aprobada"]),
  /** Fingerprint of the plan, the style and the cut it was made for. */
  huella: z.string(),
  /** Fingerprint of what the plan depends on from outside (the cut's words and the style), without the plan itself. */
  huellaEntradas: z.string(),
  archivos: z.array(z.string()),
  avisos: z.array(z.string()),
  actualizado: z.iso.datetime(),
});
type Estado = z.infer<typeof EstadoSchema>;

const sha = (data: string | Buffer) => createHash("sha256").update(data).digest("hex");
const toJson = (v: unknown) => `${JSON.stringify(v, null, 2)}\n`;
const readOptional = async (p: string): Promise<Buffer | null> => {
  try {
    return await readFile(p);
  } catch {
    return null;
  }
};

async function leerEstado(dir: string): Promise<Estado | null> {
  const raw = await readOptional(join(dir, APOYO_ESTADO));
  if (!raw) return null;
  try {
    return EstadoSchema.parse(JSON.parse(raw.toString("utf8")));
  } catch {
    return null;
  }
}

async function escribirEstado(dir: string, e: Estado): Promise<void> {
  const tmp = join(dir, `${APOYO_ESTADO}.tmp`);
  await writeFile(tmp, toJson(e));
  await rename(tmp, join(dir, APOYO_ESTADO));
}

/** Writes which take is talking and which is support (the cut pass calls this when it classifies the takes). */
export async function escribirTiposTomas(dir: string, tipos: TomaClasificada[]): Promise<void> {
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, TIPOS_TOMAS_JSON), toJson(tipos));
}

/**
 * The classification of the takes: `tipos-tomas.json` when the cut pass wrote it, else worked out from `tomas.json` and
 * `words.original.json` (the transcription of the joined takes) and saved. `forzar` (the manifest) wins over both.
 */
export async function leerTiposTomas(dir: string, forzar?: Record<string, TipoToma>): Promise<TomaClasificada[]> {
  const guardado = await readOptional(join(dir, TIPOS_TOMAS_JSON));
  let tipos: TomaClasificada[] | null = null;
  if (guardado) {
    const r = TiposSchema.safeParse(JSON.parse(guardado.toString("utf8")));
    if (r.success) tipos = r.data;
  }
  if (!tipos) {
    const tomasRaw = await readOptional(join(dir, TOMAS_JSON));
    const palabrasRaw = await readOptional(join(dir, WORDS_ORIGINAL));
    if (!tomasRaw || !palabrasRaw) return [];
    const tomas = JSON.parse(tomasRaw.toString("utf8")) as { archivo: string; ini: number; fin: number }[];
    const palabras = WordsFileSchema.parse(JSON.parse(palabrasRaw.toString("utf8"))).palabras;
    tipos = clasificarTomas({ tomas, palabras });
    await escribirTiposTomas(dir, tipos);
  }
  return tipos.map((t) => (forzar?.[t.archivo] ? { ...t, tipo: forzar[t.archivo]!, forzado: true } : t));
}

/** The video later passes should start from: the one with the support takes once approved, else the cut video. */
export async function videoBaseDe(dir: string): Promise<string> {
  const e = await leerEstado(dir);
  return e?.estado === "aprobada" && existsSync(join(dir, APOYO_MP4)) ? join(dir, APOYO_MP4) : join(dir, CUT_VIDEO);
}

export interface ApoyoPassDeps {
  run: RunProcess;
  runner: Pick<Runner, "runJson">;
  config: Pick<EditConfig, "ffmpegBin" | "ffprobeBin" | "outRoot" | "tmpDir">;
  now: () => Date;
  estilo: EstiloVideo;
  /** Called once, only when the video is really about to be written. */
  onStart?: () => void;
}

export interface ApoyoResumen {
  apoyos: number;
  /** Share of the video covered by support takes, in percent. */
  coberturaPct: number;
  /** Where the picture changes (frame of the cut video): the places a transition can go. */
  fronteras: number;
  avisos: string[];
}

export type ApoyoPassResult =
  | { kind: "omitida"; dir: string; motivo: "estilo" | "sin-tomas"; aviso: string }
  | { kind: "generada"; dir: string; resumen: ApoyoResumen }
  | { kind: "ya-generada"; dir: string }
  | { kind: "ya-aprobada"; dir: string };

const AVISO_ESTILO = "Este estilo no usa tomas de apoyo.";
const AVISO_SIN_TOMAS = "No hay tomas de apoyo: el video queda solo con la persona.";

async function borrarSalidas(dir: string): Promise<void> {
  await Promise.all([APOYOS_JSON, APOYO_MP4, APOYO_ESTADO].map((f) => rm(join(dir, f), { force: true })));
}

export async function runApoyoPass(deps: ApoyoPassDeps, input: { scriptId: string; rehacer?: boolean; forzar?: Record<string, TipoToma> }): Promise<ApoyoPassResult> {
  const { config, now, estilo } = deps;
  const dir = folderOf(config as EditConfig, input.scriptId);
  const state = await readState(dir);
  if (!state || state.pasadas[0]?.estado !== "aprobada") throw new CutsNotApprovedForApoyoError(input.scriptId);

  const wordsBytes = await readFile(join(dir, WORDS_CUT));
  const lado = await resolveCamaraDeLado({ scriptId: input.scriptId, outRoot: config.outRoot });
  // Another answer to «¿grabaste con la cámara de lado?» is another video; «auto» (nothing said) keeps the hash it always had.
  const huellaLado = lado.defecto === "auto" && Object.keys(lado.porToma).length === 0 ? "" : `\n${JSON.stringify(lado)}`;
  const huellaEntradas = sha(`${sha(wordsBytes)}\n${huellaApoyo(estilo)}${huellaLado}`);
  let previo = await leerEstado(dir);
  // The cuts or the style changed after this pass ran: its plan was made for another video.
  if (previo && previo.huellaEntradas !== huellaEntradas) {
    await borrarSalidas(dir);
    previo = null;
  }
  if (input.rehacer) {
    await borrarSalidas(dir);
    previo = null;
  }
  if (previo?.estado === "aprobada") return { kind: "ya-aprobada", dir };

  const tipos = await leerTiposTomas(dir, input.forzar);
  const apoyoTomas = tipos.filter((t) => t.tipo === "apoyo");
  if (!estilo.apoyo.activo || apoyoTomas.length === 0) {
    const aviso = !estilo.apoyo.activo ? AVISO_ESTILO : AVISO_SIN_TOMAS;
    await borrarSalidas(dir);
    await escribirEstado(dir, { version: 1, estado: "aprobada", huella: sha(aviso), huellaEntradas, archivos: [], avisos: [aviso], actualizado: now().toISOString() });
    return { kind: "omitida", dir, motivo: !estilo.apoyo.activo ? "estilo" : "sin-tomas", aviso };
  }

  const words = WordsFileSchema.parse(JSON.parse(wordsBytes.toString("utf8")));
  // The closing card's tail is not speech: the plan is asked for and checked over the spoken part, the video is drawn whole.
  const duracionTotalS = words.duracionS;
  const duracionS = Math.max(0, duracionTotalS - (words.colaCierreS ?? 0));
  const infos: Record<string, InfoApoyo> = {};
  const tomas: TomaApoyo[] = [];
  for (const t of apoyoTomas) {
    const p = await probeTake({ run: deps.run, ffprobeBin: config.ffprobeBin, path: t.archivo });
    infos[t.archivo] = { duracionS: p.duracionVideoS, rotacion: p.rotacion, ancho: p.ancho, alto: p.alto, lado: ladoDeToma(t.archivo, lado) };
    tomas.push({ archivo: t.archivo, duracionS: p.duracionVideoS });
  }

  const avisos: string[] = [];
  let planBytes = await readOptional(join(dir, APOYOS_JSON));
  if (!planBytes) {
    const r = await proposeApoyos({ runner: deps.runner, palabras: words.palabras, duracionS, tomas, estilo, huellaPalabras: sha(wordsBytes) });
    avisos.push(...r.avisos);
    planBytes = Buffer.from(toJson(r.apoyos));
    await writeFile(join(dir, APOYOS_JSON), planBytes);
  } else if (previo) {
    avisos.push(...previo.avisos);
  }
  let apoyos: Apoyo[];
  try {
    apoyos = ApoyosSchema.parse(JSON.parse(planBytes.toString("utf8")));
  } catch {
    throw new ApoyoInvalidoError(["apoyos.json no es un JSON válido (una lista de {ini, fin, archivo, desde}). Revisa que no falte ninguna coma o comilla."]);
  }
  const check = validarApoyos({ apoyos, palabras: words.palabras, duracionS, tomas, estilo });
  if (!check.ok) throw new ApoyoInvalidoError(check.errores);

  const huella = sha(`${planBytes.toString("utf8")}\n${huellaEntradas}`);
  if (previo?.estado === "generada" && previo.huella === huella && (apoyos.length === 0 || existsSync(join(dir, APOYO_MP4)))) return { kind: "ya-generada", dir };

  const dibujados = extenderUltimoApoyo({ apoyos, vozS: duracionS, duracionS: duracionTotalS, tomas, velocidadMax: estilo.apoyo.velocidadMax });
  const segmentos = planearSegmentos({ apoyos: dibujados, duracionS: duracionTotalS, fps: estilo.lienzo.fps, transicion: estilo.transiciones.tipo });
  const archivos = [APOYOS_JSON];
  await rm(join(dir, APOYO_MP4), { force: true });
  if (apoyos.length > 0) {
    deps.onStart?.();
    await renderApoyos({
      run: deps.run,
      ffmpegBin: config.ffmpegBin,
      cortado: join(dir, CUT_VIDEO),
      info: infos,
      segmentos,
      estilo,
      salida: join(dir, APOYO_MP4),
      tmpDir: join(config.tmpDir, `apoyo-${sha(dir).slice(0, 8)}`),
    });
    archivos.push(APOYO_MP4);
  } else {
    avisos.push("El plan de apoyos está vacío: el video queda solo con la persona.");
  }
  await escribirEstado(dir, { version: 1, estado: "generada", huella, huellaEntradas, archivos, avisos, actualizado: now().toISOString() });
  const cubierto = apoyos.reduce((n, p) => n + (p.fin - p.ini), 0);
  return {
    kind: "generada",
    dir,
    resumen: { apoyos: apoyos.length, coberturaPct: duracionS > 0 ? Math.round((cubierto / duracionS) * 100) : 0, fronteras: fronteras(segmentos).length, avisos },
  };
}

/** True while the cuts are approved but the support takes are neither approved nor skipped. */
export async function apoyoPendiente(dir: string): Promise<boolean> {
  const state = await readState(dir);
  if (!state || state.pasadas[0]?.estado !== "aprobada") return false;
  return (await leerEstado(dir))?.estado !== "aprobada";
}

/** True when the support takes were generated and wait for the person's approval. */
export async function apoyoPorAprobar(dir: string): Promise<boolean> {
  return (await leerEstado(dir))?.estado === "generada";
}

export async function approveApoyoPass(deps: Pick<ApoyoPassDeps, "config" | "now">, input: { scriptId: string }): Promise<void> {
  const dir = folderOf(deps.config as EditConfig, input.scriptId);
  const e = await leerEstado(dir);
  if (e?.estado !== "generada") throw new ApoyoNoGeneradoError();
  const plan = await readOptional(join(dir, APOYOS_JSON));
  const wordsBytes = await readOptional(join(dir, WORDS_CUT));
  if (!plan || !wordsBytes) throw new ApoyoNoGeneradoError();
  // The plan was edited after the video was made: the person has not seen what would be approved.
  if (sha(`${plan.toString("utf8")}\n${e.huellaEntradas}`) !== e.huella) {
    throw new Error("El plan de apoyos cambió después de generar el video. Vuelve a correr la pasada para revisarlo: pnpm run edit <id>.");
  }
  await escribirEstado(dir, { ...e, estado: "aprobada", actualizado: deps.now().toISOString() });
}
