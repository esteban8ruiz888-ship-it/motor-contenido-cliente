import { TIMING_DEFAULTS } from "./params.ts";

const STRONG = new Set("aeoáéó");
const ACCENTED_WEAK = new Set("íú");
const VOWELS = new Set("aeiouáéíóúü");

/** Spanish syllable estimate: vowel groups, split by hiatus (two strong vowels, or an accented weak one). */
export function syllables(word: string): number {
  const chars = [...word.toLowerCase()];
  let count = 0;
  let prev: string | null = null;
  for (const ch of chars) {
    if (!VOWELS.has(ch)) {
      prev = null;
      continue;
    }
    if (prev === null) count++;
    else if ((STRONG.has(prev) && STRONG.has(ch)) || ACCENTED_WEAK.has(prev) || ACCENTED_WEAK.has(ch)) count++;
    prev = ch;
  }
  return Math.max(1, count);
}

/** How long a token takes to say, in arbitrary units: syllables plus a little for each letter. */
export function wordWeight(text: string, lettersWeight: number = TIMING_DEFAULTS.lettersWeight): number {
  const letters = (text.match(/\p{L}/gu) ?? []).length;
  const digits = (text.match(/\p{Nd}/gu) ?? []).length;
  if (letters > 0) return syllables(text) + lettersWeight * letters;
  if (digits > 0) return 2 * digits;
  return 1;
}

const PRESETS = new Set(["tiny", "tiny.en", "base", "base.en", "small", "small.en", "medium", "medium.en", "large.v1", "large.v2", "large.v3", "large.v3.turbo"]);

/** The `-dtw` preset whisper.cpp wants for a model file, or null when the name is not one it knows. */
export function dtwPresetFor(modelPath: string): string | null {
  const file = modelPath.split(/[\\/]/).pop() ?? "";
  const m = /^ggml-(.+)\.bin$/.exec(file);
  if (!m) return null;
  const name = (m[1] as string).replace(/-q\d+_[a-z0-9]+$/i, "").replace(/-/g, ".");
  return PRESETS.has(name) ? name : null;
}
