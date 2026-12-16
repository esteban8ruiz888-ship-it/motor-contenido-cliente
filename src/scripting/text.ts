const STOP_WORDS = new Set(
  (
    // Spanish
    "el la los las un una unos unas de del al y o u e en a que se por con para su sus es lo como mas pero no si ya te me mi tu le les nos este esta esto eso esa ese son fue ser muy tambien " +
    // English
    "the an and or of to in is are for on with it this that be was were as at by from"
  ).split(" "),
);

/** Lowercase, accent-free, punctuation-free words with stop words removed. */
export function normalizeWords(text: string): string[] {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}+/gu, "")
    .replace(/[^a-z0-9]+/g, " ")
    .split(" ")
    .filter((w) => w !== "" && !STOP_WORDS.has(w));
}

/** Jaccard similarity of the two word sets; 0 when both are empty. */
export function jaccard(a: readonly string[], b: readonly string[]): number {
  const sa = new Set(a);
  const sb = new Set(b);
  if (sa.size === 0 && sb.size === 0) return 0;
  let inter = 0;
  for (const w of sa) if (sb.has(w)) inter++;
  return inter / (sa.size + sb.size - inter);
}

/** Length of the longest run of consecutive identical words present in both lists. */
export function longestSharedRun(a: readonly string[], b: readonly string[]): number {
  let best = 0;
  let prev = new Array<number>(b.length + 1).fill(0);
  for (let i = 1; i <= a.length; i++) {
    const cur = new Array<number>(b.length + 1).fill(0);
    for (let j = 1; j <= b.length; j++) {
      if (a[i - 1] === b[j - 1]) {
        cur[j] = (prev[j - 1] ?? 0) + 1;
        if (cur[j]! > best) best = cur[j]!;
      }
    }
    prev = cur;
  }
  return best;
}

/** Estimated spoken duration in seconds (170 wpm by default: the brisk pace of short reels, same as the validator). */
export function estimateDurationS(text: string, wordsPerMinute = 170): number {
  const words = text.trim() === "" ? 0 : text.trim().split(/\s+/).length;
  return (words / wordsPerMinute) * 60;
}
