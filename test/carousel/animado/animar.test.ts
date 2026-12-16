import { existsSync, readFileSync } from "node:fs";
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { AnimadoManifiestoSchema, animarCarrusel, huellaDe, VERSION_DISENO, elegirEstiloCarrusel, SIN_ESTILO, type AnimarArgs } from "../../../src/carousel/animado/animar.ts";
import { lineasResultado } from "../../../src/carousel/animado/cli.ts";
import { laminaHtml } from "../../../src/carousel/animado/html.ts";
import { planLamina } from "../../../src/carousel/animado/plan.ts";
import type { Slide } from "../../../src/carousel/schema.ts";
import { editConfigFromEnv } from "../../../src/edit/config.ts";
import { createFakeRunProcess, type FakeCall } from "../../../src/edit/fake-proc.ts";
import { ProcessError } from "../../../src/edit/proc.ts";
import { DEFAULT_ESTILO, type EstiloVideo } from "../../../src/edit/style.ts";
import { slides, useTempDirs } from "../helpers.ts";

const tmp = useTempDirs();
const FIXTURE = JSON.parse(readFileSync("test/edit/fixtures/ffprobe-lamina.json", "utf8"));

function pngFalso(bytes = 40_000): Buffer {
  const head = Buffer.alloc(24);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(head, 0);
  head.writeUInt32BE(13, 8);
  head.write("IHDR", 12, "latin1");
  head.writeUInt32BE(1080, 16);
  head.writeUInt32BE(1350, 20);
  return Buffer.concat([head, Buffer.alloc(bytes - 24, 7)]);
}

const loud = `{"input_i":"-17","input_tp":"-6","input_lra":"1.5","input_thresh":"-27","output_i":"-14","output_tp":"-4","output_lra":"1.3","output_thresh":"-24","normalization_type":"linear","target_offset":"0"}`;
const ebur = "Summary:\n  Integrated loudness:\n    I:         -14.1 LUFS\n  Loudness range:\n    LRA:         1.7 LU\n  True peak:\n    Peak:       -2.4 dBFS\n";

interface Opts {
  hfMissing?: boolean;
  hfVersion?: string;
  falla?: number;
  conAudio?: boolean;
  /** What ebur128 reads on every finished mix. */
  ebur?: string;
}

/** Every external tool, faked; the video probe always reports the frames the render was asked for. */
function fakes(o: Opts = {}) {
  let ultimoFrames = 120;
  let audio = false;
  return createFakeRunProcess(async (c: FakeCall) => {
    if (c.cmd === "hyperframes") {
      if (o.hfMissing) throw new ProcessError("no encontrado", { notFound: true });
      if (c.args[0] === "--version") return { stdout: o.hfVersion ?? "0.9.67", stderr: "" };
      if (c.args[0] === "browser") return { stdout: "/x/chrome", stderr: "" };
      const projectDir = c.args[1]!;
      const html = await readFile(join(projectDir, "index.html"), "utf8");
      if (o.falla !== undefined && projectDir.endsWith(`render-${String(o.falla).padStart(2, "0")}`)) throw new ProcessError("falló", { code: 1, stderr: "boom" });
      ultimoFrames = Math.round(Number(/data-duration="([\d.]+)"/.exec(html)![1]) * 30);
      audio = false;
      await writeFile(c.args[c.args.indexOf("-o") + 1]!, "mp4");
      return;
    }
    if (c.cmd === "ffprobe") {
      if (c.args[0] === "-version") return { stdout: "ffprobe version 7", stderr: "" };
      if (c.args.includes("v:0")) return { stdout: JSON.stringify({ ...FIXTURE, streams: [{ ...FIXTURE.streams[0], nb_read_frames: String(ultimoFrames), duration: (ultimoFrames / 30).toFixed(6) }] }), stderr: "" };
      return { stdout: JSON.stringify({ streams: audio ? [{ codec_type: "audio", duration: (ultimoFrames / 30).toFixed(6) }] : [] }), stderr: "" };
    }
    if (c.cmd === "ffmpeg") {
      if (c.args[0] === "-version") return { stdout: "ffmpeg version 7", stderr: "" };
      if (c.args.some((x) => x.startsWith("ebur128"))) return { stdout: "", stderr: o.ebur ?? ebur };
      if (c.args.includes("aac")) {
        audio = true;
        await writeFile(c.args.at(-1)!, "mp4-con-sonido");
        return { stdout: "", stderr: loud };
      }
      if (c.args.some((x) => x.includes("loudnorm"))) return { stdout: "", stderr: loud };
      await writeFile(c.args.at(-1)!, pngFalso());
      return;
    }
    throw new Error(`llamada inesperada ${c.cmd}`);
  });
}

const renders = (calls: FakeCall[]) => calls.filter((c) => c.cmd === "hyperframes" && c.args[0] === "render").length;

async function preparar(lista: Slide[]) {
  const dir = await tmp();
  const fuentes = join(dir, "fuentes");
  await mkdir(fuentes);
  for (const f of ["Montserrat[wght].ttf", "Poppins-SemiBold.ttf", "EBGaramond-Italic[wght].ttf"]) await writeFile(join(fuentes, f), "ttf");
  const outDir = join(dir, "2026-12-09-carrusel");
  await mkdir(outDir);
  for (let i = 0; i < lista.length; i++) await writeFile(join(outDir, `slide-${String(i + 1).padStart(2, "0")}.png`), pngFalso(30_000 + i));
  return { dir, fuentes, outDir };
}

const lista = (): Slide[] => [slides.cover(), slides.problem(), slides.step(), slides.proof(), slides.cta()];

function args(outDir: string, over: Partial<AnimarArgs> = {}): AnimarArgs {
  return {
    outDir,
    slides: lista(),
    pillar: "pilar-uno",
    keyword: "GUIA",
    handle: "@marca",
    accents: { "pilar-uno": "#2563EB" },
    estilo: DEFAULT_ESTILO,
    estiloNombre: "actual",
    proof: ["5 horas ahorradas por semana con una automatización"],
    conSonido: false,
    rehacer: false,
    ...over,
  };
}

const deps = (run: ReturnType<typeof fakes>["run"], fuentes: string) => ({
  run,
  tool: { cmd: "hyperframes", prefix: [] },
  config: { ...editConfigFromEnv({}), fontRoots: [fuentes] },
  now: () => new Date("2026-12-09T12:00:00Z"),
});

const fueraDeAnimado = async (outDir: string) => {
  const out: Record<string, string> = {};
  for (const f of await readdir(outDir)) if (f !== "animado") out[f] = (await readFile(join(outDir, f))).toString("base64").length.toString();
  return out;
};

describe("animarCarrusel", () => {
  it("una corrida limpia: MP4, cuadros fijos y manifiesto dentro de animado/, nada afuera", async () => {
    const p = await preparar(lista());
    const antes = await fueraDeAnimado(p.outDir);
    const pngAntes = await readFile(join(p.outDir, "slide-01.png"));
    const f = fakes();
    const r = await animarCarrusel(deps(f.run, p.fuentes), args(p.outDir));
    expect(r.estado).toBe("hecho");
    const archivos = (await readdir(join(p.outDir, "animado"))).sort();
    expect(archivos).toEqual([
      "animado.json",
      ...[1, 2, 3, 4, 5].flatMap((n) => [`slide-0${n}-fijo.png`, `slide-0${n}.mp4`]),
    ]);
    expect(await fueraDeAnimado(p.outDir)).toEqual(antes);
    expect((await readFile(join(p.outDir, "slide-01.png"))).equals(pngAntes)).toBe(true);
    const m = AnimadoManifiestoSchema.parse(JSON.parse(await readFile(join(p.outDir, "animado", "animado.json"), "utf8")));
    expect(m.laminas.map((l) => l.diseno)).toEqual(["portada", "titulo-cuerpo", "fija", "cifra", "titulo-cuerpo"]);
    expect(m.estilo.nombre).toBe("actual");
  });
  it("una segunda corrida sin cambios no arma nada; --rehacer arma todo", async () => {
    const p = await preparar(lista());
    await animarCarrusel(deps(fakes().run, p.fuentes), args(p.outDir));
    const f2 = fakes();
    const r2 = await animarCarrusel(deps(f2.run, p.fuentes), args(p.outDir));
    expect(renders(f2.calls)).toBe(0);
    expect(r2.hechasAhora).toBe(0);
    const f3 = fakes();
    await animarCarrusel(deps(f3.run, p.fuentes), args(p.outDir, { rehacer: true }));
    expect(renders(f3.calls)).toBe(5);
  });
  it("cambiar el acento del estilo rehace todas; cambiar una lámina rehace solo esa", async () => {
    const p = await preparar(lista());
    await animarCarrusel(deps(fakes().run, p.fuentes), args(p.outDir));
    const otro = structuredClone(DEFAULT_ESTILO) as EstiloVideo;
    otro.graficos.acento.principal = "#00AA88";
    const f2 = fakes();
    await animarCarrusel(deps(f2.run, p.fuentes), args(p.outDir, { estilo: otro }));
    expect(renders(f2.calls)).toBe(5);
    const cambiadas = lista();
    cambiadas[1] = slides.problem({ teaser: "Otra frase de cierre" });
    const f3 = fakes();
    await animarCarrusel(deps(f3.run, p.fuentes), args(p.outDir, { estilo: otro, slides: cambiadas }));
    expect(renders(f3.calls)).toBe(1);
  });
  it("si una lámina falla, las otras quedan (parcial)", async () => {
    const p = await preparar(lista());
    const r = await animarCarrusel(deps(fakes({ falla: 3 }).run, p.fuentes), args(p.outDir));
    expect(r.estado).toBe("parcial");
    const l3 = r.laminas.find((l) => l.n === 3)!;
    expect(l3.error).toMatch(/No pude armar la lámina 3/);
    expect(l3.archivo).toBeNull();
    expect(existsSync(join(p.outDir, "animado", "slide-03.mp4"))).toBe(false);
    expect(existsSync(join(p.outDir, "animado", "slide-04.mp4"))).toBe(true);
  });
  it("un número sin respaldo rechaza y ni crea animado/ (foco 2)", async () => {
    const p = await preparar(lista());
    const f = fakes();
    const r = await animarCarrusel(deps(f.run, p.fuentes), args(p.outDir, { proof: [] }));
    expect(r.estado).toBe("rechazado");
    expect(r.motivo).toMatch(/«5»/);
    expect(existsSync(join(p.outDir, "animado"))).toBe(false);
    expect(renders(f.calls)).toBe(0);
  });
  it("sin HyperFrames o con otra versión: sin-herramientas y nada escrito", async () => {
    const p = await preparar(lista());
    const r = await animarCarrusel(deps(fakes({ hfMissing: true }).run, p.fuentes), args(p.outDir));
    expect(r.estado).toBe("sin-herramientas");
    expect(r.motivo).toMatch(/npm install -g hyperframes@0\.9\.67/);
    const v = await animarCarrusel(deps(fakes({ hfVersion: "0.9.1" }).run, p.fuentes), args(p.outDir));
    expect(v.motivo).toMatch(/0\.9\.1/);
    expect(existsSync(join(p.outDir, "animado"))).toBe(false);
  });
  it("sonido ninguno: no hay mezcla y el MP4 no lleva audio", async () => {
    const p = await preparar(lista());
    const f = fakes();
    await animarCarrusel(deps(f.run, p.fuentes), args(p.outDir));
    expect(f.calls.some((c) => c.args.includes("aac"))).toBe(false);
  });
  it("sonido completo: una mezcla por lámina, con los cuadros del plan", async () => {
    const p = await preparar(lista());
    const f = fakes();
    const r = await animarCarrusel(deps(f.run, p.fuentes), args(p.outDir, { conSonido: true }));
    expect(r.estado).toBe("hecho");
    expect(f.calls.filter((c) => c.args.includes("aac"))).toHaveLength(5);
    const html = f.calls.filter((c) => c.cmd === "hyperframes" && c.args[0] === "render");
    expect(html).toHaveLength(5);
    expect(r.laminas.every((l) => l.medicion?.cumple)).toBe(true);
    expect(r.laminas.every((l) => Math.abs(l.duracionS! - 118 / 30) < 1e-9)).toBe(true);
  });
  it("si el pico no baja del techo, la lámina queda muda, lo dice y no se da por hecha con sonido (hallazgo 3)", async () => {
    const p = await preparar([slides.cover()]);
    const f = fakes({ ebur: ebur.replace("-2.4 dBFS", "-1.2 dBFS") });
    const r = await animarCarrusel(deps(f.run, p.fuentes), args(p.outDir, { slides: [slides.cover()], conSonido: true }));
    expect(r.estado).toBe("hecho");
    const l = r.laminas[0]!;
    expect(l.archivo).toBe("slide-01.mp4");
    expect(readFileSync(join(p.outDir, "animado", "slide-01.mp4"), "utf8")).toBe("mp4");
    expect(l.medicion?.cumple).toBe(false);
    expect(l.sinSonido).toMatch(/techo/);
    expect(r.avisos.join(" ")).toMatch(/La lámina 1 quedó sin sonido: .*El video sin sonido sí quedó listo\./);
    expect(lineasResultado(r).join("\n")).toMatch(/sin sonido/);
    const otra = await animarCarrusel(deps(fakes().run, p.fuentes), args(p.outDir, { slides: [slides.cover()], conSonido: true }));
    expect(otra.hechasAhora).toBe(1);
  });
});

describe("revisión antes de escribir cada MP4 (hallazgo 7)", () => {
  it("si la auditoría encuentra un texto que no está en el carrusel, la lámina queda fija y lo avisa", async () => {
    const p = await preparar(lista());
    const f = fakes();
    const inventado = [{ css: [], clips: '<div class="clip x" data-start="0.2" data-duration="1">Gana 1000 dólares</div>', fuentes: [] }];
    const componer: typeof laminaHtml = (plan, a) => laminaHtml(plan, plan.indice === 1 && plan.diseno !== "fija" ? { ...a, extra: inventado } : a);
    const r = await animarCarrusel({ ...deps(f.run, p.fuentes), componer }, args(p.outDir));
    expect(r.estado).toBe("hecho");
    expect(r.laminas[1]!.diseno).toBe("fija");
    expect(r.laminas[1]!.archivo).toBe("slide-02.mp4");
    expect(r.avisos.join(" ")).toMatch(/La lámina 2 se queda como imagen fija: .*«Gana 1000 dólares»/);
    const html2 = await Promise.all(f.calls.filter((c) => c.cmd === "hyperframes" && c.args[0] === "render").map((c) => c.args[1]!));
    expect(html2.some((d) => d.endsWith("render-02"))).toBe(true);
  });
});

describe("huella con versión del diseño (hallazgo 7)", () => {
  it("cambiar la versión del diseño cambia la huella, así un arreglo de diseño rehace las láminas", async () => {
    const s = slides.cover();
    const plan = planLamina(s, 0, { estilo: DEFAULT_ESTILO, conSonido: false, handle: "@marca", tienePng: true });
    const datos = { slide: s, plan, estilo: DEFAULT_ESTILO, conSonido: false, handle: "@marca", acento: "#FFFFFF", keyword: null, png: "/no/existe.png" };
    expect(VERSION_DISENO).toBeGreaterThanOrEqual(2);
    expect(await huellaDe(datos)).toBe(await huellaDe(datos, VERSION_DISENO));
    expect(await huellaDe(datos, VERSION_DISENO + 1)).not.toBe(await huellaDe(datos));
  });
});

describe("tope de tiempo (hallazgo 6)", () => {
  it("al llegar al tope para limpio: guarda las hechas, marca las demás sin hacer y lo dice", async () => {
    const p = await preparar(lista());
    const f = fakes();
    let reloj = Date.parse("2026-12-09T06:00:00Z");
    const timeouts: (number | undefined)[] = [];
    const run: typeof f.run = async (cmd, a, o) => {
      if (cmd === "hyperframes" && a[0] === "render") {
        timeouts.push(o?.timeoutMs);
        reloj += 6 * 60_000;
      }
      return f.run(cmd, a, o);
    };
    const d = { ...deps(run, p.fuentes), now: () => new Date(reloj) };
    const r = await animarCarrusel(d, args(p.outDir, { limiteS: 15 * 60 }));
    expect(r.estado).toBe("parcial");
    expect(r.pendientes).toBe(2);
    expect(renders(f.calls)).toBe(3);
    expect(r.laminas.map((l) => l.archivo)).toEqual(["slide-01.mp4", "slide-02.mp4", "slide-03.mp4", null, null]);
    expect(r.laminas[3]!.error).toMatch(/se acabó el tiempo/);
    expect(r.avisos.join(" ")).toMatch(/Se acabó el tiempo para animar \(15 min\): 2 láminas quedaron sin hacer/);
    // The last render may only use what is left of the budget.
    expect(timeouts[2]).toBeLessThanOrEqual(3 * 60_000);
    const m = AnimadoManifiestoSchema.parse(JSON.parse(await readFile(join(p.outDir, "animado", "animado.json"), "utf8")));
    expect(m.laminas).toHaveLength(5);
    expect(existsSync(join(p.outDir, "animado", "slide-04.mp4"))).toBe(false);
    // The next run finishes only what was left.
    const g = fakes();
    const r2 = await animarCarrusel(deps(g.run, p.fuentes), args(p.outDir, { limiteS: 15 * 60 }));
    expect(r2.estado).toBe("hecho");
    expect(renders(g.calls)).toBe(2);
  });
});

describe("elegirEstiloCarrusel (foco 4)", () => {
  const conf = (estiloPath: string) => ({ ...editConfigFromEnv({}), estiloPath });
  const isFile = (p: string) => existsSync(p);
  it("sin argumento y sin archivo: defecto", async () => {
    const dir = await tmp();
    const r = await elegirEstiloCarrusel({ arg: undefined, configEstilo: undefined, config: conf(join(dir, "no.json")), isFile, estilosDir: join(dir, "estilos") });
    expect(r.origen).toBe("defecto");
    expect(SIN_ESTILO).toMatch(/Todavía no tienes un estilo de video/);
  });
  it("con el archivo activo: archivo", async () => {
    const r = await elegirEstiloCarrusel({ arg: undefined, configEstilo: undefined, config: conf("brand/estilo-video.json"), isFile });
    expect(r).toMatchObject({ origen: "archivo", nombre: "actual" });
  });
  it("un estilo guardado por nombre, y uno que no existe", async () => {
    const dir = await tmp();
    const estilos = join(dir, "estilos");
    await mkdir(estilos);
    await writeFile(join(estilos, "calma.json"), await readFile("brand/estilo-video.json", "utf8"));
    const r = await elegirEstiloCarrusel({ arg: "calma", configEstilo: undefined, config: conf(join(dir, "no.json")), isFile, estilosDir: estilos });
    expect(r).toMatchObject({ origen: "archivo", nombre: "calma" });
    const c = await elegirEstiloCarrusel({ arg: undefined, configEstilo: "calma", config: conf(join(dir, "no.json")), isFile, estilosDir: estilos });
    expect(c.nombre).toBe("calma");
    await rm(join(estilos, "calma.json"));
    await expect(elegirEstiloCarrusel({ arg: "calma", configEstilo: undefined, config: conf(join(dir, "no.json")), isFile, estilosDir: estilos })).rejects.toThrow(/No encuentro el estilo «calma»/);
  });
  it("una ruta que no existe nunca cae al de por defecto; un JSON roto da el mensaje del cargador", async () => {
    const dir = await tmp();
    await expect(elegirEstiloCarrusel({ arg: join(dir, "x.json"), configEstilo: undefined, config: conf(join(dir, "no.json")), isFile })).rejects.toThrow(/No encuentro el archivo de estilo/);
    const roto = join(dir, "roto.json");
    await writeFile(roto, "{no");
    await expect(elegirEstiloCarrusel({ arg: roto, configEstilo: undefined, config: conf(join(dir, "no.json")), isFile })).rejects.toThrow(/no es un JSON válido/);
  });
});
