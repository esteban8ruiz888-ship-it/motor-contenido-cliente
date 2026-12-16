import { spawn } from "node:child_process";
import { closeSync, openSync } from "node:fs";
import { appendFile, readFile, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { apoyoPorAprobar } from "../edit/apoyo-pass.ts";
import { nextPass, passToApprove, planToApprove, readState } from "../edit/state.ts";
import type { EditState } from "../edit/schemas.ts";

/** What the editor does next in a project: draw the next pass, approve what is waiting, or nothing (all approved). */
export type Siguiente = "generar" | "aprobar" | "fin";

export interface Accion {
  accion: Siguiente;
  /** Changes whenever a step moved the project forward; a step that leaves it equal did nothing. */
  clave: string;
}

export const APOYO_ESTADO_JSON = "apoyo-estado.json";
export const LOG_NAME = "editor.log";
export const APROBADO_JSON = "aprobado.json";
/** Written when takes change over drawn passes; it lives until the first pass has been redrawn. */
export const REHACER_JSON = "rehacer.json";
const MAX_PASOS = 40;

/** The `estado` of the support-takes pass (it keeps its own file, outside the five numbered passes), or null. */
export async function leerEstadoApoyo(dir: string): Promise<string | null> {
  try {
    const json = JSON.parse(await readFile(join(dir, APOYO_ESTADO_JSON), "utf8")) as { estado?: unknown };
    return typeof json.estado === "string" ? json.estado : null;
  } catch {
    return null;
  }
}

/** The state of the five passes plus the support pass; a damaged `estado.json` reads as "nothing yet". */
export async function leerEdicion(dir: string): Promise<{ state: EditState | null; apoyo: string | null }> {
  const [state, apoyo] = await Promise.all([readState(dir).catch(() => null), leerEstadoApoyo(dir)]);
  return { state, apoyo };
}

/** The same order the command line uses for `--aprobar`: the graphics plan, then support takes, then the numbered passes. */
export async function siguienteAccion(dir: string): Promise<Accion> {
  const { state, apoyo } = await leerEdicion(dir);
  const clave = `${state ? state.pasadas.map((p) => p.estado).join(",") : "sin-estado"}|${apoyo ?? "-"}`;
  if (!state) return { accion: "generar", clave };
  if (planToApprove(state) === 4 || (await apoyoPorAprobar(dir)) || passToApprove(state) !== null) return { accion: "aprobar", clave };
  if (nextPass(state) === null) return { accion: "fin", clave };
  return { accion: "generar", clave };
}

/** Runs one command of the editor (`src/cli/edit.ts`) and gives its exit code. Output goes to `logPath`. */
export type RunStep = (a: { id: string; args: string[]; logPath: string }) => Promise<number>;

const CLI_EDIT = fileURLToPath(new URL("../cli/edit.ts", import.meta.url));

/** The real thing: the existing CLI as a child process (no shell), its output appended to the project's log. */
export const defaultRunStep: RunStep = ({ args, logPath }) =>
  new Promise<number>((resolve, reject) => {
    const log = openSync(logPath, "a");
    const child = spawn(process.execPath, ["--env-file-if-exists=.env", CLI_EDIT, ...args], { shell: false, windowsHide: true, stdio: ["ignore", log, log] });
    const done = (fn: () => void) => {
      try {
        closeSync(log);
      } catch {
        // already closed
      }
      fn();
    };
    child.on("error", (err) => done(() => reject(err)));
    child.on("close", (code) => done(() => resolve(code ?? 1)));
  });

export interface RunInfo {
  id: string;
  estado: "corriendo" | "listo" | "error";
  error: string | null;
  inicio: number;
  fin: number | null;
}

export type StartResult = { ok: true } | { ok: false; ocupado: string };

export interface EditorRuns {
  /** Starts editing a project in the background. Only one project at a time, in the whole panel. */
  start(id: string, estiloPath: string | null, desdePasada?: number, gancho?: number, fino?: boolean): StartResult;
  /** The project being edited right now, or null. */
  corriendo(): string | null;
  /** What happened the last time this project was edited in this panel session. */
  ultima(id: string): RunInfo | null;
}

export interface EditorRunsDeps {
  exportRoot: string;
  runStep: RunStep;
  siguiente: (dir: string) => Promise<Accion>;
  runBackground: (start: () => Promise<unknown>) => void;
  now: () => Date;
  /** The hook to pass when approving a graphics plan that offers several; undefined when there is nothing to choose. */
  gancho?: (dir: string) => Promise<number | undefined>;
}

/**
 * The graphics plan can offer several hooks and the command refuses to approve the plan without one: the panel takes the first
 * (the person can ask for another in the review notes). Only while the plan itself waits: once it is approved, `--gancho` would redraw instead of approving.
 */
export async function ganchoPorOmision(dir: string): Promise<number | undefined> {
  try {
    const state = await readState(dir).catch(() => null);
    if (state === null || planToApprove(state) !== 4) return undefined;
    const plan = JSON.parse(await readFile(join(dir, "plan-graficos.json"), "utf8")) as { piezas?: { tipo?: unknown; opciones?: unknown }[] };
    const cuantos = Math.max(0, ...(plan.piezas ?? []).filter((p) => p.tipo === "gancho-apilado" && Array.isArray(p.opciones)).map((p) => (p.opciones as unknown[]).length));
    if (cuantos < 2) return undefined;
    // A hook the owner already chose for this plan stays chosen.
    const elegido = await leerGanchoElegido(dir);
    return elegido !== null && elegido <= cuantos ? elegido : 1;
  } catch {
    return undefined;
  }
}

/** The hook (1-based) the owner picked, from `aprobacion-graficos.json`, or null. */
export async function leerGanchoElegido(dir: string): Promise<number | null> {
  try {
    const a = JSON.parse(await readFile(join(dir, "aprobacion-graficos.json"), "utf8")) as { gancho?: unknown };
    return typeof a.gancho === "number" && Number.isInteger(a.gancho) && a.gancho >= 1 ? a.gancho : null;
  } catch {
    return null;
  }
}

/** The last few lines of the log, which is where the command says in plain words what went wrong. */
async function colaDelLog(logPath: string): Promise<string> {
  try {
    const text = await readFile(logPath, "utf8");
    // Lines that tell the person to type a command are for the terminal; the screen shows only the plain explanation.
    const lines = text
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l !== "" && !l.startsWith("===") && !/^(?:\.env not found|Aviso:|Voy a |Cambio al gancho)/.test(l) && !/\bpnpm\b|--(?:pasada|estilo|aprobar|gancho)\b/.test(l));
    return lines.slice(-4).join(" ");
  } catch {
    return "";
  }
}

export function createEditorRuns(d: EditorRunsDeps): EditorRuns {
  let activa: string | null = null;
  const ultimas = new Map<string, RunInfo>();

  async function bucle(id: string, estiloPath: string | null, desdePasada: number | undefined, info: RunInfo, ganchoElegido?: number, fino?: boolean): Promise<void> {
    const dir = join(d.exportRoot, id);
    const logPath = join(dir, LOG_NAME);
    const estilo = estiloPath === null ? [] : ["--estilo", estiloPath];
    try {
      // Editing again undoes the owner's approval of the reel: it is a different video now.
      await rm(join(dir, APROBADO_JSON), { force: true });
      // Each run starts a fresh log (the last run stays as editor.log.1) so the file does not grow forever.
      await rename(logPath, `${logPath}.1`).catch(() => undefined);
      let anterior: string | null = null;
      // A fine edit (a word, a keyword, a clip, the hook, a note): one command draws again only what it touched.
      if (fino) {
        await appendFile(logPath, `\n=== ${d.now().toISOString()} fino ===\n`).catch(() => undefined);
        const code = await d.runStep({ id, args: [id, "--fino", ...estilo], logPath });
        if (code !== 0) {
          const cola = await colaDelLog(logPath);
          throw new Error(cola === "" ? "El editor se detuvo con un error. Mira editor.log en la carpeta del proyecto." : cola);
        }
        info.estado = "listo";
        return;
      }
      for (let i = 0; i < MAX_PASOS; i += 1) {
        // A style change over approved passes: the first step redoes from the first affected pass, whatever is "next".
        const reabrir = i === 0 && desdePasada !== undefined;
        // The owner picked another hook of the same plan: the graphics are drawn again with it, then the rest follows.
        const cambiarGancho = i === 0 && ganchoElegido !== undefined && !reabrir;
        const sig: Accion = reabrir ? { accion: "generar", clave: "reabrir" } : cambiarGancho ? { accion: "generar", clave: "gancho" } : await d.siguiente(dir);
        if (sig.accion === "fin") break;
        if (sig.clave === anterior) {
          throw new Error("El editor no avanzó en el último paso. Mira editor.log en la carpeta del proyecto o prueba con otro estilo.");
        }
        anterior = sig.clave;
        const gancho = !reabrir && !cambiarGancho && sig.accion === "aprobar" ? await (d.gancho ?? ganchoPorOmision)(dir) : undefined;
        const args = reabrir ? [id, "--pasada", String(desdePasada), ...estilo] : cambiarGancho ? [id, "--gancho", String(ganchoElegido), ...estilo] : sig.accion === "aprobar" ? [id, "--aprobar", ...(gancho !== undefined ? ["--gancho", String(gancho)] : []), ...estilo] : [id, ...estilo];
        await appendFile(logPath, `\n=== ${d.now().toISOString()} ${sig.accion} ===\n`).catch(() => undefined);
        const code = await d.runStep({ id, args, logPath });
        if (code !== 0) {
          const cola = await colaDelLog(logPath);
          throw new Error(cola === "" ? "El editor se detuvo con un error. Mira editor.log en la carpeta del proyecto." : cola);
        }
        // The first pass was redrawn with the current takes: only now the "hay que rehacer" notice can go.
        if (reabrir) await rm(join(dir, REHACER_JSON), { force: true });
      }
      info.estado = "listo";
    } catch (err) {
      info.estado = "error";
      info.error = err instanceof Error ? err.message : "El editor se detuvo con un error.";
    } finally {
      info.fin = d.now().getTime();
      activa = null;
    }
  }

  return {
    start(id, estiloPath, desdePasada, gancho, fino) {
      if (activa !== null) return { ok: false, ocupado: activa };
      activa = id;
      const info: RunInfo = { id, estado: "corriendo", error: null, inicio: d.now().getTime(), fin: null };
      ultimas.set(id, info);
      try {
        d.runBackground(() => bucle(id, estiloPath, desdePasada, info, gancho, fino));
      } catch (err) {
        activa = null;
        throw err;
      }
      return { ok: true };
    },
    corriendo: () => activa,
    ultima: (id) => ultimas.get(id) ?? null,
  };
}
