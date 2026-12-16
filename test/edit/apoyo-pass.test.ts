import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ApoyoInvalidoError, CutsNotApprovedForApoyoError, apoyoPendiente, apoyoPorAprobar, approveApoyoPass, escribirTiposTomas, leerTiposTomas, runApoyoPass, videoBaseDe } from "../../src/edit/apoyo-pass.ts";
import type { ApoyoPassDeps } from "../../src/edit/apoyo-pass.ts";
import { createFakeRunProcess } from "../../src/edit/fake-proc.ts";
import type { Word } from "../../src/edit/schemas.ts";
import { approve, markGenerated, markValidated, newState, writeState } from "../../src/edit/state.ts";
import { DEFAULT_ESTILO } from "../../src/edit/style.ts";
import type { EstiloVideo } from "../../src/edit/style.ts";
import type { RunJsonArgs } from "../../src/runner/runner.ts";
import { probeJson } from "./helpers.ts";

const DUR = 20.5;
const NOW = new Date("2026-12-13T12:00:00Z");
const palabras: Word[] = Array.from({ length: 41 }, (_, i) => ({ i, texto: `p${i}`, inicio: i * 0.5, fin: i * 0.5 + 0.4 }));
const BUENO = [
  { ini: 1.0, fin: 3.0, toma: 1, desde: 0 },
  { ini: 5.0, fin: 7.5, toma: 1, desde: 1 },
  { ini: 9.0, fin: 11.5, toma: 1, desde: 3 },
  { ini: 13.0, fin: 15.4, toma: 1, desde: 5 },
];
let root: string;
let dir: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "apoyo-pass-"));
  dir = join(root, "out", "x");
  await mkdir(dir, { recursive: true });
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

async function preparar(opts: { conApoyo?: boolean; aprobada?: boolean; colaCierreS?: number } = {}) {
  const { conApoyo = true, aprobada = true } = opts;
  const cola = opts.colaCierreS ?? 0;
  let s = newState({ scriptId: "x", toma: { archivo: join(dir, "ensamble.mp4"), duracionS: DUR, ancho: 1080, alto: 1920, tieneAudio: true, fps: 30 }, now: NOW });
  s = markGenerated(s, 1, { now: NOW, archivos: [], huellaPlan: "h" });
  s = markValidated(s, 1, { now: NOW, archivos: [], huellaPlan: "h", avisos: [] });
  if (aprobada) s = approve(s, 1, { now: NOW, huellaPlan: "h" });
  await writeState(dir, s);
  const cortado = { version: 1, linea: "cortado", duracionS: DUR + cola, ...(cola > 0 ? { colaCierreS: cola } : {}), idioma: "es", palabras: palabras.map((w) => ({ ...w, origen: { i: w.i, inicio: w.inicio, fin: w.fin } })) };
  await writeFile(join(dir, "words.json"), JSON.stringify(cortado));
  await writeFile(join(dir, "cortado.mp4"), "video");
  // The transcription of the joined takes: the person talks in the first take; the second one has no words.
  await writeFile(join(dir, "words.original.json"), JSON.stringify({ version: 1, linea: "original", duracionS: 30.5, idioma: "es", palabras }));
  const tomas = [{ archivo: "/t/hablada.MP4", ini: 0, fin: 20.5, canal: "mezcla", gananciaDb: 0 }, ...(conApoyo ? [{ archivo: "/t/A.MP4", ini: 20.5, fin: 30.5, canal: "mezcla", gananciaDb: 0 }] : [])];
  await writeFile(join(dir, "tomas.json"), JSON.stringify(tomas));
}

function deps(opts: { respuestas?: unknown[]; estilo?: EstiloVideo } = {}) {
  const claude: RunJsonArgs<unknown>[] = [];
  const respuestas = opts.respuestas ?? [{ apoyos: BUENO }];
  const fake = createFakeRunProcess(async (call) => {
    if (call.args.includes("-show_streams")) return { stdout: probeJson({ duration: 10, rotation: 90 }), stderr: "" };
    await writeFile(call.args[call.args.length - 1] as string, "fake");
  });
  const d: ApoyoPassDeps = {
    run: fake.run,
    runner: {
      async runJson<T>(a: RunJsonArgs<T>): Promise<T> {
        claude.push(a as RunJsonArgs<unknown>);
        return a.schema.parse(respuestas[Math.min(claude.length - 1, respuestas.length - 1)]) as T;
      },
    },
    config: { ffmpegBin: "ffmpeg", ffprobeBin: "ffprobe", outRoot: join(root, "out"), tmpDir: join(root, "tmp") },
    now: () => NOW,
    estilo: opts.estilo ?? DEFAULT_ESTILO,
  };
  return { d, claude, fake, ffmpeg: () => fake.calls.filter((c) => c.cmd === "ffmpeg") };
}

describe("runApoyoPass", () => {
  it("sin tomas de apoyo queda aprobada sin hacer nada", async () => {
    await preparar({ conApoyo: false });
    const x = deps();
    const r = await runApoyoPass(x.d, { scriptId: "x" });
    expect(r).toMatchObject({ kind: "omitida", motivo: "sin-tomas" });
    expect(x.claude).toHaveLength(0);
    expect(x.fake.calls).toHaveLength(0);
    expect(await apoyoPendiente(dir)).toBe(false);
    expect(await videoBaseDe(dir)).toBe(join(dir, "cortado.mp4"));
    expect(existsSync(join(dir, "apoyo.mp4"))).toBe(false);
  });

  it("con el estilo apagado también queda aprobada sin hacer nada", async () => {
    await preparar();
    const x = deps({ estilo: { ...DEFAULT_ESTILO, apoyo: { ...DEFAULT_ESTILO.apoyo, activo: false } } });
    expect(await runApoyoPass(x.d, { scriptId: "x" })).toMatchObject({ kind: "omitida", motivo: "estilo" });
    expect(x.fake.calls).toHaveLength(0);
  });

  it("exige los cortes aprobados", async () => {
    await preparar({ aprobada: false });
    await expect(runApoyoPass(deps().d, { scriptId: "x" })).rejects.toBeInstanceOf(CutsNotApprovedForApoyoError);
  });

  it("propone, escribe apoyos.json, dibuja un comando por segmento más la unión, y espera la aprobación", async () => {
    await preparar();
    const x = deps();
    const r = await runApoyoPass(x.d, { scriptId: "x" });
    expect(r.kind).toBe("generada");
    if (r.kind !== "generada") return;
    expect(r.resumen).toMatchObject({ apoyos: 4, coberturaPct: 46, fronteras: 8 });
    expect(JSON.parse(await readFile(join(dir, "apoyos.json"), "utf8"))).toEqual(BUENO.map((b) => ({ ini: b.ini, fin: b.fin, archivo: "/t/A.MP4", desde: b.desde })));
    // 9 segments (4 support + 5 person) and the join
    expect(x.ffmpeg()).toHaveLength(10);
    expect(existsSync(join(dir, "apoyo.mp4"))).toBe(true);
    expect(await apoyoPorAprobar(dir)).toBe(true);
    expect(await videoBaseDe(dir)).toBe(join(dir, "cortado.mp4"));
    // the person only gets the take that is support, and the audio of the cut video is copied, not re-encoded
    expect(x.ffmpeg().at(-1)!.args).toContain("copy");
    expect(x.claude[0]!.prompt).toContain("A.MP4");
    expect(x.claude[0]!.prompt).not.toContain("hablada.MP4");
  });

  it("con la cola de la tarjeta de cierre: el plan se pide y se valida sobre lo hablado, y el video sale con la cola", async () => {
    await preparar({ colaCierreS: 2.5 });
    const x = deps();
    const r = await runApoyoPass(x.d, { scriptId: "x" });
    if (r.kind !== "generada") throw new Error("se esperaba generada");
    // Claude plans over the spoken part only: the same question as without a card
    expect(x.claude[0]!.prompt).toContain("dura 20,5 s");
    expect(r.resumen).toMatchObject({ apoyos: 4, coberturaPct: 46 });
    // the last segment (the person) runs to the end of the longer video: 23 s at 30 fps = 690 frames in all
    const cuadros = x.ffmpeg().slice(0, -1).map((c) => Number(c.args[c.args.indexOf("-frames:v") + 1]));
    expect(cuadros.reduce((a, b) => a + b, 0)).toBe(690);
  });

  it("si la última toma de la casa llega al final de lo hablado, sigue debajo de la tarjeta en vez de saltar a la persona congelada", async () => {
    await preparar({ colaCierreS: 2.5 });
    const hastaElFinal = [...BUENO.slice(0, 3), { ini: 18.0, fin: 20.4, toma: 1, desde: 0 }];
    const x = deps({ respuestas: [{ apoyos: hastaElFinal }] });
    const r = await runApoyoPass(x.d, { scriptId: "x" });
    if (r.kind !== "generada") throw new Error("se esperaba generada");
    // apoyos.json keeps what was planned; only the drawing is longer
    expect(JSON.parse(await readFile(join(dir, "apoyos.json"), "utf8")).at(-1)).toMatchObject({ ini: 18.0, fin: 20.4 });
    const ultimo = x.ffmpeg().at(-2)!.args;
    expect(ultimo).toContain("/t/A.MP4");
    expect(Number(ultimo[ultimo.indexOf("-frames:v") + 1])).toBe(Math.round((23 - 18) * 30));
  });

  it("una segunda corrida con el mismo plan no vuelve a dibujar; aprobar deja el video de apoyo como base", async () => {
    await preparar();
    const x = deps();
    await runApoyoPass(x.d, { scriptId: "x" });
    const n = x.ffmpeg().length;
    expect((await runApoyoPass(x.d, { scriptId: "x" })).kind).toBe("ya-generada");
    expect(x.ffmpeg().length).toBe(n);
    expect(x.claude).toHaveLength(1);
    await approveApoyoPass({ config: x.d.config, now: x.d.now }, { scriptId: "x" });
    expect(await apoyoPendiente(dir)).toBe(false);
    expect(await videoBaseDe(dir)).toBe(join(dir, "apoyo.mp4"));
    expect((await runApoyoPass(x.d, { scriptId: "x" })).kind).toBe("ya-aprobada");
  });

  it("un apoyos.json editado a mano se respeta y se valida", async () => {
    await preparar();
    const x = deps();
    await runApoyoPass(x.d, { scriptId: "x" });
    await writeFile(join(dir, "apoyos.json"), JSON.stringify([{ ini: 1.0, fin: 8.0, archivo: "/t/A.MP4", desde: 0 }]));
    await expect(runApoyoPass(x.d, { scriptId: "x" })).rejects.toBeInstanceOf(ApoyoInvalidoError);
    expect(x.claude).toHaveLength(1);
  });

  it("no deja aprobar un plan que cambió después de dibujarlo", async () => {
    await preparar();
    const x = deps();
    await runApoyoPass(x.d, { scriptId: "x" });
    await writeFile(join(dir, "apoyos.json"), "[]\n");
    await expect(approveApoyoPass({ config: x.d.config, now: x.d.now }, { scriptId: "x" })).rejects.toThrow(/cambió/);
  });

  it("si Claude no logra un plan válido, el plan queda vacío con aviso y no se dibuja nada", async () => {
    await preparar();
    const x = deps({ respuestas: [{ apoyos: [BUENO[0]] }] });
    const r = await runApoyoPass(x.d, { scriptId: "x" });
    expect(r.kind).toBe("generada");
    expect(x.ffmpeg()).toHaveLength(0);
    expect(JSON.parse(await readFile(join(dir, "apoyos.json"), "utf8"))).toEqual([]);
    if (r.kind === "generada") expect(r.resumen.avisos.join(" ")).toMatch(/apoyos\.json/);
  });

  it("si cambian los cortes, el plan viejo se descarta", async () => {
    await preparar();
    const x = deps();
    await runApoyoPass(x.d, { scriptId: "x" });
    const w = JSON.parse(await readFile(join(dir, "words.json"), "utf8"));
    w.duracionS = 20.6;
    await writeFile(join(dir, "words.json"), JSON.stringify(w));
    await runApoyoPass(x.d, { scriptId: "x" });
    expect(x.claude).toHaveLength(2);
  });
});

describe("leerTiposTomas", () => {
  it("clasifica con la transcripción y lo guarda; el manifiesto fuerza el tipo", async () => {
    await preparar();
    const tipos = await leerTiposTomas(dir);
    expect(tipos.map((t) => [t.archivo, t.tipo])).toEqual([["/t/hablada.MP4", "hablando"], ["/t/A.MP4", "apoyo"]]);
    expect(existsSync(join(dir, "tipos-tomas.json"))).toBe(true);
    const f = await leerTiposTomas(dir, { "/t/A.MP4": "hablando" });
    expect(f[1]).toMatchObject({ tipo: "hablando", forzado: true });
  });

  it("usa el archivo que escribió la pasada de cortes", async () => {
    await preparar();
    await escribirTiposTomas(dir, [{ archivo: "/t/Z.MP4", tipo: "apoyo", palabrasPorSegundo: 0, forzado: false }]);
    expect((await leerTiposTomas(dir)).map((t) => t.archivo)).toEqual(["/t/Z.MP4"]);
  });
});
