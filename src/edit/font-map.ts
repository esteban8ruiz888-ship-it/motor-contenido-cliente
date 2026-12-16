import { open, readdir } from "node:fs/promises";
import { join } from "node:path";

export interface FontFile {
  /** File name, no folder. */
  archivo: string;
  ruta: string;
  carpeta: string;
  familia: string;
  /** `null`: a variable font, which has every weight. */
  peso: number | null;
  cursiva: boolean;
}

export type FontCategory = "sans" | "serif" | "condensada" | "mono" | "manuscrita";

const EXT = /\.(ttf|otf|woff2|woff)$/i;

const WEIGHTS: Record<string, number> = {
  thin: 100,
  extralight: 200,
  ultralight: 200,
  light: 300,
  regular: 400,
  book: 400,
  normal: 400,
  medium: 500,
  semibold: 600,
  demibold: 600,
  bold: 700,
  extrabold: 800,
  ultrabold: 800,
  black: 900,
  heavy: 900,
};
const WEIGHT_NAMES: [number, string][] = [
  [100, "Thin"], [200, "ExtraLight"], [300, "Light"], [400, "Regular"], [500, "Medium"], [600, "SemiBold"], [700, "Bold"], [800, "ExtraBold"], [900, "Black"],
];

export function weightName(peso: number): string {
  return WEIGHT_NAMES.reduce((best, w) => (Math.abs(w[0] - peso) < Math.abs(best[0] - peso) ? w : best))[1];
}

const norm = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]/g, "");

interface StyleWords {
  peso: number | null | undefined;
  cursiva: boolean;
  variable: boolean;
}

/** Reads a style token like `SemiBold`, `BoldItalic`, `Italic` or `Variable`; `null` when it is not a style (it is part of the name). */
function readStyleToken(token: string): StyleWords | null {
  let t = norm(token);
  let cursiva = false;
  if (/italic|oblique/.test(t)) {
    cursiva = true;
    t = t.replace(/italic|oblique/g, "");
  }
  if (t === "variable") return { peso: undefined, cursiva, variable: true };
  if (t === "") return cursiva ? { peso: undefined, cursiva, variable: false } : null;
  const peso = WEIGHTS[t];
  return peso === undefined ? null : { peso, cursiva, variable: false };
}

/** `InstrumentSerif` → `Instrument Serif`, `EBGaramond` → `EB Garamond`, `bricolage grotesque` → `Bricolage Grotesque`. */
function prettyFamily(raw: string): string {
  const spaced = raw
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .replace(/[_\s]+/g, " ")
    .trim();
  return spaced.split(" ").map((w) => (w === w.toLowerCase() ? `${w.charAt(0).toUpperCase()}${w.slice(1)}` : w)).join(" ");
}

export function parseFontFileName(archivo: string): { familia: string; peso: number | null; cursiva: boolean } | null {
  if (!EXT.test(archivo)) return null;
  let base = archivo.replace(EXT, "");
  let variable = /\[[^\]]*\]/.test(base);
  base = base.replace(/\[[^\]]*\]/g, "");
  const tokens = base.split(/[-_ ]+/).filter(Boolean);
  let peso: number | null | undefined;
  let cursiva = false;
  while (tokens.length > 1) {
    const style = readStyleToken(tokens[tokens.length - 1] as string);
    if (!style) break;
    tokens.pop();
    if (style.variable) variable = true;
    if (style.cursiva) cursiva = true;
    if (style.peso !== undefined && peso === undefined) peso = style.peso;
  }
  const familia = prettyFamily(tokens.join(" "));
  if (familia === "") return null;
  return { familia, peso: variable ? null : (peso ?? 400), cursiva };
}

const WOFF2_KNOWN_TAGS = [
  "cmap", "head", "hhea", "hmtx", "maxp", "name", "OS/2", "post", "cvt ", "fpgm", "glyf", "loca", "prep", "CFF ", "VORG", "EBDT", "EBLC", "gasp", "hdmx", "kern",
  "LTSH", "PCLT", "VDMX", "vhea", "vmtx", "BASE", "GDEF", "GPOS", "GSUB", "EBSC", "JSTF", "MATH", "CBDT", "CBLC", "COLR", "CPAL", "SVG ", "sbix", "acnt", "avar",
  "bdat", "bloc", "bsln", "cvar", "fdsc", "feat", "fmtx", "fvar",
];

/** Reads a UIntBase128 (WOFF2); returns the new offset, or -1 when it is malformed. */
function skipBase128(b: Buffer, at: number): number {
  for (let i = 0; i < 5; i++) {
    if (at >= b.length) return -1;
    if (((b[at++] as number) & 0x80) === 0) return at;
  }
  return -1;
}

/** Whether a font file has an `fvar` table (a variable font). Only the table directory is read; anything unreadable counts as "no". */
export function hasFvarTable(b: Buffer): boolean {
  if (b.length < 12) return false;
  const magic = b.toString("latin1", 0, 4);
  if (magic === "wOF2") {
    const n = b.readUInt16BE(12);
    let at = 48;
    for (let i = 0; i < n; i++) {
      if (at >= b.length) return false;
      const flags = b[at++] as number;
      const index = flags & 0x3f;
      let tag: string;
      if (index === 63) {
        tag = b.toString("latin1", at, at + 4);
        at += 4;
      } else {
        tag = WOFF2_KNOWN_TAGS[index] ?? "";
      }
      if (tag === "fvar") return true;
      at = skipBase128(b, at);
      if (at < 0) return false;
      const version = (flags >> 6) & 3;
      const transformed = tag === "glyf" || tag === "loca" ? version === 0 : version !== 0;
      if (transformed) {
        at = skipBase128(b, at);
        if (at < 0) return false;
      }
    }
    return false;
  }
  const isWoff = magic === "wOFF";
  const n = b.readUInt16BE(isWoff ? 12 : 4);
  const start = isWoff ? 44 : 12;
  const size = isWoff ? 20 : 16;
  for (let i = 0; i < n; i++) {
    const at = start + size * i;
    if (at + 4 > b.length) return false;
    if (b.toString("latin1", at, at + 4) === "fvar") return true;
  }
  return false;
}

async function isVariableFile(ruta: string): Promise<boolean> {
  try {
    const handle = await open(ruta, "r");
    try {
      const buf = Buffer.alloc(8192);
      const { bytesRead } = await handle.read(buf, 0, buf.length, 0);
      return hasFvarTable(buf.subarray(0, bytesRead));
    } finally {
      await handle.close();
    }
  } catch {
    return false;
  }
}

export async function listFonts(dirs: string[]): Promise<FontFile[]> {
  const out: FontFile[] = [];
  const seen = new Set<string>();
  for (const dir of dirs) {
    let names: string[];
    try {
      names = (await readdir(dir)).sort();
    } catch {
      continue;
    }
    for (const archivo of names) {
      const parsed = parseFontFileName(archivo);
      if (!parsed || seen.has(archivo.toLowerCase())) continue;
      seen.add(archivo.toLowerCase());
      const ruta = join(dir, archivo);
      // The file name does not always say it (`bricolage-grotesque.woff2` is a variable font): the font's own tables do.
      const peso = parsed.peso !== null && (await isVariableFile(ruta)) ? null : parsed.peso;
      out.push({ archivo, ruta, carpeta: dir, ...parsed, peso });
    }
  }
  return out;
}

const CATEGORIES: Record<string, FontCategory> = {
  ebgaramond: "serif", garamond: "serif", playfairdisplay: "serif", instrumentserif: "serif",
  oswald: "condensada", leaguegothic: "condensada",
  spacemono: "mono", ibmplexmono: "mono", jetbrainsmono: "mono", sourcecodepro: "mono",
};
/** Known families keep their category; anything else counts as sans (poppins, montserrat, inter, sora…). */
export const categoryOf = (familia: string): FontCategory => CATEGORIES[norm(familia)] ?? "sans";

export interface FontRequest {
  nombre: string;
  peso: number;
  categoria: FontCategory;
  /** True when the card asks for the italic cut (the small hook font): italic files come first and no aviso is given for them. */
  cursiva?: boolean;
}

export interface FontChoice {
  font: FontFile;
  /** The weight the `@font-face` must declare: the file's own for a static font, the requested one for a variable font. */
  peso: number;
  avisos: string[];
}

const STYLE_WORDS = new Set([...Object.keys(WEIGHTS), "italic", "oblique", "variable"]);

/** `Montserrat Black` → `Montserrat`; a name that is only style words is kept whole. */
function familyOnly(nombre: string): string {
  const words = nombre.trim().split(/\s+/);
  while (words.length > 1 && STYLE_WORDS.has(norm(words[words.length - 1] as string))) words.pop();
  return words.join(" ");
}

function nearestWeight(files: FontFile[], peso: number, cursiva = false): FontFile {
  const wanted = files.filter((f) => f.cursiva === cursiva);
  const pool = wanted.length > 0 ? wanted : files;
  return pool.reduce((best, f) => {
    const d = (x: FontFile) => (x.peso === null ? 0 : Math.abs(x.peso - peso));
    return d(f) < d(best) ? f : best;
  });
}

/** Whole family names only, compared without case, accents or spaces: `Inter Tight` and `Interstate` are not `Inter`. */
function sameFamily(fonts: FontFile[], wanted: string): FontFile[] {
  const key = norm(wanted);
  return key === "" ? [] : fonts.filter((f) => norm(f.familia) === key);
}

const italicAviso = (f: FontFile, cursiva = false) =>
  f.cursiva === cursiva ? [] : f.cursiva ? [`La letra «${f.familia}» solo viene en cursiva; usé la cursiva.`] : [`La letra «${f.familia}» no viene en cursiva; usé la recta.`];

const finish = (font: FontFile, peso: number, avisos: string[]): FontChoice => ({ font, peso: font.peso === null ? peso : font.peso, avisos });

export function chooseFont(req: FontRequest, fonts: FontFile[]): FontChoice | null {
  if (fonts.length === 0) return null;
  const family = sameFamily(fonts, familyOnly(req.nombre));
  if (family.length > 0) {
    const f = nearestWeight(family, req.peso, req.cursiva);
    const avisos: string[] = [...italicAviso(f, req.cursiva)];
    if (f.peso !== null && Math.abs(f.peso - req.peso) > 100) {
      avisos.push(`La letra «${f.familia}» no tiene el peso ${req.peso} (${weightName(req.peso)}); usé ${weightName(f.peso)}.`);
    }
    return finish(f, req.peso, avisos);
  }
  const sameCategory = fonts.filter((f) => categoryOf(f.familia) === req.categoria);
  const pool = sameCategory.length > 0 ? sameCategory : fonts;
  // A family with an upright file comes first: an italic-only family is the last resort.
  const firstFamily = ((pool.find((x) => x.cursiva === (req.cursiva ?? false)) ?? pool[0]) as FontFile).familia;
  const f = nearestWeight(pool.filter((x) => x.familia === firstFamily), req.peso, req.cursiva);
  const usada = f.peso === null ? `${f.familia}` : `${f.familia} ${weightName(f.peso)}`;
  return finish(f, req.peso, [
    ...italicAviso(f, req.cursiva),
    `La ficha pide la letra «${req.nombre}» y no la tengo. Usé «${usada}», que se parece. Si quieres la original, pon su archivo en brand/recursos/fuentes/ (o indica su carpeta con --fuentes) y vuelve a importar.`,
  ]);
}
