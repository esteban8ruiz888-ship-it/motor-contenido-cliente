import { copyFile, link, mkdir, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";

// The board of the video editor: every project in one of four columns, worked out from what is on disk.
// The functions here are plain (no server): the routes in editor.ts read the disk and call them.

export type Columna = "por-editar" | "editando" | "para-revisar" | "terminados";

export const COLUMNAS: readonly { id: Columna; nombre: string; ayuda: string }[] = [
  { id: "por-editar", nombre: "Por editar", ayuda: "Faltan tomas o falta darle a «Editar»." },
  { id: "editando", nombre: "Editando", ayuda: "El editor está trabajando en ellos." },
  { id: "para-revisar", nombre: "Para revisar", ayuda: "Ya hay video: míralo y apruébalo o déjale notas." },
  { id: "terminados", nombre: "Terminados", ayuda: "Aprobados por ti." },
];

export interface SenalesProyecto {
  corriendo: boolean;
  aprobado: boolean;
  tieneFinal: boolean;
}

/** The column of a project. Being edited right now wins over everything: even an approved video that is being redone is «Editando». */
export function columnaDe(s: SenalesProyecto): Columna {
  if (s.corriendo) return "editando";
  if (s.aprobado) return "terminados";
  if (s.tieneFinal) return "para-revisar";
  return "por-editar";
}

export interface TarjetaTablero {
  id: string;
  nombre: string;
  columna: Columna;
  /** A video address the card shows its first frame from (the browser draws it; nothing is rendered here), or null. */
  miniatura: string | null;
  /** When something in the project last changed (ms since 1970), or null when unknown. */
  actualizadoMs: number | null;
}

/** The cards in their columns, the most recently touched first (the ones with no date last). */
export function agruparTablero(tarjetas: readonly TarjetaTablero[]): Record<Columna, TarjetaTablero[]> {
  const out: Record<Columna, TarjetaTablero[]> = { "por-editar": [], editando: [], "para-revisar": [], terminados: [] };
  for (const t of tarjetas) out[t.columna].push(t);
  for (const c of COLUMNAS) out[c.id].sort((a, b) => (b.actualizadoMs ?? -1) - (a.actualizadoMs ?? -1) || (a.id < b.id ? -1 : 1));
  return out;
}

/** A name for a project from what the owner typed: lowercase, no accents, letters, digits and dashes. */
export function slugProyecto(nombre: string): string {
  return nombre
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
    .replace(/-+$/g, "");
}

/** The name and folder of a copy: «Casa (copia)», then «Casa (copia 2)»… the first whose folder is free. */
export function idDeCopia(nombre: string, existentes: ReadonlySet<string>): { id: string; nombre: string } {
  const base = slugProyecto(nombre) || "video";
  for (let n = 1; ; n += 1) {
    const id = n === 1 ? `${base}-copia` : `${base}-copia-${n}`;
    if (!existentes.has(id)) return { id, nombre: n === 1 ? `${nombre} (copia)` : `${nombre} (copia ${n})` };
  }
}

async function leerJson(path: string): Promise<Record<string, unknown> | null> {
  try {
    const v: unknown = JSON.parse(await readFile(path, "utf8"));
    return typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

async function escribirJson(path: string, valor: unknown): Promise<void> {
  const tmp = `${path}.tmp`;
  await writeFile(tmp, `${JSON.stringify(valor, null, 2)}\n`);
  await rename(tmp, path);
}

/** The files that are the project's own settings: what the owner chose, not what the editor drew. */
const CONFIG_COPIADA = ["estilo-proyecto.json", "vocabulario.json"];

/**
 * A new project with the same takes and the same settings (takes marked, style, proper names, language) and nothing else:
 * no renders, no progress, no approval. It starts in «Por editar». The takes are linked, not copied (they weigh gigabytes);
 * where the disk cannot link, they are copied.
 */
export async function duplicarProyecto(o: { exportRoot: string; id: string; nombre: string; now: Date }): Promise<{ ok: true; id: string } | { ok: false }> {
  const origen = join(o.exportRoot, o.id);
  if (!(await stat(origen).catch(() => null))?.isDirectory()) return { ok: false };
  const existentes = new Set(await readdir(o.exportRoot).catch(() => [] as string[]));
  let copia = idDeCopia(o.nombre, existentes);
  // The folder is claimed with an exclusive mkdir: two copies asked at once never share one.
  for (;;) {
    try {
      await mkdir(join(o.exportRoot, copia.id));
      break;
    } catch (err) {
      if ((err as { code?: unknown } | null)?.code !== "EEXIST") throw err;
      existentes.add(copia.id);
      copia = idDeCopia(o.nombre, existentes);
    }
  }
  const destino = join(o.exportRoot, copia.id);
  try {
    const tomasOrigen = join(origen, "tomas");
    const tomasDestino = join(destino, "tomas");
    const nombresTomas = await readdir(tomasOrigen).catch(() => [] as string[]);
    if (nombresTomas.length > 0) await mkdir(tomasDestino);
    for (const n of nombresTomas) {
      if (!(await stat(join(tomasOrigen, n)).catch(() => null))?.isFile()) continue;
      await link(join(tomasOrigen, n), join(tomasDestino, n)).catch(() => copyFile(join(tomasOrigen, n), join(tomasDestino, n)));
    }
    const manifest = await leerJson(join(origen, "manifest.json"));
    if (manifest !== null) {
      const takes = (Array.isArray(manifest.takes) ? manifest.takes : []).map((t: unknown) => {
        const toma = typeof t === "object" && t !== null ? (t as Record<string, unknown>) : {};
        const ruta = typeof toma.path === "string" ? toma.path : "";
        // Only the takes of the original's own folder move to the copy's folder; a take that lives elsewhere stays where it is.
        return dirname(ruta.replace(/\\/g, "/")) === join(tomasOrigen).replace(/\\/g, "/") ? { ...toma, path: join(tomasDestino, basename(ruta.replace(/\\/g, "/"))) } : t;
      });
      await escribirJson(join(destino, "manifest.json"), { ...manifest, takes });
    }
    const proyecto = (await leerJson(join(origen, "proyecto.json"))) ?? {};
    await escribirJson(join(destino, "proyecto.json"), { ...proyecto, nombre: copia.nombre, creado: o.now.toISOString() });
    for (const f of CONFIG_COPIADA) if ((await stat(join(origen, f)).catch(() => null))?.isFile()) await copyFile(join(origen, f), join(destino, f));
  } catch (err) {
    await rm(destino, { recursive: true, force: true });
    throw err;
  }
  return { ok: true, id: copia.id };
}
