import { describe, expect, it } from "vitest";
import { createFakeRunProcess } from "../../src/edit/fake-proc.ts";
import { ProcessError } from "../../src/edit/proc.ts";
import { UnsupportedTakeError, assertSupportedTake, buildProbeArgs, parseProbe, probeTake } from "../../src/edit/probe.ts";
import { probeJson } from "./helpers.ts";

const parse = (o: Parameters<typeof probeJson>[0]) => parseProbe(JSON.parse(probeJson(o)));

describe("parseProbe", () => {
  it("toma vertical normal", () => {
    expect(parse({ w: 1080, h: 1920, duration: 42.5 })).toEqual({ duracionS: 42.5, ancho: 1080, alto: 1920, fps: 30, fpsTexto: "30/1", duracionVideoS: 42.5, audioInicioS: 0, rotacion: 0, tieneAudio: true, avisos: [] });
  });
  it("rotación de iPhone intercambia ancho y alto", () => {
    const t = parse({ w: 1920, h: 1080, rotation: -90 });
    expect([t.ancho, t.alto]).toEqual([1080, 1920]);
  });
  it("sin pista de audio", () => expect(parse({ audio: false }).tieneAudio).toBe(false));
  it("avisa si no es vertical", () => {
    const a = parse({ w: 1920, h: 1080 }).avisos;
    expect(a).toHaveLength(1);
    expect(a[0]).toMatch(/no es vertical/);
  });
  it("sin video o sin duración falla", () => {
    expect(() => parseProbe({ streams: [{ codec_type: "audio" }], format: { duration: "5" } })).toThrow(UnsupportedTakeError);
    expect(() => parse({ duration: 0 })).toThrow(/duración/);
  });
  it("duración del video, inicio del audio, fps exacto y rotación", () => {
    const t = parse({ duration: 10.04, videoDuration: 10, audioStart: 0.08, fps: "30000/1001", rotation: -90 });
    expect(t).toMatchObject({ duracionVideoS: 10, audioInicioS: 0.08, fpsTexto: "30000/1001", rotacion: -90 });
  });
  it("fps fraccionario", () => expect(parse({ fps: "30000/1001" }).fps).toBeCloseTo(29.97, 2));
});

describe("assertSupportedTake", () => {
  it("acepta .MOV y .m4v, rechaza .mkv", () => {
    assertSupportedTake("a/toma.MOV");
    assertSupportedTake("a/toma.m4v");
    expect(() => assertSupportedTake("a/toma.mkv")).toThrow(/\.mkv/);
  });
});

describe("probeTake", () => {
  it("un formato no soportado no ejecuta nada", async () => {
    const { run, calls } = createFakeRunProcess(() => {});
    await expect(probeTake({ run, ffprobeBin: "ffprobe", path: "x.avi" })).rejects.toThrow(UnsupportedTakeError);
    expect(calls).toHaveLength(0);
  });
  it("llama a ffprobe con los argumentos y parsea la salida", async () => {
    const { run, calls } = createFakeRunProcess(() => ({ stdout: probeJson({ duration: 7 }), stderr: "" }));
    const info = await probeTake({ run, ffprobeBin: "ffprobe", path: "t.mp4" });
    expect(calls[0]).toEqual({ cmd: "ffprobe", args: buildProbeArgs("t.mp4") });
    expect(info.duracionS).toBe(7);
  });
  it("ffprobe ausente da un mensaje claro", async () => {
    const { run } = createFakeRunProcess(() => { throw new ProcessError("no se encontró «ffprobe»", { notFound: true }); });
    await expect(probeTake({ run, ffprobeBin: "ffprobe", path: "t.mp4" })).rejects.toThrow(/ffprobe/);
  });
});
