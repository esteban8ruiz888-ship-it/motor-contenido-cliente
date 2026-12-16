import { describe, expect, it } from "vitest";
import { MAX_SEGMENTS, buildCutArgs, buildCutFilter, renderCut } from "../../src/edit/cut-render.ts";
import { createFakeRunProcess } from "../../src/edit/fake-proc.ts";
import { ProcessError } from "../../src/edit/proc.ts";

const iv = (inicio: number, fin: number) => ({ inicio, fin });

describe("buildCutFilter", () => {
  it("arma trim/atrim con fundidos de 12 ms y concat", () => {
    expect(buildCutFilter([iv(0, 2.05), iv(2.45, 10)])).toBe(
      "[0:v]trim=start=0.000:end=2.050,setpts=PTS-STARTPTS[v0];[0:a]atrim=start=0.000:end=2.050,asetpts=PTS-STARTPTS,afade=t=in:st=0:d=0.012,afade=t=out:st=2.038:d=0.012[a0];" +
        "[0:v]trim=start=2.450:end=10.000,setpts=PTS-STARTPTS[v1];[0:a]atrim=start=2.450:end=10.000,asetpts=PTS-STARTPTS,afade=t=in:st=0:d=0.012,afade=t=out:st=7.538:d=0.012[a1];" +
        "[v0][a0][v1][a1]concat=n=2:v=1:a=1[v][a]",
    );
  });
  it("una toma sin pausas es un solo tramo", () => {
    expect(buildCutFilter([iv(0, 10)])).toMatch(/\[v0\]\[a0\]concat=n=1:v=1:a=1\[v\]\[a\]$/);
  });
  it("el fundido no pasa de la mitad del tramo", () => {
    expect(buildCutFilter([iv(1, 1.01)])).toContain("afade=t=in:st=0:d=0.005");
  });
});

describe("buildCutArgs", () => {
  const base = { input: "x/toma.MOV", output: "x/cortado.mp4", keep: [iv(0, 5)] };
  it("codifica H.264 y AAC en mp4 y recibe la toma tal cual", () => {
    const args = buildCutArgs(base);
    expect(args).toEqual(expect.arrayContaining(["-c:v", "libx264", "-c:a", "aac", "-movflags", "+faststart"]));
    expect(args[args.indexOf("-i") + 1]).toBe("x/toma.MOV");
    expect(args.at(-1)).toBe("x/cortado.mp4");
  });
  // A phone take can have a variable frame rate. Pass 2 pairs one mask per frame at a fixed rate, so the cut video is
  // written at a constant rate (the take's own average): frame n is at n/fps and the matte lines up with it.
  it("con la cadencia de la toma, deja el video cortado a cuadros fijos", () => {
    const args = buildCutArgs({ ...base, fps: 30000 / 1001 });
    const k = args.indexOf("-fps_mode");
    expect(args.slice(k, k + 4)).toEqual(["-fps_mode", "cfr", "-r", String(30000 / 1001)]);
    expect(k).toBeGreaterThan(args.indexOf("-map"));
    expect(k).toBeLessThan(args.indexOf("-c:v"));
  });
  it("sin cadencia conocida no toca los cuadros", () => {
    expect(buildCutArgs(base)).not.toContain("-fps_mode");
    expect(buildCutArgs({ ...base, fps: null })).not.toContain("-fps_mode");
  });
  it("exige salida .mp4", () => {
    expect(() => buildCutArgs({ ...base, output: "x/cortado.mov" })).toThrow(/mp4/);
  });
  it("no hay nada que renderizar sin tramos", () => {
    expect(() => buildCutArgs({ ...base, keep: [] })).toThrow(/No queda nada/);
  });
  it("rechaza más de 150 tramos", () => {
    const keep = Array.from({ length: MAX_SEGMENTS + 1 }, (_, k) => iv(k, k + 0.5));
    expect(() => buildCutArgs({ ...base, keep })).toThrow(/demasiados cortes/);
  });
});

describe("corte con el audio de un WAV aparte", () => {
  const base = { input: "x/toma.MOV", output: "x/cortado.mp4", keep: [iv(0, 2), iv(3, 5)], audio: "x/voz-cortada.tmp.wav" };
  it("el grafo solo corta el video y el audio viene del WAV ya cortado y silenciado", () => {
    const filter = buildCutFilter(base.keep, undefined, { soloVideo: true });
    expect(filter).toBe(
      "[0:v]trim=start=0.000:end=2.000,setpts=PTS-STARTPTS[v0];[0:v]trim=start=3.000:end=5.000,setpts=PTS-STARTPTS[v1];[v0][v1]concat=n=2:v=1:a=0[v]",
    );
    const args = buildCutArgs(base);
    expect(args.filter((a) => a === "-i")).toHaveLength(2);
    expect(args[args.lastIndexOf("-i") + 1]).toBe("x/voz-cortada.tmp.wav");
    expect(args[args.indexOf("-filter_complex") + 1]).toBe(filter);
    expect(args).toEqual(expect.arrayContaining(["-map", "[v]", "-map", "1:a", "-c:a", "aac"]));
    expect(args).not.toContain("[a]");
  });
  it("sin audio aparte el grafo de siempre no cambia", () => {
    expect(buildCutArgs({ ...base, audio: undefined })[buildCutArgs({ ...base, audio: undefined }).indexOf("-filter_complex") + 1]).toContain("concat=n=2:v=1:a=1[v][a]");
  });
});

describe("renderCut", () => {
  const input = { ffmpegBin: "ffmpeg", input: "toma.mov", output: "cortado.mp4", keep: [iv(0, 2), iv(3, 5)] };
  it("llama a ffmpeg con los argumentos armados", async () => {
    const { run, calls } = createFakeRunProcess(() => {});
    await renderCut({ run, ...input });
    expect(calls[0]!.cmd).toBe("ffmpeg");
    expect(calls[0]!.args).toEqual(buildCutArgs(input));
  });
  it("si falta ffmpeg lo dice y nombra FFMPEG_BIN", async () => {
    const { run } = createFakeRunProcess(() => {
      throw new ProcessError("no se encontró «ffmpeg»", { notFound: true });
    });
    await expect(renderCut({ run, ...input })).rejects.toThrow(/FFMPEG_BIN/);
  });
});
