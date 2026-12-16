export interface RawWord {
  texto: string;
  inicio: number;
  fin: number;
  /** Mean DTW time of the word's tokens (seconds, relative to the transcribed file); absent without DTW. */
  ancla?: number;
}

export function buildChunkWhisperArgs(a: { modelPath: string; files: string[]; language: string; dtwPreset: string | null; prompt?: string }): string[] {
  return ["-m", a.modelPath, "-l", a.language, ...(a.prompt ? ["--prompt", a.prompt] : []), ...(a.dtwPreset ? ["-dtw", a.dtwPreset, "-nfa"] : []), "-ojf", "-np", ...a.files];
}

const MARKER = /^(\[[^\]]*\]|\([^)]*\)|♪.*)$/u;
const ONLY_PUNCTUATION = /^[\p{P}\p{S}]+$/u;

const SPECIAL_TOKEN = /^\[_.*_\]$/;
const OPENING_MARK = /^[¿¡]+$/;
/** Currency signs, opening brackets and opening quotes: with a space before them they belong to the next word. */
const OPENING_SYMBOL = /^[\p{Sc}\p{Ps}\p{Pi}"'#]+$/u;

/** Turns whisper.cpp's full JSON (one entry per token, with DTW times) into words with times in seconds and a DTW anchor. */
export function parseWhisperTokenJson(json: unknown): RawWord[] {
  const segments = (json as { transcription?: unknown } | null)?.transcription;
  if (!Array.isArray(segments)) throw new Error("La transcripción de whisper tiene un formato inesperado.");
  const words: RawWord[] = [];
  const dtw: number[][] = [];
  for (const segment of segments) {
    if (typeof segment?.text === "string" && MARKER.test(segment.text.trim())) continue;
    const tokens: unknown[] = Array.isArray(segment?.tokens) ? segment.tokens : [];
    let current = false;
    let prefix = "";
    for (const t of tokens as { text?: unknown; offsets?: { from?: unknown; to?: unknown }; t_dtw?: unknown }[]) {
      const raw = typeof t?.text === "string" ? t.text : "";
      const text = raw.trim();
      if (!text || SPECIAL_TOKEN.test(text) || MARKER.test(text)) continue;
      const from = Number(t.offsets?.from);
      const to = Number(t.offsets?.to);
      if (!Number.isFinite(from) || !Number.isFinite(to)) continue;
      if (OPENING_MARK.test(text) || (/^\s/.test(raw) && OPENING_SYMBOL.test(text))) {
        prefix += text;
        continue;
      }
      const last = words[words.length - 1];
      if (ONLY_PUNCTUATION.test(text)) {
        if (last && current) {
          last.texto += text;
          last.fin = Math.max(last.fin, to / 1000);
        }
        continue;
      }
      const anchor = Number(t.t_dtw);
      if (!current || /^\s/.test(raw) || !last || prefix !== "") {
        words.push({ texto: prefix + text, inicio: from / 1000, fin: Math.max(from, to) / 1000 });
        dtw.push([]);
        prefix = "";
        current = true;
      } else {
        last.texto += text;
        last.fin = Math.max(last.fin, to / 1000);
      }
      if (Number.isFinite(anchor) && anchor >= 0) dtw[dtw.length - 1]?.push(anchor / 100);
    }
  }
  return words.map((w, k) => {
    const times = dtw[k] ?? [];
    const out: RawWord = { texto: w.texto, inicio: w.inicio, fin: Math.max(w.inicio, w.fin) };
    if (times.length > 0) out.ancla = times.reduce((a, b) => a + b, 0) / times.length;
    return out;
  });
}
