import { readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import type { Word } from "./schemas.ts";
import { normWord } from "./spoken-numbers.ts";

export const VOCABULARIO_PATH = "brand/vocabulario.json";

/**
 * The names and words Whisper hears wrong: `correcciones` maps what it hears to what is right (`"prahera": "pradera"`;
 * a key of several words, `"empiede cuesta"`, joins them); `nombres` are proper names for the transcriber's initial prompt.
 */
export const VocabularioSchema = z
  .object({
    correcciones: z.record(z.string().min(1), z.string().min(1)).default({}),
    nombres: z.array(z.string().min(1)).default([]),
  })
  .strict();
export type Vocabulario = z.infer<typeof VocabularioSchema>;

/**
 * Mishearings of plain Spanish that have nothing to do with a brand: they come with the tool and are always applied, under
 * the brand's own corrections (which win). Only non-words go here, so nothing that was really said can be changed.
 * They are not part of the transcriber's prompt.
 *   «adaptarlo según tus necesidades» is heard as «adaptar los seguntos necesidades».
 */
export const CORRECCIONES_GENERALES: Readonly<Record<string, string>> = { "los seguntos": "según tus", seguntos: "según tus" };

export const VOCABULARIO_VACIO: Vocabulario = { correcciones: {}, nombres: [] };

export function parseVocabulario(json: unknown, archivo = VOCABULARIO_PATH): Vocabulario {
  const r = VocabularioSchema.safeParse(json);
  if (!r.success) {
    const detalle = r.error.issues.map((i) => `${i.path.join(".") || "vocabulario"}: ${i.message}`).join("; ");
    throw new Error(`${archivo} no es un vocabulario válido (${detalle}). Tiene que ser {"correcciones": {"como lo oye": "como es"}, "nombres": ["Nombre"]}.`);
  }
  return r.data;
}

/** Reads the vocabulary of the brand. No file is an empty vocabulary; a broken one is an error that says what is wrong. */
export function cargarVocabulario(ruta = VOCABULARIO_PATH): Vocabulario {
  let crudo: string;
  try {
    crudo = readFileSync(ruta, "utf8");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return VOCABULARIO_VACIO;
    throw e;
  }
  let json: unknown;
  try {
    json = JSON.parse(crudo);
  } catch {
    throw new Error(`${ruta} no es un vocabulario válido (no es un JSON: revisa que no falte una coma o una comilla).`);
  }
  return parseVocabulario(json, ruta);
}

/** The brand's vocabulary plus the one of this project (`<carpeta>/vocabulario.json`, the names typed on the upload screen). A broken project file is ignored. */
export function cargarVocabularioProyecto(dirProyecto: string, rutaMarca = VOCABULARIO_PATH): Vocabulario {
  const marca = cargarVocabulario(rutaMarca);
  let propio: Vocabulario;
  try {
    propio = cargarVocabulario(join(dirProyecto, "vocabulario.json"));
  } catch {
    return marca;
  }
  const vistos = new Set(marca.nombres.map(normWord));
  const nombres = [...marca.nombres];
  for (const n of propio.nombres) if (!vistos.has(normWord(n))) (vistos.add(normWord(n)), nombres.push(n));
  return { correcciones: { ...marca.correcciones, ...propio.correcciones }, nombres };
}

/** The most characters of initial prompt for the transcriber (it reads about 224 tokens). */
const PROMPT_MAX = 500;

/** Initial prompt for Whisper: the proper names and the right spellings, once each. Empty when there is nothing to say. */
export function promptWhisper(v: Vocabulario): string {
  const vistos = new Set<string>();
  const partes: string[] = [];
  for (const t of [...v.nombres, ...Object.values(v.correcciones)]) {
    const k = normWord(t);
    if (k === "" || vistos.has(k)) continue;
    vistos.add(k);
    partes.push(t);
  }
  let out = "";
  for (const p of partes) {
    const next = out === "" ? p : `${out}, ${p}`;
    if (next.length > PROMPT_MAX) break;
    out = next;
  }
  return out;
}

const MAX_CLAVE = 4;
const EDGES = /^([^\p{L}\p{N}]*)(.*?)([^\p{L}\p{N}]*)$/su;

interface Grupo {
  texto: string;
  desde: number;
  hasta: number;
}

/** What replaces `original` (its edges kept): the right word, capitalised when the heard one was. */
function reemplazo(tokens: string[], correcto: string): string {
  const [, pre = "", nucleo = ""] = (tokens[0] as string).match(EDGES) ?? [];
  const [, , , post = ""] = (tokens[tokens.length - 1] as string).match(EDGES) ?? [];
  const mayuscula = /^\p{Lu}/u.test(nucleo) && /^\p{Ll}/u.test(correcto);
  const final = mayuscula ? correcto.charAt(0).toLocaleUpperCase("es") + correcto.slice(1) : correcto;
  // An all-capitals word stays in capitals.
  const todoMay = nucleo.length > 1 && nucleo === nucleo.toLocaleUpperCase("es") && /\p{L}/u.test(nucleo);
  return `${pre}${todoMay ? final.toLocaleUpperCase("es") : final}${post}`;
}

/** The names list as single words long enough to be told apart: «Ruitoque Golf Club» gives «ruitoque». */
function palabrasDeNombres(v: Vocabulario): Map<string, string> {
  const m = new Map<string, string>();
  for (const n of v.nombres) for (const w of n.split(/\s+/)) if (normWord(w).length >= FUZZY_MIN_LEN && !m.has(normWord(w))) m.set(normWord(w), w);
  return m;
}

const FUZZY_MIN_LEN = 5;
/** Conservative on purpose: «arista» (0,29 from «Ariston») stays; «ruitoke» (0,25 from «Ruitoque») does not. */
const FUZZY_MAX_DIST = 0.26;
const VOCALES = /^[aeiou]/;

function levenshtein(a: string, b: string): number {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min((prev[j] as number) + 1, (cur[j - 1] as number) + 1, (prev[j - 1] as number) + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length] as number;
}

/**
 * The name a misheard word most likely was: same first letter (or both vowels: Whisper swaps «a» and «e» at the start),
 * at least 5 letters, normalised edit distance up to 0,26 and the closest name wins. Null when nothing is close enough.
 */
function nombreParecido(token: string, nombres: Map<string, string>): string | null {
  const t = normWord(token);
  if (t.length < FUZZY_MIN_LEN || nombres.has(t)) return null;
  let mejor: { d: number; w: string } | null = null;
  for (const [k, w] of nombres) {
    if (!(k[0] === t[0] || (VOCALES.test(k) && VOCALES.test(t)))) continue;
    const d = levenshtein(t, k) / Math.max(t.length, k.length);
    if (d <= FUZZY_MAX_DIST && (mejor === null || d < mejor.d)) mejor = { d, w };
  }
  return mejor?.w ?? null;
}

/** The corrections found in a list of tokens: each a run of tokens (longest match first) and the text that replaces it. */
function corregirTokens(tokens: string[], v: Vocabulario): Grupo[] {
  const claves = new Map<string, string>();
  for (const [k, val] of [...Object.entries(CORRECCIONES_GENERALES), ...Object.entries(v.correcciones)]) claves.set(k.split(/\s+/).map(normWord).join(" "), val);
  const parecidos = palabrasDeNombres(v);
  const out: Grupo[] = [];
  let i = 0;
  while (i < tokens.length) {
    let hecho = false;
    if (claves.size > 0) {
      for (let len = Math.min(MAX_CLAVE, tokens.length - i); len >= 1 && !hecho; len--) {
        const corte = tokens.slice(i, i + len);
        const correcto = claves.get(corte.map(normWord).join(" "));
        if (correcto !== undefined) {
          out.push({ texto: reemplazo(corte, correcto), desde: i, hasta: i + len - 1 });
          i += len;
          hecho = true;
        }
      }
    }
    if (!hecho && parecidos.size > 0) {
      const w = nombreParecido(tokens[i] as string, parecidos);
      if (w !== null) {
        out.push({ texto: reemplazo([tokens[i] as string], w), desde: i, hasta: i });
        i++;
        hecho = true;
      }
    }
    if (!hecho) {
      out.push({ texto: tokens[i] as string, desde: i, hasta: i });
      i++;
    }
  }
  return out;
}

/**
 * The spoken words with the vocabulary applied: a heard spelling is replaced by the right one (case-, accent- and
 * punctuation-insensitive, the edges kept); a key of several words joins them into one word that spans their time.
 * Pure: the words in, new words out, re-indexed (`i` is the position). Run it right after transcribing, before anything
 * else reads `words.json`.
 */
export function corregirConVocabulario(palabras: Word[], v: Vocabulario): Word[] {
  return corregirTokens(palabras.map((w) => w.texto), v).map((g, k) => {
    const first = palabras[g.desde] as Word;
    const last = palabras[g.hasta] as Word;
    const origen = first.origen && last.origen ? { i: first.origen.i, inicio: first.origen.inicio, fin: last.origen.fin } : first.origen;
    return { ...first, i: k, texto: g.texto, fin: last.fin, ...(origen ? { origen } : {}) };
  });
}

/** A text (a caption, a graphic) with the vocabulary applied, words separated by spaces. */
export function corregirTexto(texto: string, v: Vocabulario): string {
  const tokens = texto.split(/\s+/).filter((t) => t.length > 0);
  return corregirTokens(tokens, v).map((g) => g.texto).join(" ");
}
