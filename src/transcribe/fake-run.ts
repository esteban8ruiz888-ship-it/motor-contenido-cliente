import type { RunTranscriber } from "../edit/run-transcriber.ts";
import type { RawWord } from "./local-words.ts";

const CHUNK_NAME = /chunk-(\d+)-(\d+)(?:-[^/\\]*)?\.wav$/;

/**
 * Test double for the per-run transcriber. `words` are in absolute take seconds. Each input file must be called
 * `chunk-<offsetMs>-<durationMs>[-anything].wav`: the fake returns the words whose midpoint falls inside that
 * stretch, with times made relative to the file start.
 */
export function createFakeRunTranscriber(a: { words: RawWord[]; dtw?: boolean }): RunTranscriber & { calls: { files: string[]; language: string }[] } {
  const calls: { files: string[]; language: string }[] = [];
  const dtw = a.dtw !== false;
  return {
    name: "fake-runs",
    calls,
    async transcribeFiles(input) {
      calls.push({ files: [...input.files], language: input.language });
      const files = input.files.map((file) => {
        const m = CHUNK_NAME.exec(file);
        if (!m) return [];
        const offset = Number(m[1]) / 1000;
        const end = offset + Number(m[2]) / 1000;
        return a.words
          .filter((w) => (w.inicio + w.fin) / 2 >= offset && (w.inicio + w.fin) / 2 <= end)
          .map((w) => {
            const rel: RawWord = { texto: w.texto, inicio: w.inicio - offset, fin: w.fin - offset };
            if (dtw && w.ancla !== undefined) rel.ancla = w.ancla - offset;
            return rel;
          });
      });
      return { files, dtw };
    },
  };
}
