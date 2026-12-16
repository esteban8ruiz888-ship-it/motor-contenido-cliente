import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { InvalidPlanError, NoSpeechError, TakeChangedError, UnsafeScriptIdError, VacioEnVozError, approveCutPass, cambiosDesdeLosCortes, planDeRespaldo, runCutPass } from "../../src/edit/cut-pass.ts";
import type { CutPassDeps } from "../../src/edit/cut-pass.ts";
import type { RawWord } from "../../src/transcribe/local-words.ts";
import { createFakeRunTranscriber } from "../../src/transcribe/fake-run.ts";
import { ProcessError } from "../../src/edit/proc.ts";
import { InvalidOutputError } from "../../src/runner/errors.ts";
import { encodeWav16Channels, parseWav16 } from "../../src/edit/audio.ts";
import { vaciosDeVoz } from "../../src/edit/silencios.ts";
import { makeWav48kStereo, probeJson, routeFake } from "./helpers.ts";

const NOW = new Date("2026-12-06T12:00:00.000Z");
const W = (texto: string, inicio: number, fin: number): RawWord => ({ texto, inicio, fin });
/** A word with its DTW anchor at the middle: the placement keeps the gap between words instead of spreading them over the voiced run. */
const WA = (texto: string, inicio: number, fin: number): RawWord => ({ texto, inicio, fin, ancla: (inicio + fin) / 2 });
const WORDS: RawWord[] = [
  W("hola", 0.2, 0.6), W("este", 0.8, 1.2), W("es", 1.5, 1.8), W("es", 2.0, 2.4),
  W("mi", 3.0, 3.4), W("plan", 4.7, 5.1), W("para", 5.5, 5.9), W("hoy", 9.0, 9.5),
];
const LOUD_WITH_PAUSE = [{ inicio: 0, fin: 4 }, { inicio: 4.6, fin: 10 }];
const SILENCE = "silence_start: 4.0\nsilence_end: 4.6 | silence_duration: 0.6\n";
const REPEAT = { quitar: [{ desde: 2, hasta: 3, tipo: "toma-repetida", motivo: "repite la frase" }] };

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((r) => rm(r, { recursive: true, force: true })));
});

async function setup(o: { durationS?: number; vozLoud?: { inicio: number; fin: number }[]; words?: RawWord[]; loud?: { inicio: number; fin: number }[]; silence?: string; audio?: boolean; dtw?: boolean; answer?: () => unknown } = {}) {
  const root = await mkdtemp(join(tmpdir(), "cut-pass-"));
  roots.push(root);
  const proc = routeFake({ durationS: o.durationS ?? 10, loud: o.loud ?? LOUD_WITH_PAUSE, silenceStderr: o.silence ?? SILENCE, audio: o.audio, ...(o.vozLoud ? { vozLoud: o.vozLoud } : {}) });
  const transcriber = createFakeRunTranscriber({ words: o.words ?? WORDS, dtw: o.dtw });
  let runnerCalls = 0;
  const runner = {
    runJson: (async () => {
      runnerCalls++;
      return (o.answer ?? (() => ({ quitar: [] })))();
    }) as CutPassDeps["runner"]["runJson"],
  };
  const config = { ffmpegBin: "ffmpeg", ffprobeBin: "ffprobe", whisperBin: "w", modelPath: "m", language: "es", outRoot: join(root, "out"), tmpDir: join(root, "tmp"),
    dtwPreset: "small" as string | null, estiloPath: "brand/estilo-video.json", fontRoots: ["brand/recursos/fuentes", "assets/fonts"], hyperframesBin: undefined as string | undefined };
  const deps: CutPassDeps = { run: proc.run, transcriber, runner, config, now: () => NOW };
  const dir = (id: string) => join(config.outRoot, id);
  const json = async (id: string, f: string) => JSON.parse(await readFile(join(dir(id), f), "utf8"));
  return { deps, proc, transcriber, runner, runnerCalls: () => runnerCalls, config, dir, json };
}

/** The fake transcriber gives the same few words for a whole join; the manifest says which takes are people talking. */
async function forzarTipos(s: Awaited<ReturnType<typeof setup>>, tipos: Record<string, "hablando" | "apoyo">) {
  await mkdir(s.dir("g1"), { recursive: true });
  await writeFile(join(s.dir("g1"), "manifest.json"), JSON.stringify({ takes: Object.entries(tipos).map(([path, tipo]) => ({ path: resolve(path), tipo })) }));
}

const run = (s: Awaited<ReturnType<typeof setup>>, id = "g1", extra: { rehacer?: boolean } = {}) =>
  runCutPass(s.deps, { scriptId: id, tomaPath: "t/toma.mov", ...extra });

describe("runCutPass", () => {
  it("camino feliz: quita la pausa, remapea las palabras y deja la pasada validada", async () => {
    const s = await setup();
    const r = await run(s);
    expect(r.kind).toBe("validada");
    if (r.kind !== "validada") return;
    const plan = await s.json("g1", "plan-cortes.json");
    expect(plan.pausas).toHaveLength(1);
    expect(plan.pausas[0].inicio).toBeCloseTo(4, 6);
    expect(plan.pausas[0].fin).toBeCloseTo(4.6, 6);
    expect(s.proc.renders()).toHaveLength(1);
    expect(s.proc.filterOf(s.proc.renders()[0]!)).toContain("concat=n=2");
    // The take's frame rate is kept, and the cut video is written at that constant rate (VFR phones; pass 2 needs it).
    expect(s.proc.renders()[0]!.args.join(" ")).toContain("-fps_mode cfr -r 30");
    expect((await s.json("g1", "estado.json")).toma.fps).toBe(30);
    const words = await s.json("g1", "words.json");
    expect(words.linea).toBe("cortado");
    expect(words.duracionS).toBeCloseTo(9.5, 6);
    expect(words.palabras.every((p: { origen?: unknown }) => p.origen)).toBe(true);
    expect(words.palabras.at(-1).inicio).toBeLessThan(9.5);
    const estado = await s.json("g1", "estado.json");
    const hash = createHash("sha256").update(await readFile(join(s.dir("g1"), "plan-cortes.json"))).digest("hex");
    expect(estado.pasadas[0].estado).toBe("validada");
    expect(estado.pasadas[0].huellaPlan).toBe(hash);
    expect(estado.pasadas[0].archivos).toEqual(expect.arrayContaining(["cortado.mp4", "words.json"]));
    expect(r.resumen.palabras).toBe(8);
    expect(r.resumen.pausasQuitadas).toBe(1);
  });

  it("Claude quita una toma repetida", async () => {
    const s = await setup({ answer: () => REPEAT });
    const r = await run(s);
    if (r.kind !== "validada") throw new Error("se esperaba validada");
    const words = await s.json("g1", "words.json");
    expect(words.palabras.map((p: { i: number }) => p.i)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(r.resumen.palabrasQuitadas).toBe(2);
    expect(r.resumen.avisos.join(" ")).not.toContain("Se perdieron");
  });

  it("sin voz: avisa, no llama a Claude, no renderiza y deja la pasada pendiente", async () => {
    const s = await setup({ words: [] });
    await expect(run(s)).rejects.toBeInstanceOf(NoSpeechError);
    expect(s.runnerCalls()).toBe(0);
    expect(s.proc.renders()).toHaveLength(0);
    const files = await readdir(s.dir("g1"));
    expect(files).not.toContain("plan-cortes.json");
    expect(files).not.toContain("cortado.mp4");
    expect((await s.json("g1", "estado.json")).pasadas[0].estado).toBe("pendiente");
    expect(await readdir(s.config.tmpDir)).toEqual([]);
  });

  it("sin pista de audio: NoSpeechError antes de llamar a ffmpeg", async () => {
    const s = await setup({ audio: false });
    await expect(run(s)).rejects.toBeInstanceOf(NoSpeechError);
    expect(s.proc.calls.every((c) => c.cmd === "ffprobe")).toBe(true);
    expect(s.runnerCalls()).toBe(0);
  });

  it("una frase sin pausas queda como un solo tramo con los mismos tiempos", async () => {
    const s = await setup({ silence: "", loud: [{ inicio: 0, fin: 10 }] });
    const r = await run(s);
    expect(r.kind).toBe("validada");
    expect(s.proc.filterOf(s.proc.renders()[0]!)).toContain("concat=n=1");
    const orig = await s.json("g1", "words.original.json");
    const cut = await s.json("g1", "words.json");
    expect(cut.palabras.map((p: { inicio: number; fin: number }) => [p.inicio, p.fin])).toEqual(orig.palabras.map((p: { inicio: number; fin: number }) => [p.inicio, p.fin]));
    expect((await s.json("g1", "estado.json")).pasadas[0].estado).toBe("validada");
  });

  it("una palabra que Whisper arrastró hasta el relleno de la zona queda dentro de la voz y la pausa igual se corta", async () => {
    const words = WORDS.map((w, k) => (k === 4 ? W("claro", 3.95, 4.3) : w));
    const s = await setup({ words });
    const r = await run(s);
    if (r.kind !== "validada") throw new Error("se esperaba validada");
    const plan = await s.json("g1", "plan-cortes.json");
    expect(plan.pausas).toHaveLength(1);
    expect(plan.pausas[0].inicio).toBeCloseTo(4, 6);
    expect(plan.pausas[0].fin).toBeCloseTo(4.6, 6);
    const orig = await s.json("g1", "words.original.json");
    expect(orig.palabras).toHaveLength(8);
    expect(orig.palabras[4].texto).toBe("claro");
    expect(orig.palabras[4].fin).toBeLessThanOrEqual(4 + 1e-9);
    expect(r.resumen.avisos.join(" ")).not.toContain("Conservé");
    expect(s.proc.filterOf(s.proc.renders()[0]!)).toContain("concat=n=2");
  });

  it("palabras que Whisper dejó pegadas al borde de un silencio largo: la pausa se corta completa y ninguna palabra se pierde", async () => {
    const words = [W("en", 2.0, 2.4), W("el", 2.5, 2.9), W("norte", 3.0, 3.4), W("de", 3.9, 3.98), W("la", 3.98, 4.02), W("ciudad.", 4.02, 4.06), W("La", 5.7, 6.0), W("casa", 6.1, 6.5)];
    const s = await setup({ words, loud: [{ inicio: 0, fin: 3.9 }, { inicio: 5.6, fin: 10 }], silence: "silence_start: 3.9\nsilence_end: 5.6 | silence_duration: 1.7\n" });
    const r = await run(s);
    if (r.kind !== "validada") throw new Error("se esperaba validada");
    const plan = await s.json("g1", "plan-cortes.json");
    expect(plan.pausas).toHaveLength(1);
    expect(plan.pausas[0].fin - plan.pausas[0].inicio).toBeGreaterThan(1.5);
    const cut = await s.json("g1", "words.json");
    expect(cut.palabras.map((p: { texto: string }) => p.texto)).toEqual(["en", "el", "norte", "de", "la", "ciudad.", "La", "casa"]);
    const starts = cut.palabras.map((p: { inicio: number }) => p.inicio);
    expect(starts).toEqual([...starts].sort((a, b) => a - b));
    expect(cut.palabras.every((p: { inicio: number; fin: number }) => p.fin > p.inicio && p.fin <= cut.duracionS + 1e-9)).toBe(true);
    const orig = await s.json("g1", "words.original.json");
    for (const w of orig.palabras.slice(0, 6)) expect(w.fin).toBeLessThanOrEqual(3.9 + 1e-9);
  });

  it("una palabra que Whisper estiró sobre un silencio real no impide cortar la pausa", async () => {
    const words = [W("hola", 0.2, 0.6), W("mi", 3.0, 3.4), W("la", 4.7, 5.1), W("remodelada", 5.7, 6.2), W("hoy", 9.0, 9.5)];
    const s = await setup({
      words,
      loud: [{ inicio: 0, fin: 4.85 }, { inicio: 5.6, fin: 10 }],
      silence: "silence_start: 4.85\nsilence_end: 5.6 | silence_duration: 0.75\n",
    });
    const r = await run(s);
    if (r.kind !== "validada") throw new Error("se esperaba validada");
    const plan = await s.json("g1", "plan-cortes.json");
    expect(plan.pausas).toHaveLength(1);
    expect(s.proc.filterOf(s.proc.renders()[0]!)).toContain("concat=n=2");
    expect(r.resumen.avisos.join(" ")).not.toContain("Conservé");
    const cut = await s.json("g1", "words.json");
    const la = cut.palabras.find((p: { texto: string }) => p.texto === "la");
    expect(la.fin).toBeLessThanOrEqual(la.origen.fin);
    expect(la.origen.fin).toBeLessThanOrEqual(4.85 + 1e-9);
    expect(cut.palabras).toHaveLength(5);
  });

  it("si Claude responde algo inválido sigue solo con los silencios", async () => {
    const s = await setup({
      answer: () => {
        throw new InvalidOutputError("x");
      },
    });
    const r = await run(s);
    if (r.kind !== "validada") throw new Error("se esperaba validada");
    expect(r.resumen.avisos.join(" ")).toMatch(/solo quité silencios/);
    expect((await s.json("g1", "plan-cortes.json")).quitar).toEqual([]);
  });

  it("índices fuera de rango: se descartan con un aviso y el plan se escribe igual", async () => {
    const s = await setup({ answer: () => ({ quitar: [{ desde: 20, hasta: 21, tipo: "error", motivo: "x" }] }) });
    const r = await run(s);
    if (r.kind !== "validada") throw new Error("se esperaba validada");
    expect((await s.json("g1", "plan-cortes.json")).quitar).toEqual([]);
    expect(r.resumen.avisos.join(" ")).toMatch(/fuera/);
  });

  it("rangos que se pisan se juntan en uno y el plan queda válido", async () => {
    const s = await setup({
      answer: () => ({
        quitar: [
          { desde: 4, hasta: 5, tipo: "error", motivo: "x" },
          { desde: 2, hasta: 3, tipo: "toma-repetida", motivo: "y" },
          { desde: 3, hasta: 4, tipo: "error", motivo: "z" },
        ],
      }),
    });
    const r = await run(s);
    expect(r.kind).toBe("validada");
    const q = (await s.json("g1", "plan-cortes.json")).quitar;
    expect(q.map((x: { desde: number; hasta: number }) => [x.desde, x.hasta])).toEqual([[2, 5]]);
  });

  it("si Claude propone quitar todo se cae a solo silencios con un aviso, y no queda cacheado un plan imposible", async () => {
    const s = await setup({ answer: () => ({ quitar: [{ desde: 0, hasta: 7, tipo: "error", motivo: "x" }] }) });
    const r = await run(s);
    if (r.kind !== "validada") throw new Error("se esperaba validada");
    expect((await s.json("g1", "plan-cortes.json")).quitar).toEqual([]);
    expect(r.resumen.avisos.join(" ")).toMatch(/todo/);
  });

  it("un plan editado a mano se respeta; sin cambios no se vuelve a renderizar", async () => {
    const s = await setup();
    await run(s);
    const path = join(s.dir("g1"), "plan-cortes.json");
    const plan = JSON.parse(await readFile(path, "utf8"));
    // the person also removes the last word by hand (the pause stays cut: keeping it would leave dead air)
    await writeFile(path, JSON.stringify({ ...plan, quitar: [{ desde: 7, hasta: 7, tipo: "error", motivo: "a mano" }] }, null, 2));
    const again = await run(s);
    expect(again.kind).toBe("validada");
    expect(s.proc.renders()).toHaveLength(2);
    expect((await s.json("g1", "words.json")).palabras).toHaveLength(7);
    expect(s.transcriber.calls).toHaveLength(1);
    expect(s.runnerCalls()).toBe(1);
    expect((await run(s)).kind).toBe("ya-validada");
    expect(s.proc.renders()).toHaveLength(2);
  });

  it("aprobar: pide estar validada, detecta cambios del plan y permite rehacer", async () => {
    const s = await setup();
    await expect(approveCutPass(s.deps, { scriptId: "g1" })).rejects.toThrow(/Todavía no/);
    await run(s);
    const st = await approveCutPass(s.deps, { scriptId: "g1" });
    expect(st.pasadas[0]!.estado).toBe("aprobada");
    expect((await run(s)).kind).toBe("ya-aprobada");
    await run(s, "g1", { rehacer: true });
    expect(s.runnerCalls()).toBe(2);

    await run(s, "g2");
    const path = join(s.dir("g2"), "plan-cortes.json");
    await writeFile(path, JSON.stringify({ ...JSON.parse(await readFile(path, "utf8")), pausas: [] }));
    await expect(approveCutPass(s.deps, { scriptId: "g2" })).rejects.toThrow(/plan cambió/);
  });

  it("rehacer la pasada 1 borra el FINAL.mp4 que hizo esta herramienta (ya no corresponde a los cortes) y deja uno ajeno", async () => {
    const s = await setup();
    await run(s);
    const withFinal = async (archivos: string[]) => {
      const st = await s.json("g1", "estado.json");
      st.pasadas[2] = { ...st.pasadas[2], estado: "aprobada", archivos };
      await writeFile(join(s.dir("g1"), "estado.json"), JSON.stringify(st));
      await writeFile(join(s.dir("g1"), "FINAL.mp4"), "video-final");
    };
    await withFinal(["subtitulos.json", "subtitulado.mp4", "FINAL.mp4"]);
    await run(s, "g1", { rehacer: true });
    expect(await readdir(s.dir("g1"))).not.toContain("FINAL.mp4");
    await withFinal(["subtitulos.json", "subtitulado.mp4"]);
    await run(s, "g1", { rehacer: true });
    expect(await readFile(join(s.dir("g1"), "FINAL.mp4"), "utf8")).toBe("video-final");
  });

  it("avisa que empieza a trabajar solo cuando hay algo que hacer", async () => {
    const s = await setup();
    let starts = 0;
    s.deps.onStart = () => void starts++;
    await run(s);
    expect(starts).toBe(1);
    expect((await run(s)).kind).toBe("ya-validada");
    expect(starts).toBe(1);
    await approveCutPass(s.deps, { scriptId: "g1" });
    expect((await run(s)).kind).toBe("ya-aprobada");
    expect(starts).toBe(1);
  });

  it("una toma distinta a la del estado avisa y explica cómo empezar de nuevo, sin usar la vieja en silencio", async () => {
    const s = await setup();
    await run(s);
    const err = await runCutPass(s.deps, { scriptId: "g1", tomaPath: "t/otra.mov" }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(TakeChangedError);
    expect((err as Error).message).toContain("t/otra.mov");
    expect((err as Error).message).toMatch(/--pasada 1/);
    expect(s.transcriber.calls).toHaveLength(1);
    // the same take (or a different spelling of it) keeps working, and --pasada 1 starts over with the new one
    expect((await run(s)).kind).toBe("ya-validada");
    await runCutPass(s.deps, { scriptId: "g1", tomaPath: "t/otra.mov", rehacer: true });
    expect((await s.json("g1", "estado.json")).toma.archivo).toBe("t/otra.mov");
  });

  it("si el render falla, el estado ya no es aprobable y el video anterior queda intacto", async () => {
    const s = await setup();
    await run(s);
    const dir = s.dir("g1");
    const before = await readFile(join(dir, "cortado.mp4"), "utf8");
    const path = join(dir, "plan-cortes.json");
    await writeFile(path, JSON.stringify({ ...JSON.parse(await readFile(path, "utf8")), quitar: [{ desde: 7, hasta: 7, tipo: "error", motivo: "a mano" }] }));

    let estadoDuranteRender = "";
    let salida = "";
    const failing: CutPassDeps = {
      ...s.deps,
      run: async (cmd, args, opts) => {
        if (args.includes("-filter_complex")) {
          estadoDuranteRender = (JSON.parse(await readFile(join(dir, "estado.json"), "utf8")) as { pasadas: { estado: string }[] }).pasadas[0]!.estado;
          salida = args[args.length - 1] as string;
          await writeFile(salida, "truncado");
          throw new ProcessError("ffmpeg falló (código 1)", { code: 1 });
        }
        return s.deps.run(cmd, args, opts);
      },
    };
    await expect(runCutPass(failing, { scriptId: "g1", tomaPath: "t/toma.mov" })).rejects.toBeInstanceOf(ProcessError);
    expect(estadoDuranteRender).not.toBe("validada");
    expect(salida).not.toBe(join(dir, "cortado.mp4"));
    expect(await readFile(join(dir, "cortado.mp4"), "utf8")).toBe(before);
    expect((await s.json("g1", "estado.json")).pasadas[0].estado).toBe("generada");
    await expect(approveCutPass(s.deps, { scriptId: "g1" })).rejects.toThrow(/validada/);
    expect(await readdir(dir)).not.toContain(salida.split("/").pop());
    // running again finishes the job
    expect((await run(s)).kind).toBe("validada");
    expect((await s.json("g1", "estado.json")).pasadas[0].estado).toBe("validada");
  });

  it("un id inseguro se rechaza sin tocar el disco", async () => {
    const s = await setup();
    await expect(run(s, "../x")).rejects.toBeInstanceOf(UnsafeScriptIdError);
    await expect(readdir(s.config.outRoot)).rejects.toThrow();
  });

  it("cada palabra de words.original.json empieza dentro de una zona con voz, ninguna dentro de la pausa, y trae el método", async () => {
    const s = await setup();
    await run(s);
    const orig = await s.json("g1", "words.original.json");
    expect(orig.metodo).toBe("dtw+energia");
    expect(orig.palabras).toHaveLength(8);
    for (const w of orig.palabras as { inicio: number; fin: number }[]) {
      expect(LOUD_WITH_PAUSE.some((l) => w.inicio >= l.inicio - 1e-9 && w.fin <= l.fin + 1e-9)).toBe(true);
      expect(w.inicio >= 4 && w.inicio < 4.6).toBe(false);
    }
  });

  it("un plan editado a mano cuya pausa corta una palabra que se queda: la palabra se conserva con un aviso y no se pierde ninguna", async () => {
    const s = await setup();
    await run(s);
    const orig = await s.json("g1", "words.original.json");
    const este = orig.palabras[1] as { inicio: number; fin: number };
    const path = join(s.dir("g1"), "plan-cortes.json");
    const plan = JSON.parse(await readFile(path, "utf8"));
    await writeFile(path, JSON.stringify({ ...plan, pausas: [{ inicio: este.inicio - 0.05, fin: este.fin + 0.05 }, ...plan.pausas] }, null, 2));
    const r = await run(s);
    if (r.kind !== "validada") throw new Error("se esperaba validada");
    expect(r.resumen.avisos.join(" ")).toContain("Conservé la palabra");
    const cut = await s.json("g1", "words.json");
    expect(cut.palabras.map((p: { texto: string }) => p.texto)).toEqual(WORDS.map((w) => w.texto));
  });

  it("words.json hereda el método y Whisper se llama una sola vez por generación (no al aplicar ni al reaplicar un plan editado)", async () => {
    const s = await setup();
    await run(s);
    expect(s.transcriber.calls).toHaveLength(1);
    const path = join(s.dir("g1"), "plan-cortes.json");
    await writeFile(path, JSON.stringify({ ...JSON.parse(await readFile(path, "utf8")), quitar: [{ desde: 7, hasta: 7, tipo: "error", motivo: "a mano" }] }));
    await run(s);
    expect(s.transcriber.calls).toHaveLength(1);
    expect((await s.json("g1", "words.json")).metodo).toBe("dtw+energia");
    await run(s, "g1", { rehacer: true });
    expect(s.transcriber.calls).toHaveLength(2);
  });

  it("si Whisper no pudo dar tiempos precisos el método es proporcional y el aviso queda en el estado", async () => {
    const s = await setup({ dtw: false });
    const r = await run(s);
    if (r.kind !== "validada") throw new Error("se esperaba validada");
    expect((await s.json("g1", "words.original.json")).metodo).toBe("proporcional+energia");
    expect((await s.json("g1", "words.json")).metodo).toBe("proporcional+energia");
    const aviso = "No pude usar el modo preciso de Whisper; los subtítulos pueden salir con un desfase de una décima de segundo.";
    expect(r.resumen.avisos).toContain(aviso);
    expect((await s.json("g1", "estado.json")).pasadas[0].avisos).toContain(aviso);
  });

  it("una transcripción con todas las palabras fuera de las zonas con voz es NoSpeechError y la pasada queda pendiente", async () => {
    const s = await setup({ words: [W("fantasma", 4.2, 4.4)] });
    await expect(run(s)).rejects.toBeInstanceOf(NoSpeechError);
    expect(s.runnerCalls()).toBe(0);
    expect(s.proc.renders()).toHaveLength(0);
    expect((await s.json("g1", "estado.json")).pasadas[0].estado).toBe("pendiente");
  });

  it("no deja el wav temporal ni crea FINAL.mp4", async () => {
    const s = await setup();
    await run(s);
    expect(await readdir(s.config.tmpDir)).toEqual([]);
    expect(await readdir(s.dir("g1"))).not.toContain("FINAL.mp4");
  });
});

describe("silencios y vacíos", () => {
  const vozCortada = async (s: Awaited<ReturnType<typeof setup>>) => {
    const { sampleRate, samples } = parseWav16(await readFile(join(s.dir("g1"), "voz-cortada.wav")));
    return { sampleRate, voz: Float32Array.from(samples, (v) => v / 32768) };
  };
  const at = (t: number) => Math.round(t * 48000);

  it("una sola toma también pasa por el ensamble: voz.wav y tomas.json existen", async () => {
    const s = await setup();
    await run(s);
    const files = await readdir(s.dir("g1"));
    expect(files).toEqual(expect.arrayContaining(["voz.wav", "tomas.json"]));
    expect(await s.json("g1", "tomas.json")).toEqual([expect.objectContaining({ archivo: resolve("t/toma.mov"), ini: 0, canal: "mezcla" })]);
    // the cut still reads the take itself, not the joined copy
    expect(s.proc.renders()[0]!.args).toContain("t/toma.mov");
    expect((await s.json("g1", "estado.json")).toma.archivo).toBe("t/toma.mov");
  });

  it("deja voz-cortada.wav (PCM mono 48 kHz, misma línea de tiempo que el video) con los huecos entre palabras en silencio digital", async () => {
    // the analysis hears a 0.5 s pause between the words; the voice track has background talk there that Whisper did not transcribe.
    // The pause is cut leaving 0.05 s on each side: what stays of the gap must be digital zero.
    const s = await setup({
      durationS: 2.5,
      words: [W("hola", 0.2, 0.6), W("este", 1.1, 1.5)],
      loud: [{ inicio: 0.2, fin: 0.6 }, { inicio: 1.1, fin: 1.5 }],
      vozLoud: [{ inicio: 0.2, fin: 2.5 }],
      silence: "silence_start: 0.6\nsilence_end: 1.1 | silence_duration: 0.5\n",
    });
    const r = await run(s);
    if (r.kind !== "validada") throw new Error("se esperaba validada");
    const { sampleRate, voz } = await vozCortada(s);
    expect(sampleRate).toBe(48000);
    expect(Math.abs(voz.length - at(r.resumen.duracionFinalS))).toBeLessThanOrEqual(8);
    const pausa = (await s.json("g1", "plan-cortes.json")).pausas[0] as { inicio: number; fin: number };
    const union = pausa.inicio + 0.05;
    // the 0.05 s of the gap that stays on each side lies inside the 0.07 s margin around the words: it is NOT silenced any more
    expect(Math.max(...voz.slice(at(pausa.inicio + 0.015), at(union - 0.015)).map(Math.abs))).toBeGreaterThan(0.01);
    expect(Math.max(...voz.slice(at(union + 0.015), at(union + 0.035)).map(Math.abs))).toBeGreaterThan(0.01);
    expect(Math.max(...voz.slice(at(0.3), at(0.5)).map(Math.abs))).toBeGreaterThan(0.01);
    expect(Math.max(...voz.slice(at(union + 0.1), at(union + 0.3)).map(Math.abs))).toBeGreaterThan(0.01);
    expect(r.resumen.archivos).toContain("voz-cortada.wav");
    // the MP4 carries the same voice: video-only graph plus the WAV as second input
    const args = s.proc.renders()[0]!.args;
    expect(args[args.lastIndexOf("-i") + 1]).toBe(join(s.dir("g1"), "voz-cortada.tmp.wav"));
    expect(s.proc.filterOf(s.proc.renders()[0]!)).toContain("a=0[v]");
    expect(await readdir(s.dir("g1"))).not.toContain("voz-cortada.tmp.wav");
  });

  it("con tarjeta de cierre en la marca el video se alarga 2,5 s: imagen congelada, voz en silencio y las palabras como estaban", async () => {
    const sin = await setup();
    const r0 = await run(sin);
    if (r0.kind !== "validada") throw new Error("se esperaba validada");
    expect(sin.proc.filterOf(sin.proc.renders()[0]!)).not.toContain("tpad");
    expect(await sin.json("g1", "words.json")).not.toHaveProperty("colaCierreS");

    const s = await setup();
    s.deps.colaCierreS = 2.5;
    const r = await run(s);
    if (r.kind !== "validada") throw new Error("se esperaba validada");
    expect(r.resumen.duracionFinalS).toBeCloseTo(r0.resumen.duracionFinalS + 2.5, 6);
    const words = await s.json("g1", "words.json");
    expect(words.duracionS).toBeCloseTo(r0.resumen.duracionFinalS + 2.5, 6);
    expect(words.colaCierreS).toBe(2.5);
    expect(words.palabras).toEqual((await sin.json("g1", "words.json")).palabras);
    // the picture holds its last frame for the tail
    expect(s.proc.filterOf(s.proc.renders()[0]!)).toMatch(/concat=n=2:v=1:a=0\[vc\];\[vc\]tpad=stop_mode=clone:stop_duration=2\.500\[v\]$/);
    // the voice has the same length as the video and the tail is digital silence
    const { voz } = await vozCortada(s);
    expect(Math.abs(voz.length - at(words.duracionS))).toBeLessThanOrEqual(8);
    expect(Math.max(...voz.slice(at(words.duracionS - 2.5) + 1).map(Math.abs))).toBe(0);
    // and a second run with the same card changes nothing
    expect((await run(s)).kind).toBe("ya-validada");
  });

  it("una pausa de 0,7 s desaparece y en el resultado no queda ningún tramo sin voz de más de 0,45 s", async () => {
    const s = await setup();
    const r = await run(s);
    if (r.kind !== "validada") throw new Error("se esperaba validada");
    expect(r.resumen.duracionFinalS).toBeLessThan(10 - 0.45);
    const { voz } = await vozCortada(s);
    expect(vaciosDeVoz(voz)).toEqual([]);
  });

  it("un tramo sin voz que nadie marcó como pausa se quita solo y la pasada llega a validada", async () => {
    const s = await setup();
    await run(s);
    const dir = s.dir("g1");
    const path = join(dir, "plan-cortes.json");
    // the person keeps the 0.6 s pause: the voice there is silence, so the pass removes it itself (0.1 s of breath stays)
    await writeFile(path, JSON.stringify({ ...JSON.parse(await readFile(path, "utf8")), pausas: [] }));
    const r = await run(s);
    if (r.kind !== "validada") throw new Error("se esperaba validada");
    const { voz } = await vozCortada(s);
    expect(vaciosDeVoz(voz)).toEqual([]);
    expect(r.resumen.duracionFinalS).toBeLessThan(10 - 0.45);
    expect(r.resumen.avisos.join(" ")).toMatch(/Quité 1 tramo sin voz/);
    expect((await s.json("g1", "estado.json")).pasadas[0].estado).toBe("validada");
  });

  it("una palabra que Whisper estiró sobre el silencio se ajusta a donde hay voz y el silencio se quita (antes la pasada se detenía y pedía editar un JSON)", async () => {
    const s = await setup();
    await run(s);
    const dir = s.dir("g1");
    const path = join(dir, "plan-cortes.json");
    await writeFile(path, JSON.stringify({ ...JSON.parse(await readFile(path, "utf8")), pausas: [] }));
    // a word that (wrongly) covers the whole silence
    const wpath = join(dir, "words.original.json");
    const wf = JSON.parse(await readFile(wpath, "utf8"));
    wf.palabras[4].fin = 4.6;
    await writeFile(wpath, JSON.stringify(wf));
    const res = await run(s);
    expect(res.kind).toBe("validada");
    expect((await s.json("g1", "estado.json")).pasadas[0].estado).toBe("validada");
    const cut = JSON.parse(await readFile(join(dir, "words.json"), "utf8"));
    const mi = cut.palabras.find((p: { texto: string }) => p.texto === "mi");
    expect(mi.fin - mi.inicio).toBeLessThan(0.9);
  });

  it("varias tomas: lo que está antes de la primera palabra y después de la última de cada toma se quita (habla de fondo incluida)", async () => {
    const words = [WA("hola", 0.2, 0.6), WA("este", 0.8, 1.2), WA("es", 1.5, 1.8), WA("mi", 2.1, 2.5), WA("plan", 12.0, 12.4), WA("para", 12.7, 13.1), WA("hoy", 13.4, 13.8)];
    const s = await setup({ durationS: 20, words, loud: [{ inicio: 0.2, fin: 2.5 }, { inicio: 12.0, fin: 13.8 }], silence: "" });
    const base = s.proc.run;
    // each take lasts 10 s and has its own voice: take 1 ends with background talk, take 2 starts with a "1, 2, 3, ya"
    const vozA = [{ inicio: 0.2, fin: 10 }];
    const vozB = [{ inicio: 0, fin: 1.9 }, { inicio: 2.0, fin: 2.4 }, { inicio: 2.7, fin: 3.1 }, { inicio: 3.4, fin: 10 }];
    s.deps.run = async (cmd, args, opts) => {
      if (args.includes("-show_streams") && !String(args.at(-1)).endsWith("ensamble.mp4")) return { stdout: probeJson({ duration: 10 }), stderr: "" };
      if (args.includes("48000") && args.includes("pcm_s16le") && args.includes(resolve("t/a.mov"))) { await writeFile(args.at(-1) as string, makeWav48kStereo(10, vozA)); return { stdout: "", stderr: "" }; }
      if (args.includes("48000") && args.includes("pcm_s16le") && args.includes(resolve("t/b.mov"))) { await writeFile(args.at(-1) as string, makeWav48kStereo(10, vozB)); return { stdout: "", stderr: "" }; }
      return base(cmd, args, opts);
    };
    await forzarTipos(s, { "t/a.mov": "hablando", "t/b.mov": "hablando" });
    const r = await runCutPass(s.deps, { scriptId: "g1", tomaPath: "t/a.mov", tomasPaths: ["t/a.mov", "t/b.mov"] });
    if (r.kind !== "validada") throw new Error("se esperaba validada");
    expect((await s.json("g1", "tomas.json")).map((t: { ini: number; fin: number }) => [t.ini, t.fin])).toEqual([[0, 10], [10, 20]]);
    const orig = (await s.json("g1", "words.original.json")).palabras as { texto: string; inicio: number; fin: number }[];
    const mi = orig.find((w) => w.texto === "mi")!;
    const plan = orig.find((w) => w.texto === "plan")!;
    // the tail of take 1 (after «mi») and the head of take 2 (before «plan») are gone, except 0.05 s of breath on each side
    expect(r.resumen.duracionFinalS).toBeCloseTo(20 - (10 - mi.fin - 0.05) - (plan.inicio - 0.05 - 10), 2);
    const cut = await s.json("g1", "words.json");
    const cmi = cut.palabras.find((p: { texto: string }) => p.texto === "mi");
    const cplan = cut.palabras.find((p: { texto: string }) => p.texto === "plan");
    expect(cplan.inicio - cmi.fin).toBeCloseTo(0.1, 2);
    const { voz } = await vozCortada(s);
    expect(Math.abs(voz.length - at(r.resumen.duracionFinalS))).toBeLessThanOrEqual(8);
    expect(vaciosDeVoz(voz)).toEqual([]);
  });
});

describe("notas en la pasada 1", () => {
  const NOTAS = { texto: "Notas de este video (mandan…):\n- quita el «este»\nSon preferencias de edición.", notaIds: ["n2"], reglas: 0, reglasTextos: [] };
  it("las notas llegan al prompt y la pasada dice cuáles usó", async () => {
    const s = await setup({ answer: () => REPEAT });
    const prompts: string[] = [];
    const pedidas: number[] = [];
    s.deps.runner = { runJson: (async (a: { prompt: string }) => (prompts.push(a.prompt), REPEAT)) as CutPassDeps["runner"]["runJson"] };
    s.deps.notas = async (pasada) => (pedidas.push(pasada), NOTAS);
    const r = await run(s);
    expect(pedidas).toEqual([1]);
    expect(prompts[0]).toContain(`Notas de la persona:\n${NOTAS.texto}`);
    expect(r.kind === "validada" && r.resumen.notasUsadas).toEqual(["n2"]);
  });
  it("si Claude responde mal, quedan solo los silencios y ninguna nota cuenta como usada", async () => {
    const s = await setup({ answer: () => { throw new InvalidOutputError("x"); } });
    s.deps.notas = async () => NOTAS;
    const r = await run(s);
    if (r.kind !== "validada") throw new Error(r.kind);
    expect(r.resumen.notasUsadas).toEqual([]);
    expect(r.resumen.avisos.join(" ")).toMatch(/solo quité silencios/);
  });
  const TODO = { quitar: [{ desde: 0, hasta: 7, tipo: "error", motivo: "x" }] };
  const CON_REGLAS = { texto: "Reglas guardadas:\n- corta todo\nNotas de este video:\n- quita el «este»", notaIds: ["n2"], reglas: 1, reglasTextos: ["corta todo"] };
  const SIN_REGLAS = { texto: "Notas de este video:\n- quita el «este»", notaIds: ["n2"], reglas: 0, reglasTextos: [] };
  it("un plan imposible con reglas guardadas: lo rehace sin las reglas, las nombra y apunta a estilo:reglas", async () => {
    const s = await setup();
    const prompts: string[] = [];
    s.deps.runner = { runJson: (async (a: { prompt: string }) => (prompts.push(a.prompt), a.prompt.includes("corta todo") ? TODO : REPEAT)) as CutPassDeps["runner"]["runJson"] };
    const pedidas: unknown[] = [];
    s.deps.notas = async (_p, o) => (pedidas.push(o ?? null), o?.sinReglas ? SIN_REGLAS : CON_REGLAS);
    const r = await run(s);
    if (r.kind !== "validada") throw new Error(r.kind);
    expect(pedidas).toEqual([null, { sinReglas: true }]);
    expect(prompts).toHaveLength(2);
    expect((await s.json("g1", "plan-cortes.json")).quitar).toHaveLength(1);
    expect(r.resumen.notasUsadas).toEqual(["n2"]);
    const avisos = r.resumen.avisos.join(" ");
    expect(avisos).toContain("«corta todo»");
    expect(avisos).toContain("pnpm run estilo:reglas");
    expect(avisos).not.toMatch(/solo quité silencios|todo lo que dijiste/);
  });
  it("sigue imposible sin reglas: lo rehace sin tus notas; y si aún así no, solo silencios", async () => {
    const s = await setup();
    const prompts: string[] = [];
    s.deps.runner = { runJson: (async (a: { prompt: string }) => (prompts.push(a.prompt), a.prompt.includes("«este»") ? TODO : REPEAT)) as CutPassDeps["runner"]["runJson"] };
    s.deps.notas = async (_p, o) => (o?.sinReglas ? SIN_REGLAS : CON_REGLAS);
    const r = await run(s);
    if (r.kind !== "validada") throw new Error(r.kind);
    expect(prompts).toHaveLength(3);
    expect(prompts[2]).not.toContain("Notas de la persona");
    expect((await s.json("g1", "plan-cortes.json")).quitar).toHaveLength(1);
    expect(r.resumen.notasUsadas).toEqual([]);
    expect(r.resumen.avisos.join(" ")).toMatch(/sin tus notas/);

    const t = await setup({ answer: () => TODO });
    t.deps.notas = async (_p, o) => (o?.sinReglas ? SIN_REGLAS : CON_REGLAS);
    const r2 = await run(t);
    if (r2.kind !== "validada") throw new Error(r2.kind);
    expect(t.runnerCalls()).toBe(3);
    expect((await t.json("g1", "plan-cortes.json")).quitar).toEqual([]);
    expect(r2.resumen.avisos.join(" ")).toMatch(/todo lo que dijiste/);
  });
  it("rehacer la pasada 1 guarda antes una copia con fecha de plan-cortes.json (también editado a mano)", async () => {
    const s = await setup();
    await run(s);
    const planPath = join(s.dir("g1"), "plan-cortes.json");
    const plan = JSON.parse(await readFile(planPath, "utf8"));
    plan.quitar = [{ desde: 7, hasta: 7, tipo: "error", motivo: "a mano" }];
    const editado = `${JSON.stringify(plan, null, 2)}\n`;
    await writeFile(planPath, editado);
    const r = await run(s, "g1", { rehacer: true });
    expect(await readFile(join(s.dir("g1"), "plan-cortes.anterior-2026-12-06T12-00-00.json"), "utf8")).toBe(editado);
    expect(r.kind === "validada" && r.resumen.avisos).toContain("Guardé una copia de tu plan anterior en plan-cortes.anterior-2026-12-06T12-00-00.json.");
    await run(s, "g1", { rehacer: true });
    expect((await readdir(s.dir("g1"))).filter((f) => f.startsWith("plan-cortes.anterior"))).toHaveLength(2);
  });

  describe("voz que no es de quien habla a la cámara", () => {
    /**
     * One take with a word alone after a pause («hoy») said 20 dB below the rest: someone in the back of the room. The
     * presenter says one more word after it («ya»), unless `cierre`: then «hoy» is the last thing said in the video.
     */
    async function conVozDeFondo(answer?: () => unknown, cierre = false) {
      const baja: [number, number] = cierre ? [8.6, 10] : [8.6, 9.2];
      const amp = cierre ? 2500 : 800;
      const mudo = (t: number) => (t >= 8 && t < 8.6) || (!cierre && t >= 9.2 && t < 9.8);
      const s = await setup({
        ...(cierre ? {} : { words: [...WORDS.slice(0, 7), W("hoy", 8.7, 9.1), W("ya", 9.8, 9.95)] }),
        loud: [{ inicio: 0, fin: 4 }, { inicio: 4.6, fin: 8 }, ...(cierre ? [{ inicio: 8.6, fin: 10 }] : [{ inicio: 8.6, fin: 9.2 }, { inicio: 9.8, fin: 10 }])],
        silence: `${SILENCE}silence_start: 8.0\nsilence_end: 8.6 | silence_duration: 0.6\n${cierre ? "" : "silence_start: 9.2\nsilence_end: 9.8 | silence_duration: 0.6\n"}`,
        ...(answer ? { answer } : {}),
      });
      const base = s.proc.run;
      const prompts: string[] = [];
      const runJson = s.deps.runner.runJson;
      s.deps.runner = { runJson: (async (a: { prompt: string }) => (prompts.push(a.prompt), runJson(a as never))) as CutPassDeps["runner"]["runJson"] };
      s.deps.run = async (cmd, args, opts) => {
        if (args.includes("48000") && args.includes("pcm_s16le")) {
          const x = Int16Array.from({ length: 10 * 48000 }, (_, i) => Math.round((mudo(i / 48000) ? 0 : i / 48000 >= baja[0] && i / 48000 < baja[1] ? amp : 8000) * Math.sin((2 * Math.PI * 220 * i) / 48000)));
          await writeFile(args[args.length - 1] as string, encodeWav16Channels([x, x], 48000));
          return { stdout: "", stderr: "" };
        }
        return base(cmd, args, opts);
      };
      return { s, prompts };
    }

    it("la frase dicha muy por debajo de la voz principal sale del plan, de la voz y de las palabras, y lo avisa", async () => {
      const { s, prompts } = await conVozDeFondo();
      const r = await run(s);
      if (r.kind !== "validada") throw new Error("se esperaba validada");
      const plan = await s.json("g1", "plan-cortes.json");
      expect(plan.quitar).toEqual([expect.objectContaining({ desde: 7, hasta: 7, tipo: "voz-de-fondo" })]);
      const words = await s.json("g1", "words.json");
      expect(words.palabras.map((p: { texto: string }) => p.texto)).not.toContain("hoy");
      expect(words.palabras).toHaveLength(8);
      expect(r.resumen.avisos.join(" ")).toMatch(/mucho más bajo que tu voz.*«hoy»/);
      // Claude is told those words are already out.
      expect(prompts[0]).toContain("[7–7]");
    });

    it("la última frase del video se queda aunque se oiga mucho más bajo: es el cierre de quien habla", async () => {
      const { s } = await conVozDeFondo(undefined, true);
      const r = await run(s);
      if (r.kind !== "validada") throw new Error("se esperaba validada");
      expect((await s.json("g1", "plan-cortes.json")).quitar).toEqual([]);
      expect((await s.json("g1", "words.json")).palabras.map((p: { texto: string }) => p.texto)).toContain("hoy");
      expect(r.resumen.avisos.join(" ")).not.toMatch(/mucho más bajo que tu voz/);
    });

    it("se quita aunque Claude no proponga nada o falle, y se suma a lo que Claude sí quita", async () => {
      const { s } = await conVozDeFondo(() => REPEAT);
      await run(s);
      const plan = await s.json("g1", "plan-cortes.json");
      expect(plan.quitar.map((q: { desde: number; hasta: number; tipo: string }) => [q.desde, q.hasta, q.tipo])).toEqual([[2, 3, "toma-repetida"], [7, 7, "voz-de-fondo"]]);
      const mal = await conVozDeFondo(() => {
        throw new InvalidOutputError("no es JSON");
      });
      await run(mal.s);
      expect((await mal.s.json("g1", "plan-cortes.json")).quitar).toEqual([expect.objectContaining({ desde: 7, hasta: 7, tipo: "voz-de-fondo" })]);
    });

    it("una toma dicha toda al mismo nivel no pierde nada por esta regla", async () => {
      const s = await setup();
      await run(s);
      expect((await s.json("g1", "plan-cortes.json")).quitar).toEqual([]);
    });
  });

  describe("planDeRespaldo: el último escalón cuando ningún plan sale válido", () => {
    const palabras = [0, 1, 2].map((i) => ({ i, texto: `p${i}`, inicio: i, fin: i + 0.5 }));
    const toma = { archivo: "t/a.mov", duracionS: 4 };
    const fondo = (desde: number, hasta: number) => ({ desde, hasta, tipo: "voz-de-fondo" as const, motivo: "se oye bajo" });

    it("solo silencios y la voz de fondo, si con eso el plan sale", () => {
      const r = planDeRespaldo({ toma, pausas: [], fondo: [fondo(1, 1)], words: palabras });
      expect(r.check.ok).toBe(true);
      expect(r.sinFondo).toBe(false);
      expect(r.plan.quitar).toEqual([fondo(1, 1)]);
    });

    it("si la voz de fondo sola ya deja el video sin palabras, tampoco se quita: antes esto terminaba en error sin intentar nada", () => {
      const r = planDeRespaldo({ toma, pausas: [], fondo: [fondo(0, 2)], words: palabras });
      expect(r.check.ok).toBe(true);
      expect(r.sinFondo).toBe(true);
      expect(r.plan.quitar).toEqual([]);
    });
  });

  describe("varias tomas", () => {
    const stereo = (seconds: number) => {
      const n = Math.round(seconds * 48000);
      const x = Int16Array.from({ length: n }, (_, i) => Math.round(3000 * Math.sin((2 * Math.PI * 220 * i) / 48000)));
      return encodeWav16Channels([x, x], 48000);
    };
    /** The same fake as the other tests, plus the 48 kHz stereo decode the join does. */
    async function multi() {
      const dense = Array.from({ length: 12 }, (_, i) => W(`p${i}`, 0.3 + i * 0.7, 0.6 + i * 0.7));
      const s = await setup({ words: dense });
      const base = s.proc.run;
      s.deps.run = async (cmd, args, opts) => {
        if (args.includes("48000") && args.includes("pcm_s16le")) {
          await writeFile(args[args.length - 1] as string, stereo(10));
          return { stdout: "", stderr: "" };
        }
        return base(cmd, args, opts);
      };
      return s;
    }
    const todoHablando = (s: Awaited<ReturnType<typeof multi>>) => forzarTipos(s, { "t/a.mov": "hablando", "t/b.mov": "hablando", "t/c.mov": "hablando" });
    const runMulti = (s: Awaited<ReturnType<typeof multi>>, extra: { rehacer?: boolean; tomas?: string[] } = {}) =>
      runCutPass(s.deps, { scriptId: "g1", tomaPath: "t/a.mov", tomasPaths: extra.tomas ?? ["t/a.mov", "t/b.mov"], ...(extra.rehacer ? { rehacer: true } : {}) });

    it("une las tomas primero y corta el ensamble: toma, tomas.json y voz.wav quedan en la carpeta del guion", async () => {
      const s = await multi();
      await todoHablando(s);
      const r = await runMulti(s);
      expect(r.kind).toBe("validada");
      const files = await readdir(s.dir("g1"));
      expect(files).toEqual(expect.arrayContaining(["ensamble.mp4", "voz.wav", "tomas.json", "cortado.mp4"]));
      const estado = await s.json("g1", "estado.json");
      expect(estado.toma.archivo).toBe(join(s.dir("g1"), "ensamble.mp4"));
      expect((await s.json("g1", "tomas.json")).map((t: { archivo: string }) => t.archivo)).toEqual([resolve("t/a.mov"), resolve("t/b.mov")]);
      // the cut reads the joined video, not the originals
      expect(s.proc.renders().at(-1)!.args).toContain(join(s.dir("g1"), "ensamble.mp4"));
    });

    it("otra lista de tomas sin --pasada 1 avisa en vez de mezclar", async () => {
      const s = await multi();
      await todoHablando(s);
      await runMulti(s);
      await expect(runMulti(s, { tomas: ["t/a.mov", "t/c.mov"] })).rejects.toBeInstanceOf(TakeChangedError);
    });

    it("rehacer vuelve a unir las tomas", async () => {
      const s = await multi();
      await todoHablando(s);
      await runMulti(s);
      const antes = await readFile(join(s.dir("g1"), "tomas.json"), "utf8");
      await runMulti(s, { rehacer: true, tomas: ["t/a.mov", "t/b.mov", "t/c.mov"] });
      expect(await readFile(join(s.dir("g1"), "tomas.json"), "utf8")).not.toBe(antes);
      expect(await s.json("g1", "tomas.json")).toHaveLength(3);
    });

    describe("seguir editando después de un fallo o de un cambio (huella de las entradas del plan)", () => {
      const tres = ["t/a.mov", "t/b.mov", "t/c.mov"];
      /** The cut render fails while `roto.v` is true: the pass stops with the plan written and the state in «generada», as when a stretch without voice is left. */
      async function conFallo() {
        const s = await multi();
        const roto = { v: false };
        const base = s.deps.run;
        s.deps.run = async (cmd, args, opts) => {
          if (roto.v && String(args.at(-1)).endsWith("cortado.tmp.mp4")) throw new ProcessError("ffmpeg falló (código 1)", { code: 1, stderr: "x" });
          return base(cmd, args, opts);
        };
        return { s, roto };
      }
      const plan = async (s: Awaited<ReturnType<typeof multi>>) => readFile(join(s.dir("g1"), "plan-cortes.json"), "utf8");

      it("falla al cortar con una toma mal marcada; la persona la marca como «Casa» y seguir editando rehace el plan en vez de repetir el viejo", async () => {
        const { s, roto } = await conFallo();
        await forzarTipos(s, { "t/a.mov": "hablando", "t/b.mov": "hablando", "t/c.mov": "hablando" });
        roto.v = true;
        await expect(runMulti(s, { tomas: tres })).rejects.toBeInstanceOf(ProcessError);
        expect((await s.json("g1", "estado.json")).pasadas[0].estado).toBe("generada");
        const huellaVieja = (await s.json("g1", "plan-cortes.entradas.json")).huella;
        expect((await s.json("g1", "tomas.json")).map((t: { archivo: string }) => t.archivo)).toEqual(tres.map((t) => resolve(t)));
        expect(s.runnerCalls()).toBe(1);

        // The person fixes the mark and presses «Seguir editando» (the same command, without --pasada 1).
        await forzarTipos(s, { "t/a.mov": "hablando", "t/b.mov": "apoyo", "t/c.mov": "hablando" });
        roto.v = false;
        const r = await runMulti(s, { tomas: tres });
        if (r.kind !== "validada") throw new Error("se esperaba validada");
        expect(s.runnerCalls()).toBe(2);
        expect((await s.json("g1", "plan-cortes.entradas.json")).huella).not.toBe(huellaVieja);
        expect((await s.json("g1", "tomas.json")).map((t: { archivo: string }) => t.archivo)).toEqual([resolve("t/a.mov"), resolve("t/c.mov")]);
        expect((await s.json("g1", "tipos-tomas.json")).map((t: { tipo: string }) => t.tipo)).toEqual(["hablando", "apoyo", "hablando"]);
        expect(parseWav16(await readFile(join(s.dir("g1"), "voz.wav"))).samples.length).toBe(20 * 48000);
        expect(r.resumen.avisos.join(" ")).toContain("cambió lo que marcaste como «Hablando» o «Casa»");
        // The stale plan is kept aside, dated, never reused.
        expect((await readdir(s.dir("g1"))).some((f) => f.startsWith("plan-cortes.anterior"))).toBe(true);
      });

      it("si nada cambió, seguir editando después del fallo retoma el mismo plan sin volver a preguntarle a Claude", async () => {
        const { s, roto } = await conFallo();
        await todoHablando(s);
        roto.v = true;
        await expect(runMulti(s)).rejects.toBeInstanceOf(ProcessError);
        const viejo = await plan(s);
        roto.v = false;
        expect((await runMulti(s)).kind).toBe("validada");
        expect(await plan(s)).toBe(viejo);
        expect(s.runnerCalls()).toBe(1);
      });

      it("guarda la huella junto al plan y con las mismas entradas no rehace nada", async () => {
        const s = await multi();
        await todoHablando(s);
        await runMulti(s);
        const e = await s.json("g1", "plan-cortes.entradas.json");
        expect(e.version).toBe(1);
        expect(Object.keys(e.partes).sort()).toEqual(["idioma", "lado", "lienzo", "nombres", "tipos", "tomas"]);
        expect((await runMulti(s)).kind).toBe("ya-validada");
        expect(s.runnerCalls()).toBe(1);
      });

      it.each([
        ["los nombres propios", async (s: Awaited<ReturnType<typeof multi>>) => writeFile(join(s.dir("g1"), "vocabulario.json"), JSON.stringify({ nombres: ["La Pradera"] }))],
        ["la respuesta a «¿grabaste con la cámara de lado?»", async (s: Awaited<ReturnType<typeof multi>>) => {
          const m = await s.json("g1", "manifest.json");
          await writeFile(join(s.dir("g1"), "manifest.json"), JSON.stringify({ ...m, camaraDeLado: "si" }));
        }],
        ["el tamaño del video del estilo", async (s: Awaited<ReturnType<typeof multi>>) => void (s.deps.lienzo = { ancho: 1080, alto: 1920, fps: 30 })],
        ["el idioma de la voz", async (s: Awaited<ReturnType<typeof multi>>) => void (s.deps.config = { ...s.deps.config, language: "en" })],
      ])("cambiar %s rehace los cortes, aunque ya estuvieran aprobados, y dice por qué", async (queCambio, cambiar) => {
        const s = await multi();
        await todoHablando(s);
        await runMulti(s);
        await approveCutPass(s.deps, { scriptId: "g1" });
        expect((await runMulti(s)).kind).toBe("ya-aprobada");
        await cambiar(s);
        const r = await runMulti(s);
        if (r.kind !== "validada") throw new Error("se esperaba validada");
        expect(r.resumen.avisos.join(" ")).toContain(`cambió ${queCambio}`);
        expect(s.runnerCalls()).toBe(2);
        expect((await s.json("g1", "estado.json")).pasadas[0].estado).toBe("validada");
        // And once redone it is stable again.
        expect((await runMulti(s)).kind).toBe("ya-validada");
      });

      it("encender la tarjeta de cierre después de cortar rehace los cortes (el video necesita su cola) y lo dice; sin tarjeta la huella es la de siempre", async () => {
        const s = await multi();
        await todoHablando(s);
        await runMulti(s);
        const antes = await s.json("g1", "plan-cortes.entradas.json");
        await approveCutPass(s.deps, { scriptId: "g1" });
        s.deps.colaCierreS = 2.5;
        expect(await cambiosDesdeLosCortes(s.deps, { scriptId: "g1", tomas: ["t/a.mov", "t/b.mov"] })).toEqual(["la tarjeta de cierre de «Mi marca»"]);
        const r = await runMulti(s);
        if (r.kind !== "validada") throw new Error("se esperaba validada");
        expect(r.resumen.avisos.join(" ")).toContain("cambió la tarjeta de cierre de «Mi marca»");
        expect((await s.json("g1", "words.json")).colaCierreS).toBe(2.5);
        expect((await runMulti(s)).kind).toBe("ya-validada");
        // off again: the fingerprint is exactly the one from before cards existed
        delete s.deps.colaCierreS;
        await runMulti(s);
        expect(await s.json("g1", "plan-cortes.entradas.json")).toEqual(antes);
      });

      it("rehacer los cortes por un cambio borra también lo que salió de ellos (apoyos)", async () => {
        const s = await multi();
        await todoHablando(s);
        await runMulti(s);
        for (const f of ["apoyo-estado.json", "apoyos.json", "apoyo.mp4"]) await writeFile(join(s.dir("g1"), f), "x");
        await forzarTipos(s, { "t/a.mov": "hablando", "t/b.mov": "apoyo" });
        await runMulti(s);
        const files = await readdir(s.dir("g1"));
        for (const f of ["apoyo-estado.json", "apoyos.json", "apoyo.mp4"]) expect(files).not.toContain(f);
      });

      it("un proyecto de antes (sin huella guardada) se deja como está", async () => {
        const s = await multi();
        await todoHablando(s);
        await runMulti(s);
        await rm(join(s.dir("g1"), "plan-cortes.entradas.json"));
        await writeFile(join(s.dir("g1"), "vocabulario.json"), JSON.stringify({ nombres: ["Otro"] }));
        expect((await runMulti(s)).kind).toBe("ya-validada");
        expect(await cambiosDesdeLosCortes(s.deps, { scriptId: "g1", tomas: ["t/a.mov", "t/b.mov"] })).toEqual([]);
      });

      it("cambiosDesdeLosCortes dice qué cambió sin tocar nada (lo usa la línea de comandos antes de retomar una pasada posterior)", async () => {
        const s = await multi();
        await todoHablando(s);
        const tomas = ["t/a.mov", "t/b.mov"];
        expect(await cambiosDesdeLosCortes(s.deps, { scriptId: "g1", tomas })).toEqual([]);
        await runMulti(s);
        expect(await cambiosDesdeLosCortes(s.deps, { scriptId: "g1", tomas })).toEqual([]);
        await forzarTipos(s, { "t/a.mov": "hablando", "t/b.mov": "apoyo" });
        const antes = await plan(s);
        expect(await cambiosDesdeLosCortes(s.deps, { scriptId: "g1", tomas })).toEqual(["lo que marcaste como «Hablando» o «Casa»"]);
        expect(await plan(s)).toBe(antes);
      });
    });

    describe("tomas de apoyo", () => {
      it("saca la toma de apoyo de la voz: tomas.json y las palabras solo tienen la que habla, y tipos-tomas.json las lista todas", async () => {
        const s = await multi();
        const r = await runMulti(s);
        expect(r.kind).toBe("validada");
        expect((await s.json("g1", "tomas.json")).map((t: { archivo: string }) => t.archivo)).toEqual([resolve("t/a.mov")]);
        const tipos = await s.json("g1", "tipos-tomas.json");
        expect(tipos.map((t: { archivo: string; tipo: string }) => [t.archivo, t.tipo])).toEqual([[resolve("t/a.mov"), "hablando"], [resolve("t/b.mov"), "apoyo"]]);
        const words = await s.json("g1", "words.original.json");
        expect(words.duracionS).toBeLessThanOrEqual(10.01);
        const voz = parseWav16(await readFile(join(s.dir("g1"), "voz.wav")));
        expect(voz.samples.length).toBe(10 * 48000);
      });

      it("el video se une una sola vez, solo con las tomas que hablan y al tamaño del estilo; clasificar solo usa el audio", async () => {
        const s = await multi();
        s.deps.lienzo = { ancho: 1080, alto: 1920, fps: 30 };
        await runMulti(s);
        const uniones = s.proc.calls.filter((c) => c.args.includes("-filter_complex") && String(c.args.at(-1)).endsWith("ensamble.tmp.mp4"));
        expect(uniones).toHaveLength(1);
        const filtro = uniones[0]!.args[uniones[0]!.args.indexOf("-filter_complex") + 1] as string;
        expect(filtro).toContain("scale=1080:1920");
        expect(filtro).toContain("concat=n=1:");
      });

      it("lo que se dice en una toma de la casa nunca llega a la voz ni a las palabras del video", async () => {
        const s = await multi();
        await forzarTipos(s, { "t/a.mov": "hablando", "t/b.mov": "apoyo" });
        await runMulti(s);
        const tomas = (await s.json("g1", "tomas.json")) as { archivo: string; ini: number; fin: number }[];
        expect(tomas.map((t) => t.archivo)).toEqual([resolve("t/a.mov")]);
        const fin = tomas.at(-1)!.fin;
        for (const f of ["words.original.json", "words.json"]) {
          const w = (await s.json("g1", f)) as { duracionS: number; palabras: { fin: number }[] };
          expect(w.duracionS).toBeLessThanOrEqual(fin + 0.01);
          expect(w.palabras.every((p) => p.fin <= fin + 0.01)).toBe(true);
        }
        // The voice track is only as long as the talking take: the other take's sound is not in it.
        expect(parseWav16(await readFile(join(s.dir("g1"), "voz.wav"))).samples.length).toBe(Math.round(fin * 48000));
      });

      it("el manifiesto puede forzar el tipo de una toma", async () => {
        const s = await multi();
        await forzarTipos(s, { "t/a.mov": "hablando", "t/b.mov": "apoyo", "t/c.mov": "hablando" });
        await runMulti(s, { tomas: ["t/a.mov", "t/b.mov", "t/c.mov"] });
        expect((await s.json("g1", "tomas.json")).map((t: { archivo: string }) => t.archivo)).toEqual([resolve("t/a.mov"), resolve("t/c.mov")]);
      });

      it("volver a correr sin rehacer con la misma lista no la toma por otra toma", async () => {
        const s = await multi();
        await runMulti(s);
        expect((await runMulti(s)).kind).toBe("ya-validada");
      });

      it("si ninguna toma habla, avisa que no hay voz", async () => {
        const s = await multi();
        await forzarTipos(s, { "t/a.mov": "apoyo", "t/b.mov": "apoyo" });
        await expect(runMulti(s)).rejects.toBeInstanceOf(NoSpeechError);
      });

      it("rehacer la pasada 1 borra el estado y el plan de apoyos", async () => {
        const s = await multi();
        await runMulti(s);
        for (const f of ["apoyo-estado.json", "apoyos.json", "apoyo.mp4"]) await writeFile(join(s.dir("g1"), f), "x");
        await runMulti(s, { rehacer: true });
        const files = await readdir(s.dir("g1"));
        expect(files).not.toContain("apoyo-estado.json");
        expect(files).not.toContain("apoyos.json");
        expect(files).not.toContain("apoyo.mp4");
      });
    });
  });
});
