import { readFile, rm, stat } from "node:fs/promises";
import { buildChunkWhisperArgs, parseWhisperTokenJson } from "../transcribe/local-words.ts";
import type { RawWord } from "../transcribe/local-words.ts";
import { IDIOMAS } from "./idioma.ts";
import { ProcessError } from "./proc.ts";
import type { RunProcess } from "./proc.ts";
import type { Word } from "./schemas.ts";
import { cargarVocabulario, corregirConVocabulario, promptWhisper } from "./vocabulario.ts";
import type { Vocabulario } from "./vocabulario.ts";

export interface RunTranscription {
  /** files[k] holds the words of input file k, with times relative to that file. */
  files: RawWord[][];
  /** Whether the words carry DTW anchors. */
  dtw: boolean;
}

export interface RunTranscriber {
  name: string;
  transcribeFiles(input: { files: string[]; language: string }): Promise<RunTranscription>;
}

/** What whisper-cli prints when asked to detect the language: «auto-detected language: en (p = 0.97)». */
export function parseIdiomaDetectado(texto: string): { idioma: string; prob: number } | null {
  const m = /auto-detected language:\s*([a-z]{2,3})\s*\(p\s*=\s*([\d.]+)\)/i.exec(texto);
  return m ? { idioma: (m[1] as string).toLowerCase(), prob: Number(m[2]) } : null;
}

/** How sure whisper has to be before we say the voice is not in the chosen language. */
export const PROB_IDIOMA_MIN = 0.85;

/** The voice is clearly in another language than the one chosen: transcribing it would only write invented words. */
export class IdiomaDistintoError extends Error {
  elegido: string;
  detectado: string;
  constructor(elegido: string, detectado: string) {
    const nombre = (id: string) => (IDIOMAS.find((i) => i.id === id)?.nombre ?? id).toLowerCase();
    super(
      `Parece que en este video hablan en ${nombre(detectado)}, pero el idioma elegido es ${nombre(elegido)}. Cambia «Idioma de la voz» en el paso 1 (elige ${nombre(detectado)} o «Que lo detecte solo») y vuelve a editar; así los subtítulos salen con lo que de verdad se dice.`,
    );
    this.name = "IdiomaDistintoError";
    this.elegido = elegido;
    this.detectado = detectado;
  }
}

const NOT_FOUND =
  "No encontré whisper-cli. Instálalo (Mac: brew install whisper.cpp; Windows: baja whisper-cli.exe de whisper.cpp) o indica su ruta en WHISPER_BIN. Guía: docs/transcripcion.md";
const ARGUMENT_PROBLEM = /unknown argument|unrecognized|invalid|-dtw|-nfa/i;

export function createWhisperRunTranscriber(a: {
  run: RunProcess;
  whisperBin: string;
  modelPath: string;
  dtwPreset: string | null;
  timeoutMs?: number;
  /** Names and corrections of the brand. By default `brand/vocabulario.json` (no file, no effect). */
  vocabulario?: Vocabulario;
  /** Before transcribing in a fixed language, ask whisper which language the voice is in (once) and stop if it is clearly another one. */
  detectarIdioma?: boolean;
}): RunTranscriber {
  let idiomaRevisado = false;
  const revisarIdioma = async (files: string[], language: string): Promise<void> => {
    if (!a.detectarIdioma || idiomaRevisado || language === "auto") return;
    idiomaRevisado = true;
    try {
      // The longest piece is the one with the most voice.
      const tamanos = await Promise.all(files.map(async (f) => ({ f, n: (await stat(f).catch(() => ({ size: 0 }))).size })));
      const grande = tamanos.sort((x, y) => y.n - x.n)[0]?.f;
      if (!grande) return;
      const r = await a.run(a.whisperBin, ["-m", a.modelPath, "-f", grande, "-dl"], { timeoutMs: 2 * 60_000 }).catch((e: unknown) => (e instanceof ProcessError ? { stdout: e.message, stderr: e.stderr } : null));
      const d = r ? parseIdiomaDetectado(`${r.stderr}\n${r.stdout}`) : null;
      if (d && d.prob >= PROB_IDIOMA_MIN && d.idioma !== language && IDIOMAS.some((i) => i.id === d.idioma)) throw new IdiomaDistintoError(language, d.idioma);
    } catch (err) {
      if (err instanceof IdiomaDistintoError) throw err;
    }
  };
  const vocab = (): Vocabulario => a.vocabulario ?? cargarVocabulario();
  const call = (files: string[], language: string, dtwPreset: string | null, prompt: string) =>
    a.run(a.whisperBin, buildChunkWhisperArgs({ modelPath: a.modelPath, files, language, dtwPreset, ...(prompt ? { prompt } : {}) }), { timeoutMs: a.timeoutMs ?? 10 * 60_000 });
  /** The words with the vocabulary applied; times (and the DTW anchor of the first word) are kept. */
  const corregir = (words: RawWord[], v: Vocabulario): RawWord[] =>
    corregirConVocabulario(words.map((w, i) => ({ ...w, i }) as Word), v).map(({ i: _i, origen: _o, ...rest }) => rest as RawWord);

  return {
    name: "whisper-runs",
    async transcribeFiles({ files, language }) {
      await revisarIdioma(files, language);
      let usedDtw = a.dtwPreset !== null;
      const v = vocab();
      const prompt = promptWhisper(v);
      try {
        try {
          await call(files, language, a.dtwPreset, prompt);
        } catch (err) {
          if (err instanceof ProcessError && err.notFound) throw new Error(NOT_FOUND);
          if (a.dtwPreset && err instanceof ProcessError && ARGUMENT_PROBLEM.test(`${err.stderr}\n${err.message}`)) {
            usedDtw = false;
            await call(files, language, null, prompt).catch((again) => {
              if (again instanceof ProcessError && again.notFound) throw new Error(NOT_FOUND);
              throw again;
            });
          } else throw err;
        }
        const parsed: RawWord[][] = [];
        for (const file of files) {
          let raw: string;
          try {
            raw = await readFile(`${file}.json`, "utf8");
          } catch {
            throw new Error("whisper no generó el resultado de la transcripción");
          }
          parsed.push(corregir(parseWhisperTokenJson(JSON.parse(raw)), v));
        }
        const dtw = usedDtw && parsed.some((words) => words.some((w) => w.ancla !== undefined));
        return { files: dtw ? parsed : parsed.map((words) => words.map(({ ancla: _ancla, ...rest }) => rest)), dtw };
      } finally {
        await Promise.all(files.map((f) => rm(`${f}.json`, { force: true })));
      }
    },
  };
}
