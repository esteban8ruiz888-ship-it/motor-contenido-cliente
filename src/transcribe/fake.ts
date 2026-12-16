import type { Transcriber } from "./types.ts";

/** Test double: answers from a map keyed by video URL, or from `fallback` when given. Otherwise it throws. */
export function createFakeTranscriber(map: ReadonlyMap<string, string>, fallback?: string): Transcriber {
  return {
    name: "fake",
    async transcribe({ videoUrl }) {
      const text = map.get(videoUrl) ?? fallback;
      if (text === undefined) throw new Error(`sin transcripción de prueba para ${videoUrl}`);
      return text;
    },
  };
}
