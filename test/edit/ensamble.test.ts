import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { encodeWav16Channels, parseWav16 } from "../../src/edit/audio.ts";
import {
  aplicarGananciasConRampa,
  buildJoinArgs,
  elegirCanal,
  ensamblar,
  filtroRotacion,
  limitadorPicos,
  mezclarCanal,
  rmsDb,
  rmsVozDb,
  RMS_OBJETIVO_DB,
} from "../../src/edit/ensamble.ts";
import { createFakeRunProcess } from "../../src/edit/fake-proc.ts";
import type { FakeCall } from "../../src/edit/fake-proc.ts";
import type { RunProcess } from "../../src/edit/proc.ts";
import { peakDb } from "../../src/edit/sound-dsp.ts";
import { probeJson } from "./helpers.ts";

const SR = 48000;

/** A sine of the given RMS (dBFS) lasting `seconds`. */
function seno(rmsDbfs: number, seconds: number, hz = 220): Float32Array {
  const a = Math.SQRT2 * 10 ** (rmsDbfs / 20);
  const x = new Float32Array(Math.round(seconds * SR));
  for (let i = 0; i < x.length; i++) x[i] = a * Math.sin((2 * Math.PI * hz * i) / SR);
  return x;
}
const silencio = (seconds: number, rmsDbfs = -70) => seno(rmsDbfs, seconds, 97);
function unir(...xs: Float32Array[]): Float32Array {
  const y = new Float32Array(xs.reduce((n, x) => n + x.length, 0));
  let o = 0;
  for (const x of xs) {
    y.set(x, o);
    o += x.length;
  }
  return y;
}
const toInt16 = (x: Float32Array) => Int16Array.from(x, (v) => Math.round(Math.max(-1, Math.min(1, v)) * 32767));

describe("rmsDb / elegirCanal / mezclarCanal", () => {
  it("rmsDb mide el RMS de un seno", () => {
    expect(rmsDb(seno(-12, 1))).toBeCloseTo(-12, 1);
    expect(rmsDb(new Float32Array(100))).toBe(-Infinity);
  });
  it("un canal mudo se detecta y se usa solo el fuerte", () => {
    expect(elegirCanal(seno(-18, 1), new Float32Array(SR))).toBe("L");
    expect(elegirCanal(new Float32Array(SR), seno(-18, 1))).toBe("R");
  });
  it("20 dB o más de diferencia: solo el fuerte; menos de 20 dB: mezcla", () => {
    expect(elegirCanal(seno(-20, 1), seno(-40.5, 1))).toBe("L");
    expect(elegirCanal(seno(-20, 1), seno(-35, 1))).toBe("mezcla");
    expect(elegirCanal(seno(-20, 1, 220), seno(-20, 1, 330))).toBe("mezcla");
  });
  it("mezclarCanal da mono centrado", () => {
    const l = Float32Array.from([1, 0.5]);
    const r = Float32Array.from([0, 0.5]);
    expect(Array.from(mezclarCanal(l, r, "L"))).toEqual([1, 0.5]);
    expect(Array.from(mezclarCanal(l, r, "R"))).toEqual([0, 0.5]);
    expect(Array.from(mezclarCanal(l, r, "mezcla"))).toEqual([0.5, 0.5]);
  });
});

describe("rmsVozDb", () => {
  it("mide solo donde hay voz: el silencio no la baja", () => {
    const x = unir(seno(-20, 1), silencio(8), seno(-20, 1));
    expect(rmsVozDb(x)).toBeCloseTo(-20, 0);
    expect(rmsDb(x)).toBeLessThan(-26);
  });
  it("una señal vacía o muda no tiene nivel", () => {
    expect(rmsVozDb(new Float32Array(SR))).toBe(-Infinity);
  });
});

describe("aplicarGananciasConRampa", () => {
  it("cada toma queda con su ganancia y la unión cambia en rampa de 50 ms", () => {
    const uno = new Float32Array(SR).fill(1);
    const dos = new Float32Array(SR).fill(1);
    const y = aplicarGananciasConRampa([uno, dos], [0, -20]);
    expect(y.length).toBe(2 * SR);
    expect(y[100]).toBeCloseTo(1, 6);
    expect(y[SR + 5000]).toBeCloseTo(0.1, 6);
    const rampa = 0.05 * SR;
    let enRampa = 0;
    for (let i = 1; i < y.length; i++) {
      expect(y[i]!).toBeLessThanOrEqual(y[i - 1]! + 1e-9);
      if (y[i]! < 0.9999 && y[i]! > 0.1001) enRampa++;
      // no step: adjacent samples differ by far less than the full 0.9 jump
      expect(Math.abs(y[i]! - y[i - 1]!)).toBeLessThan(0.01);
    }
    expect(enRampa).toBeGreaterThan(rampa * 0.9);
    expect(enRampa).toBeLessThan(rampa * 1.1);
  });
  it("una sola toma solo recibe su ganancia", () => {
    const y = aplicarGananciasConRampa([new Float32Array(1000).fill(0.5)], [6.0206]);
    expect(y[0]).toBeCloseTo(1, 3);
    expect(y[999]).toBeCloseTo(1, 3);
  });
});

describe("limitadorPicos", () => {
  it("ningún pico pasa de -3 dBFS", () => {
    const x = seno(-4, 1);
    const y = limitadorPicos(x, -3);
    expect(peakDb(y)).toBeLessThanOrEqual(-3 + 1e-4);
  });
  it("una señal que ya cabe pasa sin cambios", () => {
    const x = seno(-20, 0.5);
    const y = limitadorPicos(x, -3);
    for (let i = 0; i < x.length; i += 997) expect(y[i]).toBeCloseTo(x[i]!, 6);
  });
});

// ---------- ensamblar con ffmpeg falso ----------

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((r) => rm(r, { recursive: true, force: true })));
});

interface Toma {
  l: Float32Array;
  r: Float32Array;
  audio?: boolean;
  w?: number;
  h?: number;
  /** Length of the video stream when it differs from the audio's. */
  video?: number;
  audioStart?: number;
  rotation?: number;
  fps?: string;
}

async function setup(tomas: Toma[]) {
  const root = await mkdtemp(join(tmpdir(), "ensamble-"));
  roots.push(root);
  const dir = join(root, "out", "g1");
  const tmpDir = join(root, "tmp");
  const paths = tomas.map((_, i) => resolve(`toma${i}.mp4`));
  const fake = createFakeRunProcess(async (call: FakeCall) => {
    const { args } = call;
    const entrada = args[args.indexOf("-i") + 1] as string;
    const idx = paths.indexOf(entrada);
    if (args.includes("-show_streams")) {
      const t = tomas[paths.indexOf(args[args.length - 1] as string)]!;
      return { stdout: probeJson({ duration: t.l.length / SR, audio: t.audio ?? true, w: t.w, h: t.h, videoDuration: t.video, audioStart: t.audioStart, rotation: t.rotation, fps: t.fps }), stderr: "" };
    }
    if (idx >= 0 && args.includes("pcm_s16le")) {
      const t = tomas[idx]!;
      await writeFile(args[args.length - 1] as string, encodeWav16Channels([toInt16(t.l), toInt16(t.r)], SR));
      return;
    }
    if (args.includes("-filter_complex")) await writeFile(args[args.length - 1] as string, "fake-video");
  });
  const go = () => ensamblar({ run: fake.run, ffmpegBin: "ffmpeg", ffprobeBin: "ffprobe", tomas: tomas.map((_, i) => `toma${i}.mp4`), dir, tmpDir });
  return { fake, dir, tmpDir, go, paths };
}

describe("ensamblar", () => {
  it("dos tomas a -12 y -22 dB (una con el canal derecho mudo) quedan parejas, a -20 dBFS", async () => {
    const a = unir(seno(-12, 2), silencio(1));
    const b = unir(silencio(0.5), seno(-22, 2.5));
    const s = await setup([
      { l: a, r: a },
      { l: b, r: new Float32Array(b.length) },
    ]);
    const res = await s.go();
    const wav = parseWav16(await readFile(join(s.dir, "voz.wav")));
    expect(wav.sampleRate).toBe(SR);
    const voz = Float32Array.from(wav.samples, (v) => v / 32768);
    expect(voz.length).toBe(a.length + b.length);
    const n1 = rmsVozDb(voz.subarray(0, a.length));
    const n2 = rmsVozDb(voz.subarray(a.length));
    expect(Math.abs(n1 - n2)).toBeLessThanOrEqual(0.5);
    expect(n1).toBeCloseTo(RMS_OBJETIVO_DB, 0);
    expect(peakDb(voz)).toBeLessThanOrEqual(-3 + 0.01);

    const tomas = JSON.parse(await readFile(join(s.dir, "tomas.json"), "utf8"));
    expect(tomas).toHaveLength(2);
    expect(tomas[0]).toMatchObject({ archivo: resolve("toma0.mp4"), ini: 0, canal: "mezcla" });
    expect(tomas[0].fin).toBeCloseTo(3, 6);
    expect(tomas[0].gananciaDb).toBeCloseTo(-8, 0);
    expect(tomas[1]).toMatchObject({ archivo: resolve("toma1.mp4"), canal: "L" });
    expect(tomas[1].ini).toBeCloseTo(3, 6);
    expect(tomas[1].fin).toBeCloseTo(6, 6);
    expect(tomas[1].gananciaDb).toBeCloseTo(2, 0);
    expect(res.tomas).toEqual(tomas);
    expect(res.avisos.join(" ")).toMatch(/toma1\.mp4/);
  });

  it("arma el video con todas las tomas en el mismo formato y mete la voz una sola vez", async () => {
    const a = seno(-20, 1);
    const s = await setup([
      { l: a, r: a },
      { l: a, r: a, w: 1920, h: 1080 },
    ]);
    await s.go();
    const video = s.fake.calls.find((c) => c.args.includes("-filter_complex"))!;
    const filtro = video.args[video.args.indexOf("-filter_complex") + 1] as string;
    expect(filtro).toContain("concat=n=2:v=1:a=0");
    expect(filtro).toContain("scale=1080:1920");
    expect(video.args.filter((x) => x === join(s.dir, "voz.tmp.wav"))).toHaveLength(1);
    expect(video.args.filter((x) => x === resolve("toma0.mp4") || x === resolve("toma1.mp4"))).toHaveLength(2);
    expect(video.args.at(-1)).toBe(join(s.dir, "ensamble.tmp.mp4"));
    expect(await readdir(s.dir)).not.toContain("ensamble.tmp.mp4");
    expect(await readdir(s.dir)).toEqual(expect.arrayContaining(["ensamble.mp4", "voz.wav", "tomas.json"]));
    expect(await readdir(s.tmpDir)).toEqual([]);
  });

  it("con una sola toma funciona igual (un solo tramo, ganancia a -20)", async () => {
    const a = unir(seno(-14, 2), silencio(1));
    const s = await setup([{ l: a, r: a }]);
    const res = await s.go();
    expect(res.tomas).toHaveLength(1);
    expect(res.tomas[0]).toMatchObject({ archivo: resolve("toma0.mp4"), ini: 0, canal: "mezcla" });
    expect(res.tomas[0]!.fin).toBeCloseTo(3, 6);
    expect(res.tomas[0]!.gananciaDb).toBeCloseTo(-6, 0);
    const video = s.fake.calls.find((c) => c.args.includes("-filter_complex"))!;
    expect(video.args[video.args.indexOf("-filter_complex") + 1]).toContain("concat=n=1");
  });

  it("una toma sin audio se rechaza con un mensaje claro", async () => {
    const a = seno(-20, 1);
    const s = await setup([{ l: a, r: a }, { l: a, r: a, audio: false }]);
    await expect(s.go()).rejects.toThrow(/toma1\.mp4.*audio/);
  });

  it("el largo de cada toma es el del video, aunque el audio dure 40 ms más: los límites son 0/10/20/30/40 y voz.wav dura 40 s", async () => {
    const audio = seno(-20, 10.04);
    const s = await setup([0, 1, 2, 3].map(() => ({ l: audio, r: audio, video: 10 })));
    const res = await s.go();
    expect(res.tomas.map((t) => [t.ini, t.fin])).toEqual([[0, 10], [10, 20], [20, 30], [30, 40]]);
    const wav = parseWav16(await readFile(join(s.dir, "voz.wav")));
    expect(wav.samples.length).toBe(40 * SR);
    expect(res.duracionS).toBe(40);
  });

  it("si el audio dura menos que el video se completa con silencio hasta el largo del video", async () => {
    const audio = seno(-20, 9.96);
    const s = await setup([{ l: audio, r: audio, video: 10 }]);
    const res = await s.go();
    expect(res.tomas[0]!.fin).toBe(10);
    expect(parseWav16(await readFile(join(s.dir, "voz.wav"))).samples.length).toBe(10 * SR);
  });

  it("si el audio empieza 0,08 s después del video, la voz se corre esa cantidad (silencio al inicio)", async () => {
    const audio = seno(-20, 2);
    const s = await setup([{ l: audio, r: audio, video: 2, audioStart: 0.08 }]);
    await s.go();
    const x = Float32Array.from(parseWav16(await readFile(join(s.dir, "voz.wav"))).samples, (v) => v / 32768);
    const desfase = Math.round(0.08 * SR);
    expect(rmsDb(x.subarray(0, desfase - 10))).toBe(-Infinity);
    expect(rmsDb(x.subarray(desfase + 480, desfase + 4800))).toBeGreaterThan(-25);
  });

  it("si el audio empieza antes que el video se descartan esas muestras iniciales", async () => {
    const a = unir(seno(-20, 0.08, 150), seno(-20, 2, 220));
    const s = await setup([{ l: a, r: a, video: 2, audioStart: -0.08 }]);
    await s.go();
    const x = Float32Array.from(parseWav16(await readFile(join(s.dir, "voz.wav"))).samples, (v) => v / 32768);
    expect(x.length).toBe(2 * SR);
    // the 220 Hz tone starts at sample 0 (the first sample of a sine is 0, the next ones rise)
    expect(Math.abs(x[0]!)).toBeLessThan(0.01);
    expect(Math.abs(x[20]!)).toBeGreaterThan(0.02);
  });

  it("un aplauso a 0 dBFS no cambia en más de 1 dB el nivel medido de la voz", async () => {
    const voz = seno(-24, 6);
    const conAplauso = Float32Array.from(voz);
    conAplauso.fill(1, 2 * SR, 2 * SR + 2400);
    const limpio = rmsVozDb(voz);
    expect(Math.abs(rmsVozDb(conAplauso) - limpio)).toBeLessThanOrEqual(1);
  });

  it("una toma solo de ruido a -60 dB sube solo 15 dB y avisa", async () => {
    const ruido = silencio(3, -60);
    const s = await setup([{ l: ruido, r: ruido }]);
    const res = await s.go();
    expect(res.tomas[0]!.gananciaDb).toBeCloseTo(15, 3);
    expect(res.avisos.join(" ")).toMatch(/toma0\.mp4.*15 dB/);
  });

  it("una toma muy fuerte baja como máximo 15 dB", async () => {
    const fuerte = seno(2.5, 3, 220);
    const s = await setup([{ l: fuerte, r: fuerte }]);
    const res = await s.go();
    expect(res.tomas[0]!.gananciaDb).toBeGreaterThanOrEqual(-15 - 1e-9);
  });

  it("canales en contrafase (L = -R) usan el canal fuerte en vez de cancelarse", async () => {
    const l = seno(-20, 2);
    const r = Float32Array.from(l, (v) => -v);
    expect(elegirCanal(l, r)).toBe("L");
    const s = await setup([{ l, r }]);
    const res = await s.go();
    expect(res.tomas[0]!.canal).toBe("L");
    const x = Float32Array.from(parseWav16(await readFile(join(s.dir, "voz.wav"))).samples, (v) => v / 32768);
    expect(rmsVozDb(x)).toBeCloseTo(RMS_OBJETIVO_DB, 0);
  });

  it("las rutas de las tomas se resuelven a absolutas en ffmpeg y en tomas.json", async () => {
    const a = seno(-20, 1);
    const s = await setup([{ l: a, r: a }]);
    await s.go();
    const video = s.fake.calls.find((c) => c.args.includes("-filter_complex"))!;
    expect(video.args).toContain(resolve("toma0.mp4"));
    expect(video.args).not.toContain("toma0.mp4");
    expect(JSON.parse(await readFile(join(s.dir, "tomas.json"), "utf8"))[0].archivo).toBe(resolve("toma0.mp4"));
  });

  it("usa el fps exacto de la primera toma (29,97 no se redondea a 30)", async () => {
    const a = seno(-20, 1);
    const s = await setup([{ l: a, r: a, fps: "30000/1001" }]);
    await s.go();
    const video = s.fake.calls.find((c) => c.args.includes("-filter_complex"))!;
    expect(video.args[video.args.indexOf("-filter_complex") + 1]).toContain("fps=30000/1001");
  });

  it("una toma con rotación 90/270 se endereza explícitamente y sale 1080x1920; cada toma se recorta a la duración de su video", async () => {
    const a = seno(-20, 1);
    const s = await setup([
      { l: a, r: a, w: 1920, h: 1080, rotation: -90, video: 1 },
      { l: a, r: a, w: 1920, h: 1080, rotation: 90, video: 1 },
      { l: a, r: a, w: 1080, h: 1920, video: 1 },
    ]);
    await s.go();
    const video = s.fake.calls.find((c) => c.args.includes("-filter_complex"))!;
    const filtro = video.args[video.args.indexOf("-filter_complex") + 1] as string;
    expect(filtro).toContain("[0:v]transpose=1,scale=1080:1920");
    expect(filtro).toContain("[1:v]transpose=2,scale=1080:1920");
    expect(filtro).toContain("[2:v]scale=1080:1920");
    expect(filtro).toContain("trim=duration=1.000000");
    // the rotated inputs are read as they are (no automatic rotation) so the turn is applied once
    expect(video.args.filter((x) => x === "-noautorotate")).toHaveLength(2);
    expect(video.args.indexOf("-noautorotate")).toBeLessThan(video.args.indexOf("-i"));
  });
});

describe("rotación que no es múltiplo de 90", () => {
  it("se lleva al cuarto de vuelta más cercano", () => {
    expect(filtroRotacion(89)).toBe("transpose=2,");
    expect(filtroRotacion(-91)).toBe("transpose=1,");
    expect(filtroRotacion(271.4)).toBe("transpose=1,");
    expect(filtroRotacion(179)).toBe("hflip,vflip,");
    expect(filtroRotacion(10)).toBe("");
  });
  it("-noautorotate va siempre que haya rotación registrada, aunque el cuarto más cercano sea 0", () => {
    const args = buildJoinArgs({ inputs: [{ ruta: "a.mp4", duracionS: 1, rotacion: 89, ancho: 1080, alto: 1920 }, { ruta: "b.mp4", duracionS: 1, rotacion: 10, ancho: 1080, alto: 1920 }, { ruta: "c.mp4", duracionS: 1, rotacion: 0, ancho: 1080, alto: 1920 }], voz: "v.wav", ancho: 1080, alto: 1920, fps: "30", output: "o.mp4" });
    expect(args.filter((x) => x === "-noautorotate")).toHaveLength(2);
    expect(args.join(" ")).toContain("[0:v]transpose=2,");
  });
});

describe("ensamblar: tiempo límite", () => {
  it("el ffmpeg que une las tomas tiene un tiempo límite mayor que los 10 min por defecto", async () => {
    const a = seno(-12, 1);
    const s = await setup([{ l: a, r: a }]);
    const tiempos: Array<number | undefined> = [];
    const run: RunProcess = (cmd, args, opts) => {
      if (args.includes("-filter_complex")) tiempos.push(opts?.timeoutMs);
      return s.fake.run(cmd, args, opts);
    };
    await ensamblar({ run, ffmpegBin: "ffmpeg", ffprobeBin: "ffprobe", tomas: ["toma0.mp4"], dir: s.dir, tmpDir: s.tmpDir });
    expect(tiempos).toHaveLength(1);
    expect(tiempos[0]).toBeGreaterThan(10 * 60_000);
  });
});

describe("ensamblar: al tamaño del estilo", () => {
  const lienzo = { ancho: 1080, alto: 1920, fps: 30 };

  it("con lienzo y cámara de lado «sí»: una toma horizontal sin rotación se gira un cuarto de vuelta y todo sale a 1080x1920 a 30 fps con preset rápido", async () => {
    const a = seno(-12, 1);
    const s = await setup([{ l: a, r: a, w: 3840, h: 2160, fps: "25/1" }]);
    await ensamblar({ run: s.fake.run, ffmpegBin: "ffmpeg", ffprobeBin: "ffprobe", tomas: ["toma0.mp4"], dir: s.dir, tmpDir: s.tmpDir, lienzo, lado: { defecto: "si", porToma: {} } });
    const video = s.fake.calls.find((c) => c.args.includes("-filter_complex"))!;
    const filtro = video.args[video.args.indexOf("-filter_complex") + 1] as string;
    expect(filtro).toContain("[0:v]transpose=1,scale=1080:1920");
    expect(filtro).toContain("fps=30");
    expect(video.args[video.args.indexOf("-preset") + 1]).toBe("veryfast");
  });

  const filtroDe = (s: Awaited<ReturnType<typeof setup>>) => {
    const video = s.fake.calls.find((c) => c.args.includes("-filter_complex"))!;
    return video.args[video.args.indexOf("-filter_complex") + 1] as string;
  };

  it("cámara de lado «no»: la toma horizontal no se gira, se recorta al centro (sin franjas) y no avisa", async () => {
    const a = seno(-12, 1);
    const s = await setup([{ l: a, r: a, w: 3840, h: 2160 }]);
    const r = await ensamblar({ run: s.fake.run, ffmpegBin: "ffmpeg", ffprobeBin: "ffprobe", tomas: ["toma0.mp4"], dir: s.dir, tmpDir: s.tmpDir, lienzo, lado: { defecto: "no", porToma: {} } });
    const f = filtroDe(s);
    expect(f).not.toContain("transpose");
    expect(f).toContain("scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920");
    expect(f).not.toContain("pad=");
    expect(r.avisos.some((x) => /de lado/.test(x))).toBe(false);
  });

  it("cámara de lado «encajar»: la toma horizontal completa va al centro sobre una copia suya borrosa y oscura que llena el lienzo (sin recortar a nadie)", async () => {
    const a = seno(-12, 1);
    const s = await setup([{ l: a, r: a, w: 3840, h: 2160 }]);
    const r = await ensamblar({ run: s.fake.run, ffmpegBin: "ffmpeg", ffprobeBin: "ffprobe", tomas: ["toma0.mp4"], dir: s.dir, tmpDir: s.tmpDir, lienzo, lado: { defecto: "encajar", porToma: {} } });
    const f = filtroDe(s);
    expect(f).not.toContain("transpose");
    expect(f).toContain("split=2");
    expect(f).toMatch(/scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,boxblur=\d+:\d+,eq=brightness=-0\.\d+/);
    expect(f).toContain("scale=1080:-2");
    expect(f).toContain("overlay=(W-w)/2:(H-h)/2");
    expect(f).toContain("fps=30");
    expect(f).toContain("concat=n=1:v=1:a=0[v]");
    expect(r.avisos.some((x) => /de lado/.test(x))).toBe(false);
  });

  it("«encajar» en una toma y recorte en otra: cada una con su encuadre, y en varias tomas las etiquetas no se pisan", async () => {
    const a = seno(-12, 1);
    const s = await setup([{ l: a, r: a, w: 3840, h: 2160 }, { l: a, r: a, w: 3840, h: 2160 }]);
    await ensamblar({ run: s.fake.run, ffmpegBin: "ffmpeg", ffprobeBin: "ffprobe", tomas: ["toma0.mp4", "toma1.mp4"], dir: s.dir, tmpDir: s.tmpDir, lienzo, lado: { defecto: "no", porToma: { "toma1.mp4": "encajar" } } });
    const f = filtroDe(s);
    expect(f.match(/split=2/g)).toHaveLength(1);
    expect(f).toContain("[0:v]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,setsar=1");
    expect(f).toContain("concat=n=2:v=1:a=0[v]");
  });

  it("una toma vertical ignora «encajar» (ya llena el lienzo)", async () => {
    const a = seno(-12, 1);
    const s = await setup([{ l: a, r: a, w: 1080, h: 1920 }]);
    await ensamblar({ run: s.fake.run, ffmpegBin: "ffmpeg", ffprobeBin: "ffprobe", tomas: ["toma0.mp4"], dir: s.dir, tmpDir: s.tmpDir, lienzo, lado: { defecto: "encajar", porToma: {} } });
    expect(filtroDe(s)).not.toContain("split=2");
  });

  it("cámara de lado «auto» (sin ajuste): no adivina, no gira, recorta al centro y avisa con la pregunta", async () => {
    const a = seno(-12, 1);
    const s = await setup([{ l: a, r: a, w: 3840, h: 2160 }]);
    const r = await ensamblar({ run: s.fake.run, ffmpegBin: "ffmpeg", ffprobeBin: "ffprobe", tomas: ["toma0.mp4"], dir: s.dir, tmpDir: s.tmpDir, lienzo });
    expect(filtroDe(s)).not.toContain("transpose");
    expect(filtroDe(s)).toContain("crop=1080:1920");
    expect(r.avisos.join(" ")).toMatch(/horizontal.*cámara de lado/s);
  });

  it("el ajuste de una toma manda sobre el del proyecto (por nombre de archivo)", async () => {
    const a = seno(-12, 1);
    const s = await setup([{ l: a, r: a, w: 3840, h: 2160 }, { l: a, r: a, w: 3840, h: 2160 }]);
    await ensamblar({ run: s.fake.run, ffmpegBin: "ffmpeg", ffprobeBin: "ffprobe", tomas: ["toma0.mp4", "toma1.mp4"], dir: s.dir, tmpDir: s.tmpDir, lienzo, lado: { defecto: "no", porToma: { "toma1.mp4": "si" } } });
    const f = filtroDe(s);
    expect(f).toContain("[0:v]scale=1080:1920:force_original_aspect_ratio=increase");
    expect(f).toContain("[1:v]transpose=1,scale=1080:1920");
  });

  it("la rotación de los metadatos siempre se respeta, diga lo que diga el ajuste", async () => {
    const a = seno(-12, 1);
    const s = await setup([{ l: a, r: a, w: 1920, h: 1080, rotation: -90, video: 1 }]);
    await ensamblar({ run: s.fake.run, ffmpegBin: "ffmpeg", ffprobeBin: "ffprobe", tomas: ["toma0.mp4"], dir: s.dir, tmpDir: s.tmpDir, lienzo, lado: { defecto: "no", porToma: {} } });
    expect(filtroDe(s)).toContain("[0:v]transpose=1,scale=1080:1920");
  });

  it("con lienzo: una toma vertical no se gira", async () => {
    const a = seno(-12, 1);
    const s = await setup([{ l: a, r: a, w: 1080, h: 1920 }]);
    await ensamblar({ run: s.fake.run, ffmpegBin: "ffmpeg", ffprobeBin: "ffprobe", tomas: ["toma0.mp4"], dir: s.dir, tmpDir: s.tmpDir, lienzo });
    const video = s.fake.calls.find((c) => c.args.includes("-filter_complex"))!;
    expect(video.args[video.args.indexOf("-filter_complex") + 1]).not.toContain("transpose");
  });

  it("sin lienzo todo sigue como antes: tamaño de la primera toma y sin giro inventado", async () => {
    const a = seno(-12, 1);
    const s = await setup([{ l: a, r: a, w: 3840, h: 2160 }]);
    await s.go();
    const video = s.fake.calls.find((c) => c.args.includes("-filter_complex"))!;
    expect(video.args[video.args.indexOf("-filter_complex") + 1]).not.toContain("transpose");
  });

  it("soloAudio escribe voz.wav y tomas.json sin lanzar el ffmpeg del video", async () => {
    const a = seno(-12, 1);
    const s = await setup([{ l: a, r: a, w: 3840, h: 2160 }]);
    const res = await ensamblar({ run: s.fake.run, ffmpegBin: "ffmpeg", ffprobeBin: "ffprobe", tomas: ["toma0.mp4"], dir: s.dir, tmpDir: s.tmpDir, lienzo, soloAudio: true });
    expect(s.fake.calls.some((c) => c.args.includes("-filter_complex"))).toBe(false);
    const files = await readdir(s.dir);
    expect(files).toEqual(expect.arrayContaining(["voz.wav", "tomas.json"]));
    expect(files).not.toContain("ensamble.mp4");
    expect(res.duracionS).toBeCloseTo(1, 3);
  });
});
