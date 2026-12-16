import { createHash } from "node:crypto";
import { copyFile, mkdir, readFile, readdir, rename, writeFile } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import type { EditState } from "./schemas.ts";
import { backupPath } from "./style-import.ts";
import { huellaGraficos, huellaOf, huellaRecorte, huellaSonido, parseEstilo } from "./style.ts";
import type { EstiloVideo } from "./style.ts";

export const ESTILOS_DIR = "brand/estilos";
export const ESTILO_ACTUAL = "actual";

export class EstiloNombreError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EstiloNombreError";
  }
}
export class EstiloNoExisteError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EstiloNoExisteError";
  }
}
export class EstiloYaExisteError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EstiloYaExisteError";
  }
}

const SLUG = /^[a-z0-9][a-z0-9-]{0,39}$/;

/** A preset name as a safe file name: it can never point outside `brand/estilos/` on Mac or Windows. */
export function slugEstilo(nombre: string): string {
  const slug = nombre
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .trim()
    .replace(/[\s_]+/g, "-")
    .replace(/[^a-z0-9-]/g, "")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
  const raro = /[\\/:]|\.\./.test(nombre);
  if (raro || !SLUG.test(slug) || slug === ESTILO_ACTUAL) {
    throw new EstiloNombreError(
      `«${nombre}» no sirve como nombre de estilo. Usa letras, números y guiones (hasta 40), por ejemplo «calma» o «verano-2026». «actual» ya es el nombre de brand/estilo-video.json.`,
    );
  }
  // Windows cannot create these files (any extension). Refused everywhere, so a preset made on a Mac also works on Windows.
  if (RESERVADOS_WINDOWS.test(slug)) {
    throw new EstiloNombreError(`«${nombre}» no sirve como nombre de estilo: Windows reserva ese nombre y no deja crear el archivo. Usa otro, por ejemplo «${slug}-video».`);
  }
  return slug;
}

const RESERVADOS_WINDOWS = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/;

export interface EstiloListado {
  nombre: string;
  ruta: string;
  error: string | null;
}

/** The saved presets, by name. Copies (`*.anterior-*.json`) and other files are never listed; a broken preset is listed with its error. */
export async function listarEstilos(dir: string): Promise<EstiloListado[]> {
  let files: string[];
  try {
    files = await readdir(dir);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw err;
  }
  const out: EstiloListado[] = [];
  for (const f of files.filter((x) => /^[a-z0-9][a-z0-9-]*\.json$/.test(x)).sort()) {
    const ruta = join(dir, f);
    let error: string | null = null;
    try {
      parseEstilo(JSON.parse(await readFile(ruta, "utf8")), ruta);
    } catch (err) {
      error = err instanceof SyntaxError ? "no es un JSON válido" : err instanceof Error ? err.message : String(err);
    }
    out.push({ nombre: f.replace(/\.json$/, ""), ruta, error });
  }
  return out;
}

export interface EstiloBase {
  id: string;
  nombre: string;
  desc: string;
  ruta: string;
}

/** The styles that come with the tool (files in `src/edit/estilos-base/`): ready to use with `--estilo <id>` or one click in the panel. */
export const ESTILOS_BASE: readonly EstiloBase[] = [
  {
    id: "inmobiliaria-claro",
    nombre: "Inmobiliaria (como La Pradera)",
    desc: "Poppins en minúsculas, amarillo y verde, subtítulos chicos y barrido entre tomas",
    ruta: fileURLToPath(new URL("./estilos-base/inmobiliaria-claro.json", import.meta.url)),
  },
  {
    id: "lujo-dorado",
    nombre: "Lujo dorado",
    desc: "Letra de revista en cursiva, dorado y crema, zoom lento entre tomas: propiedades de alta gama",
    ruta: fileURLToPath(new URL("./estilos-base/lujo-dorado.json", import.meta.url)),
  },
  {
    id: "fresco-rapido",
    nombre: "Fresco y rápido",
    desc: "Mayúsculas con rebote, la palabra que dices en amarillo y corte seco: ritmo alto para redes",
    ruta: fileURLToPath(new URL("./estilos-base/fresco-rapido.json", import.meta.url)),
  },
  {
    id: "minimal-blanco-negro",
    nombre: "Minimal blanco y negro",
    desc: "Letra fina y espaciada, subtítulos chicos abajo y fundido tranquilo: sobrio, deja hablar a la casa",
    ruta: fileURLToPath(new URL("./estilos-base/minimal-blanco-negro.json", import.meta.url)),
  },
];

/** A style that comes with the tool, by id. Never reads a path built from the id: only the fixed list above. */
export async function cargarEstiloBase(id: string): Promise<EstiloVideo> {
  const base = ESTILOS_BASE.find((b) => b.id === id);
  if (!base) throw new EstiloNoExisteError(`El estilo «${id}» no existe. Los que trae la herramienta: ${ESTILOS_BASE.map((b) => b.id).join(", ")}.`);
  return parseEstilo(JSON.parse(await readFile(base.ruta, "utf8")), base.ruta);
}

export interface EstiloResuelto {
  nombre: string;
  ruta: string;
  origen: "argumento" | "recordado" | "actual";
}

export async function resolverEstilo(a: {
  arg: string | undefined;
  recordado: string | null;
  dir: string;
  actual: string;
  isFile: (p: string) => boolean;
  list: () => Promise<{ nombre: string; ruta: string }[]>;
}): Promise<EstiloResuelto> {
  const valor = a.arg ?? a.recordado;
  const origen: EstiloResuelto["origen"] = a.arg !== undefined ? "argumento" : "recordado";
  if (valor === undefined || valor === null) return { nombre: ESTILO_ACTUAL, ruta: a.actual, origen: "actual" };
  if (valor === ESTILO_ACTUAL) return { nombre: ESTILO_ACTUAL, ruta: a.actual, origen };
  if (/[\\/]/.test(valor) || /\.json$/i.test(valor) || a.isFile(valor)) {
    if (resolve(valor) === resolve(a.actual)) return { nombre: ESTILO_ACTUAL, ruta: a.actual, origen };
    // A path that is not there is never replaced by the default style in silence.
    if (!a.isFile(valor)) {
      const inicio = origen === "recordado" ? `Este video se editó con el estilo «${valor}», pero ese archivo ya no está.` : `No encuentro el archivo de estilo «${valor}».`;
      throw new EstiloNoExisteError(`${inicio} Revisa la ruta, usa un estilo guardado (pnpm run estilo:guardar --listar) o crea uno con: pnpm run estilo:importar <ficha>.`);
    }
    return { nombre: basename(valor).replace(/\.json$/i, ""), ruta: valor, origen };
  }
  const nombre = slugEstilo(valor);
  const lista = await a.list();
  const hit = lista.find((e) => e.nombre === nombre);
  if (hit) return { nombre, ruta: hit.ruta, origen };
  const base = ESTILOS_BASE.find((b) => b.id === nombre);
  if (base) return { nombre, ruta: base.ruta, origen };
  const hay = [...lista.map((e) => e.nombre), ...ESTILOS_BASE.map((b) => b.id), ESTILO_ACTUAL].join(", ");
  const inicio =
    origen === "recordado"
      ? `Este video se editó con el estilo «${nombre}», pero ya no está en ${ESTILOS_DIR}/.`
      : `No encuentro el estilo «${nombre}».`;
  throw new EstiloNoExisteError(`${inicio} Los que tienes: ${hay}. Para elegir uno: --estilo <nombre>. Para crear uno: pnpm run estilo:guardar <nombre>`);
}

export async function guardarEstilo(a: { nombre: string; desde: string; dir: string; now: Date; reemplazar: boolean }): Promise<{ ruta: string; respaldo: string | null; igual: boolean }> {
  const slug = slugEstilo(a.nombre);
  let text: string;
  try {
    text = await readFile(a.desde, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") throw new EstiloNoExisteError(`No encuentro ${a.desde}, así que no hay estilo que guardar.`);
    throw err;
  }
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error(`${a.desde} no es un JSON válido. Revisa que no falte ninguna coma o comilla.`);
  }
  parseEstilo(json, a.desde);
  const ruta = join(a.dir, `${slug}.json`);
  let actual: string | null = null;
  try {
    actual = await readFile(ruta, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
  }
  if (actual === text) return { ruta, respaldo: null, igual: true };
  let respaldo: string | null = null;
  if (actual !== null) {
    if (!a.reemplazar) {
      throw new EstiloYaExisteError(`Ya tienes un estilo «${slug}» distinto. Para cambiarlo por este: pnpm run estilo:guardar ${slug} --reemplazar (guardo una copia del de antes).`);
    }
    respaldo = backupPath(ruta, a.now);
    await copyFile(ruta, respaldo);
  }
  await mkdir(a.dir, { recursive: true });
  const tmp = `${ruta}.tmp`;
  await writeFile(tmp, text);
  await rename(tmp, ruta);
  return { ruta, respaldo, igual: false };
}

export interface Huellas {
  recorte: string;
  subtitulos: string;
  graficos: string;
  sonido: string;
}

const sha = (s: string) => createHash("sha256").update(s).digest("hex");

/**
 * What each pass was made with. The cutout only counts while it is on; how much of the behind word must stay visible
 * (`recorte.visibleMinimo`) is a rule of the graphics, so it joins their fingerprint only while the cutout is on.
 */
export function huellasDe(e: EstiloVideo): Huellas {
  const activo = e.recorte.activo;
  return {
    recorte: activo ? huellaRecorte(e) : "apagado",
    subtitulos: huellaOf(e),
    graficos: activo ? sha(`${huellaGraficos(e)}\n${e.recorte.visibleMinimo}`) : huellaGraficos(e),
    sonido: huellaSonido(e),
  };
}

function afectadas(a: Huellas, b: Huellas): number[] {
  if (a.recorte !== b.recorte) return [2, 3, 4, 5];
  if (a.subtitulos !== b.subtitulos) return [3, 4, 5];
  if (a.graficos !== b.graficos) return [4, 5];
  if (a.sonido !== b.sonido) return [5];
  return [];
}

/** The passes a style change makes stale, with cascade (redoing a pass redoes every later one). Pass 1 never depends on the style. */
export function pasadasAfectadas(a: EstiloVideo, b: EstiloVideo): number[] {
  return afectadas(huellasDe(a), huellasDe(b));
}

export const EstiloUsadoSchema = z.object({
  version: z.literal(1),
  nombre: z.string().min(1),
  /** Set when the style was a file given by path (not a preset nor `actual`), so the next run finds it again. */
  ruta: z.string().nullable().default(null),
  huellas: z.object({ recorte: z.string(), subtitulos: z.string(), graficos: z.string(), sonido: z.string() }),
  fecha: z.iso.datetime(),
});
export type EstiloUsado = z.infer<typeof EstiloUsadoSchema>;

export function estiloUsadoDe(nombre: string, estilo: EstiloVideo, now: Date, ruta: string | null = null): EstiloUsado {
  return { version: 1, nombre, ruta, huellas: huellasDe(estilo), fecha: now.toISOString() };
}

export class EstiloUsadoDanadoError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EstiloUsadoDanadoError";
  }
}

/** null when the video has no record yet. A damaged record is an error: guessing would skip the mid-video switch check. */
export async function readEstiloUsado(dir: string): Promise<EstiloUsado | null> {
  let raw: string;
  try {
    raw = await readFile(join(dir, "estilo-usado.json"), "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw err;
  }
  let json: unknown = null;
  try {
    json = JSON.parse(raw);
  } catch {
    // handled below as damaged
  }
  const r = EstiloUsadoSchema.safeParse(json);
  if (!r.success) throw new EstiloUsadoDanadoError("estilo-usado.json está dañado: no sé con qué estilo se editó este video, así que no puedo revisar si cambiarlo reabre pasadas que ya aprobaste.");
  return r.data;
}

export async function writeEstiloUsado(dir: string, u: EstiloUsado): Promise<void> {
  await mkdir(dir, { recursive: true });
  const tmp = join(dir, "estilo-usado.json.tmp");
  await writeFile(tmp, `${JSON.stringify(u, null, 2)}\n`);
  await rename(tmp, join(dir, "estilo-usado.json"));
}

const NOMBRES: Record<number, string> = { 2: "recorte", 3: "subtítulos", 4: "gráficos", 5: "sonido" };

export function chequearCambioDeEstilo(a: {
  usado: EstiloUsado | null;
  nombre: string;
  estilo: EstiloVideo;
  state: EditState | null;
  pasadaPedida: number | undefined;
  scriptId: string;
}): { ok: true } | { ok: false; primera: number; reabre: number[]; mensaje: string } {
  if (!a.usado || !a.state || a.nombre === a.usado.nombre) return { ok: true };
  const lista = afectadas(a.usado.huellas, huellasDe(a.estilo));
  const primera = lista[0];
  if (primera === undefined) return { ok: true };
  const estadoDe = (n: number) => a.state?.pasadas[n - 1]?.estado ?? "pendiente";
  // Approved work only exists if some affected pass is approved (a skipped pass 2 does not stop the later ones).
  if (!lista.some((n) => estadoDe(n) === "aprobada")) return { ok: true };
  if (a.pasadaPedida !== undefined && a.pasadaPedida <= primera) return { ok: true };
  const reabre = lista.filter((n) => estadoDe(n) !== "pendiente");
  const viejo = a.usado.ruta ?? a.usado.nombre;
  const mensaje = [
    `Este video se editó con el estilo «${a.usado.nombre}». Con «${a.nombre}» se reabrirían: ${reabre.map((n) => `${NOMBRES[n]} (pasada ${n})`).join(", ")}. Las pasadas de antes se quedan como están.`,
    `Si quieres seguir con «${a.nombre}»: pnpm run edit ${a.scriptId} --estilo ${a.nombre} --pasada ${primera}`,
    ...(primera <= 3 ? ["Ojo: rehacer los subtítulos borra las correcciones que hiciste a mano en subtitulos.json."] : []),
    `Para seguir con el estilo de antes: pnpm run edit ${a.scriptId} --estilo ${viejo}`,
  ].join("\n");
  return { ok: false, primera, reabre, mensaje };
}

/** `pnpm run estilo:guardar --listar`. */
export function describeEstilosLista(lista: EstiloListado[]): string[] {
  return [
    `- ${ESTILO_ACTUAL} (brand/estilo-video.json, el de siempre)`,
    ...lista.map((e) => (e.error === null ? `- ${e.nombre}` : `- ${e.nombre}: no se puede usar (${e.error})`)),
    "Para usar uno en un video: pnpm run edit <id> --estilo <nombre>",
  ];
}
