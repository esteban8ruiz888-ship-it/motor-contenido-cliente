import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { encodeWav16 } from "../../src/edit/audio.ts";
import type { EditConfig } from "../../src/edit/config.ts";
import { createFakeRunProcess } from "../../src/edit/fake-proc.ts";
import type { FakeCall } from "../../src/edit/fake-proc.ts";
import { GraphicsPlanSchema } from "../../src/edit/graphics-plan.ts";
import { ProcessError } from "../../src/edit/proc.ts";
import type { EditState } from "../../src/edit/schemas.ts";
import { SAMPLE_RATE, toPcm16 } from "../../src/edit/sound-dsp.ts";
import type { SoundPlan } from "../../src/edit/sound-events.ts";
import {
  GraphicsNotApprovedError,
  MasterNotMetError,
  SoundInputsChangedError,
  SoundPlanInvalidError,
  approveSoundPass,
  chooseMusic,
  runSoundPass,
} from "../../src/edit/sound-pass.ts";
import type { SoundPassDeps, SoundPassInput } from "../../src/edit/sound-pass.ts";
import { ArnesFalloError } from "../../src/edit/audio-arnes.ts";
import type { ArnesResultado } from "../../src/edit/audio-arnes.ts";
import { approve, markGenerated, markValidated, newState, readState, skip, writeState } from "../../src/edit/state.ts";
import { DEFAULT_ESTILO } from "../../src/edit/style.ts";
import type { EstiloVideo } from "../../src/edit/style.ts";
import { sha256Hex } from "../../src/edit/subtitle-plan.ts";

const NOW = new Date("2026-12-09T15:00:00.000Z");
const SR = SAMPLE_RATE;
const DUR = 11.6;

// The spike take: texto, inicio, fin, origen.i, origen.inicio, origen.fin.
const SPIKE: [string, number, number, number, number, number][] = [
  ["Tengo", 0.03, 0.45, 0, 0.03, 0.45], ["a", 0.45, 0.51, 1, 0.45, 0.51], ["la", 0.51, 0.6, 2, 0.51, 0.6], ["venta", 0.6, 0.942, 3, 0.6, 0.942],
  ["una", 0.942, 1.22, 4, 0.942, 1.22], ["casa", 1.22, 1.567, 5, 1.22, 1.567], ["de", 1.567, 1.72, 6, 1.567, 1.72], ["tres", 1.72, 2.02, 7, 1.72, 2.02],
  ["habitaciones", 2.02, 2.85, 8, 2.02, 2.85], ["en", 2.85, 3.08, 9, 2.85, 3.08], ["el", 3.08, 3.21, 10, 3.08, 3.21], ["norte", 3.21, 3.527, 11, 3.21, 3.527],
  ["de", 3.527, 3.62, 12, 3.527, 3.62], ["la", 3.62, 3.81, 13, 3.62, 3.81], ["ciudad.", 3.81, 4.2, 14, 3.81, 4.23], ["La", 4.25, 4.44, 26, 11.75, 11.94],
  ["casa", 4.44, 4.83, 27, 11.94, 12.33], ["tiene", 4.83, 5.17, 28, 12.33, 12.67], ["un", 5.17, 5.36, 29, 12.67, 12.86], ["jardín", 5.36, 5.85, 30, 12.86, 13.35],
  ["enorme", 5.85, 6.235, 31, 13.35, 13.735], ["y", 6.235, 6.362, 32, 13.735, 13.862], ["una", 6.362, 6.61, 33, 13.862, 14.11], ["cocina", 6.61, 7.29, 34, 14.11, 14.79],
  ["recién", 7.29, 7.5, 35, 14.79, 15], ["remodelada.", 7.5, 8.21, 36, 15, 15.71], ["El", 8.29325, 8.50325, 37, 16.94, 17.15], ["precio", 8.50325, 8.89325, 38, 17.15, 17.54],
  ["es", 8.89325, 9.082, 39, 17.54, 17.729], ["de", 9.082, 9.45325, 40, 17.729, 18.1], ["350", 9.45325, 10.37325, 41, 18.1, 19.02],
  ["millones", 10.37325, 10.87325, 42, 19.02, 19.52], ["de", 10.87325, 11.03325, 43, 19.52, 19.68], ["pesos.", 11.03325, 11.56325, 44, 19.68, 20.21],
];
const WORDS_FILE = {
  version: 1,
  linea: "cortado",
  duracionS: DUR,
  idioma: "es",
  metodo: "dtw+energia",
  palabras: SPIKE.map(([texto, inicio, fin, oi, oa, ob], i) => ({ i, texto, inicio, fin, origen: { i: oi, inicio: oa, fin: ob } })),
};
const PLAN_GRAFICOS = GraphicsPlanSchema.parse({
  version: 1,
  palabrasHuella: "p",
  subtitulosHuella: "s",
  estiloHuella: "e",
  duracionS: DUR,
  acento: "principal",
  piezas: [
    { id: "g1", tipo: "gancho-apilado", capa: "delante", opciones: [{ lineas: [{ i: 0, texto: "TENGO", chica: false, px: 150 }], inicio: 0, fin: 2.737, salida: "barrido" }] },
    { id: "c350", tipo: "cifra-gigante", capa: "delante", palabras: [30], valor: "350", unidad: { texto: "millones", palabras: [31] }, px: 300, unidadPx: 60, inicio: 9.423, fin: 10.9 },
  ],
});
const toJson = (v: unknown) => `${JSON.stringify(v, null, 2)}\n`;

let root: string;
let dir: string;
let musicDir: string;
let estiloPath: string;

async function writeEstilo(patch?: (e: EstiloVideo) => void) {
  const e = structuredClone(DEFAULT_ESTILO);
  e.sonido.musica.carpeta = musicDir;
  patch?.(e);
  await writeFile(estiloPath, toJson(e));
}

function stateWith4(p4: "aprobada" | "validada", planGraficos: string): EditState {
  let s = newState({ scriptId: "s1", toma: { archivo: "toma.mp4", duracionS: 20, ancho: 1080, alto: 1920, tieneAudio: true }, now: NOW });
  const ok = (st: EditState, n: number, archivos: string[], huella = "h") =>
    approve(markValidated(markGenerated(st, n, { now: NOW, archivos, huellaPlan: null }), n, { now: NOW, archivos, huellaPlan: huella, avisos: [] }), n, { now: NOW, huellaPlan: huella });
  s = ok(s, 1, ["words.json"]);
  s = skip(s, 2, { now: NOW, aviso: "x" });
  s = ok(s, 3, ["subtitulado.mp4", "FINAL.mp4"]);
  const h4 = sha256Hex(planGraficos);
  const v4 = markValidated(markGenerated(s, 4, { now: NOW, archivos: [], huellaPlan: h4 }), 4, { now: NOW, archivos: ["graficado.mp4"], huellaPlan: h4, avisos: [] });
  return p4 === "aprobada" ? approve(v4, 4, { now: NOW, huellaPlan: h4, archivos: ["graficado.mp4", "FINAL.mp4"] }) : v4;
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "sound-pass-"));
  dir = join(root, "out", "s1");
  musicDir = join(root, "musica");
  estiloPath = join(root, "estilo-video.json");
  await mkdir(dir, { recursive: true });
  const plan = toJson(PLAN_GRAFICOS);
  await writeFile(join(dir, "words.json"), toJson(WORDS_FILE));
  await writeFile(join(dir, "plan-graficos.json"), plan);
  await writeFile(join(dir, "aprobacion-graficos.json"), toJson({ version: 1, planHuella: sha256Hex(plan), gancho: 1, fecha: NOW.toISOString() }));
  await writeFile(join(dir, "subtitulado.mp4"), "video-sub");
  await writeFile(join(dir, "graficado.mp4"), "video-graf");
  await writeFile(join(dir, "voz-cortada.wav"), VOICE);
  await writeFile(join(dir, "FINAL.mp4"), "video-graf");
  await writeState(dir, stateWith4("aprobada", plan));
  await writeEstilo();
});
afterEach(() => rm(root, { recursive: true, force: true }));

const VOICE = (() => {
  const n = Math.round(DUR * SR);
  const x = new Float32Array(n);
  for (let i = 0; i < n; i++) x[i] = 0.2 * Math.sin((2 * Math.PI * 200 * i) / SR);
  return encodeWav16(toPcm16(x), SR);
})();
const LOUDNORM = readFileSync("test/edit/fixtures/loudnorm-pass1.txt", "utf8");
const EBUR = readFileSync("test/edit/fixtures/ebur128-summary.txt", "utf8");

const isPass2 = (c: FakeCall) => c.args.includes("-c:a") && c.args.includes("aac");
const isMixWav = (c: FakeCall) => c.args.includes("-filter_complex") && c.args.includes("pcm_s16le") && !c.args.includes("-f");
const graphOf = (c: FakeCall) => c.args[c.args.indexOf("-filter_complex") + 1] as string;

const ARNES_OK: ArnesResultado = { ok: true, chequeos: [] };

function setup(o: { pass2Fails?: boolean; onPass2?: () => void; arnes?: SoundPassDeps["arnes"] } = {}) {
  const fake = createFakeRunProcess((c) => {
    const out = c.args[c.args.length - 1] as string;
    if (c.args.includes("-ac") && c.args.includes("pcm_s16le")) return void writeFileSync(out, VOICE);
    if (c.args.some((a) => a.startsWith("ebur128"))) return { stdout: "", stderr: EBUR };
    if (isMixWav(c)) {
      writeFileSync(out, "wav");
      return { stdout: "", stderr: LOUDNORM };
    }
    if (isPass2(c)) {
      o.onPass2?.();
      if (o.pass2Fails) {
        writeFileSync(out, "medio");
        throw new ProcessError("ffmpeg falló (código 1)", { code: 1, stderr: "boom" });
      }
      writeFileSync(out, `mp4-${fake.calls.length}`);
      return { stdout: "", stderr: LOUDNORM };
    }
    if (c.args.some((a) => a.includes("loudnorm"))) return { stdout: "", stderr: LOUDNORM };
  });
  const config: EditConfig = {
    ffmpegBin: "ffmpeg", ffprobeBin: "ffprobe", whisperBin: "w", modelPath: "m", language: "es",
    outRoot: join(root, "out"), tmpDir: join(root, "tmp"), dtwPreset: null,
    estiloPath, fontRoots: [], hyperframesBin: undefined,
  };
  const deps = { run: fake.run, config, now: () => NOW, arnes: o.arnes ?? (async () => ARNES_OK) };
  return { ...fake, deps, run: (input: Partial<SoundPassInput> = {}) => runSoundPass(deps, { scriptId: "s1", ...input }) };
}

const readPlan = async (): Promise<SoundPlan> => JSON.parse(await readFile(join(dir, "plan-sonido.json"), "utf8"));
const estado5 = async () => (await readState(dir))!.pasadas[4]!;

describe("chooseMusic (Review Focus 3)", () => {
  const base = { modo: "auto" as const, sinMusica: false };
  it("elige la fuente", () => {
    expect(chooseMusic({ ...base, archivosCarpeta: null })).toEqual({ fuente: "sintetizada", archivo: null });
    expect(chooseMusic({ ...base, archivosCarpeta: ["b.mp3", "A.WAV", "notas.txt"] })).toEqual({ fuente: "propia", archivo: "A.WAV" });
    expect(chooseMusic({ ...base, archivosCarpeta: [] })).toEqual({ fuente: "sintetizada", archivo: null });
    expect(chooseMusic({ ...base, archivosCarpeta: ["notas.txt"] })).toEqual({ fuente: "sintetizada", archivo: null });
    expect(chooseMusic({ ...base, sinMusica: true, musicaArg: "x.mp3", archivosCarpeta: ["a.mp3"] })).toEqual({ fuente: "ninguna", archivo: null });
    expect(chooseMusic({ ...base, musicaArg: "/x/mia.mp3", archivosCarpeta: ["a.mp3"] })).toEqual({ fuente: "propia", archivo: "/x/mia.mp3" });
    expect(chooseMusic({ modo: "ninguna", sinMusica: false, archivosCarpeta: ["a.mp3"] })).toEqual({ fuente: "ninguna", archivo: null });
    expect(chooseMusic({ modo: "sintetizada", sinMusica: false, archivosCarpeta: ["a.mp3"] })).toEqual({ fuente: "sintetizada", archivo: null });
  });
});

describe("runSoundPass", () => {
  it("la voz sale solo de voz-cortada.wav; si falta, error claro y no toca nada", async () => {
    await rm(join(dir, "voz-cortada.wav"));
    const s = setup();
    await expect(s.run()).rejects.toThrow(/voz-cortada\.wav.*pasada 1.*pnpm run edit s1 --pasada 1/);
    expect(s.calls).toHaveLength(0);
    expect(existsSync(join(dir, "plan-sonido.json"))).toBe(false);
  });

  it("la mezcla lee la voz cortada como entrada 1 y nunca la saca del MP4", async () => {
    const s = setup();
    await s.run();
    const medida = s.calls.find((c) => c.args.includes("-f") && c.args.includes("null"))!;
    const ins = medida.args.flatMap((a, i) => (medida.args[i - 1] === "-i" ? [a] : []));
    expect(ins[1]).toBe(join(dir, "voz-cortada.wav"));
    expect(s.calls.some((c) => c.args.some((a) => a.endsWith("voz.wav")))).toBe(false);
  });

  it("camino feliz: plan con los eventos del spike, video, medición y pasada 5 validada", async () => {
    const s = setup();
    const r = await s.run();
    expect(r.kind).toBe("validada");
    const plan = await readPlan();
    expect(plan.eventos.map((e) => [e.id, e.t, e.sonido])).toEqual([
      ["gancho", 2.487, "whoosh"],
      ["corte-1", 4.225, "whoosh"],
      ["corte-2", 8.252, "whoosh"],
      ["cifra-c350", 9.423, "golpe"],
    ]);
    expect(plan.musica).toEqual({ fuente: "sintetizada", archivo: null, bpm: 122 });
    for (const f of ["sonorizado.mp4", "medicion-sonido.json", "render-sonido/mezcla-final.wav", "render-sonido/efectos.wav", "render-sonido/musica.wav"]) {
      expect(existsSync(join(dir, f))).toBe(true);
    }
    expect(existsSync(join(dir, "sonorizado.tmp.mp4"))).toBe(false);
    const p5 = await estado5();
    expect(p5.estado).toBe("validada");
    expect(p5.huellaPlan).toBe(sha256Hex(await readFile(join(dir, "plan-sonido.json"))));
    if (r.kind === "validada") {
      expect(r.resumen.eventos).toHaveLength(4);
      expect(r.resumen.cumple).toBe(true);
      expect(r.resumen.musica.fuente).toBe("sintetizada");
    }
    const n = s.calls.length;
    expect((await s.run()).kind).toBe("ya-validada");
    expect(s.calls.length).toBe(n);
  });

  it("con tomas de apoyo: un whoosh en cada transición hacia una toma de apoyo, y el arnés los recibe", async () => {
    // 30 fps: the support take runs from 5.0 s (frame 150) to 6.5 s; only the cut TO the support take gets a whoosh
    await writeFile(join(dir, "apoyos.json"), JSON.stringify([{ ini: 5, fin: 6.5, archivo: "t/b.mov", desde: 0 }]));
    let visto: Parameters<NonNullable<SoundPassDeps["arnes"]>>[0] | undefined;
    const s = setup({ arnes: async (a) => ((visto = a), ARNES_OK) });
    expect((await s.run()).kind).toBe("validada");
    const plan = await readPlan();
    expect(plan.eventos.find((e) => e.tipo === "transicion")).toEqual({ id: "transicion-1", t: 5, tipo: "transicion", sonido: "whoosh" });
    expect(plan.eventos.filter((e) => e.tipo === "transicion")).toHaveLength(1);
    expect(visto?.eventos).toHaveLength(5);
  });

  it("con la cola de la tarjeta de cierre, el arnés sabe cuántos segundos del final son silencio a propósito", async () => {
    await writeFile(join(dir, "words.json"), toJson({ ...WORDS_FILE, colaCierreS: 2.5 }));
    let visto: Parameters<NonNullable<SoundPassDeps["arnes"]>>[0] | undefined;
    const s = setup({ arnes: async (a) => ((visto = a), ARNES_OK) });
    expect((await s.run()).kind).toBe("validada");
    expect(visto?.colaS).toBe(2.5);
  });

  it("mientras renderiza el estado es «generada»; si falla la pasada 2 queda así, sin video ni .tmp", async () => {
    let visto = "";
    const s = setup({ pass2Fails: true, onPass2: () => (visto = JSON.parse(readFileSync(join(dir, "estado.json"), "utf8")).pasadas[4].estado) });
    await expect(s.run()).rejects.toThrow();
    expect(visto).toBe("generada");
    expect((await estado5()).estado).toBe("generada");
    expect(existsSync(join(dir, "sonorizado.mp4"))).toBe(false);
    expect(existsSync(join(dir, "sonorizado.tmp.mp4"))).toBe(false);
  });

  it("sin la pasada 4 aprobada → GraphicsNotApprovedError", async () => {
    await writeState(dir, stateWith4("validada", toJson(PLAN_GRAFICOS)));
    await expect(setup().run()).rejects.toBeInstanceOf(GraphicsNotApprovedError);
  });

  it("plan-graficos.json editado después de aprobarlo → SoundInputsChangedError", async () => {
    await writeFile(join(dir, "plan-graficos.json"), toJson({ ...PLAN_GRAFICOS, acento: "lujo" }));
    await expect(setup().run()).rejects.toBeInstanceOf(SoundInputsChangedError);
  });

  it("sin words.json: un error claro que nombra --pasada 1", async () => {
    await rm(join(dir, "words.json"));
    await expect(setup().run()).rejects.toThrow("--pasada 1");
  });

  it("la persona borra un efecto: se respeta, se revalida y se vuelve a renderizar", async () => {
    const s = setup();
    await s.run();
    const plan = await readPlan();
    plan.eventos.splice(1, 1);
    await writeFile(join(dir, "plan-sonido.json"), toJson(plan));
    const n = s.calls.length;
    const r = await s.run();
    expect(r.kind).toBe("validada");
    expect(s.calls.length).toBeGreaterThan(n);
    expect((await readPlan()).eventos.map((e) => e.id)).toEqual(["gancho", "corte-2", "cifra-c350"]);
  });

  it("dos efectos a 0.3 s → SoundPlanInvalidError con los dos tiempos; nada cambia", async () => {
    const s = setup();
    await s.run();
    const plan = await readPlan();
    plan.eventos[1]!.t = 2.787;
    const text = toJson(plan);
    await writeFile(join(dir, "plan-sonido.json"), text);
    const before = await readFile(join(dir, "estado.json"), "utf8");
    const video = await readFile(join(dir, "sonorizado.mp4"), "utf8");
    const n = s.calls.length;
    const err = await s.run().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(SoundPlanInvalidError);
    expect((err as SoundPlanInvalidError).errores.join(" ")).toMatch(/2\.487 s.*2\.787 s/);
    expect(s.calls.length).toBe(n);
    expect(await readFile(join(dir, "estado.json"), "utf8")).toBe(before);
    expect(await readFile(join(dir, "sonorizado.mp4"), "utf8")).toBe(video);
    expect(await readFile(join(dir, "plan-sonido.json"), "utf8")).toBe(text);
  });

  it("cambiar el estilo rehace un plan sin editar (con aviso) y conserva uno editado (con otro aviso)", async () => {
    const s = setup();
    await s.run();
    await writeEstilo((e) => (e.sonido.musica.bpm = 128));
    const r = await s.run();
    expect(r.kind).toBe("validada");
    if (r.kind === "validada") expect(r.resumen.avisos.join(" ")).toMatch(/rehice el plan/);
    expect((await readPlan()).musica.bpm).toBe(128);

    const plan = await readPlan();
    plan.eventos.pop();
    await writeFile(join(dir, "plan-sonido.json"), toJson(plan));
    await writeEstilo((e) => (e.sonido.musica.bpm = 130));
    const r2 = await s.run();
    if (r2.kind === "validada") expect(r2.resumen.avisos.join(" ")).toMatch(/conservé tu plan/);
    const after = await readPlan();
    expect(after.eventos.map((e) => e.id)).toEqual(["gancho", "corte-1", "corte-2"]);
    expect(after.musica.bpm).toBe(130);
  });

  it("--sin-musica con un plan de música sintetizada: el plan queda viejo, se rehace y el render tiene dos entradas", async () => {
    const s = setup();
    await s.run();
    const n = s.calls.length;
    await s.run({ sinMusica: true });
    expect((await readPlan()).musica.fuente).toBe("ninguna");
    const p2 = s.calls.slice(n).find(isMixWav)!;
    expect(graphOf(p2)).toContain("inputs=2");
    expect(existsSync(join(dir, "render-sonido", "musica.wav"))).toBe(false);
  });

  it("una música que no existe se nombra y no cambia nada", async () => {
    const s = setup();
    await expect(s.run({ musica: join(root, "no-existe.mp3") })).rejects.toThrow("no-existe.mp3");
    expect((await estado5()).estado).toBe("pendiente");
    expect(s.calls).toHaveLength(0);
  });

  it("la música de la carpeta se usa sola", async () => {
    await mkdir(musicDir, { recursive: true });
    await writeFile(join(musicDir, "tema.wav"), VOICE);
    const s = setup();
    const r = await s.run();
    expect((await readPlan()).musica).toEqual({ fuente: "propia", archivo: join(musicDir, "tema.wav"), bpm: null });
    if (r.kind === "validada") expect(r.resumen.avisos.join(" ")).toContain("derechos");
  });
});

describe("arnés de audio dentro de la pasada", () => {
  it("corre sobre el PCM final y la voz cortada, con los efectos ya colocados", async () => {
    let visto: Parameters<NonNullable<SoundPassDeps["arnes"]>>[0] | undefined;
    const s = setup({ arnes: async (a) => ((visto = a), ARNES_OK) });
    expect((await s.run()).kind).toBe("validada");
    expect(visto?.mezclaWav).toBe(join(dir, "render-sonido", "mezcla-final.wav"));
    expect(visto?.vozWav).toBe(join(dir, "voz-cortada.wav"));
    expect(visto?.conMusica).toBe(true);
    expect(visto?.eventos).toHaveLength(4);
    expect(existsSync(join(dir, "render-sonido", "eventos.json"))).toBe(true);
  });

  it("si falla un chequeo no llega a «validada», no deja video y el error dice cuál y en qué segundo", async () => {
    const s = setup({ arnes: async () => ({ ok: false, chequeos: [{ nombre: "eco", ok: false, detalle: "pico 0,2 a 120 ms", segundo: 8 }] }) });
    const err = await s.run().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ArnesFalloError);
    expect((err as Error).message).toMatch(/«eco» en el segundo 8,0/);
    expect((await estado5()).estado).toBe("generada");
    expect(existsSync(join(dir, "sonorizado.mp4"))).toBe(false);
    expect(existsSync(join(dir, "sonorizado.tmp.mp4"))).toBe(false);
    expect(existsSync(join(dir, "medicion-sonido.json"))).toBe(false);
  });
});

describe("la música elegida se recuerda (--musica / --sin-musica)", () => {
  it("--musica y después una corrida sin nada: la misma música y no vuelve a renderizar", async () => {
    const mia = join(root, "mía.wav");
    await writeFile(mia, VOICE);
    const s = setup();
    await s.run({ musica: mia });
    expect((await readPlan()).musica).toEqual({ fuente: "propia", archivo: mia, bpm: null, elegidaCon: "--musica" });
    const n = s.calls.length;
    const r = await s.run();
    expect(r.kind).toBe("ya-validada");
    expect(s.calls).toHaveLength(n);
    expect((await readPlan()).musica.archivo).toBe(mia);
  });

  it("rehacer la pasada 5 también la conserva", async () => {
    const mia = join(root, "mía.wav");
    await writeFile(mia, VOICE);
    const s = setup();
    await s.run({ musica: mia });
    const r = await s.run({ rehacer: true });
    expect(r.kind).toBe("validada");
    expect((await readPlan()).musica).toMatchObject({ fuente: "propia", archivo: mia, elegidaCon: "--musica" });
  });

  it("si la música elegida ya no está, lo dice claro y usa la del estilo", async () => {
    const mia = join(root, "mía.wav");
    await writeFile(mia, VOICE);
    const s = setup();
    await s.run({ musica: mia });
    await rm(mia);
    const r = await s.run();
    expect(r.kind).toBe("validada");
    expect((await readPlan()).musica).toEqual({ fuente: "sintetizada", archivo: null, bpm: 122 });
    if (r.kind === "validada") expect(r.resumen.avisos.join(" ")).toMatch(/Ya no encuentro tu música «mía\.wav»/);
  });

  it("--sin-musica se recuerda; --musica estilo vuelve a la del estilo", async () => {
    const s = setup();
    await s.run({ sinMusica: true });
    const n = s.calls.length;
    expect((await s.run()).kind).toBe("ya-validada");
    expect(s.calls).toHaveLength(n);
    expect((await readPlan()).musica).toEqual({ fuente: "ninguna", archivo: null, bpm: null, elegidaCon: "--sin-musica" });
    await s.run({ musica: "estilo" });
    expect((await readPlan()).musica).toEqual({ fuente: "sintetizada", archivo: null, bpm: 122 });
  });

  it("--musica cambia una elección anterior de --sin-musica", async () => {
    const mia = join(root, "mía.wav");
    await writeFile(mia, VOICE);
    const s = setup();
    await s.run({ sinMusica: true });
    await s.run({ musica: mia });
    expect((await readPlan()).musica).toMatchObject({ fuente: "propia", archivo: mia });
  });
});

describe("approveSoundPass", () => {
  it("escribe FINAL.mp4 igual a sonorizado.mp4 por rename; graficado.mp4 no se toca", async () => {
    const s = setup();
    await s.run();
    const r = await approveSoundPass(s.deps, { scriptId: "s1" });
    expect(await readFile(r.final, "utf8")).toBe(await readFile(join(dir, "sonorizado.mp4"), "utf8"));
    expect(await readFile(join(dir, "graficado.mp4"), "utf8")).toBe("video-graf");
    expect(existsSync(join(dir, "FINAL.mp4.tmp"))).toBe(false);
    expect((await estado5()).estado).toBe("aprobada");
    expect((await estado5()).archivos).toContain("FINAL.mp4");
    expect((await s.run()).kind).toBe("ya-aprobada");
  });

  it("una medición que no cumple → MasterNotMetError y FINAL.mp4 igual", async () => {
    const s = setup();
    await s.run();
    const m = JSON.parse(await readFile(join(dir, "medicion-sonido.json"), "utf8"));
    await writeFile(join(dir, "medicion-sonido.json"), toJson({ ...m, cumple: false, motivos: ["El pico quedó alto."] }));
    await expect(approveSoundPass(s.deps, { scriptId: "s1" })).rejects.toBeInstanceOf(MasterNotMetError);
    expect(await readFile(join(dir, "FINAL.mp4"), "utf8")).toBe("video-graf");
  });

  it("plan, palabras o música cambiados después de validar → SoundInputsChangedError", async () => {
    const s = setup();
    await s.run();
    const plan = await readFile(join(dir, "plan-sonido.json"), "utf8");
    await writeFile(join(dir, "plan-sonido.json"), plan.replace("2.487", "2.5"));
    await expect(approveSoundPass(s.deps, { scriptId: "s1" })).rejects.toBeInstanceOf(SoundInputsChangedError);
    await writeFile(join(dir, "plan-sonido.json"), plan);

    const words = await readFile(join(dir, "words.json"), "utf8");
    await writeFile(join(dir, "words.json"), words.replace("Tengo", "Tenemos"));
    await expect(approveSoundPass(s.deps, { scriptId: "s1" })).rejects.toBeInstanceOf(SoundInputsChangedError);
    await writeFile(join(dir, "words.json"), words);

    const mia = join(root, "mia.wav");
    await writeFile(mia, VOICE);
    await s.run({ musica: mia });
    await writeFile(mia, Buffer.concat([VOICE, Buffer.from([1, 2])]));
    await expect(approveSoundPass(s.deps, { scriptId: "s1" })).rejects.toBeInstanceOf(SoundInputsChangedError);
    expect(await readFile(join(dir, "FINAL.mp4"), "utf8")).toBe("video-graf");
  });

  it("nunca pisa un FINAL.mp4 que no hizo la herramienta", async () => {
    const s = setup();
    await s.run();
    const st = (await readState(dir))!;
    await writeState(dir, { ...st, pasadas: st.pasadas.map((p) => ({ ...p, archivos: p.archivos.filter((f) => f !== "FINAL.mp4") })) });
    await writeFile(join(dir, "FINAL.mp4"), "mio");
    await expect(approveSoundPass(s.deps, { scriptId: "s1" })).rejects.toThrow("no lo hizo esta herramienta");
    expect(await readFile(join(dir, "FINAL.mp4"), "utf8")).toBe("mio");
  });
});

describe("rehacer la pasada 5", () => {
  it("FINAL.mp4 vuelve a graficado.mp4 al instante; se borra lo propio y no lo de la persona", async () => {
    const s = setup();
    await s.run();
    await approveSoundPass(s.deps, { scriptId: "s1" });
    await writeFile(join(dir, "notas.txt"), "mis notas");
    let finalDuranteRender = "";
    const s2 = setup({ onPass2: () => (finalDuranteRender = readFileSync(join(dir, "FINAL.mp4"), "utf8")) });
    const r = await s2.run({ rehacer: true });
    expect(r.kind).toBe("validada");
    expect(finalDuranteRender).toBe("video-graf");
    expect(await readFile(join(dir, "FINAL.mp4"), "utf8")).toBe("video-graf");
    expect(await readFile(join(dir, "notas.txt"), "utf8")).toBe("mis notas");
    expect((await estado5()).estado).toBe("validada");
  });
});

describe("el sonido que el dueño eligió para el video (manifest.json → sonido)", () => {
  const elegir = (sonido: unknown) => writeFile(join(dir, "manifest.json"), toJson({ takes: [], sonido }));
  const rms = async (): Promise<number> => {
    const b = await readFile(join(dir, "render-sonido", "musica.wav"));
    const pcm = new Int16Array(b.buffer, b.byteOffset + 44, Math.floor((b.length - 44) / 2));
    let acc = 0;
    for (const v of pcm) acc += v * v;
    return Math.sqrt(acc / pcm.length);
  };

  it("«Sin música» del manifest: el plan queda sin música, sin pasar --sin-musica", async () => {
    await elegir({ musica: { modo: "ninguna" } });
    await setup().run();
    expect((await readPlan()).musica).toMatchObject({ fuente: "ninguna", archivo: null });
  });

  it("un archivo de la carpeta del cliente: se usa ese, no el primero", async () => {
    await mkdir(musicDir, { recursive: true });
    await writeFile(join(musicDir, "a-primero.wav"), VOICE);
    await writeFile(join(musicDir, "b-elegido.wav"), VOICE);
    await elegir({ musica: { modo: "archivo", archivo: "b-elegido.wav" } });
    await setup().run();
    expect((await readPlan()).musica).toMatchObject({ fuente: "propia", archivo: join(musicDir, "b-elegido.wav") });
  });

  it("«la sintetizada» gana aunque haya archivos en la carpeta", async () => {
    await mkdir(musicDir, { recursive: true });
    await writeFile(join(musicDir, "tema.wav"), VOICE);
    await elegir({ musica: { modo: "sintetizada" } });
    await setup().run();
    expect((await readPlan()).musica).toMatchObject({ fuente: "sintetizada", archivo: null });
  });

  it("un flag de la línea de comandos gana sobre el manifest", async () => {
    await elegir({ musica: { modo: "ninguna" } });
    await mkdir(musicDir, { recursive: true });
    const mia = join(root, "mia.wav");
    await writeFile(mia, VOICE);
    await setup().run({ musica: mia });
    expect((await readPlan()).musica).toMatchObject({ fuente: "propia", archivo: mia });
  });

  it("efectos apagados: el plan no tiene ningún efecto", async () => {
    await elegir({ efectos: false });
    await setup().run();
    expect((await readPlan()).eventos).toEqual([]);
  });

  it("el volumen Alta suena más fuerte que Baja (y el cambio rehace el sonido)", async () => {
    await elegir({ volumen: "baja" });
    const s = setup();
    await s.run();
    const baja = await rms();
    const huellaBaja = (await readPlan()).entradaHuella;
    await elegir({ volumen: "alta" });
    await s.run({ rehacer: true });
    expect((await readPlan()).entradaHuella).not.toBe(huellaBaja);
    expect(await rms()).toBeGreaterThan(baja * 1.4);
  });

  it("lo elegido se puede aprobar: aprobar lee el mismo sonido que el render", async () => {
    await elegir({ musica: { modo: "ninguna" }, volumen: "alta", efectos: false });
    const s = setup();
    await s.run();
    await expect(approveSoundPass(s.deps, { scriptId: "s1" })).resolves.toBeDefined();
  });
});
