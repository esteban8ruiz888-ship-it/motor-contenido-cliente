import { PALABRAS_CONECTORAS } from "./piezas/gancho-apilado.ts";
import type { Word } from "./schemas.ts";
import { displayForms, normWord } from "./spoken-numbers.ts";

/** One line of a keyword phrase: `n` spoken words in a row from word `i` (one by default); `chica` is the small line above the big one. */
export interface LineaFrase {
  i: number;
  chica: boolean;
  n?: number;
}

/** Function words that never make a keyword, besides the connectors the hook already knows. */
export const SIN_VALOR: ReadonlySet<string> = new Set([
  ...PALABRAS_CONECTORAS,
  "esta", "este", "esto", "estos", "estas", "ese", "esa", "eso", "aqui", "ahi", "alli", "tiene", "tienes", "tienen", "tengo", "hay", "son", "era", "fue", "ser", "estar", "esta", "estan",
  "muy", "mas", "menos", "tambien", "cada", "todo", "toda", "todos", "todas", "donde", "cuando", "como", "porque", "cual", "quien", "otro", "otra", "otros", "otras", "tras", "hacia",
  "puede", "pueden", "puedes", "poder", "hacer", "vez", "bien", "solo", "asi", "ahora", "hoy", "siempre", "nunca", "mucho", "mucha", "muchos", "muchas", "poco", "pocas", "pocos", "cerca", "lejos", "ademas",
  "propiedad", "propiedades", "cuenta", "cuentan", "contar", "encontramos", "encuentras", "encuentra", "ideal", "adaptar", "combina", "compartir", "contactame", "agendamos", "interesa", "ofrece", "ofrecemos", "permite", "queda", "esta", "estamos", "disponen",
  "nuestro", "nuestra", "nuestros", "nuestras", "tienes", "quieres", "queremos", "vas", "van", "voy", "vamos",
  "cuentas", "cuentes", "presentamos", "presenta", "ubicada", "ubicado", "dentro", "marca", "nivel", "primer", "segundo", "tercer",
]);

const ARTICULOS: ReadonlySet<string> = new Set(["el", "la", "los", "las"]);
/** Adjectives that stand for a thing by themselves with an article («el exterior»). */
const NOMINALES: ReadonlySet<string> = new Set(["exterior", "interior"]);

const ADJETIVOS: ReadonlySet<string> = new Set([
  "exclusivo", "exclusiva", "exclusivos", "exclusivas", "espectacular", "espectaculares", "amplio", "amplia", "amplios", "amplias", "moderno", "moderna", "modernos", "modernas",
  "privado", "privada", "privados", "privadas", "abierto", "abierta", "abiertos", "abiertas", "cerrado", "cerrada", "grande", "grandes", "pequeno", "pequena", "pequenos", "pequenas",
  "nuevo", "nueva", "nuevos", "nuevas", "hermoso", "hermosa", "hermosos", "hermosas", "bonito", "bonita", "completo", "completa", "completos", "completas", "luminoso", "luminosa",
  "tranquilo", "tranquila", "lujoso", "lujosa", "magnifico", "magnifica", "unico", "unica", "verde", "verdes", "exterior", "exteriores", "interior", "interiores", "inferior", "inferiores",
  "superior", "superiores", "integral", "integrales", "principal", "principales", "especial", "especiales", "natural", "naturales", "social", "sociales", "total", "totales",
]);
const SUFIJOS_ADJETIVO = ["ados", "adas", "ado", "ada", "osos", "osas", "oso", "osa", "icos", "icas", "ico", "ica", "ivos", "ivas", "ivo", "iva", "bles", "ble", "iores", "ior", "ales", "al"];

const limpia = (s: string): string => s.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");
const norm = (w: Word | string): string => normWord(limpia(typeof w === "string" ? w : w.texto));

/** An adjective (or a participle used as one): it needs a noun beside it to mean anything. */
export function esModificador(texto: string): boolean {
  const t = normWord(texto);
  if (ADJETIVOS.has(t)) return true;
  return [...t].length >= 6 && SUFIJOS_ADJETIVO.some((s) => t.endsWith(s));
}
/** An adverb in -mente: never shown, alone or with anything. */
const esAdverbio = (texto: string): boolean => normWord(texto).endsWith("mente") && [...normWord(texto)].length >= 7;

const FIN_DE_TRAMO = /[,;:.!?…]["')»]*$/u;
/** The two words are one stretch of speech: no punctuation between them and no long pause. */
const conectada = (a: Word | undefined, b: Word | undefined): b is Word => a !== undefined && b !== undefined && !FIN_DE_TRAMO.test(a.texto.trim()) && b.inicio - a.fin < 0.6;

/** A word that can be shown at all: not a connector or filler, not a number, long enough. */
const esValor = (w: Word): boolean => {
  const t = limpia(w.texto);
  return [...t].length >= 3 && !SIN_VALOR.has(normWord(t)) && !/\p{N}/u.test(t) && displayForms(w.texto).length <= 1;
};
/** A word that can head a phrase: a noun, in practice (not an adjective, an adverb or filler). */
const esCabeza = (w: Word): boolean => esValor(w) && [...norm(w)].length >= 4 && !esModificador(w.texto) && !esAdverbio(w.texto);
const esMayuscula = (w: Word): boolean => /^\p{Lu}/u.test(limpia(w.texto));

/**
 * A short phrase for a spoken word (a keyword is never a bare adjective): the noun with its adjective («cocina» / «integral»), the
 * adjective with its noun («piso» / «inferior»), a complement with «de» («club de» / «golf»), a name with its article («la» /
 * «pradera»). The small line is first, the big one last. Never crosses a comma, a full stop or a long pause. A noun with nothing
 * beside it stands alone; an adjective or adverb with nothing to lean on is `null` (not worth showing).
 */
export function fraseDesde(words: Word[], i: number): LineaFrase[] | null {
  const w = words[i];
  if (!w || !esValor(w) || esAdverbio(w.texto)) return null;
  const prevW = words[i - 1];
  const prev = conectada(prevW, w) ? prevW : undefined;
  const nextW = words[i + 1];
  const next = conectada(w, nextW) ? nextW : undefined;
  const par = (chicaI: number, grandeI: number): LineaFrase[] => [{ i: chicaI, chica: true }, { i: grandeI, chica: false }];

  if (esModificador(w.texto)) {
    if (prev && esCabeza(prev)) return par(i - 1, i);
    if (prev && ARTICULOS.has(norm(prev)) && NOMINALES.has(norm(w))) return par(i - 1, i);
    if (next && esCabeza(next)) return par(i, i + 1);
    return null;
  }
  if (next && esModificador(next.texto) && !esAdverbio(next.texto) && esValor(next)) return par(i, i + 1);
  const despues = words[i + 2];
  if (next && ["de", "del"].includes(norm(next)) && conectada(next, despues) && esCabeza(despues)) return [{ i, n: 2, chica: true }, { i: i + 2, chica: false }];
  if (prev && esModificador(prev.texto) && esValor(prev)) return par(i - 1, i);
  if (prev && ARTICULOS.has(norm(prev)) && esMayuscula(w)) return par(i - 1, i);
  return [{ i, chica: false }];
}

/**
 * The names of places (a capitalised word, or several in a row, that do not open a sentence) as keyword phrases, wherever they are
 * said: «La» / «Pradera», «Ruitoque» / «Golf», «Piedecuesta» / «Santander». A name of four or more words is split in pairs.
 * `nombres` are the proper names of the brand's vocabulary: a word that is one of them counts whatever case Whisper wrote it in
 * (and wherever in the sentence), with the article before it («la pradera»). Only names written with a capital in the vocabulary
 * count, and never an article.
 */
export function lugaresClave(words: Word[], nombres: readonly string[] = []): LineaFrase[][] {
  const salida: LineaFrase[][] = [];
  const conocidos = new Set(
    nombres.flatMap((n) => n.split(/\s+/).filter((t) => /^\p{Lu}/u.test(t)).map(normWord)).filter((t) => [...t].length >= 4 && !ARTICULOS.has(t) && !SIN_VALOR.has(t)),
  );
  const esArticulo = (w: Word) => ARTICULOS.has(norm(w));
  const delVocabulario = (w: Word | undefined): w is Word => w !== undefined && conocidos.has(norm(w));
  const nombre = (w: Word | undefined, siguiente?: Word | undefined): w is Word =>
    w !== undefined && ((esMayuscula(w) && (esArticulo(w) || esValor(w))) || delVocabulario(w) || (esArticulo(w) && delVocabulario(siguiente) && conectada(w, siguiente)));
  const cierraOracion = (w: Word | undefined) => w !== undefined && /[.!?…]["')»]*$/u.test(w.texto.trim());
  let k = 0;
  while (k < words.length) {
    const conocida = delVocabulario(words[k]) || (esArticulo(words[k] as Word) && delVocabulario(words[k + 1]));
    if (((k === 0 || cierraOracion(words[k - 1])) && !conocida) || !nombre(words[k], words[k + 1])) {
      k++;
      continue;
    }
    const corrida = [k];
    while (conectada(words[k], words[k + 1]) && nombre(words[k + 1], words[k + 2])) corrida.push(++k);
    k++;
    // «La Pradera»: the article is the small line when the name that follows is short; a lone article is not a place.
    const conArticulo = corrida.length >= 2 && corrida.length <= 3 && esArticulo(words[corrida[0] as number] as Word);
    const articulo = conArticulo ? (corrida.shift() as number) : undefined;
    if (corrida.length === 1 && esArticulo(words[corrida[0] as number] as Word)) continue;
    if (corrida.length === 1 && articulo === undefined) {
      salida.push([{ i: corrida[0] as number, chica: false }]);
      continue;
    }
    if (articulo !== undefined) {
      salida.push([{ i: articulo, chica: true }, { i: corrida[0] as number, ...(corrida.length > 1 ? { n: corrida.length } : {}), chica: false }]);
      continue;
    }
    // Up to three words make one block; a longer name is split in pairs (an odd last word joins the pair before it).
    const trozos: number[][] = [];
    if (corrida.length <= 3) trozos.push(corrida);
    else {
      for (let p = 0; p < corrida.length; p += 2) trozos.push(corrida.slice(p, p + 2));
      if ((trozos[trozos.length - 1] as number[]).length === 1) (trozos[trozos.length - 2] as number[]).push(...(trozos.pop() as number[]));
    }
    for (const t of trozos) {
      const resta = t.slice(1);
      salida.push([{ i: t[0] as number, chica: true }, { i: resta[0] as number, ...(resta.length > 1 ? { n: resta.length } : {}), chica: false }]);
    }
  }
  return salida;
}

const VERBOS_CONTACTO: ReadonlySet<string> = new Set(["contactame", "contactanos", "escribenos", "escribeme", "llamanos", "llamame", "agendanos", "escribe", "llama"]);

/**
 * The closing call of the reel as a keyword phrase, from what was said: the contact verb (small, with a «y» that follows) and the
 * action after it (big): «contáctame y» / «agendamos». Only among the last twelve words, and only if both are said.
 */
export function llamadaFinal(words: Word[]): LineaFrase[] | null {
  const desde = Math.max(0, words.length - 12);
  for (let i = words.length - 1; i >= desde; i--) {
    const w = words[i] as Word;
    if (!VERBOS_CONTACTO.has(norm(w))) continue;
    const y = words[i + 1];
    const conY = y !== undefined && ["y", "e"].includes(norm(y)) && conectada(w, y);
    const accion = words[i + (conY ? 2 : 1)];
    const previa = conY ? y : w;
    if (!accion || !conectada(previa, accion) || [...norm(accion)].length < 4 || ARTICULOS.has(norm(accion))) return null;
    return [{ i, ...(conY ? { n: 2 } : {}), chica: true }, { i: i + (conY ? 2 : 1), chica: false }];
  }
  return null;
}
