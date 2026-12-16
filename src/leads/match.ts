/** Lowercase and strip diacritics ("SÓFTWARE" -> "software"). */
export function fold(text: string): string {
  return text.normalize("NFD").replace(/\p{M}+/gu, "").toLowerCase();
}

/**
 * The keyword a comment asks for, or null. Case- and accent-insensitive, whole word only
 * ("PH!" matches PH; "graph" and "phone" do not). With several keywords in one comment, the one
 * that appears first in the comment wins. Returns the keyword exactly as given in `keywords`.
 */
export function matchKeyword(text: string, keywords: readonly string[]): string | null {
  const wanted = new Map<string, string>();
  for (const k of keywords) {
    const key = fold(k).trim();
    if (key && !wanted.has(key)) wanted.set(key, k);
  }
  if (wanted.size === 0) return null;
  for (const word of fold(text).match(/[\p{L}\p{N}_]+/gu) ?? []) {
    const hit = wanted.get(word);
    if (hit !== undefined) return hit;
  }
  return null;
}
