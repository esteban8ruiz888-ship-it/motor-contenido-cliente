import { existsSync, utimesSync, writeFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createFakeRunProcess, type FakeCall } from "../../src/edit/fake-proc.ts";
import type { PiezaConcreta } from "../../src/edit/graphics-plan.ts";
import { ConRecorteStaleError, assertConRecorteFresh, buildDetrasRenderArgs, buildJoinArgs, renderConRecorte } from "../../src/edit/layer-render.ts";
import { renderDetrasHtml } from "../../src/edit/piezas/graficos.ts";
import type { PalabraDetrasPieza } from "../../src/edit/piezas/palabra-detras.ts";
import { ProcessError } from "../../src/edit/proc.ts";
import { DEFAULT_ESTILO, RECORTE_DEFECTO } from "../../src/edit/style.ts";

const ON = { ...DEFAULT_ESTILO, recorte: { ...RECORTE_DEFECTO, activo: true } };
const words = [{ i: 0, texto: "noche", inicio: 1.2, fin: 1.6 }];
const pieza: PalabraDetrasPieza = { id: "detras-1", tipo: "palabra-detras", capa: "detras", palabras: [0], texto: "NOCHE", px: 200, inicio: 1.2, fin: 3.2 };
const concreta: PiezaConcreta = { pieza, opcion: 0, ventana: { inicio: 1.2, fin: 3.2 }, cubre: [0] };

describe("renderDetrasHtml", () => {
  it("solo texto, fondo transparente, con los tiempos de la palabra", () => {
    const { html, fuentes } = renderDetrasHtml({ piezas: [concreta], estilo: ON, duracionS: 10, words });
    expect(html).not.toContain("<video");
    expect(html).toMatch(/background:\s*transparent/);
    expect(html).toContain('data-start="1.200"');
    expect(html).toContain('data-duration="2.000"');
    expect(html).toContain(">NOCHE<");
    expect(html).toContain('data-duration="10.000"');
    expect(fuentes).toEqual([{ archivo: "Montserrat[wght].ttf" }]);
    expect(html).toContain("@font-face");
  });
  it("ignora las piezas de delante", () => {
    const delante = { ...concreta, pieza: { ...pieza, capa: "delante" } } as unknown as PiezaConcreta;
    expect(renderDetrasHtml({ piezas: [delante], estilo: ON, duracionS: 10, words }).html).not.toContain("NOCHE");
  });
});

describe("argumentos", () => {
  it("la etapa A pide webm transparente", () => {
    expect(buildDetrasRenderArgs({ projectDir: "/p d", output: "/o/detras.tmp.webm", fps: 30 })).toEqual([
      "render",
      "/p d",
      "-o",
      "/o/detras.tmp.webm",
      "--fps",
      "30",
      "--format",
      "webm",
      "--quiet",
      "--no-best-effort",
    ]);
  });
  it("la unión lee la capa con libvpx-vp9 (si no, pierde la transparencia) y deja a la persona encima", () => {
    const args = buildJoinArgs({ video: "/a b/cortado.mp4", detras: "/a b/detras.webm", mate: "/a b/mate.mp4", out: "/a b/con-recorte.tmp.mp4", ancho: 1080, alto: 1920 });
    const inputs = args.map((x, k) => (x === "-i" ? k : -1)).filter((k) => k >= 0);
    expect(inputs.map((k) => args[k + 1])).toEqual(["/a b/cortado.mp4", "/a b/detras.webm", "/a b/mate.mp4"]);
    // -c:v libvpx-vp9 right before the layer's -i, and not before the other two.
    expect(args.slice(inputs[1]! - 2, inputs[1]!)).toEqual(["-c:v", "libvpx-vp9"]);
    expect(args.slice(0, inputs[0]!)).not.toContain("libvpx-vp9");
    expect(args.slice(inputs[1]! + 2, inputs[2]!)).not.toContain("libvpx-vp9");
    const g = args[args.indexOf("-filter_complex") + 1]!;
    expect(g.indexOf("[fondo][1:v]overlay")).toBeGreaterThan(-1);
    expect(g.indexOf("[fondo][1:v]overlay")).toBeLessThan(g.indexOf("[bg][p]overlay"));
    expect(args).toEqual(expect.arrayContaining(["-crf", "14", "-preset", "veryfast", "-pix_fmt", "yuv420p", "0:a?", "copy"]));
    expect(args.at(-1)).toBe("/a b/con-recorte.tmp.mp4");
  });
  it("mismos datos, mismos argumentos", () => {
    const a = { video: "v", detras: "d", mate: "m", out: "o", ancho: 1080, alto: 1920 };
    expect(buildJoinArgs(a)).toEqual(buildJoinArgs(a));
  });
  // The behind layer is drawn at the canvas size; the cut video can be any size. Pass 4 shows its base with
  // object-fit:cover (centred), so the video and the matte are brought to the canvas the same way before the join.
  const COVER = "scale=1080:1920:force_original_aspect_ratio=increase:flags=lanczos,crop=1080:1920,setsar=1";
  it.each([
    ["4K", 2160, 3840],
    ["720p", 720, 1280],
    ["cuadrado", 1080, 1080],
  ])("con una toma %s, el video y el mate se llevan al lienzo igual que en la pasada 4 antes de unirse", () => {
    const args = buildJoinArgs({ video: "c.mp4", detras: "d.webm", mate: "m.mp4", out: "o.mp4", ancho: 1080, alto: 1920 });
    const g = args[args.indexOf("-filter_complex") + 1]!;
    const chains = g.split(";");
    expect(chains[0]).toBe(`[0:v]${COVER},split[fondo][frente]`);
    expect(chains[1]).toBe(`[2:v]${COVER},format=gray[m]`);
    expect(chains[2]).toBe("[frente][m]alphamerge[p]");
    // The layer itself is already canvas-sized: it is never scaled.
    expect(g).not.toMatch(/\[1:v\][^;]*scale/);
    expect(g.match(/\[0:v\]/g)).toHaveLength(1);
  });
  it("termina justo donde termina el video, aunque la capa sea más larga o más corta, y el audio queda igual", () => {
    const args = buildJoinArgs({ video: "c.mp4", detras: "d.webm", mate: "m.mp4", out: "o.mp4", ancho: 1080, alto: 1920 });
    const chains = args[args.indexOf("-filter_complex") + 1]!.split(";");
    // A shorter layer lets the video through; the last overlay ends with the person, who is the cut video itself.
    expect(chains[3]).toBe("[fondo][1:v]overlay=eof_action=pass[bg]");
    expect(chains[4]).toBe("[bg][p]overlay=shortest=1,format=yuv420p[v]");
    // The audio is copied untouched (no -shortest: it would cut the audio at the video's last frame).
    expect(args).not.toContain("-shortest");
    expect(args.slice(args.indexOf("-c:a"), args.indexOf("-c:a") + 2)).toEqual(["-c:a", "copy"]);
  });
  it("el lienzo manda: otro lienzo, otros números", () => {
    const args = buildJoinArgs({ video: "c.mp4", detras: "d.webm", mate: "m.mp4", out: "o.mp4", ancho: 720, alto: 1280 });
    const g = args[args.indexOf("-filter_complex") + 1]!;
    expect(g).toContain("scale=720:1280:force_original_aspect_ratio=increase:flags=lanczos,crop=720:1280");
    expect(g).not.toContain("1080");
  });
});

describe("renderConRecorte", () => {
  let dir: string;
  let fonts: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "layer-"));
    fonts = join(dir, "fuentes");
    await rm(fonts, { recursive: true, force: true });
    await writeFile(join(dir, "cortado.mp4"), "v");
    await writeFile(join(dir, "mate.mp4"), "m");
    await import("node:fs/promises").then((f) => f.mkdir(fonts, { recursive: true }));
    await writeFile(join(fonts, "Montserrat[wght].ttf"), "font");
  });
  afterEach(() => rm(dir, { recursive: true, force: true }));

  const deps = (failA = false, failB = false) => {
    const fake = createFakeRunProcess((c: FakeCall) => {
      if (c.args[0] === "render") {
        if (failA) throw new ProcessError("hyperframes falló", { code: 1 });
        writeFileSync(c.args[c.args.indexOf("-o") + 1]!, "webm");
      } else {
        if (failB) throw new ProcessError("ffmpeg falló", { code: 1 });
        writeFileSync(c.args.at(-1)!, "mp4");
      }
    });
    return { fake, deps: { run: fake.run, tool: { cmd: "hyperframes", prefix: [] }, ffmpegBin: "ffmpeg", fontRoots: [fonts] } };
  };
  const input = () => ({ dir, ...renderDetrasHtml({ piezas: [concreta], estilo: ON, duracionS: 10, words }), duracionS: 10, fps: 30, ancho: 1080, alto: 1920, huella: "h1" });

  it("etapa A y luego B; deja detras.webm y con-recorte.mp4, sin temporales", async () => {
    const d = deps();
    const r = await renderConRecorte(d.deps, input());
    expect(r.output).toBe(join(dir, "con-recorte.mp4"));
    expect(d.fake.calls.map((c) => c.cmd)).toEqual(["hyperframes", "ffmpeg"]);
    expect(d.fake.calls[0]!.args).toContain("webm");
    expect(d.fake.calls[1]!.args.join(" ")).toContain("crop=1080:1920");
    expect(existsSync(join(dir, "render-detras", "index.html"))).toBe(true);
    expect(existsSync(join(dir, "render-detras", "assets", "fonts", "Montserrat[wght].ttf"))).toBe(true);
    for (const f of ["detras.webm", "con-recorte.mp4"]) expect(existsSync(join(dir, f))).toBe(true);
    for (const f of ["detras.tmp.webm", "con-recorte.tmp.mp4"]) expect(existsSync(join(dir, f))).toBe(false);
    await expect(assertConRecorteFresh(dir, "h1")).resolves.toBeUndefined();
  });
  it("si falla la etapa A no queda ninguno de los dos", async () => {
    await expect(renderConRecorte(deps(true).deps, input())).rejects.toThrow();
    for (const f of ["detras.webm", "con-recorte.mp4", "detras.tmp.webm", "con-recorte.tmp.mp4"]) expect(existsSync(join(dir, f))).toBe(false);
  });
  it("si falla la etapa B tampoco", async () => {
    await expect(renderConRecorte(deps(false, true).deps, input())).rejects.toThrow();
    for (const f of ["detras.webm", "con-recorte.mp4", "detras.tmp.webm", "con-recorte.tmp.mp4"]) expect(existsSync(join(dir, f))).toBe(false);
  });
  it("un con-recorte.mp4 más viejo que el mate, o de otra huella, se rechaza", async () => {
    await renderConRecorte(deps().deps, input());
    await expect(assertConRecorteFresh(dir, "otra")).rejects.toThrow(ConRecorteStaleError);
    const future = new Date(Date.now() + 60_000);
    utimesSync(join(dir, "mate.mp4"), future, future);
    await expect(assertConRecorteFresh(dir, "h1")).rejects.toThrow(ConRecorteStaleError);
  });
  it("sin con-recorte.mp4 también es viejo", async () => {
    await expect(assertConRecorteFresh(dir, "h1")).rejects.toThrow(ConRecorteStaleError);
  });
});
