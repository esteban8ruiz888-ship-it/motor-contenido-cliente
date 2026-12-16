import type { Word } from "./schemas.ts";

/** Lower case, no accents, no punctuation: `«Jardín,»` → `jardin`. */
export function normWord(s: string): string {
  return s
    .normalize("NFD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "");
}

const stripEdges = (s: string) => s.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");

const UNITS: Record<string, number> = { uno: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9 };
const TEENS: Record<string, number> = {
  diez: 10, once: 11, doce: 12, trece: 13, catorce: 14, quince: 15, dieciseis: 16, diecisiete: 17, dieciocho: 18, diecinueve: 19, veinte: 20,
  veintiuno: 21, veintiun: 21, veintidos: 22, veintitres: 23, veinticuatro: 24, veinticinco: 25, veintiseis: 26, veintisiete: 27, veintiocho: 28, veintinueve: 29,
};
/** Tens that take «y» and a unit after them: «treinta y cinco», and also «veinte y cinco». */
const TENS: Record<string, number> = { veinte: 20, treinta: 30, cuarenta: 40, cincuenta: 50, sesenta: 60, setenta: 70, ochenta: 80, noventa: 90 };
const HUNDREDS: Record<string, number> = {
  ciento: 100, doscientos: 200, doscientas: 200, trescientos: 300, trescientas: 300, cuatrocientos: 400, cuatrocientas: 400, quinientos: 500, quinientas: 500,
  seiscientos: 600, seiscientas: 600, setecientos: 700, setecientas: 700, ochocientos: 800, ochocientas: 800, novecientos: 900, novecientas: 900,
};
const MILLION = new Set(["millon", "millones"]);
const HALF = new Set(["medio", "media"]);

/** Words that are always part of a number (never «un», «una» or «y», which are also common words). */
const NUMBER_WORDS = new Set([...Object.keys(UNITS), ...Object.keys(TEENS), ...Object.keys(TENS), ...Object.keys(HUNDREDS), "cien", "cero", "mil", ...MILLION]);
/** Words a spoken number may contain once it has started. */
const INSIDE_NUMBER = new Set([...NUMBER_WORDS, "y", "un", ...HALF]);

const isDigits = (s: string) => /^\d[\d.,]*$/.test(s);

function underHundred(t: string[]): number | null {
  if (t.length === 1) return UNITS[t[0] as string] ?? TEENS[t[0] as string] ?? TENS[t[0] as string] ?? null;
  if (t.length === 3 && t[1] === "y") {
    const ten = TENS[t[0] as string];
    const unit = UNITS[t[2] as string];
    return ten !== undefined && unit !== undefined ? ten + unit : null;
  }
  return null;
}

/** A whole sequence of normalised tokens read as one number from 0 to 999, or `null`. «Una» is not a number here (it is also an article). */
export function parseSpanishNumber(tokens: string[]): number | null {
  if (tokens.length === 0) return null;
  if (tokens.length === 1 && tokens[0] === "cero") return 0;
  if (tokens.length === 1 && tokens[0] === "cien") return 100;
  const hundred = HUNDREDS[tokens[0] as string];
  if (hundred === undefined) return underHundred(tokens);
  if (tokens.length === 1) return hundred;
  const rest = underHundred(tokens.slice(1));
  return rest === null ? null : hundred + rest;
}

/** A group from 1 to 999, optionally ending in «y medio» (`2,5`). */
function group(t: string[]): number | null {
  if (t.length >= 3 && t[t.length - 2] === "y" && HALF.has(t[t.length - 1] as string)) {
    const v = parseSpanishNumber(t.slice(0, -2));
    return v === null || v === 0 ? null : v + 0.5;
  }
  const v = parseSpanishNumber(t);
  return v === 0 ? null : v;
}

/** Below a million: «[group] mil [group]» or a group. «mil» alone is 1000; «un mil» is not Spanish. */
function belowMillion(t: string[]): number | null {
  const k = t.indexOf("mil");
  if (k < 0) return group(t);
  if (t.indexOf("mil", k + 1) >= 0) return null;
  const left = t.slice(0, k);
  const right = t.slice(k + 1);
  const l = left.length === 0 ? 1 : group(left);
  const r = right.length === 0 ? 0 : group(right);
  if (l === null || r === null || !Number.isInteger(r)) return null;
  return l * 1000 + r;
}

/** A whole spoken number with «mil» and «millón/millones», or `null`. */
export function parseFullNumber(t: string[]): number | null {
  if (t.length === 0) return null;
  const m = t.findIndex((x) => MILLION.has(x));
  if (m < 0) return t.includes("un") ? null : belowMillion(t);
  if (t.findIndex((x, k) => k > m && MILLION.has(x)) >= 0) return null;
  const left = t.slice(0, m);
  const l = left.length === 1 && left[0] === "un" ? 1 : left.includes("un") ? null : belowMillion(left);
  if (l === null) return null;
  const right = t.slice(m + 1);
  if (right.includes("un")) return null;
  if (right.length === 0) return l * 1_000_000;
  if (right.length === 2 && right[0] === "y" && HALF.has(right[1] as string)) return Number.isInteger(l) ? l * 1_000_000 + 500_000 : null;
  const r = belowMillion(right);
  return r === null || !Number.isInteger(r) ? null : l * 1_000_000 + r;
}

/** `1200` → `1.200`, `2.5` → `2,5`: points for thousands and a comma for decimals. */
export function formatNumber(x: number): string {
  const [int, dec] = String(Math.round(x * 10_000) / 10_000).split(".");
  const grouped = (int as string).replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return dec ? `${grouped},${dec}` : grouped;
}

export interface SpokenFigure {
  /** How the figure is shown. */
  valor: string;
  /** Index of the last word shown as `valor`. */
  hasta: number;
  /** When the figure ends in «mil» or «millones», that last word is shown as its unit (`350 MIL`, `1,2 MILLONES`). */
  unidad?: { texto: string; palabras: number[] };
}

/**
 * The figure that starts at word `i`, read whole: digits as said (`350`, `350.000`, `3,5`), or the longest run of number words
 * with «mil» and «millones» read as one number. How it is shown (the value always equals what was said):
 * - a million or more → in millions, unit MILLONES (`1,2 MILLONES`, `1.200 MILLONES`; `1 MILLÓN`);
 * - ending in «mil» after a number → that number, unit MIL (`350 MIL`);
 * - otherwise → the whole number with points for thousands (`1.200`, `2.500`), and its unit is the word said after it.
 * A percentage (`5%`) is not a figure.
 */
export function readFigure(words: Word[], i: number): SpokenFigure | null {
  const first = words[i];
  if (!first) return null;
  if (first.texto.includes("%")) return null;
  const pegada = first.texto.match(/^(\d[\d.,]*)(?:m2|m²)[^\p{L}\p{N}]*$/iu);
  if (pegada && isDigits(pegada[1] as string)) return { valor: pegada[1] as string, hasta: i, unidad: { texto: "M²", palabras: [i] } };
  const digits = stripEdges(first.texto);
  if (isDigits(digits)) {
    const next = words[i + 1];
    const n = next && !next.texto.includes("%") ? normWord(next.texto) : "";
    if (n === "mil") return { valor: digits, hasta: i, unidad: { texto: "MIL", palabras: [i + 1] } };
    if (MILLION.has(n)) return { valor: digits, hasta: i, unidad: { texto: "MILLONES", palabras: [i + 1] } };
    return { valor: digits, hasta: i };
  }
  const n0 = normWord(first.texto);
  if (!NUMBER_WORDS.has(n0) && n0 !== "un") return null;
  const tokens: string[] = [];
  for (let k = i; k < words.length; k++) {
    if (words[k]!.texto.includes("%")) break;
    const n = normWord(words[k]!.texto);
    if (!INSIDE_NUMBER.has(n)) break;
    tokens.push(n);
  }
  for (let len = tokens.length; len >= 1; len--) {
    const t = tokens.slice(0, len);
    const value = parseFullNumber(t);
    if (value === null) continue;
    const last = i + len - 1;
    const lastWord = t[len - 1] as string;
    if (value >= 1_000_000) {
      if (len === 1) return null;
      const texto = value === 1_000_000 ? "MILLÓN" : "MILLONES";
      return { valor: formatNumber(value / 1_000_000), hasta: last - 1, unidad: { texto, palabras: [last] } };
    }
    if (lastWord === "mil" && len > 1) return { valor: formatNumber(value / 1000), hasta: last - 1, unidad: { texto: "MIL", palabras: [last] } };
    return { valor: formatNumber(value), hasta: last };
  }
  return null;
}

/** A word that belongs to a number: digits or a number word. */
export const numberish = (w: Word | undefined) => !!w && (/\d/.test(w.texto) || NUMBER_WORDS.has(normWord(w.texto)));

/** The units a figure may be shown with, by the way they are said (normalised) → how they are written. */
export const UNIDADES: Record<string, string> = {
  "metros cuadrados": "M²",
  m2: "M²",
  "m²": "M²",
  metros: "METROS",
  habitaciones: "HABITACIONES",
  habitacion: "HABITACIÓN",
  cuartos: "CUARTOS",
  recamaras: "RECÁMARAS",
  banos: "BAÑOS",
  bano: "BAÑO",
  minutos: "MINUTOS",
  minuto: "MINUTO",
  pesos: "PESOS",
  dolares: "DÓLARES",
  anos: "AÑOS",
  ano: "AÑO",
  pisos: "PISOS",
  parqueaderos: "PARQUEADEROS",
  garajes: "GARAJES",
  hectareas: "HECTÁREAS",
  kilometros: "KILÓMETROS",
  cuadras: "CUADRAS",
};

export interface FigureCandidate {
  /** 1-based, in the order they are said. */
  n: number;
  desde: number;
  hasta: number;
  valor: string;
  unidad: { texto: string; palabras: number[] };
  inicio: number;
  fin: number;
}

/** The unit spoken right after word `after`: two words first («metros cuadrados»), then one. */
function unitAfter(words: Word[], after: number): { texto: string; palabras: number[] } | null {
  const a = words[after + 1];
  if (!a) return null;
  const b = words[after + 2];
  if (b) {
    const two = UNIDADES[`${normWord(a.texto)} ${normWord(b.texto)}`];
    if (two !== undefined) return { texto: two, palabras: [after + 1, after + 2] };
  }
  const one = UNIDADES[normWord(a.texto)];
  return one !== undefined ? { texto: one, palabras: [after + 1] } : null;
}

/** The unit of the figure read at `i`: the «mil»/«millones» it ends in, or the unit said right after it. */
export function figureUnit(words: Word[], figure: SpokenFigure): { texto: string; palabras: number[] } | null {
  return figure.unidad ?? unitAfter(words, figure.hasta);
}

/** Where the spoken number that word `i` belongs to starts (walking back over number words and «y» between them). */
export function numberStart(words: Word[], i: number): number {
  let k = i;
  for (;;) {
    if (numberish(words[k - 1]) && !words[k - 1]!.texto.includes("%")) k--;
    else if (normWord(words[k - 1]?.texto ?? "") === "y" && numberish(words[k - 2]) && TENS[normWord(words[k - 2]!.texto)] !== undefined) k -= 2;
    else return k;
  }
}

/**
 * Every figure the speaker said that is followed by a known unit. A figure with no unit is not offered, and neither is one
 * touching more number words it did not read (a safety net: never show part of a number).
 */
export function findFigures(words: Word[]): FigureCandidate[] {
  const out: FigureCandidate[] = [];
  for (let i = 0; i < words.length; i++) {
    const figure = readFigure(words, i);
    if (!figure) continue;
    const unidad = figureUnit(words, figure);
    if (!unidad) {
      i = figure.hasta;
      continue;
    }
    const last = unidad.palabras[unidad.palabras.length - 1] as number;
    const numberEnd = figure.unidad ? last : figure.hasta;
    const touches = numberish(words[i - 1]) || words[i - 1]?.texto.includes("%") || (numberEnd + 1 !== unidad.palabras[0] && numberish(words[numberEnd + 1]));
    if (!touches) out.push({ n: out.length + 1, desde: i, hasta: figure.hasta, valor: figure.valor, unidad, inicio: words[i]!.inicio, fin: words[last]!.fin });
    i = last;
  }
  return out;
}

/** The strings a hook may show for a spoken word: its upper-case text and, for a number word, the numeral. */
export function displayForms(word: string): string[] {
  const text = stripEdges(word).toUpperCase();
  const n = parseSpanishNumber([normWord(word)]);
  return n === null ? [text] : [text, String(n)];
}
