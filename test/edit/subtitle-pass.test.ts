import { existsSync, writeFileSync } from "node:fs";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { EditConfig } from "../../src/edit/config.ts";
import { UnsafeScriptIdError } from "../../src/edit/cut-pass.ts";
import { createFakeRunProcess } from "../../src/edit/fake-proc.ts";
import type { FakeCall } from "../../src/edit/fake-proc.ts";
import { ProcessError } from "../../src/edit/proc.ts";
import { readState } from "../../src/edit/state.ts";
import { DEFAULT_ESTILO } from "../../src/edit/style.ts";
import {
  CutsNotApprovedError,
  HyperframesNotReadyError,
  InvalidSubtitlePlanError,
  WordsTooOldError,
  approveSubtitlePass,
  runSubtitlePass,
} from "../../src/edit/subtitle-pass.ts";
import type { SubtitlePassDeps } from "../../src/edit/subtitle-pass.ts";
import { sha256Hex } from "../../src/edit/subtitle-plan.ts";
import { findFinalVideo } from "../../src/publish/final-video.ts";
import { stateWithCutsApproved } from "./helpers.ts";

const NOW = new Date("2026-12-08T13:00:00.000Z");
const W = (texto: string, inicio: number, fin: number) => ({ texto, inicio, fin });
const BASIC = [W("tengo", 1.0, 1.4), W("una", 1.5, 1.9), W("casa", 2.0, 2.4)];
const WITH_FIGURE = [W("tengo", 1.0, 1.4), W("350", 1.5, 1.9), W("casa", 2.0, 2.4)];

let root: string;
let dir: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "subs-pass-"));
  dir = join(root, "out", "g1");
  await mkdir(join(root, "fonts"), { recursive: true });
  await writeFile(join(root, "fonts", "Poppins-SemiBold.ttf"), "fake-font");
});
afterEach(() => rm(root, { recursive: true, force: true }));

function setup(o: { version?: string; hfNotFound?: boolean; renderFails?: boolean } = {}) {
  const fake = createFakeRunProcess((call: FakeCall) => {
    const a = call.args;
    if (a.includes("--version")) {
      if (o.hfNotFound) throw new ProcessError("no se encontró «hyperframes»", { notFound: true });
      return { stdout: `${o.version ?? "0.9.67"}\n`, stderr: "" };
    }
    if (a[0] === "browser") return { stdout: "/ruta/chrome\n", stderr: "" };
    if (a[0] === "render") {
      if (o.renderFails) throw new ProcessError("hyperframes falló (código 1): boom", { code: 1, stderr: "boom" });
      return void writeFakeVideo(a[a.indexOf("-o") + 1] as string);
    }
  });
  const config: EditConfig = {
    ffmpegBin: "ffmpeg", ffprobeBin: "ffprobe", whisperBin: "w", modelPath: "m", language: "es",
    outRoot: join(root, "out"), tmpDir: join(root, "tmp"), dtwPreset: null,
    estiloPath: join(root, "estilo-video.json"), fontRoots: [join(root, "fonts")], hyperframesBin: undefined,
  };
  const deps: SubtitlePassDeps = { run: fake.run, config, now: () => NOW, tool: { cmd: "hyperframes", prefix: [] }, platform: "darwin" };
  const renders = () => fake.calls.filter((c) => c.args[0] === "render");
  return { fake, config, deps, renders };
}

let renderN = 0;
function writeFakeVideo(path: string) {
  writeFileSync(path, `fake-subtitled-${++renderN}`);
}

const plan = async () => JSON.parse(await readFile(join(dir, "subtitulos.json"), "utf8"));
const writePlan = (p: unknown) => writeFile(join(dir, "subtitulos.json"), `${JSON.stringify(p, null, 2)}\n`);
const run = (s: ReturnType<typeof setup>, extra: Partial<Parameters<typeof runSubtitlePass>[1]> = {}) => runSubtitlePass(s.deps, { scriptId: "g1", ...extra });

describe("runSubtitlePass", () => {
  it("si el estilo usa recorte y la pasada 2 no se corrió, no la salta: pide aprobarla", async () => {
    await stateWithCutsApproved(dir, BASIC);
    const s = setup();
    const estilo = { ...structuredClone(DEFAULT_ESTILO), recorte: { ...DEFAULT_ESTILO.recorte, activo: true } };
    await writeFile(s.config.estiloPath, JSON.stringify(estilo));
    await expect(run(s)).rejects.toThrow(/Primero aprueba la pasada 2/);
    expect((await readState(dir))!.pasadas[1]!.estado).toBe("pendiente");
  });
  it("con las tomas de apoyo aprobadas, el video de base es apoyo.mp4 y no cortado.mp4", async () => {
    await stateWithCutsApproved(dir, BASIC);
    await writeFile(join(dir, "apoyo.mp4"), "fake-apoyo");
    await writeFile(join(dir, "apoyo-estado.json"), JSON.stringify({ version: 1, estado: "aprobada", huella: "h", huellaEntradas: "e", archivos: [], avisos: [], actualizado: "2026-12-08T13:00:00.000Z" }));
    const s = setup();
    await run(s);
    const html = await readFile(join(dir, "render-subtitulos", "index.html"), "utf8");
    expect(html).toContain('src="../apoyo.mp4"');
    expect(html).not.toContain('src="../cortado.mp4"');
  });
  it("un video de 289 s se dibuja en trozos de 30 s y se une con el audio del video de base (así no hay un solo dibujo de más de 10 minutos)", async () => {
    await stateWithCutsApproved(dir, [W("tengo", 1.0, 1.4), W("una", 1.5, 1.9), W("casa", 2.0, 2.4), W("fin", 286, 288)], { duracionS: 289 });
    const s = setup();
    const antes = s.fake.run;
    const llamadas: string[][] = [];
    s.deps.run = async (cmd, args, opts) => {
      if (cmd === "ffmpeg") {
        llamadas.push(args);
        writeFileSync(args[args.length - 1] as string, "unido");
        return { stdout: "", stderr: "" };
      }
      return antes(cmd, args, opts);
    };
    const r = await run(s);
    expect(r.kind).toBe("validada");
    expect(s.renders()).toHaveLength(10);
    expect(llamadas).toHaveLength(1);
    expect(llamadas[0]).toContain(join(dir, "cortado.mp4"));
    expect(await readFile(join(dir, "subtitulado.mp4"), "utf8")).toBe("unido");
  });
  it("camino feliz", async () => {
    await stateWithCutsApproved(dir, BASIC);
    const s = setup();
    const r = await run(s);
    expect(r.kind).toBe("validada");
    expect((await plan()).eventos).toHaveLength(3);
    expect(await readFile(join(dir, "render-subtitulos", "index.html"), "utf8")).toContain('src="../cortado.mp4"');
    expect(s.renders()[0]!.args).toEqual(["render", join(dir, "render-subtitulos"), "-o", join(dir, "subtitulado.tmp.mp4"), "--fps", "30", "--quiet", "--no-best-effort"]);
    expect(existsSync(join(dir, "subtitulado.mp4"))).toBe(true);
    expect(existsSync(join(dir, "subtitulado.tmp.mp4"))).toBe(false);
    expect(existsSync(join(dir, "render-subtitulos", "assets", "fonts", "Poppins-SemiBold.ttf"))).toBe(true);
    const st = (await readState(dir))!;
    expect(st.pasadas.map((p) => p.estado)).toEqual(["aprobada", "omitida", "validada", "pendiente", "pendiente"]);
    expect(st.pasadas[1]!.avisos).toEqual(["Este estilo no usa texto detrás de la cabeza."]);
    expect(st.pasadas[2]!.huellaPlan).toBe(sha256Hex(await readFile(join(dir, "subtitulos.json"))));
    expect(st.pasadas[2]!.archivos).toContain("subtitulado.mp4");
    expect(existsSync(join(dir, "FINAL.mp4"))).toBe(false);
    if (r.kind === "validada") {
      expect(r.resumen).toMatchObject({ palabras: 3, eventos: 3, fusionadas: 0, omitidas: 0 });
      expect(r.resumen.avisos.join(" ")).toContain("estilo por defecto");
    }
  });

  it("foco 1: una palabra corta y rápida comparte subtítulo con la siguiente y no se pierde ninguna", async () => {
    await stateWithCutsApproved(dir, [W("de", 1.0, 1.1), W("la", 1.1, 1.2), W("casa", 2.0, 2.3)]);
    const r = await run(setup());
    expect(r.kind).toBe("validada");
    expect((await plan()).eventos.map((e: { texto: string }) => e.texto)).toEqual(["de la", "casa"]);
    if (r.kind === "validada") expect(r.resumen).toMatchObject({ fusionadas: 2, palabras: 3 });
  });

  it("foco 5: una sola palabra", async () => {
    await stateWithCutsApproved(dir, [W("hola", 0.5, 0.9)], { duracionS: 3 });
    await run(setup());
    expect((await plan()).eventos).toHaveLength(1);
    expect((await readFile(join(dir, "render-subtitulos", "index.html"), "utf8")).match(/class="clip sub"/g)).toHaveLength(1);
  });

  it("sin cortes aprobados no hace nada", async () => {
    await stateWithCutsApproved(dir, BASIC);
    const st = (await readState(dir))!;
    const { writeState } = await import("../../src/edit/state.ts");
    await writeState(dir, { ...st, pasadas: st.pasadas.map((p) => (p.numero === 1 ? { ...p, estado: "validada" as const } : p)) });
    const s = setup();
    await expect(run(s)).rejects.toBeInstanceOf(CutsNotApprovedError);
    expect(s.fake.calls).toHaveLength(0);
    const s2 = setup();
    await expect(runSubtitlePass(s2.deps, { scriptId: "otro" })).rejects.toBeInstanceOf(CutsNotApprovedError);
  });

  it("palabras de la versión anterior (sin metodo) se rechazan con el comando para rehacer", async () => {
    await stateWithCutsApproved(dir, BASIC, { metodo: null });
    const s = setup();
    const err = await run(s).catch((e) => e);
    expect(err).toBeInstanceOf(WordsTooOldError);
    expect(err.message).toContain("--pasada 1");
    expect(existsSync(join(dir, "subtitulos.json"))).toBe(false);
    expect((await readState(dir))!.pasadas[2]!.estado).toBe("pendiente");
    expect(s.fake.calls).toHaveLength(0);
  });

  it("una edición a mano se respeta y vuelve a dibujar; sin cambios no dibuja", async () => {
    await stateWithCutsApproved(dir, BASIC);
    const s = setup();
    await run(s);
    const p = await plan();
    p.eventos[0].texto = "tenga";
    await writePlan(p);
    expect((await run(s)).kind).toBe("validada");
    expect(s.renders()).toHaveLength(2);
    expect(await readFile(join(dir, "render-subtitulos", "index.html"), "utf8")).toContain("tenga");
    const before = s.fake.calls.length;
    expect((await run(s)).kind).toBe("ya-validada");
    expect(s.fake.calls).toHaveLength(before);
  });

  it("una edición con una cifra inventada se rechaza y no toca el video anterior", async () => {
    await stateWithCutsApproved(dir, WITH_FIGURE);
    const s = setup();
    await run(s);
    const prev = await readFile(join(dir, "subtitulado.mp4"), "utf8");
    const p = await plan();
    p.eventos[1].texto = "400";
    await writePlan(p);
    const err = await run(s).catch((e) => e);
    expect(err).toBeInstanceOf(InvalidSubtitlePlanError);
    expect(err.message).toMatch(/cifra/);
    expect(await readFile(join(dir, "subtitulado.mp4"), "utf8")).toBe(prev);
    expect(s.renders()).toHaveLength(1);
  });

  it("si cambia el estilo se rehacen los subtítulos; un plan editado no se pisa", async () => {
    await stateWithCutsApproved(dir, BASIC);
    const s = setup();
    await run(s);
    const nuevo = structuredClone(DEFAULT_ESTILO);
    nuevo.subtitulos.tipografia.tamanoPx = 60;
    await writeFile(s.config.estiloPath, JSON.stringify(nuevo));
    const r = await run(s);
    expect(r.kind).toBe("validada");
    if (r.kind === "validada") expect(r.resumen.avisos.join(" ")).toContain("cambiaron");
    expect(await readFile(join(dir, "render-subtitulos", "index.html"), "utf8")).toContain("font-size:60px");

    const p = await plan();
    p.eventos[0].texto = "tenga";
    await writePlan(p);
    nuevo.subtitulos.tipografia.tamanoPx = 48;
    await writeFile(s.config.estiloPath, JSON.stringify(nuevo));
    await run(s);
    expect((await plan()).eventos[0].texto).toBe("tenga");
  });

  it("HyperFrames sin instalar o de otra versión: lo dice y no cambia el estado", async () => {
    await stateWithCutsApproved(dir, BASIC);
    const before = await readFile(join(dir, "estado.json"), "utf8");
    const s = setup({ hfNotFound: true });
    const err = await run(s).catch((e) => e);
    expect(err).toBeInstanceOf(HyperframesNotReadyError);
    expect(err.message).toContain("npm install -g hyperframes@0.9.67");
    expect(await readFile(join(dir, "estado.json"), "utf8")).toBe(before);
    const s2 = setup({ version: "0.10.25" });
    const err2 = await run(s2).catch((e) => e);
    expect(err2).toBeInstanceOf(HyperframesNotReadyError);
    expect(err2.message).toContain("0.10.25");
    expect(s2.renders()).toHaveLength(0);
  });

  it("si el dibujo falla: sin archivos a medias, el video anterior intacto y la pasada «generada»", async () => {
    await stateWithCutsApproved(dir, BASIC);
    await run(setup());
    const prev = await readFile(join(dir, "subtitulado.mp4"), "utf8");
    const p = await plan();
    p.eventos[0].texto = "tenga";
    await writePlan(p);
    await expect(run(setup({ renderFails: true }))).rejects.toThrow(/boom/);
    expect(existsSync(join(dir, "subtitulado.tmp.mp4"))).toBe(false);
    expect(await readFile(join(dir, "subtitulado.mp4"), "utf8")).toBe(prev);
    expect((await readState(dir))!.pasadas[2]!.estado).toBe("generada");
  });

  it("tramo: dibuja solo ese tramo y no cambia el estado", async () => {
    await stateWithCutsApproved(dir, BASIC);
    const before = await readFile(join(dir, "estado.json"), "utf8");
    const s = setup();
    const r = await run(s, { tramo: { desdeS: 4, hastaS: 7 } });
    expect(r).toEqual({ kind: "tramo", dir, archivo: join(dir, "tramo-4-7.mp4") });
    const args = s.renders()[0]!.args;
    expect(args.slice(-4)).toEqual(["--start", "4.000", "--end", "7.000"]);
    expect(args[args.indexOf("-o") + 1]).toBe(join(dir, "tramo-4-7.mp4"));
    expect(existsSync(join(dir, "tramo-4-7.mp4"))).toBe(true);
    expect(await readFile(join(dir, "estado.json"), "utf8")).toBe(before);
    expect(existsSync(join(dir, "subtitulado.mp4"))).toBe(false);
  });

  describe("foco 4: cambiar de estilo y mirar un tramo", () => {
    const frases = () => {
      const e = structuredClone(DEFAULT_ESTILO);
      e.subtitulos.modo = "frase";
      e.subtitulos.frase = { maxPalabras: 2, maxS: 2.5 };
      return e;
    };
    const preview = () => readFile(join(dir, "render-tramo", "index.html"), "utf8");

    it("un plan sin tocar que quedó viejo se rehace en memoria para la vista previa y no se escribe nada", async () => {
      await stateWithCutsApproved(dir, BASIC);
      const s = setup();
      await run(s);
      const before = { plan: await readFile(join(dir, "subtitulos.json")), state: await readFile(join(dir, "estado.json")) };
      await writeFile(s.config.estiloPath, JSON.stringify(frases()));
      const r = await run(s, { tramo: { desdeS: 0, hastaS: 3 } });
      expect(r.kind).toBe("tramo");
      const html = await preview();
      expect(html).toContain(">una casa</span>");
      expect(html).toContain(">tengo</span>");
      expect((await readFile(join(dir, "subtitulos.json"))).equals(before.plan)).toBe(true);
      expect((await readFile(join(dir, "estado.json"))).equals(before.state)).toBe(true);
      expect(existsSync(join(dir, "FINAL.mp4"))).toBe(false);
    });

    it("un plan que la persona corrigió a mano se respeta aunque el estilo haya cambiado", async () => {
      await stateWithCutsApproved(dir, BASIC);
      const s = setup();
      await run(s);
      const p = await plan();
      p.eventos[0].texto = "tenga";
      await writePlan(p);
      const edited = await readFile(join(dir, "subtitulos.json"));
      await writeFile(s.config.estiloPath, JSON.stringify(frases()));
      await run(s, { tramo: { desdeS: 0, hastaS: 3 } });
      expect(await preview()).toContain(">tenga</span>");
      expect((await readFile(join(dir, "subtitulos.json"))).equals(edited)).toBe(true);
    });

    it("sin ningún plan en disco, la vista previa arma uno con el estilo actual", async () => {
      await stateWithCutsApproved(dir, BASIC);
      const s = setup();
      await writeFile(s.config.estiloPath, JSON.stringify(frases()));
      await run(s, { tramo: { desdeS: 0, hastaS: 3 } });
      expect(await preview()).toContain(">una casa</span>");
      expect(existsSync(join(dir, "subtitulos.json"))).toBe(false);
    });
  });

  it("tramo: la vista previa se dibuja en su propia carpeta y no pisa la composición de los subtítulos", async () => {
    await stateWithCutsApproved(dir, BASIC);
    const s = setup();
    await run(s);
    const html = await readFile(join(dir, "render-subtitulos", "index.html"), "utf8");
    const r = await run(s, { tramo: { desdeS: 1, hastaS: 2 } });
    expect(r.kind).toBe("tramo");
    expect(await readFile(join(dir, "render-subtitulos", "index.html"), "utf8")).toBe(html);
    const args = s.renders()[1]!.args;
    expect(args[1]).toBe(join(dir, "render-tramo"));
    expect(existsSync(join(dir, "render-tramo", "index.html"))).toBe(true);
    expect(await readFile(join(dir, "render-tramo", "index.html"), "utf8")).toContain('src="../cortado.mp4"');
    // rehacer limpia también la carpeta de la vista previa
    await run(s, { rehacer: true });
    expect(existsSync(join(dir, "render-tramo"))).toBe(false);
  });

  it("toma que no es vertical: avisa; letra que falta: falla antes de dibujar", async () => {
    await stateWithCutsApproved(dir, BASIC, { ancho: 1920, alto: 1080 });
    const r = await run(setup());
    expect(r.kind === "validada" && r.resumen.avisos.join(" ")).toContain("no es vertical");

    const s = setup();
    await rm(join(root, "fonts", "Poppins-SemiBold.ttf"));
    await run(s, { rehacer: true }).then(
      () => expect.unreachable(),
      (e) => expect(e.message).toMatch(/No encuentro la letra/),
    );
    expect(s.renders()).toHaveLength(0);
  });

  it("un estilo con una entrada que no existe se rechaza sin dibujar", async () => {
    await stateWithCutsApproved(dir, BASIC);
    const e = structuredClone(DEFAULT_ESTILO);
    (e.subtitulos.entrada as { tipo: string }).tipo = "rebote";
    const s = setup();
    await writeFile(s.config.estiloPath, JSON.stringify(e));
    await expect(run(s)).rejects.toThrow(/no es válido/);
    expect(s.renders()).toHaveLength(0);
  });

  it("rehacer borra solo lo de esta pasada y lo regenera", async () => {
    await stateWithCutsApproved(dir, BASIC);
    const s = setup();
    await run(s);
    const p = await plan();
    p.eventos[0].texto = "tenga";
    await writePlan(p);
    await writeFile(join(dir, "tramo-1-2.mp4"), "x");
    const r = await run(s, { rehacer: true });
    expect(r.kind).toBe("validada");
    expect((await plan()).eventos[0].texto).toBe("tengo");
    expect(existsSync(join(dir, "tramo-1-2.mp4"))).toBe(false);
    expect((await readState(dir))!.pasadas[0]!.estado).toBe("aprobada");
    expect(existsSync(join(dir, "cortado.mp4"))).toBe(true);
  });

  it("un id con rutas se rechaza sin crear nada", async () => {
    const s = setup();
    await expect(runSubtitlePass(s.deps, { scriptId: "../x" })).rejects.toBeInstanceOf(UnsafeScriptIdError);
    expect(existsSync(join(root, "x"))).toBe(false);
  });

  it("si ya está aprobada no hace nada", async () => {
    await stateWithCutsApproved(dir, BASIC);
    const s = setup();
    await run(s);
    await approveSubtitlePass(s.deps, { scriptId: "g1" });
    expect((await run(s)).kind).toBe("ya-aprobada");
    expect(s.renders()).toHaveLength(1);
  });
});

describe("vista previa de un tramo sobre subtítulos aprobados", () => {
  const snapshot = async () => ({
    estado: await readFile(join(dir, "estado.json")),
    plan: await readFile(join(dir, "subtitulos.json")),
    final: await readFile(join(dir, "FINAL.mp4")),
    video: await readFile(join(dir, "subtitulado.mp4")),
  });
  it("funciona con la pasada aprobada y no cambia nada de lo aprobado", async () => {
    await stateWithCutsApproved(dir, BASIC);
    const s = setup();
    await run(s);
    await approveSubtitlePass(s.deps, { scriptId: "g1" });
    const before = await snapshot();
    const r = await run(s, { tramo: { desdeS: 0, hastaS: 3 } });
    expect(r.kind).toBe("tramo");
    const after = await snapshot();
    for (const k of ["estado", "plan", "final", "video"] as const) expect(after[k].equals(before[k])).toBe(true);
  });
  it("con --rehacer y --tramo juntos solo mira: no borra lo aprobado", async () => {
    await stateWithCutsApproved(dir, BASIC);
    const s = setup();
    await run(s);
    await approveSubtitlePass(s.deps, { scriptId: "g1" });
    const before = await snapshot();
    const r = await run(s, { rehacer: true, tramo: { desdeS: 0, hastaS: 3 } });
    expect(r.kind).toBe("tramo");
    const after = await snapshot();
    for (const k of ["estado", "plan", "final", "video"] as const) expect(after[k].equals(before[k])).toBe(true);
  });
});

describe("approveSubtitlePass", () => {
  it("antes de validar no hay nada que aprobar", async () => {
    await stateWithCutsApproved(dir, BASIC);
    const s = setup();
    await expect(approveSubtitlePass(s.deps, { scriptId: "g1" })).rejects.toThrow(/Todavía no hay subtítulos/);
  });

  it("aprobar deja FINAL.mp4 listo y es una copia exacta", async () => {
    await stateWithCutsApproved(dir, BASIC);
    const s = setup();
    await run(s);
    const { estado, final } = await approveSubtitlePass(s.deps, { scriptId: "g1" });
    expect(estado.pasadas[2]!.estado).toBe("aprobada");
    expect(final).toBe(join(dir, "FINAL.mp4"));
    expect(await readFile(final)).toEqual(await readFile(join(dir, "subtitulado.mp4")));
    expect((await readdir(dir)).some((f) => f.endsWith(".tmp"))).toBe(false);
    expect((await readState(dir))!.pasadas[2]!.estado).toBe("aprobada");
    // fake bytes are not a real MP4, so findFinalVideo is checked with a real-looking header
    await writeFile(join(dir, "FINAL.mp4"), Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from("ftypmp42"), Buffer.alloc(8)]));
    expect((await findFinalVideo(s.config.outRoot, "g1")).ok).toBe(true);
    await expect(approveSubtitlePass(s.deps, { scriptId: "g1" })).rejects.toThrow();
  });

  it("si el estilo cambió después de dibujar, no se aprueba el video viejo y no se crea FINAL.mp4", async () => {
    await stateWithCutsApproved(dir, BASIC);
    const s = setup();
    await run(s);
    const nuevo = structuredClone(DEFAULT_ESTILO);
    nuevo.subtitulos.color = "#FFEE00";
    await writeFile(s.config.estiloPath, JSON.stringify(nuevo));
    await expect(approveSubtitlePass(s.deps, { scriptId: "g1" })).rejects.toThrow(/estilo o los cortes cambiaron/);
    expect(existsSync(join(dir, "FINAL.mp4"))).toBe(false);
    expect((await readState(dir))!.pasadas[2]!.estado).toBe("validada");
    // al volver a correr se dibuja con el estilo nuevo y entonces sí se puede aprobar
    expect((await run(s)).kind).toBe("validada");
    expect(s.renders()).toHaveLength(2);
    await expect(approveSubtitlePass(s.deps, { scriptId: "g1" })).resolves.toBeDefined();
  });

  it("un plan editado a mano que se dibujó con un estilo viejo se vuelve a dibujar con el nuevo y se puede aprobar", async () => {
    await stateWithCutsApproved(dir, BASIC);
    const s = setup();
    await run(s);
    const p = await plan();
    p.eventos[0].texto = "tenga";
    await writePlan(p);
    const nuevo = structuredClone(DEFAULT_ESTILO);
    nuevo.subtitulos.color = "#FFEE00";
    await writeFile(s.config.estiloPath, JSON.stringify(nuevo));
    const r = await run(s);
    expect(r.kind).toBe("validada");
    expect(s.renders()).toHaveLength(2);
    expect((await plan()).eventos[0].texto).toBe("tenga");
    expect(await readFile(join(dir, "render-subtitulos", "index.html"), "utf8")).toContain("#FFEE00");
    await expect(approveSubtitlePass(s.deps, { scriptId: "g1" })).resolves.toBeDefined();
    expect(existsSync(join(dir, "FINAL.mp4"))).toBe(true);
  });

  it("aprobar apunta FINAL.mp4 en el estado como hecho por esta herramienta", async () => {
    await stateWithCutsApproved(dir, BASIC);
    const s = setup();
    await run(s);
    const { estado } = await approveSubtitlePass(s.deps, { scriptId: "g1" });
    expect(estado.pasadas[2]!.archivos).toContain("FINAL.mp4");
    expect((await readState(dir))!.pasadas[2]!.archivos).toContain("FINAL.mp4");
  });

  it("un FINAL.mp4 que no hizo esta herramienta no se pisa: se explica y no se aprueba", async () => {
    await stateWithCutsApproved(dir, BASIC);
    const s = setup();
    await run(s);
    await writeFile(join(dir, "FINAL.mp4"), "mi-video-hecho-a-mano");
    await expect(approveSubtitlePass(s.deps, { scriptId: "g1" })).rejects.toThrow(/FINAL\.mp4.*no (lo )?hizo/);
    expect(await readFile(join(dir, "FINAL.mp4"), "utf8")).toBe("mi-video-hecho-a-mano");
    expect((await readState(dir))!.pasadas[2]!.estado).toBe("validada");
  });

  it("un FINAL.mp4 idéntico al video de subtítulos (copia que quedó a medias) sí se puede reemplazar", async () => {
    await stateWithCutsApproved(dir, BASIC);
    const s = setup();
    await run(s);
    await writeFile(join(dir, "FINAL.mp4"), await readFile(join(dir, "subtitulado.mp4")));
    await expect(approveSubtitlePass(s.deps, { scriptId: "g1" })).resolves.toBeDefined();
  });

  it("rehacer los subtítulos borra el FINAL.mp4 que esta herramienta hizo, y no uno ajeno", async () => {
    await stateWithCutsApproved(dir, BASIC);
    const s = setup();
    await run(s);
    await approveSubtitlePass(s.deps, { scriptId: "g1" });
    expect(existsSync(join(dir, "FINAL.mp4"))).toBe(true);
    await run(s, { rehacer: true });
    expect(existsSync(join(dir, "FINAL.mp4"))).toBe(false);
    expect((await readState(dir))!.pasadas[2]!.archivos).not.toContain("FINAL.mp4");

    // uno ajeno (no está en el estado) se queda donde está
    await writeFile(join(dir, "FINAL.mp4"), "ajeno");
    await run(s, { rehacer: true });
    expect(await readFile(join(dir, "FINAL.mp4"), "utf8")).toBe("ajeno");
  });

  it("un plan cambiado después de validar no se aprueba", async () => {
    await stateWithCutsApproved(dir, BASIC);
    const s = setup();
    await run(s);
    const p = await plan();
    p.eventos[0].texto = "tenga";
    await writePlan(p);
    await expect(approveSubtitlePass(s.deps, { scriptId: "g1" })).rejects.toThrow(/plan cambió/);
    expect(existsSync(join(dir, "FINAL.mp4"))).toBe(false);
  });
});
