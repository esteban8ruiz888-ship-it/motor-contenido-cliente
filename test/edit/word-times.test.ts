import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { energyWindows } from "../../src/edit/audio.ts";
import type { Interval } from "../../src/edit/interval.ts";
import type { RunTranscriber } from "../../src/edit/run-transcriber.ts";
import { refineWordTimes } from "../../src/edit/word-times.ts";
import { createFakeRunTranscriber } from "../../src/transcribe/fake-run.ts";

const iv = (inicio: number, fin: number) => ({ inicio, fin });
const RATE = 16000;

function samplesOf(durationS: number, loud: Interval[]): Int16Array {
  const out = new Int16Array(Math.round(durationS * RATE));
  for (let i = 0; i < out.length; i++) {
    const t = i / RATE;
    if (loud.some((l) => t >= l.inicio && t < l.fin)) out[i] = 8000;
  }
  return out;
}

function inputOf(durationS: number, loud: Interval[]) {
  const samples = samplesOf(durationS, loud);
  return { samples, sampleRate: RATE, energy: energyWindows(samples, RATE), durationS };
}

const LOUD = [iv(1, 2.2), iv(5, 6)];
const WORDS = [
  { texto: "una", inicio: 1.05, fin: 1.4, ancla: 1.25 },
  { texto: "casa", inicio: 1.45, fin: 1.8, ancla: 1.7 },
  { texto: "grande", inicio: 1.85, fin: 2.15, ancla: 2.0 },
  { texto: "si", inicio: 5.05, fin: 5.3, ancla: 5.15 },
  { texto: "claro", inicio: 5.4, fin: 5.9, ancla: 5.65 },
];

describe("refineWordTimes", () => {
  let tmp: string;
  beforeEach(async () => {
    tmp = await mkdtemp(join(tmpdir(), "wt-"));
  });
  afterEach(async () => {
    await rm(tmp, { recursive: true, force: true });
  });
  const deps = (transcriber: RunTranscriber, dtwPreset: string | null = "small") => ({ transcriber, language: "es", tmpDir: tmp, dtwPreset });

  it("una llamada con una zona por cada tramo de voz; las palabras quedan dentro de la voz y en orden", async () => {
    const transcriber = createFakeRunTranscriber({ words: WORDS });
    const r = await refineWordTimes(deps(transcriber), inputOf(7, LOUD));
    expect(r.palabras.map((w) => w.texto)).toEqual(["una", "casa", "grande", "si", "claro"]);
    expect(transcriber.calls).toHaveLength(1);
    expect(transcriber.calls[0]?.files).toHaveLength(2);
    for (const w of r.palabras) {
      const inside = LOUD.some((l) => w.inicio >= l.inicio - 0.02 && w.fin <= l.fin + 0.02);
      expect(inside).toBe(true);
      expect(w.inicio >= 2.2 && w.inicio < 5).toBe(false);
    }
    for (let k = 1; k < r.palabras.length; k++) expect(r.palabras[k]?.inicio as number).toBeGreaterThan(r.palabras[k - 1]?.inicio as number);
    expect(r.metodo).toBe("dtw+energia");
    expect(r.avisos).toEqual([]);
    expect(await readdir(tmp)).toEqual([]);
  });

  it("borra los archivos temporales también cuando el transcriptor falla", async () => {
    const boom: RunTranscriber = {
      name: "boom",
      async transcribeFiles() {
        throw new Error("boom");
      },
    };
    await expect(refineWordTimes(deps(boom), inputOf(7, LOUD))).rejects.toThrow("boom");
    expect(await readdir(tmp)).toEqual([]);
  });

  it("una palabra corta y aislada («sí», 0,15 s) llega a Whisper y queda en las palabras", async () => {
    const transcriber = createFakeRunTranscriber({ words: [{ texto: "sí", inicio: 2.0, fin: 2.15, ancla: 2.07 }] });
    const r = await refineWordTimes(deps(transcriber), inputOf(6, [iv(2, 2.15)]));
    expect(r.palabras.map((w) => w.texto)).toEqual(["sí"]);
  });

  it("un ruido corto en el que Whisper inventa texto no crea palabras", async () => {
    const invented = createFakeRunTranscriber({
      words: [
        { texto: "Gracias", inicio: 2.0, fin: 2.05, ancla: 2.02 },
        { texto: "por", inicio: 2.05, fin: 2.1, ancla: 2.07 },
        { texto: "ver", inicio: 2.1, fin: 2.15, ancla: 2.12 },
      ],
    });
    expect((await refineWordTimes(deps(invented), inputOf(6, [iv(2, 2.15)]))).palabras).toEqual([]);
    const oneLong = createFakeRunTranscriber({ words: [{ texto: "Suscríbete", inicio: 2.0, fin: 2.12, ancla: 2.06 }] });
    expect((await refineWordTimes(deps(oneLong), inputOf(6, [iv(2, 2.12)]))).palabras).toEqual([]);
  });

  it("una zona corta sin ninguna palabra transcrita no deja nada", async () => {
    const transcriber = createFakeRunTranscriber({ words: [] });
    expect((await refineWordTimes(deps(transcriber), inputOf(6, [iv(2, 2.15)]))).palabras).toEqual([]);
  });

  it("sin voz no hay palabras y no se llama a Whisper", async () => {
    const transcriber = createFakeRunTranscriber({ words: WORDS });
    const r = await refineWordTimes(deps(transcriber), inputOf(7, []));
    expect(r.palabras).toEqual([]);
    expect(transcriber.calls).toHaveLength(0);
  });

  it("una palabra que Whisper dejó en el relleno de la zona se coloca dentro de la voz, nunca en el silencio", async () => {
    const transcriber = createFakeRunTranscriber({ words: [...WORDS, { texto: "tarde", inicio: 2.28, fin: 2.34, ancla: 2.3 }] });
    const r = await refineWordTimes(deps(transcriber), inputOf(7, LOUD));
    const tarde = r.palabras.find((w) => w.texto === "tarde");
    expect(tarde).toBeDefined();
    expect(tarde?.inicio as number).toBeLessThan(2.2);
    expect(tarde?.fin as number).toBeLessThanOrEqual(2.2 + 1e-9);
  });

  it("una palabra que Whisper puso en medio del silencio (fuera de toda zona) no entra y no rompe nada", async () => {
    const transcriber = createFakeRunTranscriber({ words: [...WORDS, { texto: "fantasma", inicio: 4.4, fin: 4.6, ancla: 4.5 }] });
    const r = await refineWordTimes(deps(transcriber), inputOf(7, LOUD));
    expect(r.palabras.map((w) => w.texto)).toEqual(["una", "casa", "grande", "si", "claro"]);
  });

  it("si Whisper no pudo dar anclas el método es proporcional y avisa", async () => {
    const r = await refineWordTimes(deps(createFakeRunTranscriber({ words: WORDS, dtw: false })), inputOf(7, LOUD));
    expect(r.metodo).toBe("proporcional+energia");
    expect(r.avisos).toEqual(["No pude usar el modo preciso de Whisper; los subtítulos pueden salir con un desfase de una décima de segundo."]);
    expect(r.palabras).toHaveLength(5);
  });

  it("un modelo que no reconoce avisa que los tiempos son aproximados", async () => {
    const d = { ...deps(createFakeRunTranscriber({ words: WORDS, dtw: false }), null), modelFile: "mi-modelo.bin" };
    const r = await refineWordTimes(d, inputOf(7, LOUD));
    expect(r.metodo).toBe("proporcional+energia");
    expect(r.avisos).toEqual(["No reconozco el modelo de voz (mi-modelo.bin), así que los tiempos son aproximados. Usa ggml-small.bin para mejores subtítulos."]);
  });

  it("un modelo pequeño con DTW avisa que puede ser menos exacto; small no avisa", async () => {
    const base = await refineWordTimes(deps(createFakeRunTranscriber({ words: WORDS }), "base"), inputOf(7, LOUD));
    expect(base.metodo).toBe("dtw+energia");
    expect(base.avisos).toEqual(["El modelo de voz es pequeño; los subtítulos pueden salir menos exactos. Para más precisión usa ggml-small.bin."]);
    const small = await refineWordTimes(deps(createFakeRunTranscriber({ words: WORDS }), "small"), inputOf(7, LOUD));
    expect(small.avisos).toEqual([]);
  });

  it("una toma sin pausas es una sola zona con todas las palabras dentro", async () => {
    const words = [
      { texto: "uno", inicio: 0.2, fin: 0.9, ancla: 0.6 },
      { texto: "dos", inicio: 1, fin: 1.8, ancla: 1.5 },
      { texto: "tres", inicio: 2, fin: 3.5, ancla: 3 },
    ];
    const transcriber = createFakeRunTranscriber({ words });
    const r = await refineWordTimes(deps(transcriber), inputOf(4, [iv(0, 4)]));
    expect(transcriber.calls[0]?.files).toHaveLength(1);
    expect(r.palabras).toHaveLength(3);
    for (const w of r.palabras) {
      expect(w.inicio).toBeGreaterThanOrEqual(0);
      expect(w.fin).toBeLessThanOrEqual(4 + 1e-9);
    }
  });
});
