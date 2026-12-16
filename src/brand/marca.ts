import { randomBytes } from "node:crypto";
import { constants } from "node:fs";
import { copyFile, mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { BIBLIOTECA_SUBTITULOS } from "../edit/biblioteca-subtitulos.ts";
import { cargarMarca, MARCA_JSON, parseMarca, type FuenteMarca, type Marca } from "./marca-estilo.ts";
import { VocabularioSchema } from "../edit/vocabulario.ts";

/**
 * «Mi marca»: what the client loads from the panel (colours, letter, logo) and the editor reads without anyone touching
 * files. `brand/marca.json` holds the look, `brand/recursos/logo.<ext>` the logo, `brand/vocabulario.json` the proper
 * names and `brand/cierre.json` the closing card. Everything is optional: no file, no change to the style.
 */

export const LOGO_MAX_BYTES = 250 * 1024;
export const LOGO_TIPOS = { png: "image/png", jpg: "image/jpeg", webp: "image/webp" } as const;
export type LogoExt = keyof typeof LOGO_TIPOS;

export const ETIQUETAS_COLOR = ["Color principal", "Color de apoyo", "Color del texto", "Color de la palabra que dices"] as const;

/** The letters the video styles already support (the subtitle library's), each once. */
export interface FuenteOpcion extends FuenteMarca {
  /** A letter with every weight in one file: the titles can be drawn heavier than the subtitles. */
  variable: boolean;
}
export const FUENTES_MARCA: readonly FuenteOpcion[] = (() => {
  const vistas = new Map<string, FuenteOpcion>();
  for (const p of BIBLIOTECA_SUBTITULOS) {
    const t = p.subtitulos.tipografia;
    if (vistas.has(t.archivo)) continue;
    vistas.set(t.archivo, { familia: t.familia, archivo: t.archivo, peso: t.peso, variable: /Variable|\[wght\]/.test(t.archivo) });
  }
  return [...vistas.values()];
})();

export { cargarMarca, MARCA_JSON, parseMarca };
export type { FuenteMarca, Marca };

export function fuenteMarcaPorArchivo(archivo: string): FuenteMarca | null {
  const f = FUENTES_MARCA.find((x) => x.archivo === archivo);
  return f ? { familia: f.familia, archivo: f.archivo, peso: f.peso } : null;
}

async function escribirAtomico(ruta: string, contenido: string | Buffer): Promise<void> {
  await mkdir(join(ruta, ".."), { recursive: true });
  const tmp = `${ruta}.${randomBytes(4).toString("hex")}.tmp`;
  await writeFile(tmp, contenido);
  await rename(tmp, ruta);
}

export async function guardarMarca(brandDir: string, marca: Marca): Promise<void> {
  const ok = parseMarca(marca);
  await escribirAtomico(join(brandDir, MARCA_JSON), `${JSON.stringify(ok, null, 2)}\n`);
}

// ---------------------------------------------------------------------------------------------------------------------
// Logo
// ---------------------------------------------------------------------------------------------------------------------

/** The kind of picture by its first bytes (the file name the client sends is never trusted), or null. */
export function tipoDeLogo(b: Buffer): LogoExt | null {
  if (b.length >= 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "png";
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "jpg";
  if (b.length >= 12 && b.subarray(0, 4).toString("latin1") === "RIFF" && b.subarray(8, 12).toString("latin1") === "WEBP") return "webp";
  return null;
}

export async function guardarLogo(brandDir: string, bytes: Buffer): Promise<{ ok: true; archivo: string } | { ok: false; mensaje: string }> {
  if (bytes.length === 0) return { ok: false, mensaje: "Elige una imagen para tu logo." };
  if (bytes.length > LOGO_MAX_BYTES) return { ok: false, mensaje: `Tu logo pesa mucho. Sube uno de hasta ${Math.round(LOGO_MAX_BYTES / 1024)} KB (un PNG con fondo transparente suele pesar mucho menos).` };
  const ext = tipoDeLogo(bytes);
  if (ext === null) return { ok: false, mensaje: "Ese archivo no parece una imagen. Sube tu logo en PNG, JPG o WEBP." };
  await quitarLogoArchivos(brandDir);
  const archivo = `logo.${ext}`;
  await escribirAtomico(join(brandDir, "recursos", archivo), bytes);
  return { ok: true, archivo };
}

async function quitarLogoArchivos(brandDir: string): Promise<void> {
  for (const ext of Object.keys(LOGO_TIPOS)) await rm(join(brandDir, "recursos", `logo.${ext}`), { force: true });
}

export async function quitarLogo(brandDir: string): Promise<void> {
  await quitarLogoArchivos(brandDir);
}

export async function leerLogo(brandDir: string, marca: Marca | null): Promise<{ bytes: Buffer; tipo: string } | null> {
  const nombre = marca?.logo ?? null;
  if (nombre === null) return null;
  const ext = /\.(png|jpg|webp)$/.exec(nombre)?.[1] as LogoExt | undefined;
  if (ext === undefined) return null;
  try {
    return { bytes: await readFile(join(brandDir, "recursos", nombre)), tipo: LOGO_TIPOS[ext] };
  } catch {
    return null;
  }
}

/** The logo as a data address, so the closing card carries it inside the page and nothing is fetched or copied. Null when there is none. */
export async function logoComoDatos(brandDir: string): Promise<string | null> {
  const logo = await leerLogo(brandDir, await cargarMarca(brandDir));
  if (!logo || logo.bytes.length > LOGO_MAX_BYTES || tipoDeLogo(logo.bytes) === null) return null;
  return `data:${logo.tipo};base64,${logo.bytes.toString("base64")}`;
}

// ---------------------------------------------------------------------------------------------------------------------
// Proper names (brand/vocabulario.json)
// ---------------------------------------------------------------------------------------------------------------------

/** One name per line, no blanks or repeats, at most 40 names of 60 characters. */
export function nombresDeTexto(texto: string): string[] {
  const vistos = new Set<string>();
  const out: string[] = [];
  for (const l of texto.split(/[\r\n]+/)) {
    const n = l.trim().replace(/\s+/g, " ").slice(0, 60);
    if (n === "" || vistos.has(n.toLowerCase())) continue;
    vistos.add(n.toLowerCase());
    out.push(n);
    if (out.length >= 40) break;
  }
  return out;
}

export async function cargarNombres(brandDir: string): Promise<string[]> {
  try {
    return VocabularioSchema.parse(JSON.parse(await readFile(join(brandDir, "vocabulario.json"), "utf8"))).nombres;
  } catch {
    return [];
  }
}

/** A free name for a copy of `ruta`: `<ruta>.bak`, or a dated one when that is taken (an older copy is never written over). */
async function rutaDeCopia(ruta: string, now: Date): Promise<string> {
  const libre = async (p: string) => !(await stat(p).then(() => true, () => false));
  if (await libre(`${ruta}.bak`)) return `${ruta}.bak`;
  const sello = now.toISOString().replace(/\.\d+Z$/, "").replace(/:/g, "-");
  for (let n = 0; ; n++) {
    const p = `${ruta}.${sello}${n === 0 ? "" : `-${n}`}.bak`;
    if (await libre(p)) return p;
  }
}

/**
 * Saves the names and keeps the corrections that were already there. A vocabulary file that does not read is never
 * written over as if it were empty (that lost every correction the person had saved): a copy stays next to it, the
 * corrections that can still be read are kept, and the notice to show the person comes back. `null`: nothing to say.
 */
export async function guardarNombres(brandDir: string, nombres: string[], now: Date = new Date()): Promise<string | null> {
  const ruta = join(brandDir, "vocabulario.json");
  const crudo = await readFile(ruta, "utf8").catch(() => null);
  let correcciones: Record<string, string> = {};
  let aviso: string | null = null;
  if (crudo !== null) {
    let json: unknown = null;
    try {
      json = JSON.parse(crudo);
    } catch {
      json = null;
    }
    const leido = VocabularioSchema.safeParse(json);
    if (leido.success) correcciones = leido.data.correcciones;
    else {
      const copia = await rutaDeCopia(ruta, now);
      await copyFile(ruta, copia, constants.COPYFILE_EXCL);
      const viejas = typeof json === "object" && json !== null ? (json as { correcciones?: unknown }).correcciones : null;
      if (typeof viejas === "object" && viejas !== null) {
        for (const [k, v] of Object.entries(viejas)) if (k !== "" && typeof v === "string" && v !== "") correcciones[k] = v;
      }
      aviso = `El archivo de tus palabras corregidas (vocabulario.json) tenía un error. Guardé una copia como ${basename(copia)} y seguí con tus nombres${Object.keys(correcciones).length > 0 ? " y las correcciones que sí se podían leer" : ""}.`;
    }
  }
  await escribirAtomico(ruta, `${JSON.stringify({ correcciones, nombres }, null, 2)}\n`);
  return aviso;
}

// ---------------------------------------------------------------------------------------------------------------------
// Closing card (brand/cierre.json)
// ---------------------------------------------------------------------------------------------------------------------

export interface CierreForm {
  activo: boolean;
  nombre: string;
  telefono: string;
  instagram: string;
  lema: string;
}

export const CIERRE_LIMITES = { nombre: 40, telefono: 24, instagram: 31, lema: 40 } as const;

/** The instagram handle as «@usuario»; an empty field stays empty. */
export function normalizarInstagram(s: string): string {
  const t = s.trim().replace(/^https?:\/\/(www\.)?instagram\.com\//i, "").replace(/[/?#].*$/, "").replace(/^@+/, "");
  return t === "" ? "" : `@${t}`;
}

export function cierreDeFormulario(f: Record<string, string | null>): CierreForm {
  const t = (k: string, max: number) => (f[k] ?? "").trim().replace(/\s+/g, " ").slice(0, max);
  return {
    activo: f.activo === "on" || f.activo === "1",
    nombre: t("nombre", CIERRE_LIMITES.nombre),
    telefono: t("telefono", CIERRE_LIMITES.telefono),
    instagram: normalizarInstagram(t("instagram", 60)).slice(0, CIERRE_LIMITES.instagram),
    lema: t("lema", CIERRE_LIMITES.lema),
  };
}

/**
 * Saves the card. `cierre.json` is only written when there is something to write: no file plus an empty, switched-off
 * form writes nothing (no file means no card, and saving the colours must not leave a «card off» file behind), and a
 * form equal to what the file already says leaves the file alone. Returns whether it wrote.
 */
export async function guardarCierre(brandDir: string, f: CierreForm): Promise<boolean> {
  const campos = ["nombre", "telefono", "instagram", "lema"] as const;
  const existe = await stat(join(brandDir, "cierre.json")).then(() => true, () => false);
  if (!existe && !f.activo && campos.every((k) => f[k] === "")) return false;
  if (existe) {
    const actual = await cargarCierreForm(brandDir);
    if (actual.activo === f.activo && campos.every((k) => actual[k] === f[k])) return false;
  }
  // Only what was filled in is written: an empty field never becomes a line of the card.
  const json: Record<string, string | boolean> = { activo: f.activo };
  for (const k of ["nombre", "telefono", "instagram", "lema"] as const) if (f[k] !== "") json[k] = f[k];
  await escribirAtomico(join(brandDir, "cierre.json"), `${JSON.stringify(json, null, 2)}\n`);
  return true;
}

export async function cargarCierreForm(brandDir: string): Promise<CierreForm> {
  const vacio: CierreForm = { activo: false, nombre: "", telefono: "", instagram: "", lema: "" };
  try {
    const j = JSON.parse(await readFile(join(brandDir, "cierre.json"), "utf8")) as Record<string, unknown>;
    const s = (k: string) => (typeof j[k] === "string" ? (j[k] as string) : "");
    return { activo: j.activo === true, nombre: s("nombre"), telefono: s("telefono"), instagram: s("instagram"), lema: s("lema") };
  } catch {
    return vacio;
  }
}
