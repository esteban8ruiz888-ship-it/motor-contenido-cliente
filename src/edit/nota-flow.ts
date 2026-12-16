import { statSync } from "node:fs";
import { copyFile, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join, resolve, sep } from "node:path";
import type { Runner } from "../runner/runner.ts";
import type { EditConfig } from "./config.ts";
import { withEstiloPath } from "./config.ts";
import { folderOf } from "./cut-pass.ts";
import {
  chequearCambioDeEstilo, ESTILO_ACTUAL, ESTILOS_DIR, EstiloNoExisteError, EstiloUsadoDanadoError, estiloUsadoDe, listarEstilos, pasadasAfectadas, readEstiloUsado, resolverEstilo, writeEstiloUsado,
} from "./estilos.ts";
import type { EstiloUsado } from "./estilos.ts";
import type { NotasProvider } from "./graphics-pass.ts";
import { AJUSTES, analizarNota, aplicarAjuste, proponerAjuste } from "./nota-analisis.ts";
import {
  MOTIVO_ESTILO, addNota, decidirAjuste, descartar, markApplied, notasParaPasada, readNotas, reanalizarNota, writeNotas,
} from "./notas.ts";
import type { Nota, NotasFile, PasadaConNotas } from "./notas.ts";
import { buildNotasTexto, parseReglas, readReglas, reglasParaPasada } from "./reglas.ts";
import type { EditState } from "./schemas.ts";
import { readState } from "./state.ts";
import { backupPath } from "./style-import.ts";
import { loadEstilo, parseEstilo } from "./style.ts";
import { sha256Hex } from "./subtitle-plan.ts";

const PLANES: Partial<Record<number, string>> = { 1: "plan-cortes.json", 4: "plan-graficos.json" };
const APROBACION_GRAFICOS = "aprobacion-graficos.json";
export const NOMBRE_PASADA: Record<number, string> = { 1: "cortes", 2: "recorte", 3: "subtítulos", 4: "gráficos", 5: "sonido" };

export class CambioDeEstiloError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CambioDeEstiloError";
  }
}

export class SinVideoError extends Error {
  constructor(scriptId: string) {
    super(`Todavía no hay video: corre pnpm run edit ${scriptId} primero.`);
    this.name = "SinVideoError";
  }
}

export class AjusteNoAplicadoError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AjusteNoAplicadoError";
  }
}

/** What a note may reopen right now. Pure. */
export type MotivoReabrir = "aprobada" | "validada" | "editado" | "pasada-1" | "plan-aprobado";

/**
 * What a note may reopen right now. Pure. `planAprobado`: `aprobacion-graficos.json` exists (the person approved the
 * plan, maybe choosing a hook), so the plan is their work even while the pass is still `generada`.
 */
export function planNotaReopen(a: { state: EditState; pasada: PasadaConNotas; planBytes: Buffer | null; planAprobado?: boolean }): {
  modo: "despues" | "ahora" | "pide-pasada";
  reabre: number[];
  motivo: MotivoReabrir | null;
} {
  const p = a.state.pasadas[a.pasada - 1];
  const estado = p?.estado ?? "pendiente";
  if (estado === "pendiente") return { modo: "despues", reabre: [], motivo: null };
  const aprobado = a.pasada === 4 && a.planAprobado === true;
  if (a.pasada === 4 && estado === "generada" && !aprobado && a.planBytes && sha256Hex(a.planBytes) === p?.huellaPlan) return { modo: "ahora", reabre: [], motivo: null };
  const reabre = a.state.pasadas.filter((x) => x.numero >= a.pasada && x.estado !== "pendiente" && x.estado !== "omitida").map((x) => x.numero);
  const motivo: MotivoReabrir =
    a.pasada === 1 ? "pasada-1" : estado === "aprobada" ? "aprobada" : aprobado ? "plan-aprobado" : estado === "validada" ? "validada" : "editado";
  return { modo: "pide-pasada", reabre, motivo };
}

export type NotaResultado =
  | { kind: "sin-pasada"; nota: Nota; motivo: string }
  | { kind: "ajuste-propuesto"; nota: Nota; texto: string }
  | { kind: "despues"; nota: Nota; pasada: PasadaConNotas }
  | { kind: "ahora"; nota: Nota; pasada: 1 | 4 }
  | { kind: "pide-pasada"; nota: Nota; pasada: 1 | 4; reabre: number[]; motivo: MotivoReabrir | null; comando: string }
  | { kind: "repetida"; nota: Nota };

/**
 * The redo command for a note, quoted so it can be pasted as is: single quotes in zsh/bash (Mac) and in PowerShell
 * (Windows), where `$`, backticks and double quotes are plain text. Only the single quote itself needs escaping.
 */
export function comandoNota(scriptId: string, pasada: number, texto: string, platform: NodeJS.Platform = process.platform): string {
  const citado = platform === "win32" ? `'${texto.replace(/['‘’‚‛]/g, (c) => c + c)}'` : `'${texto.replace(/'/g, "'\\''")}'`;
  return `pnpm run edit ${scriptId} --pasada ${pasada} --nota ${citado}`;
}

async function readOptional(path: string): Promise<Buffer | null> {
  try {
    return await readFile(path);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw err;
  }
}

export async function registrarNota(
  deps: { runner: Pick<Runner, "runJson">; config: EditConfig; now: () => Date; platform?: NodeJS.Platform },
  a: { scriptId: string; texto: string; pasada?: PasadaConNotas },
): Promise<NotaResultado> {
  const dir = folderOf(deps.config, a.scriptId);
  const state = await readState(dir);
  if (!state) throw new SinVideoError(a.scriptId);
  const file = await readNotas(dir);
  // The same note typed again: nothing new, and no need to ask Claude.
  const dup = addNota(file, { texto: a.texto, pasada: null, ajuste: null, motivo: null, now: deps.now() });
  // A note stored without a pass is analysed again when it is sent again (e.g. Claude was unreachable the first time).
  const reanalizar = dup.repetida && dup.nota.estado === "sin-pasada" ? dup.nota.id : null;
  if (dup.repetida && reanalizar === null) {
    // The exact command the tool printed («--pasada N --nota "…"») repeats the note: it is the person's yes.
    const p = dup.nota.pasada;
    if (a.pasada !== undefined && p === a.pasada && (p === 1 || p === 4) && dup.nota.estado === "pendiente") return { kind: "ahora", nota: dup.nota, pasada: p };
    return { kind: "repetida", nota: dup.nota };
  }

  const analisis = await analizarNota({ runner: deps.runner, texto: a.texto, ...(a.pasada !== undefined ? { pasadaForzada: a.pasada } : {}) });
  const guardar = async (pasada: PasadaConNotas | null, ajuste: Parameters<typeof addNota>[1]["ajuste"], motivo: string | null): Promise<Nota> => {
    // Claude took a while: read again right before writing, so whatever another command saved meanwhile is kept.
    const fresco = await readNotas(dir);
    const sigue = reanalizar !== null && fresco.notas.some((n) => n.id === reanalizar && n.estado === "sin-pasada");
    const r = sigue && reanalizar !== null ? reanalizarNota(fresco, reanalizar, { pasada, ajuste, motivo, now: deps.now() }) : addNota(fresco, { texto: a.texto, pasada, ajuste, motivo, now: deps.now() });
    await writeNotas(dir, r.file);
    return r.nota;
  };

  let pasada = analisis.pasada;
  let motivoTexto = analisis.motivo;
  if (analisis.ajuste) {
    const estilo = (await loadEstilo(deps.config.estiloPath)).estilo;
    const p = proponerAjuste(estilo, analisis.ajuste);
    if (p.ok) {
      const nota = await guardar(AJUSTES[analisis.ajuste.ruta]?.pasada ?? pasada, p.ajuste, null);
      return { kind: "ajuste-propuesto", nota, texto: p.texto };
    }
    // The number cannot move (a limit of the style): the note stays as words.
    motivoTexto = p.motivo;
  }
  if (pasada === 3 || pasada === 5) {
    const motivo = motivoTexto ? `${motivoTexto} Además, ${MOTIVO_ESTILO}.` : `${MOTIVO_ESTILO.charAt(0).toUpperCase()}${MOTIVO_ESTILO.slice(1)}: esta nota no pide un número que yo pueda mover.`;
    pasada = null;
    motivoTexto = motivo;
  }
  if (pasada === null) {
    const motivo = motivoTexto ?? "No encontré en qué pasada encaja esta nota.";
    return { kind: "sin-pasada", nota: await guardar(null, null, motivo), motivo };
  }
  const nota = await guardar(pasada, null, motivoTexto);
  const planName = PLANES[pasada];
  const planBytes = planName ? await readOptional(join(dir, planName)) : null;
  const planAprobado = pasada === 4 && (await readOptional(join(dir, APROBACION_GRAFICOS))) !== null;
  const plan = planNotaReopen({ state, pasada, planBytes, planAprobado });
  if (plan.modo === "despues") return { kind: "despues", nota, pasada };
  const p14 = pasada as 1 | 4;
  if (a.pasada !== undefined || plan.modo === "ahora") return { kind: "ahora", nota, pasada: p14 };
  const comando = comandoNota(a.scriptId, pasada, nota.texto, deps.platform);
  return { kind: "pide-pasada", nota, pasada: p14, reabre: plan.reabre, motivo: plan.motivo, comando };
}

function getPath(obj: unknown, ruta: string): unknown {
  return ruta.split(".").reduce<unknown>((o, k) => (o !== null && typeof o === "object" ? (o as Record<string, unknown>)[k] : undefined), obj);
}

/**
 * Replaces the numbers at the given dotted paths inside a JSON text, keeping every other byte (the person's own layout).
 * Returns null when the text cannot be scanned or a path is missing, so the caller can fall back to a full rewrite.
 */
export function reemplazarNumeros(text: string, cambios: Map<string, number>): string | null {
  let i = 0;
  let last = 0;
  const out: string[] = [];
  const found = new Set<string>();
  const ws = () => {
    while (i < text.length && /\s/.test(text.charAt(i))) i++;
  };
  const str = (): string => {
    if (text.charAt(i) !== '"') throw new Error("json");
    let j = i + 1;
    while (j < text.length && text.charAt(j) !== '"') j += text.charAt(j) === "\\" ? 2 : 1;
    const raw = text.slice(i, j + 1);
    i = j + 1;
    return JSON.parse(raw) as string;
  };
  const LIT = /-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null/y;
  const value = (path: string): void => {
    ws();
    const c = text.charAt(i);
    if (c === "{" || c === "[") {
      const close = c === "{" ? "}" : "]";
      i++;
      ws();
      if (text.charAt(i) === close) {
        i++;
        return;
      }
      for (let n = 0; ; n++) {
        let key = String(n);
        if (c === "{") {
          ws();
          key = str();
          ws();
          if (text.charAt(i) !== ":") throw new Error("json");
          i++;
        }
        value(path === "" ? key : `${path}.${key}`);
        ws();
        if (text.charAt(i) === ",") {
          i++;
          continue;
        }
        if (text.charAt(i) !== close) throw new Error("json");
        i++;
        return;
      }
    }
    if (c === '"') {
      str();
      return;
    }
    LIT.lastIndex = i;
    const m = LIT.exec(text);
    if (!m) throw new Error("json");
    const nuevo = cambios.get(path);
    if (nuevo !== undefined && /^-?\d/.test(m[0])) {
      out.push(text.slice(last, i), String(nuevo));
      last = i + m[0].length;
      found.add(path);
    }
    i += m[0].length;
  };
  try {
    value("");
  } catch {
    return null;
  }
  if (found.size !== cambios.size) return null;
  out.push(text.slice(last));
  return out.join("");
}

const enCarpetaEstilos = (ruta: string) => resolve(ruta).split(sep).slice(-3, -1).join("/") === "brand/estilos";

export async function decidirAjusteDeNota(
  deps: { config: EditConfig; now: () => Date },
  a: { scriptId: string; n: number; decision: "aceptar" | "rechazar" },
): Promise<{ estiloRuta: string; respaldo: string | null; texto: string; afectadas: number[]; aprobadasAfectadas: number[]; esPreset: boolean }> {
  const dir = folderOf(deps.config, a.scriptId);
  const id = `n${a.n}`;
  const file = await readNotas(dir);
  const now = deps.now();
  const estiloRuta = deps.config.estiloPath;
  const esPreset = enCarpetaEstilos(estiloRuta);
  if (a.decision === "rechazar") {
    const next = decidirAjuste(file, id, "rechazado", now);
    await writeNotas(dir, next);
    const nota = next.notas.find((x) => x.id === id);
    const texto =
      nota?.estado === "pendiente"
        ? "Dejé el estilo como estaba. La nota queda como texto para Claude la próxima vez que se planee esa pasada."
        : `Dejé el estilo como estaba. Esta nota no se aplica: ${MOTIVO_ESTILO}.`;
    return { estiloRuta, respaldo: null, texto, afectadas: [], aprobadasAfectadas: [], esPreset };
  }
  // Validate the decision first (unknown, replaced or already decided notes fail here, before any write).
  const decided = decidirAjuste(file, id, "aceptado", now);
  const nota = file.notas.find((x) => x.id === id);
  const ajuste = nota?.ajuste;
  if (!ajuste) throw new AjusteNoAplicadoError("Esa nota no tiene un cambio de estilo.");
  const text = await readFile(estiloRuta, "utf8").catch((err: NodeJS.ErrnoException) => {
    if (err.code === "ENOENT") throw new AjusteNoAplicadoError(`No encuentro ${estiloRuta}: no hay estilo que cambiar.`);
    throw err;
  });
  const json: unknown = JSON.parse(text);
  const antes = parseEstilo(json, estiloRuta);
  const r = aplicarAjuste(json, ajuste);
  if (!r.ok) throw new AjusteNoAplicadoError(r.motivo);
  const def = AJUSTES[ajuste.ruta];
  const cambios = new Map((def?.rutas ?? []).map((ruta) => [ruta, getPath(r.json, ruta) as number]));
  let nuevoTexto = reemplazarNumeros(text, cambios);
  if (nuevoTexto === null || JSON.stringify(parseEstilo(JSON.parse(nuevoTexto))) !== JSON.stringify(r.estilo)) nuevoTexto = `${JSON.stringify(r.json, null, 2)}\n`;
  const respaldo = backupPath(estiloRuta, now);
  await copyFile(estiloRuta, respaldo);
  const tmp = `${estiloRuta}.tmp`;
  await writeFile(tmp, nuevoTexto);
  await rename(tmp, estiloRuta);
  await writeNotas(dir, decided);
  const afectadas = pasadasAfectadas(antes, r.estilo);
  const state = await readState(dir);
  const aprobadasAfectadas = afectadas.filter((n) => state?.pasadas[n - 1]?.estado === "aprobada");
  const texto = `Cambié ${def?.etiqueta ?? ajuste.ruta} de ${ajuste.de} a ${ajuste.a} en ${estiloRuta}.`;
  return { estiloRuta, respaldo, texto, afectadas, aprobadasAfectadas, esPreset };
}

export async function quitarNota(deps: { config: EditConfig }, a: { scriptId: string; n: number }): Promise<Nota> {
  const dir = folderOf(deps.config, a.scriptId);
  const next = descartar(await readNotas(dir), `n${a.n}`);
  await writeNotas(dir, next);
  return next.notas.find((x) => x.id === `n${a.n}`) as Nota;
}

const ESTADO_TEXTO: Record<Nota["estado"], string> = {
  pendiente: "esperando",
  aplicada: "aplicada",
  "sin-pasada": "sin pasada",
  reemplazada: "reemplazada",
  descartada: "quitada",
};

/** The numbered list `--notas` prints. */
export function describeNotas(file: NotasFile): string[] {
  if (file.notas.length === 0) return ["Este video todavía no tiene notas. Agrega una con: --nota «lo que quieras cambiar»."];
  return file.notas.map((n) => {
    const num = n.id.replace(/^n/, "");
    const pasada = n.pasada === null ? null : NOMBRE_PASADA[n.pasada];
    const estado = n.ajuste?.decision === "propuesto" && n.estado === "pendiente" ? `cambio propuesto (de ${n.ajuste.de} a ${n.ajuste.a}): --nota-ok ${num} o --nota-no ${num}` : ESTADO_TEXTO[n.estado];
    const extra = n.estado === "reemplazada" && n.reemplazadaPor ? ` por la nota ${n.reemplazadaPor.replace(/^n/, "")}` : n.motivo ? `. ${n.motivo.charAt(0).toUpperCase()}${n.motivo.slice(1)}` : "";
    return `${num}. «${n.texto}» — ${pasada ? `${pasada}, ` : ""}${estado}${extra}`;
  });
}

/** Builds the notes provider for the planners from `notas.json` and the kept rules, filtered by pass and preset. */
export function crearNotasProvider(a: { dir: string; reglasPath: string; estilo: string }): NotasProvider {
  return async (pasada, opciones) => {
    const file = await readNotas(a.dir);
    const reglas = opciones?.sinReglas ? [] : reglasParaPasada(parseReglas(await readReglas(a.reglasPath)).reglas, { pasada, estilo: a.estilo });
    return buildNotasTexto({ reglas, notas: notasParaPasada(file, pasada) });
  };
}

const isFileDefault = (p: string) => {
  try {
    return statSync(p).isFile();
  } catch {
    return false;
  }
};

/**
 * Which style this run uses: `--estilo` (path, preset name or `actual`), else the one this video was edited with, else
 * the brand file. Stops a switch that would silently leave approved passes drawn with another style.
 * `necesitaEstilo: false` (commands that only read or drop notes) never resolves the style, so a missing preset cannot block them.
 */
export async function elegirEstilo(a: {
  config: EditConfig;
  scriptId: string;
  arg: string | undefined;
  pasadaPedida: number | undefined;
  estilosDir: string;
  isFile?: (p: string) => boolean;
  necesitaEstilo?: boolean;
  now?: () => Date;
}): Promise<{ config: EditConfig; nombre: string; rutaRecordar: string | null; aviso: string | null }> {
  if (a.necesitaEstilo === false) return { config: a.config, nombre: ESTILO_ACTUAL, rutaRecordar: null, aviso: null };
  const dir = folderOf(a.config, a.scriptId);
  let usado: EstiloUsado | null;
  let avisoRegistro: string | null = null;
  try {
    usado = await readEstiloUsado(dir);
  } catch (err) {
    if (!(err instanceof EstiloUsadoDanadoError)) throw err;
    if (a.arg === undefined) {
      const hay = [ESTILO_ACTUAL, ...(await listarEstilos(a.estilosDir)).map((e) => e.nombre)].join(", ");
      throw new EstiloUsadoDanadoError(
        [
          err.message,
          `Si sabes con cuál lo editaste, dímelo y lo vuelvo a anotar: pnpm run edit ${a.scriptId} --estilo <nombre> (los que tienes: ${hay}).`,
          `También puedes arreglar ${join(dir, "estilo-usado.json")} a mano. No cambié nada.`,
        ].join("\n"),
      );
    }
    usado = null;
    avisoRegistro = `estilo-usado.json estaba dañado: anoto «${a.arg}» como el estilo de este video.`;
  }
  const state = await readState(dir);
  // A video edited before styles were recorded: its approved passes were drawn with the brand file, so that is what
  // gets recorded (once) and what a switch is checked against.
  const primeraVez = usado === null && avisoRegistro === null && (state?.pasadas.some((p) => p.estado === "aprobada") ?? false);
  if (primeraVez) usado = estiloUsadoDe(ESTILO_ACTUAL, (await loadEstilo(a.config.estiloPath)).estilo, (a.now ?? (() => new Date()))());
  let resuelto: Awaited<ReturnType<typeof resolverEstilo>>;
  try {
    resuelto = await resolverEstilo({
      arg: a.arg,
      recordado: usado ? (usado.ruta ?? usado.nombre) : null,
      dir: a.estilosDir,
      actual: a.config.estiloPath,
      isFile: a.isFile ?? isFileDefault,
      list: () => listarEstilos(a.estilosDir),
    });
  } catch (err) {
    if (err instanceof EstiloNoExisteError && a.arg === undefined && usado) throw new EstiloNoExisteError(await mensajeEstiloPerdido(a, dir, usado));
    throw err;
  }
  const config = withEstiloPath(a.config, resuelto.ruta);
  const esRuta = resuelto.nombre !== ESTILO_ACTUAL && dirname(resolve(resuelto.ruta)) !== resolve(a.estilosDir);
  const estilo = (await loadEstilo(resuelto.ruta)).estilo;
  const r = chequearCambioDeEstilo({ usado, nombre: resuelto.nombre, estilo, state, pasadaPedida: a.pasadaPedida, scriptId: a.scriptId });
  if (!r.ok) throw new CambioDeEstiloError(r.mensaje);
  if (primeraVez && usado) {
    await writeEstiloUsado(dir, usado);
    avisoRegistro =
      "Este video no tenía anotado con qué estilo se editó: anoté «actual» (brand/estilo-video.json tal como está hoy). Desde ahora te aviso si un cambio de estilo reabre pasadas que ya aprobaste.";
  }
  const aviso = avisoRegistro ?? (resuelto.origen === "recordado" && resuelto.nombre !== ESTILO_ACTUAL ? `Uso el estilo «${resuelto.nombre}» de este video.` : null);
  return { config, nombre: resuelto.nombre, rutaRecordar: esRuta ? resuelto.ruta : null, aviso };
}

/** The remembered style of this video is gone: which file, how to bring it back, and what switching to `actual` reopens. */
async function mensajeEstiloPerdido(a: { config: EditConfig; scriptId: string }, dir: string, usado: EstiloUsado): Promise<string> {
  const archivo = usado.ruta ?? `${ESTILOS_DIR}/${usado.nombre}.json`;
  const actual = (await loadEstilo(a.config.estiloPath)).estilo;
  const r = chequearCambioDeEstilo({ usado, nombre: ESTILO_ACTUAL, estilo: actual, state: await readState(dir), pasadaPedida: undefined, scriptId: a.scriptId });
  const cambiar = r.ok
    ? [`O sigue con el estilo de siempre: pnpm run edit ${a.scriptId} --estilo actual (no reabre nada que ya aprobaste).`]
    : [
        `O cambia al estilo de siempre: pnpm run edit ${a.scriptId} --estilo actual --pasada ${r.primera}`,
        `Eso reabre: ${listaPasadas(r.reabre)}. Las pasadas de antes se quedan como están.`,
        ...(r.primera <= 3 ? ["Ojo: rehacer los subtítulos borra las correcciones que hiciste a mano en subtitulos.json."] : []),
      ];
  return [
    `Este video se editó con el estilo «${usado.nombre}», pero el archivo ${archivo} ya no está.`,
    `Para seguir con ese estilo, vuelve a poner ${archivo} (por ejemplo, desde una copia).`,
    ...cambiar,
    "Tú decides: no cambié nada.",
  ].join("\n");
}

/** Records which style the video was edited with, after a run or an approval went through. */
export async function registrarEstiloUsado(a: { config: EditConfig; scriptId: string; nombre: string; ruta: string | null; now: Date }): Promise<void> {
  const dir = folderOf(a.config, a.scriptId);
  if (!(await readState(dir))) return;
  const estilo = (await loadEstilo(a.config.estiloPath)).estilo;
  await writeEstiloUsado(dir, estiloUsadoDe(a.nombre, estilo, a.now, a.ruta));
}

/** After a planner ran: the notes that reached Claude are now applied. */
export async function marcarAplicadas(dir: string, ids: string[], now: Date): Promise<void> {
  if (ids.length === 0) return;
  await writeNotas(dir, markApplied(await readNotas(dir), ids, now));
}

const listaPasadas = (ns: number[]) => ns.map((n) => `${NOMBRE_PASADA[n]} (pasada ${n})`).join(", ");

/** What `--nota` did, in plain Spanish, ending with what to type next. */
export function describeNotaResultado(res: NotaResultado, id: string): string[] {
  const num = res.nota.id.replace(/^n/, "");
  const cmd = `pnpm run edit ${id}`;
  switch (res.kind) {
    case "repetida":
      return [`Ya tenías anotada esa nota (número ${num}); no la guardé otra vez. Míralas con: ${cmd} --notas`];
    case "sin-pasada":
      return [`Guardé la nota ${num}, pero no la voy a aplicar: ${res.motivo}`, `No toqué ninguna pasada. Está en la lista: ${cmd} --notas`];
    case "ajuste-propuesto":
      return [
        `La nota ${num} pide cambiar un número de tu estilo. Propongo: ${res.texto}.`,
        "Todavía no cambié nada.",
        `Para aceptarlo: ${cmd} --nota-ok ${num}. Para dejarlo solo como nota: ${cmd} --nota-no ${num}.`,
      ];
    case "despues":
      return [`Guardé la nota ${num} para ${NOMBRE_PASADA[res.pasada]} (pasada ${res.pasada}). Se la paso a Claude cuando se planee esa pasada: sigue con ${cmd}.`];
    case "ahora":
      return [
        `Guardé la nota ${num} para ${NOMBRE_PASADA[res.pasada]} (pasada ${res.pasada}) y rehago esa pasada con ella. Las pasadas de antes se quedan como están.`,
        ...(res.pasada === 1 ? ["Ojo: rehacer los cortes vuelve a escuchar la toma (tarda unos minutos)."] : []),
      ];
    case "pide-pasada": {
      const antes = [1, 2, 3, 4].filter((n) => n < res.pasada).map((n) => NOMBRE_PASADA[n]);
      return [
        `Guardé la nota ${num} para ${NOMBRE_PASADA[res.pasada]} (pasada ${res.pasada}), pero no rehice nada: esa pasada ya tiene trabajo tuyo.`,
        ...(res.motivo === "plan-aprobado" ? ["Ya aprobaste el plan de gráficos (con el gancho que elegiste), así que no lo toqué. La nota queda guardada, esperando."] : []),
        `Si quieres rehacerla con esta nota: ${res.comando}`,
        `Eso reabre: ${listaPasadas(res.reabre)}.${antes.length > 0 ? ` Lo de antes (${antes.join(", ")}) se queda como está.` : ""}`,
        ...(res.pasada === 1 ? ["Ojo: rehacer los cortes vuelve a escuchar la toma (tarda unos minutos) y reabre todo lo que viene después."] : []),
        ...(res.pasada === 4 ? [`Después tendrás que volver a aprobar el plan de gráficos (${cmd} --aprobar --gancho N).`] : []),
      ];
    }
  }
}

/** What `--nota-ok` did: the change, the copy, and which approved passes were made with the old number (never redone). */
export function describeAjusteAceptado(r: Awaited<ReturnType<typeof decidirAjusteDeNota>>, id: string): string[] {
  const out = [r.texto];
  if (r.respaldo) out.push(`Guardé una copia del estilo de antes en ${r.respaldo}.`);
  if (r.esPreset) out.push("Ese es un estilo guardado con nombre: el cambio vale para todos los videos que lo usen.");
  const primera = r.aprobadasAfectadas[0];
  if (primera !== undefined) {
    out.push(`Ya aprobaste ${listaPasadas(r.aprobadasAfectadas)} con el número de antes. No rehice nada.`);
    out.push(`Para verlo en este video: pnpm run edit ${id} --pasada ${primera} (las pasadas de antes se quedan).`);
  } else if (r.afectadas.length > 0) {
    out.push(`Se usará cuando corras ${listaPasadas(r.afectadas)}: sigue con pnpm run edit ${id}.`);
  }
  return out;
}
