import { existsSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createFakeRunProcess } from "../../src/edit/fake-proc.ts";
import type { FakeCall } from "../../src/edit/fake-proc.ts";
import { ProcessError } from "../../src/edit/proc.ts";
import { createWhisperRunTranscriber, IdiomaDistintoError, parseIdiomaDetectado } from "../../src/edit/run-transcriber.ts";
import { createFakeRunTranscriber } from "../../src/transcribe/fake-run.ts";

const tok = (text: string, from: number, to: number, t_dtw: number) => ({ text, offsets: { from, to }, t_dtw });
const json = (t_dtw: number) => ({
  transcription: [{ text: " hola amigo", offsets: { from: 0, to: 900 }, tokens: [tok(" hola", 0, 400, t_dtw), tok(" amigo", 400, 900, t_dtw === -1 ? -1 : t_dtw + 20)] }],
});

describe("createWhisperRunTranscriber", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "run-tr-"));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });
  const filesOf = (args: string[]) => args.slice(args.indexOf("-np") + 1);
  const writeAll = async (call: FakeCall, j: unknown) => {
    for (const f of filesOf(call.args)) await writeFile(`${f}.json`, JSON.stringify(j));
  };
  const make = (run: ReturnType<typeof createFakeRunProcess>["run"], dtwPreset: string | null = "small") =>
    createWhisperRunTranscriber({ run, whisperBin: "whisper-cli", modelPath: "m.bin", dtwPreset });

  it("una sola llamada para todas las zonas, con DTW", async () => {
    const files = [join(dir, "a.wav"), join(dir, "b.wav")];
    const fake = createFakeRunProcess((call) => writeAll(call, json(20)));
    const res = await make(fake.run).transcribeFiles({ files, language: "es" });
    expect(fake.calls).toHaveLength(1);
    expect(fake.calls[0]?.args).toEqual(expect.arrayContaining(["-dtw", "small", "-nfa", "-ojf"]));
    expect(filesOf(fake.calls[0]?.args ?? [])).toEqual(files);
    expect(res.files).toHaveLength(2);
    expect(res.dtw).toBe(true);
    expect(res.files[0]?.[0]?.ancla).toBeDefined();
    expect(existsSync(`${files[0]}.json`)).toBe(false);
    expect(existsSync(`${files[1]}.json`)).toBe(false);
  });

  it("el vocabulario va como --prompt y corrige lo que whisper oyó mal", async () => {
    const files = [join(dir, "a.wav")];
    const mal = { transcription: [{ text: " la Prahera", offsets: { from: 0, to: 900 }, tokens: [tok(" la", 0, 400, 20), tok(" Prahera", 400, 900, 40)] }] };
    const fake = createFakeRunProcess((call) => writeAll(call, mal));
    const t = createWhisperRunTranscriber({ run: fake.run, whisperBin: "whisper-cli", modelPath: "m.bin", dtwPreset: "small", vocabulario: { correcciones: { prahera: "pradera" }, nombres: ["Juan"] } });
    const res = await t.transcribeFiles({ files, language: "es" });
    const args = fake.calls[0]?.args ?? [];
    expect(args[args.indexOf("--prompt") + 1]).toBe("Juan, pradera");
    expect(filesOf(args)).toEqual(files);
    expect(res.files[0]?.map((w) => w.texto)).toEqual(["la", "Pradera"]);
    expect(res.files[0]?.[1]).toMatchObject({ inicio: 0.4, fin: 0.9 });
  });
  it("sin vocabulario no hay --prompt y nada cambia", async () => {
    const files = [join(dir, "a.wav")];
    const fake = createFakeRunProcess((call) => writeAll(call, json(20)));
    const res = await createWhisperRunTranscriber({ run: fake.run, whisperBin: "w", modelPath: "m", dtwPreset: "small", vocabulario: { correcciones: {}, nombres: [] } }).transcribeFiles({ files, language: "es" });
    expect(fake.calls[0]?.args).not.toContain("--prompt");
    expect(res.files[0]?.map((w) => w.texto)).toEqual(["hola", "amigo"]);
  });
  it("si whisper no entiende -dtw reintenta una vez sin DTW", async () => {
    const files = [join(dir, "a.wav")];
    let n = 0;
    const fake = createFakeRunProcess(async (call) => {
      if (n++ === 0) throw new ProcessError("whisper-cli falló", { code: 1, stderr: "error: unknown argument: -dtw" });
      await writeAll(call, json(-1));
    });
    const res = await make(fake.run).transcribeFiles({ files, language: "es" });
    expect(fake.calls).toHaveLength(2);
    expect(fake.calls[1]?.args).not.toContain("-dtw");
    expect(fake.calls[1]?.args).not.toContain("-nfa");
    expect(res.dtw).toBe(false);
    expect(res.files[0]?.every((w) => w.ancla === undefined)).toBe(true);
  });

  it("sin preset hace una sola llamada y sin -dtw", async () => {
    const fake = createFakeRunProcess((call) => writeAll(call, json(-1)));
    const res = await make(fake.run, null).transcribeFiles({ files: [join(dir, "a.wav")], language: "es" });
    expect(fake.calls).toHaveLength(1);
    expect(fake.calls[0]?.args).not.toContain("-dtw");
    expect(res.dtw).toBe(false);
  });

  it("un fallo que no es de argumentos no se reintenta", async () => {
    const fake = createFakeRunProcess(() => {
      throw new ProcessError("whisper-cli falló (código 1): failed to load model", { code: 1, stderr: "failed to load model" });
    });
    await expect(make(fake.run).transcribeFiles({ files: [join(dir, "a.wav")], language: "es" })).rejects.toThrow(/failed to load model/);
    expect(fake.calls).toHaveLength(1);
  });

  it("whisper-cli no instalado", async () => {
    const fake = createFakeRunProcess(() => {
      throw new ProcessError("no se encontró", { notFound: true });
    });
    await expect(make(fake.run).transcribeFiles({ files: [join(dir, "a.wav")], language: "es" })).rejects.toThrow(/No encontré whisper-cli/);
  });

  it("con t_dtw -1 en todo (atención flash) dtw es false", async () => {
    const fake = createFakeRunProcess((call) => writeAll(call, json(-1)));
    const res = await make(fake.run).transcribeFiles({ files: [join(dir, "a.wav")], language: "es" });
    expect(res.dtw).toBe(false);
    expect(res.files[0]?.map((w) => w.texto)).toEqual(["hola", "amigo"]);
  });

  it("si falta el JSON de salida avisa", async () => {
    const fake = createFakeRunProcess(() => {});
    await expect(make(fake.run).transcribeFiles({ files: [join(dir, "a.wav")], language: "es" })).rejects.toThrow(/no generó el resultado/);
  });
});

describe("createWhisperRunTranscriber: idioma de la voz", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "run-tr-id-"));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });
  const deteccion = (lang: string, p: number) => ({ stdout: "", stderr: `whisper_full_with_state: auto-detected language: ${lang} (p = ${p})\n` });
  const armar = (lang: string, p: number) => {
    const fake = createFakeRunProcess(async (call) => {
      if (call.args.includes("-dl")) return deteccion(lang, p);
      for (const f of call.args.slice(call.args.indexOf("-np") + 1)) await writeFile(`${f}.json`, JSON.stringify(json(20)));
    });
    return { fake, t: createWhisperRunTranscriber({ run: fake.run, whisperBin: "w", modelPath: "m.bin", dtwPreset: "small", detectarIdioma: true }) };
  };
  it("lee el idioma detectado de lo que escribe whisper", () => {
    expect(parseIdiomaDetectado("x auto-detected language: en (p = 0.971)")).toEqual({ idioma: "en", prob: 0.971 });
    expect(parseIdiomaDetectado("nada")).toBeNull();
  });
  it("si la voz es claramente de otro idioma, para con un aviso en español sencillo (no inventa subtítulos)", async () => {
    const f = join(dir, "a.wav");
    await writeFile(f, "x");
    const { fake, t } = armar("en", 0.97);
    const err = await t.transcribeFiles({ files: [f], language: "es" }).catch((e) => e);
    expect(err).toBeInstanceOf(IdiomaDistintoError);
    expect(err.message).toMatch(/inglés/);
    expect(err.message).toMatch(/Idioma de la voz/);
    expect(fake.calls.filter((c) => !c.args.includes("-dl"))).toHaveLength(0);
  });
  it("con poca seguridad, o un idioma que no ofrecemos, o el mismo idioma, sigue normal", async () => {
    const f = join(dir, "a.wav");
    await writeFile(f, "x");
    for (const [l, p] of [["en", 0.6], ["ja", 0.99], ["es", 0.99]] as const) {
      const { t } = armar(l, p);
      await expect(t.transcribeFiles({ files: [f], language: "es" })).resolves.toBeDefined();
    }
  });
  it("con «auto» no detecta nada aparte, y solo detecta una vez", async () => {
    const f = join(dir, "a.wav");
    await writeFile(f, "x");
    const a = armar("en", 0.99);
    await a.t.transcribeFiles({ files: [f], language: "auto" });
    expect(a.fake.calls.some((c) => c.args.includes("-dl"))).toBe(false);
    const b = armar("es", 0.99);
    await b.t.transcribeFiles({ files: [f], language: "es" });
    await b.t.transcribeFiles({ files: [f], language: "es" });
    expect(b.fake.calls.filter((c) => c.args.includes("-dl"))).toHaveLength(1);
  });
});

describe("createFakeRunTranscriber", () => {
  const words = [
    { texto: "uno", inicio: 10.4, fin: 10.8, ancla: 10.6 },
    { texto: "dos", inicio: 11, fin: 11.4, ancla: 11.2 },
    { texto: "lejos", inicio: 5, fin: 5.4, ancla: 5.2 },
  ];
  it("devuelve las palabras de cada zona con tiempos relativos al archivo", async () => {
    const fake = createFakeRunTranscriber({ words });
    const res = await fake.transcribeFiles({ files: ["x/chunk-10000-2000-abc.wav"], language: "es" });
    expect(res.files[0]?.map((w) => w.texto)).toEqual(["uno", "dos"]);
    expect(res.files[0]?.[0]?.inicio).toBeCloseTo(0.4, 6);
    expect(res.files[0]?.[1]?.inicio).toBeCloseTo(1, 6);
    expect(res.files[0]?.[0]?.ancla).toBeCloseTo(0.6, 6);
    expect(res.dtw).toBe(true);
    expect(fake.calls).toHaveLength(1);
  });
  it("con dtw false quita las anclas", async () => {
    const fake = createFakeRunTranscriber({ words, dtw: false });
    const res = await fake.transcribeFiles({ files: ["chunk-10000-2000-abc.wav"], language: "es" });
    expect(res.dtw).toBe(false);
    expect(res.files[0]?.every((w) => w.ancla === undefined)).toBe(true);
  });
});
