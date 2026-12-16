import { randomUUID } from "node:crypto";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { encodeWav16 } from "./audio.ts";
import type { EnergyWindows } from "./audio.ts";
import { placeWordsInRun } from "./place-words.ts";
import { CUT_DEFAULTS, TIMING_DEFAULTS } from "./params.ts";
import type { CutParams, TimingParams } from "./params.ts";
import type { RunTranscriber } from "./run-transcriber.ts";
import { fineEnvelope, refineRunEdges, voicedRuns } from "./voice-runs.ts";

export type TimingMethod = "dtw+energia" | "proporcional+energia";

export interface WordTimes {
  palabras: { texto: string; inicio: number; fin: number }[];
  metodo: TimingMethod;
  avisos: string[];
}

/**
 * Whisper makes up text when it is given a click or a breath. In a run too short to hold a sentence, the answer is kept
 * only when it is a single word with as many letters as that much voice can say; anything else is dropped.
 */
function keepPlausible<T extends { texto: string }>(words: T[], run: { inicio: number; fin: number }, timing: TimingParams): T[] {
  const span = run.fin - run.inicio;
  if (span >= timing.shortRunS) return words;
  const letters = (w: T) => w.texto.replace(/[^\p{L}\p{N}]/gu, "").length;
  const most = Math.max(2, Math.ceil(span * timing.shortRunLettersPerS - 1e-9));
  return words.length === 1 && letters(words[0] as T) <= most ? words : [];
}

const SMALL_MODELS = new Set(["tiny", "tiny.en", "base", "base.en"]);

export async function refineWordTimes(
  deps: {
    transcriber: RunTranscriber;
    language: string;
    tmpDir: string;
    dtwPreset: string | null;
    /** File name of the voice model, only used to name it in the warning when it is not recognised. */
    modelFile?: string;
  },
  input: { samples: Int16Array; sampleRate: number; energy: EnergyWindows; durationS: number; cut?: CutParams; timing?: TimingParams },
): Promise<WordTimes> {
  const cut = input.cut ?? CUT_DEFAULTS;
  const timing = input.timing ?? TIMING_DEFAULTS;
  const runs = voicedRuns(input.energy, cut, timing);
  if (runs.length === 0) return { palabras: [], metodo: "proporcional+energia", avisos: [] };

  const audioS = input.samples.length / input.sampleRate;
  const chunks = runs.map((run) => {
    const startMs = Math.round(Math.max(0, run.inicio - timing.chunkPadS) * 1000);
    const endMs = Math.round(Math.min(audioS, run.fin + timing.chunkPadS) * 1000);
    return { run, startMs, durationMs: endMs - startMs, file: join(deps.tmpDir, `chunk-${startMs}-${endMs - startMs}-${randomUUID()}.wav`) };
  });

  await mkdir(deps.tmpDir, { recursive: true });
  try {
    for (const c of chunks) {
      const from = Math.round((c.startMs / 1000) * input.sampleRate);
      const to = Math.round(((c.startMs + c.durationMs) / 1000) * input.sampleRate);
      await writeFile(c.file, encodeWav16(input.samples.slice(from, to), input.sampleRate));
    }
    const result = await deps.transcriber.transcribeFiles({ files: chunks.map((c) => c.file), language: deps.language });

    const env = fineEnvelope(input.samples, input.sampleRate, timing);
    const palabras: WordTimes["palabras"] = [];
    chunks.forEach((c, k) => {
      const offset = c.startMs / 1000;
      const heard = keepPlausible(result.files[k] ?? [], c.run, timing);
      const words = heard.map((w) => (w.ancla === undefined ? { texto: w.texto } : { texto: w.texto, ancla: w.ancla + offset }));
      palabras.push(...placeWordsInRun(words, refineRunEdges(c.run, env, timing), env, timing));
    });

    const avisos: string[] = [];
    if (deps.dtwPreset === null) {
      const named = deps.modelFile ? ` (${deps.modelFile})` : "";
      avisos.push(`No reconozco el modelo de voz${named}, así que los tiempos son aproximados. Usa ggml-small.bin para mejores subtítulos.`);
    } else if (!result.dtw) {
      avisos.push("No pude usar el modo preciso de Whisper; los subtítulos pueden salir con un desfase de una décima de segundo.");
    } else if (SMALL_MODELS.has(deps.dtwPreset)) {
      avisos.push("El modelo de voz es pequeño; los subtítulos pueden salir menos exactos. Para más precisión usa ggml-small.bin.");
    }
    return { palabras, metodo: result.dtw ? "dtw+energia" : "proporcional+energia", avisos };
  } finally {
    await Promise.all(chunks.map((c) => rm(c.file, { force: true })));
  }
}
