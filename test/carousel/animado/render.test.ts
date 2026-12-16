import { existsSync, readFileSync } from "node:fs";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { laminaHtml } from "../../../src/carousel/animado/html.ts";
import { planLamina } from "../../../src/carousel/animado/plan.ts";
import { buildFrameArgs, buildProbeArgs, parseProbe, problemasDeMp4, renderLamina } from "../../../src/carousel/animado/render.ts";
import { createFakeRunProcess, type FakeCall } from "../../../src/edit/fake-proc.ts";
import { ProcessError } from "../../../src/edit/proc.ts";
import { DEFAULT_ESTILO } from "../../../src/edit/style.ts";
import { slides, useTempDirs } from "../helpers.ts";

const FIXTURE = readFileSync("test/edit/fixtures/ffprobe-lamina.json", "utf8");
const AUDIO_VACIO = JSON.stringify({ streams: [] });
const tool = { cmd: "hyperframes", prefix: [] };
const tmp = useTempDirs();

/** A PNG header of the given size, padded: enough for `pngProblem`. */
function pngFalso(w: number, h: number, bytes: number): Buffer {
  const head = Buffer.alloc(24);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(head, 0);
  head.writeUInt32BE(13, 8);
  head.write("IHDR", 12, "latin1");
  head.writeUInt32BE(w, 16);
  head.writeUInt32BE(h, 20);
  return Buffer.concat([head, Buffer.alloc(Math.max(0, bytes - 24), 7)]);
}

const probeCon = (patch: (s: Record<string, unknown>) => void) => {
  const j = JSON.parse(FIXTURE);
  patch(j.streams[0]);
  return JSON.stringify(j);
};

function fakes(o: { probe?: string; audio?: string; hfFalla?: boolean; frame?: Buffer; stderrHf?: string } = {}) {
  return createFakeRunProcess(async (c: FakeCall) => {
    if (c.cmd === "hyperframes") {
      if (o.hfFalla) throw new ProcessError("hyperframes salió con error", { code: 1, stderr: "boom" });
      await writeFile(c.args[c.args.indexOf("-o") + 1]!, "mp4");
      return { stdout: "", stderr: o.stderrHf ?? "" };
    }
    if (c.cmd === "ffprobe") return { stdout: c.args.includes("v:0") ? (o.probe ?? FIXTURE) : (o.audio ?? AUDIO_VACIO), stderr: "" };
    if (c.cmd === "ffmpeg") {
      await writeFile(c.args.at(-1)!, o.frame ?? pngFalso(1080, 1350, 40_000));
      return { stdout: "", stderr: "" };
    }
    throw new Error(`llamada inesperada: ${c.cmd}`);
  });
}

async function preparar(opts: { sinFuente?: string } = {}) {
  const dir = await tmp();
  const fuentes = join(dir, "fuentes");
  await mkdir(fuentes);
  for (const f of ["Montserrat[wght].ttf", "Poppins-SemiBold.ttf", "EBGaramond-Italic[wght].ttf"]) if (f !== opts.sinFuente) await writeFile(join(fuentes, f), "ttf");
  const animado = join(dir, "animado");
  await mkdir(animado);
  const s = slides.cover();
  const plan = { ...planLamina(s, 0, { estilo: DEFAULT_ESTILO, conSonido: false, handle: "@marca", tienePng: true }), frames: 90 };
  const html = laminaHtml(plan, { slide: s, estilo: DEFAULT_ESTILO, acento: "#F2A99C", handle: "@marca" });
  return { dir, fuentes, animado, plan, html };
}

const base = (p: Awaited<ReturnType<typeof preparar>>, run: ReturnType<typeof fakes>["run"]) => ({
  run,
  tool,
  ffmpegBin: "ffmpeg",
  ffprobeBin: "ffprobe",
  dir: p.dir,
  plan: p.plan,
  html: p.html,
  fontRoots: [p.fuentes],
  fuentes: p.html.fuentes,
  salida: join(p.animado, "slide-01.mp4"),
  fps: 30 as const,
  workers: 2,
});

describe("ffprobe", () => {
  it("argumentos y lectura del fixture", () => {
    expect(buildProbeArgs("v.mp4")).toEqual(["-v", "error", "-select_streams", "v:0", "-count_frames", "-show_entries", "stream=codec_name,pix_fmt,width,height,r_frame_rate,nb_read_frames,duration:format=duration", "-of", "json", "v.mp4"]);
    expect(parseProbe(FIXTURE, AUDIO_VACIO)).toEqual({ width: 1080, height: 1350, fps: 30, frames: 90, duracionS: 3, codec: "h264", pixFmt: "yuv420p", audio: false, audioDuracionS: null });
    expect(parseProbe(FIXTURE, JSON.stringify({ streams: [{ codec_type: "audio" }] })).audio).toBe(true);
    expect(buildFrameArgs("v.mp4", 1.5, "f.png")).toEqual(["-nostdin", "-v", "error", "-y", "-ss", "1.500", "-i", "v.mp4", "-frames:v", "1", "f.png"]);
  });
  it("el sonido dura lo mismo que el video, con un cuadro de margen (hallazgo 2)", () => {
    const conAudio = (d: string) => parseProbe(FIXTURE, JSON.stringify({ streams: [{ codec_type: "audio", duration: d }] }));
    expect(conAudio("3.000000").audioDuracionS).toBe(3);
    const esp = { frames: 90, fps: 30, conAudio: true };
    expect(problemasDeMp4(conAudio("3.000000"), esp)).toEqual([]);
    expect(problemasDeMp4(conAudio("3.020000"), esp)).toEqual([]);
    expect(problemasDeMp4(conAudio("3.066667"), esp)).toEqual([expect.stringMatching(/sonido dura 3,07 s y el video 3 s/)]);
    expect(problemasDeMp4(conAudio("2.900000"), esp)).toHaveLength(1);
    expect(problemasDeMp4({ ...conAudio("3"), audioDuracionS: null }, esp)).toEqual([expect.stringMatching(/no pude medir/)]);
  });
  it("problemasDeMp4: cada falla, un mensaje; el fixture limpio, ninguno", () => {
    const ok = parseProbe(FIXTURE, AUDIO_VACIO);
    const esp = { frames: 90, fps: 30, conAudio: false };
    expect(problemasDeMp4(ok, esp)).toEqual([]);
    expect(problemasDeMp4({ ...ok, height: 1920 }, esp)).toHaveLength(1);
    expect(problemasDeMp4({ ...ok, fps: 60 }, esp)).toHaveLength(1);
    expect(problemasDeMp4({ ...ok, frames: 89 }, esp)).toHaveLength(1);
    expect(problemasDeMp4({ ...ok, codec: "hevc" }, esp)).toHaveLength(1);
    expect(problemasDeMp4({ ...ok, pixFmt: "yuv444p" }, esp)).toHaveLength(1);
    expect(problemasDeMp4({ ...ok, audio: true }, esp)).toHaveLength(1);
    expect(problemasDeMp4(ok, { ...esp, conAudio: true })).toHaveLength(1);
  });
});

describe("renderLamina", () => {
  it("camino feliz: solo queda el nombre final, el cuadro fijo y las letras bien nombradas", async () => {
    const p = await preparar();
    const f = fakes({ stderrHf: "Could not embed local font assets/fonts/Montserrat%5Bwght%5D.ttf" });
    const r = await renderLamina(base(p, f.run));
    expect(r.archivo).toBe(join(p.animado, "slide-01.mp4"));
    expect(existsSync(r.archivo)).toBe(true);
    expect(existsSync(r.fijo)).toBe(true);
    expect((await readdir(p.animado)).sort()).toEqual(["slide-01-fijo.png", "slide-01.mp4"]);
    const hf = f.calls.find((c) => c.cmd === "hyperframes")!;
    expect(hf.args.slice(-2)).toEqual(["--workers", "2"]);
    const proj = hf.args[1]!;
    // The render folder is removed after a good render; the font copy used the plain name, the HTML the encoded one.
    expect(p.html.html).toContain("assets/fonts/Montserrat%5Bwght%5D.ttf");
    expect(r.fuentesCopiadas).toContain("assets/fonts/Montserrat[wght].ttf");
    expect(existsSync(proj)).toBe(false);
    expect(f.calls.every((c) => ["hyperframes", "ffprobe", "ffmpeg"].includes(c.cmd))).toBe(true);
  });
  it("un MP4 de tamaño equivocado se borra y explica", async () => {
    const p = await preparar();
    const f = fakes({ probe: probeCon((s) => (s.height = 1920)) });
    await expect(renderLamina(base(p, f.run))).rejects.toThrow(/No pude armar la lámina 1: .*1080x1920/);
    expect(await readdir(p.animado)).toEqual([]);
  });
  it("sin la letra, el mensaje de resolveFontFile", async () => {
    const p = await preparar({ sinFuente: "Poppins-SemiBold.ttf" });
    await expect(renderLamina(base(p, fakes().run))).rejects.toThrow(/No encuentro la letra «Poppins-SemiBold.ttf»/);
    expect(await readdir(p.animado)).toEqual([]);
  });
  it("si HyperFrames falla no queda nada", async () => {
    const p = await preparar();
    await expect(renderLamina(base(p, fakes({ hfFalla: true }).run))).rejects.toThrow(/No pude armar la lámina 1/);
    expect(await readdir(p.animado)).toEqual([]);
  });
  it("un cuadro de un solo color: la lámina salió en blanco", async () => {
    const p = await preparar();
    await expect(renderLamina(base(p, fakes({ frame: pngFalso(1080, 1350, 3000) }).run))).rejects.toThrow(/la lámina salió en blanco/);
    expect(await readdir(p.animado)).toEqual([]);
  });
  it("un reintento que falla no borra el MP4 bueno de antes (hallazgo 7)", async () => {
    for (const falla of [{ probe: probeCon((x) => (x.height = 1920)) }, { hfFalla: true }, { frame: pngFalso(1080, 1350, 3000) }]) {
      const p = await preparar();
      await writeFile(join(p.animado, "slide-01.mp4"), "bueno");
      await writeFile(join(p.animado, "slide-01-fijo.png"), "fijo-bueno");
      await expect(renderLamina(base(p, fakes(falla).run))).rejects.toThrow(/No pude armar la lámina 1/);
      expect(await readFile(join(p.animado, "slide-01.mp4"), "utf8")).toBe("bueno");
      expect(await readFile(join(p.animado, "slide-01-fijo.png"), "utf8")).toBe("fijo-bueno");
      expect((await readdir(p.animado)).sort()).toEqual(["slide-01-fijo.png", "slide-01.mp4"]);
    }
  });
  it("una lámina fija copia su PNG al proyecto y no necesita letras", async () => {
    const dir = await tmp();
    const animado = join(dir, "animado");
    await mkdir(animado);
    const png = join(dir, "slide-03.png");
    await writeFile(png, pngFalso(1080, 1350, 40_000));
    const s = slides.step();
    const plan = { ...planLamina(s, 2, { estilo: DEFAULT_ESTILO, conSonido: false, handle: null, tienePng: true }), frames: 90 };
    const html = laminaHtml(plan, { slide: s, estilo: DEFAULT_ESTILO, acento: "#FFFFFF", handle: null, pngRel: "assets/slide-03.png" });
    let copiado = "";
    const f = createFakeRunProcess(async (c) => {
      if (c.cmd === "hyperframes") {
        copiado = await readFile(join(c.args[1]!, "assets", "slide-03.png"), "latin1");
        await writeFile(c.args[c.args.indexOf("-o") + 1]!, "mp4");
        return;
      }
      if (c.cmd === "ffprobe") return { stdout: c.args.includes("v:0") ? FIXTURE : AUDIO_VACIO, stderr: "" };
      await writeFile(c.args.at(-1)!, pngFalso(1080, 1350, 40_000));
    });
    const r = await renderLamina({ run: f.run, tool, ffmpegBin: "ffmpeg", ffprobeBin: "ffprobe", dir, plan, html, fontRoots: [], fuentes: html.fuentes, pngFuente: png, salida: join(animado, "slide-03.mp4"), fps: 30 });
    expect(copiado.length).toBe(40_000);
    expect(existsSync(r.archivo)).toBe(true);
  });
});
