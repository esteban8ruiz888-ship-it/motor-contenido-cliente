import type { Word } from "./schemas.ts";
import type { EstiloVideo } from "./style.ts";
import { cabeEnUnaLinea, displayText, fitFontPx } from "./subtitle-text.ts";
import type { Vocabulario } from "./vocabulario.ts";

export interface SubtitleEvent {
  id: number;
  texto: string;
  /** The `Word.i` of every word this caption covers. */
  palabras: number[];
  inicio: number;
  fin: number;
  fontPx: number;
  /** Shown in the style's keyword colour (see `estilo.subtitulos.acento`). */
  clave: boolean;
}

export interface SubtitleBuild {
  eventos: SubtitleEvent[];
  /** Words that are only punctuation: not shown, but reported. */
  omitidas: number[];
  /** How many words share a caption with another word. */
  fusionadas: number;
}

/** Shortest caption that still lasts one frame at 30 fps or more. */
const MIN_EVENT_S = 0.04;

interface Item {
  i: number;
  texto: string;
  inicio: number;
  fin: number;
  /** The spoken word ends a sentence (. ! ? …). */
  cierra: boolean;
  /** The spoken word has a digit in it. */
  cifra: boolean;
}
interface Draft {
  texto: string;
  palabras: number[];
  inicio: number;
  fin: number;
}

const SENTENCE_END = /[.!?…]["”’')\]»]*\s*$/u;

const lettersOf = (texto: string): number => texto.replace(/[^\p{L}\p{N}]/gu, "").length;

/**
 * One caption per word: it appears when the word starts and stays until the next word starts, never longer than
 * `palabra.maxS` and never past the end of its voice plus `palabra.sostenS`. Only a short word (`palabraCortaLetras`
 * letters or fewer) that is too quick to read (`legibleS`) shares a caption: with the word after it, or, at the end of a
 * phrase, with the word before it. A caption has at most `maxPorTrozo` words and captions never overlap.
 */
export function buildSubtitleEvents(words: Word[], duracionS: number, estilo: EstiloVideo, vocab?: Vocabulario): SubtitleBuild {
  const { palabra, tipografia, modo, frase, acento } = estilo.subtitulos;
  const maxS = modo === "frase" ? frase.maxS : palabra.maxS;
  const items: Item[] = [];
  const byIndex = new Map<number, Item>();
  const omitidas: number[] = [];
  for (const w of words) {
    const texto = displayText(w.texto, tipografia.letras, vocab);
    if (texto === "") omitidas.push(w.i);
    else items.push({ i: w.i, texto, inicio: w.inicio, fin: w.fin, cierra: SENTENCE_END.test(w.texto), cifra: /\d/.test(w.texto) });
  }
  for (const it of items) byIndex.set(it.i, it);

  // (2) which words share a caption
  const quick = (k: number): boolean => {
    const it = items[k] as Item;
    const next = items[k + 1];
    const own = Math.min(next ? next.inicio : Number.POSITIVE_INFINITY, it.fin) - it.inicio;
    return own < palabra.legibleS && lettersOf(it.texto) <= palabra.palabraCortaLetras;
  };
  const endsPhrase = (k: number): boolean => {
    const next = items[k + 1];
    return !next || next.inicio > (items[k] as Item).fin + palabra.sostenS;
  };
  const groupShortWords = (): Item[][] => {
    const groups: Item[][] = [];
    for (let k = 0; k < items.length; ) {
      const start = k;
      const group = [items[k] as Item];
      while (quick(k) && !endsPhrase(k) && group.length < palabra.maxPorTrozo) {
        k++;
        group.push(items[k] as Item);
      }
      k++;
      const prev = groups[groups.length - 1];
      const last = group[group.length - 1] as Item;
      const joinsPrevious =
        group.length === 1 && prev !== undefined && prev.length < palabra.maxPorTrozo && quick(start) && endsPhrase(start) &&
        group[0]!.inicio <= (prev[prev.length - 1] as Item).fin + palabra.sostenS;
      if (joinsPrevious) prev.push(last);
      else groups.push(group);
    }
    return groups;
  };

  const groups: Item[][] = modo === "frase" ? groupPhrases(items, frase, palabra.sostenS, (t) => cabeEnUnaLinea(t, estilo)) : groupShortWords();

  // (3) start times: strictly increasing, so no caption is born with no length
  const latestStart = Math.max(0, duracionS - MIN_EVENT_S);
  let kept = groups.length;
  while (kept > 0 && kept * MIN_EVENT_S > duracionS + 1e-9) {
    kept--;
    for (const it of groups[kept] as Item[]) omitidas.push(it.i);
  }
  groups.length = kept;
  const starts = groups.map((g) => Math.min(Math.max(0, (g[0] as Item).inicio - palabra.adelantoS), latestStart));
  for (let k = 1; k < starts.length; k++) starts[k] = Math.max(starts[k] as number, (starts[k - 1] as number) + MIN_EVENT_S);
  for (let k = starts.length - 1; k >= 0; k--) {
    const ceiling = k + 1 < starts.length ? (starts[k + 1] as number) - MIN_EVENT_S : latestStart;
    starts[k] = Math.min(starts[k] as number, ceiling);
  }

  // (4) end times
  const drafts: Draft[] = groups.map((g, k) => {
    const inicio = starts[k] as number;
    const lastFin = (g[g.length - 1] as Item).fin;
    const limit = k + 1 < groups.length ? (starts[k + 1] as number) : duracionS;
    const fin = Math.min(limit, duracionS, inicio + maxS, Math.max(lastFin + palabra.sostenS, inicio + MIN_EVENT_S));
    return { texto: g.map((x) => x.texto).join(" "), palabras: g.map((x) => x.i), inicio, fin };
  });

  const keyOf = (d: Draft) => !!acento?.cifras && d.palabras.some((i) => byIndex.get(i)?.cifra);
  const eventos: SubtitleEvent[] = drafts.map((d, id) => ({ id, ...d, fontPx: fitFontPx(d.texto, estilo), clave: keyOf(d) }));
  const fusionadas = eventos.reduce((n, e) => n + (e.palabras.length > 1 ? e.palabras.length : 0), 0);
  return { eventos, omitidas: omitidas.sort((a, b) => a - b), fusionadas };
}

/**
 * Phrase mode: consecutive words share a caption up to `maxPalabras`. A caption ends at the end of a sentence, at a pause
 * longer than `sostenS`, before it would stay up longer than `maxS`, or before it would not fit one line. Every word belongs to exactly one caption.
 */
function groupPhrases(items: Item[], frase: { maxPalabras: number; maxS: number }, sostenS: number, cabe: (texto: string) => boolean): Item[][] {
  return repararFinales(agruparFrases(items, frase, sostenS, cabe), frase, sostenS, cabe);
}

/**
 * Words a caption should not end on (nor be alone): the reader needs the word they lead into. Articles, prepositions,
 * conjunctions and possessives/demonstratives that need a noun. «a e o u lo te se me le su mi tu» can end a phrase
 * («uno o dos», «dímelo», «ven a verlo»), so they are not here.
 */
const PALABRAS_FUNCIONALES = new Set([
  "de", "del", "con", "y", "en", "que", "la", "el", "los", "las", "un", "una", "por", "para", "al",
  "unos", "unas", "sus", "mis", "tus", "les", "este", "esta", "estos", "estas", "ese", "esa", "esos", "esas",
  "sin", "sobre", "entre", "hasta", "desde", "pero", "como", "muy", "sino", "durante", "hacia", "según", "cada", "ni",
]);
/** True for a word a caption should not end on or stand alone as (de, con, y, la…). */
export const esPalabraFuncional = (texto: string): boolean => PALABRAS_FUNCIONALES.has(texto.toLowerCase().replace(/[^\p{L}]/gu, ""));
const esFuncional = (it: Item): boolean => esPalabraFuncional(it.texto);

/**
 * A caption that ends on a function word (de, con, y, la…) hands that word to the caption after it; a function word alone
 * joins its neighbour (the next one first). A tail word does not cross a pause (a breath is a real boundary); a lone one may. Only when the result still respects `maxPalabras`, `maxS` and one line; otherwise it stays.
 */
function repararFinales(groups: Item[][], frase: { maxPalabras: number; maxS: number }, sostenS: number, cabe: (texto: string) => boolean): Item[][] {
  const ok = (g: Item[]): boolean => g.length <= frase.maxPalabras && (g[g.length - 1] as Item).fin - (g[0] as Item).inicio <= frase.maxS && cabe(g.map((x) => x.texto).join(" "));
  let cambio = true;
  for (let vuelta = 0; cambio && vuelta < 50; vuelta++) {
    cambio = false;
    for (let k = 0; k < groups.length; k++) {
      const g = groups[k] as Item[];
      const last = g[g.length - 1];
      if (last === undefined || !esFuncional(last) || last.cierra) continue;
      const next = groups.slice(k + 1).find((x) => x.length > 0);
      const cruzaPausa = next !== undefined && next[0]!.inicio > last.fin + sostenS;
      if (next && (g.length === 1 || !cruzaPausa) && ok([last, ...next])) {
        next.unshift(last);
        g.pop();
        cambio = true;
      } else if (next && (g.length === 1 || !cruzaPausa) && pasarCola(groups, k, ok, sostenS)) {
        cambio = true;
      } else if (g.length === 1) {
        const prev = groups.slice(0, k).reverse().find((x) => x.length > 0);
        if (prev && !(prev[prev.length - 1] as Item).cierra && ok([...prev, last])) {
          prev.push(last);
          g.pop();
          cambio = true;
        }
      }
    }
  }
  return groups.filter((g) => g.length > 0);
}

/**
 * The next caption is full: the connector goes in anyway and what no longer fits at the end of it runs on to the caption after it
 * (never across a pause or the end of a sentence). All or nothing: if some caption in the chain cannot take it, nothing moves.
 */
function pasarCola(groups: Item[][], k: number, ok: (g: Item[]) => boolean, sostenS: number): boolean {
  const copia = groups.map((g) => [...g]);
  const conector = (copia[k] as Item[]).pop() as Item;
  let j = copia.findIndex((g, x) => x > k && g.length > 0);
  if (j < 0) return false;
  (copia[j] as Item[]).unshift(conector);
  while (!ok(copia[j] as Item[])) {
    const cur = copia[j] as Item[];
    const sobra = cur[cur.length - 1] as Item;
    if (cur.length <= 1 || sobra.cierra) return false;
    const sig = copia.findIndex((g, x) => x > j && g.length > 0);
    if (sig < 0) copia.push([sobra]);
    else {
      const dest = copia[sig] as Item[];
      if ((dest[0] as Item).inicio > sobra.fin + sostenS) return false;
      dest.unshift(sobra);
    }
    cur.pop();
    j = sig < 0 ? copia.length - 1 : sig;
  }
  const forma = (gs: Item[][]) => gs.filter((g) => g.length > 0).map((g) => g.map((x) => x.i).join(",")).join("|");
  if (forma(copia) === forma(groups)) return false;
  groups.splice(0, groups.length, ...copia);
  return true;
}

function agruparFrases(items: Item[], frase: { maxPalabras: number; maxS: number }, sostenS: number, cabe: (texto: string) => boolean): Item[][] {
  const groups: Item[][] = [];
  let group: Item[] = [];
  for (const it of items) {
    const prev = group[group.length - 1];
    const closes =
      prev !== undefined &&
      (group.length >= frase.maxPalabras || prev.cierra || it.inicio > prev.fin + sostenS || it.fin - (group[0] as Item).inicio > frase.maxS || !cabe([...group, it].map((x) => x.texto).join(" ")));
    if (closes) {
      groups.push(group);
      group = [];
    }
    group.push(it);
  }
  if (group.length > 0) groups.push(group);
  return groups;
}
