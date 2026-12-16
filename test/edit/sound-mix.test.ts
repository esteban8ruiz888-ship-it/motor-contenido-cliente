import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  AUDIO_BITRATE,
  LOUDNORM_LRA,
  buildEncodeArgs,
  buildMeasureArgs,
  buildMixArgs,
  buildMixWavArgs,
  buildMixGraph,
  buildMusicDecodeArgs,
  buildVerifyArgs,
  checkMaster,
  listaAacAt,
  parseEbur128,
  parseLoudnorm,
  planMasterGain,
  retryCorrigiendo,
  retryTarget,
} from "../../src/edit/sound-mix.ts";
import type { LoudnormMeasure } from "../../src/edit/sound-mix.ts";
import { expectVozUnaVez } from "./helpers/grafo-entradas.ts";

const LOUDNORM = readFileSync("test/edit/fixtures/loudnorm-pass1.txt", "utf8");
const EBUR128 = readFileSync("test/edit/fixtures/ebur128-summary.txt", "utf8");
const OBJ = { lufs: -14, tpDb: -2 };

const PASS1 =
  "[1:a]pan=stereo|c0=c0|c1=c0,aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo,alimiter=limit=0.707946:attack=5:release=50:level=0[vo];" +
  "[2:a]aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo[sf];" +
  "[3:a]aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo[mu];" +
  "[vo][sf][mu]amix=inputs=3:duration=first:normalize=0:dropout_transition=0[mix];" +
  "[mix]loudnorm=I=-14:TP=-2:LRA=11:print_format=json[o]";

const medida = (inputI: number, inputTp: number): LoudnormMeasure => ({ inputI, inputTp, inputLra: 1.5, inputThresh: inputI - 10, targetOffset: 0, tipo: null });

describe("el grafo de la mezcla", () => {
  it("constantes", () => {
    expect(LOUDNORM_LRA).toBe(11);
    expect(AUDIO_BITRATE).toBe("192k");
  });
  it("primera pasada con música: el texto exacto", () => {
    expect(buildMixGraph({ musica: true, objetivo: OBJ })).toBe(PASS1);
  });
  it("segunda pasada: lo medido, lineal y remuestreo", () => {
    const g = buildMixGraph({
      musica: true,
      objetivo: OBJ,
      medida: { inputI: -13.89, inputTp: -3.82, inputLra: 1.5, inputThresh: -23.89, targetOffset: 0.06, tipo: "dynamic" },
    });
    expect(g.endsWith(
      "[mix]loudnorm=I=-14:TP=-2:LRA=11:measured_I=-13.89:measured_TP=-3.82:measured_LRA=1.5:measured_thresh=-23.89:offset=0.06:linear=true:print_format=json,aresample=48000," +
        "aresample=192000,alimiter=limit=0.794328:attack=1:release=20:level=0,aresample=48000[o]",
    )).toBe(true);
  });
  it("la voz entra una sola vez, en mono centrado, y cada stem tiene su propia entrada", () => {
    const g = buildMixGraph({ musica: true, objetivo: OBJ });
    expectVozUnaVez(g, { voz: 1, otros: [2, 3] });
    expect(g.match(/pan=stereo\|c0=c0\|c1=c0/g)).toHaveLength(1);
    expect(g).not.toContain("[0:a]");
    expectVozUnaVez(buildMixGraph({ musica: false, objetivo: OBJ }), { voz: 1, otros: [2] });
  });
  it("el limitador de la voz (techo −3 dBFS) va antes de loudnorm y solo sobre la voz", () => {
    const g = buildMixGraph({ musica: true, objetivo: OBJ });
    expect(g.indexOf("alimiter")).toBeGreaterThan(-1);
    expect(g.indexOf("alimiter")).toBeLessThan(g.indexOf("loudnorm"));
    expect(g.match(/alimiter/g)).toHaveLength(1);
    expect(g).toContain("alimiter=limit=0.707946");
    expect(g.indexOf("alimiter")).toBeLessThan(g.indexOf("[vo]"));
    expect(g.indexOf("[vo]")).toBeLessThan(g.indexOf("[sf]"));
  });
  it("sin música: dos entradas", () => {
    const g = buildMixGraph({ musica: false, objetivo: OBJ });
    expect(g).toContain("amix=inputs=2");
    expect(g).toContain("[vo][sf]amix");
    expect(g).not.toContain("[mu]");
    expect(g.match(/aformat/g)).toHaveLength(2);
  });
  it("el carrusel (sin voz) mantiene sus entradas 1 y 2", () => {
    expect(buildMixGraph({ musica: true, objetivo: OBJ, voz: false })).not.toContain("alimiter");
  });
});

describe("el grafo sin voz (carrusel animado)", () => {
  it("efectos y música, sin la entrada 0", () => {
    expect(buildMixGraph({ musica: true, objetivo: OBJ, voz: false })).toBe(
      "[1:a]aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo[sf];" +
        "[2:a]aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo[mu];" +
        "[sf][mu]amix=inputs=2:duration=longest:normalize=0:dropout_transition=0[mix];" +
        "[mix]loudnorm=I=-14:TP=-2:LRA=11:print_format=json[o]",
    );
  });
  it("sin voz, la mezcla final rehace los tiempos del audio para que dure lo mismo que el video (hallazgo 2)", () => {
    const m = { inputI: -20, inputTp: -5, inputLra: 3, inputThresh: -30, targetOffset: 0, tipo: "linear" as const };
    expect(buildMixGraph({ musica: true, objetivo: OBJ, voz: false, medida: m })).toMatch(/,aresample=48000,asetpts=N\/SR\/TB\[o\]$/);
    expect(buildMixGraph({ musica: true, objetivo: OBJ, medida: m })).not.toContain("asetpts");
  });
  it("con voz: true, lo mismo que sin decir nada", () => {
    expect(buildMixGraph({ musica: true, objetivo: OBJ, voz: true })).toBe(PASS1);
  });
  it("sin voz y sin música no hay mezcla", () => {
    expect(() => buildMixGraph({ musica: false, objetivo: OBJ, voz: false })).toThrow(/música/);
  });
});

describe("argumentos de ffmpeg", () => {
  const raro = "/tmp/mi carpeta;rm 'x'/efectos.wav";
  const base = { video: "/a b/graficado.mp4", efectos: raro, musica: "/c'd/musica.wav", graph: PASS1 };
  it("la mezcla copia el video y nunca lo vuelve a codificar", () => {
    const args = buildMixArgs({ ...base, output: "/x y/sonorizado.tmp.mp4" });
    expect(args).toContain("-c:v");
    expect(args[args.indexOf("-c:v") + 1]).toBe("copy");
    expect(args.join(" ")).not.toContain("libx264");
    expect(args.slice(0, 7)).toEqual(["-nostdin", "-hide_banner", "-nostats", "-loglevel", "info", "-y", "-i"]);
    expect(args.slice(-13)).toEqual(["-map", "0:v", "-map", "[o]", "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", "/x y/sonorizado.tmp.mp4"]);
  });
  it("cada ruta es su propio argumento y ninguna entra al grafo", () => {
    const args = buildMixArgs({ ...base, output: "/x/out.mp4" });
    for (const p of [base.video, base.efectos, base.musica]) {
      expect(args).toContain(p);
      expect(args[args.indexOf(p) - 1]).toBe("-i");
    }
    const graph = args[args.indexOf("-filter_complex") + 1]!;
    for (const p of [base.video, base.efectos, base.musica]) expect(graph).not.toContain(p);
    expect(() => buildMixArgs({ ...base, output: "/x/out.mov" })).toThrow();
  });
  it("sin música hay dos entradas", () => {
    const args = buildMixArgs({ ...base, musica: null, graph: buildMixGraph({ musica: false, objetivo: OBJ }), output: "/x/o.mp4" });
    expect(args.filter((a) => a === "-i")).toHaveLength(2);
  });
  it("la medición termina en -f null - y no escribe archivo", () => {
    const args = buildMeasureArgs(base);
    expect(args.slice(-5)).toEqual(["-map", "[o]", "-f", "null", "-"]);
    expect(args.some((a) => a.endsWith(".mp4") && a !== base.video)).toBe(false);
    expect(args).toContain("info");
  });
  it("con voz, el WAV de la voz es la entrada 1, entre el video y los efectos", () => {
    const args = buildMixWavArgs({ video: "/v/g.mp4", voz: "/w/voz cortada.wav", efectos: "/w/e.wav", musica: "/w/m.wav", graph: PASS1, output: "/w/mezcla.wav" });
    const ins = args.flatMap((a, i) => (args[i - 1] === "-i" ? [a] : []));
    expect(ins).toEqual(["/v/g.mp4", "/w/voz cortada.wav", "/w/e.wav", "/w/m.wav"]);
    expect(args.slice(-5)).toEqual(["-ar", "48000", "-c:a", "pcm_s16le", "/w/mezcla.wav"]);
    expect(args).not.toContain("aac");
  });
  it("la codificación única copia el video, usa el códec pedido y 256k", () => {
    for (const codec of ["aac_at", "aac"] as const) {
      const args = buildEncodeArgs({ video: "/v/g.mp4", mezclaWav: "/w/mezcla.wav", output: "/o/s.mp4", codec });
      expect(args.slice(-13)).toEqual(["-map", "0:v", "-map", "1:a", "-c:v", "copy", "-c:a", codec, "-b:a", "256k", "-movflags", "+faststart", "/o/s.mp4"]);
    }
    expect(() => buildEncodeArgs({ video: "v", mezclaWav: "w", output: "/o/s.mov", codec: "aac" })).toThrow();
  });
  it("aac_at se reconoce en la lista de codificadores de ffmpeg", () => {
    expect(listaAacAt(" A....D aac                  AAC (Advanced Audio Coding)\n A....D aac_at               aac (AudioToolbox) (codec aac)\n")).toBe(true);
    expect(listaAacAt(" A....D aac                  AAC (Advanced Audio Coding)\n A....D ac3                  ATSC A/52A\n")).toBe(false);
  });
  it("la música de la persona se decodifica a mono, 48 kHz y con tope de largo", () => {
    const args = buildMusicDecodeArgs("/m/mi tema.mp3", "/t/m.wav", 12.5);
    expect(args).toEqual(["-nostdin", "-hide_banner", "-loglevel", "error", "-y", "-i", "/m/mi tema.mp3", "-vn", "-ac", "1", "-ar", "48000", "-t", "12.5", "-c:a", "pcm_s16le", "/t/m.wav"]);
  });
  it("la verificación usa ebur128 con pico real", () => {
    expect(buildVerifyArgs("/o/s.mp4")).toEqual(["-nostdin", "-hide_banner", "-nostats", "-i", "/o/s.mp4", "-vn", "-af", "ebur128=peak=true:framelog=quiet", "-f", "null", "-"]);
  });
});

describe("lectura de las medidas", () => {
  it("loudnorm, primera pasada real", () => {
    const m = parseLoudnorm(LOUDNORM);
    expect(m).toMatchObject({ inputI: -13.89, inputTp: -3.82, inputLra: 1.5, inputThresh: -23.89, targetOffset: 0.06, outputI: -14.06, outputTp: -4.15 });
  });
  it("lee el tipo de normalización y se queda con el último bloque", () => {
    expect(parseLoudnorm(LOUDNORM).tipo).toBe("dynamic");
    const lineal = LOUDNORM + LOUDNORM.replace('"dynamic"', '"linear"').replace('"-13.89"', '"-12.00"');
    const m = parseLoudnorm(lineal);
    expect(m.tipo).toBe("linear");
    expect(m.inputI).toBe(-12);
  });
  it("una voz que no se puede medir lo dice", () => {
    expect(() => parseLoudnorm(LOUDNORM.replace('"-13.89"', '"-inf"'))).toThrow(/No pude medir la voz/);
    expect(() => parseLoudnorm("nada")).toThrow(/No pude medir la voz/);
  });
  it("ebur128: el resumen real (ignora LRA low y los umbrales)", () => {
    expect(parseEbur128(EBUR128)).toEqual({ i: -13.8, lra: 1.7, tp: -3.8 });
    expect(() => parseEbur128(EBUR128.replace("-13.8 LUFS", "-inf LUFS"))).toThrow();
    expect(() => parseEbur128("sin resumen")).toThrow();
  });
});

describe("aritmética del máster", () => {
  it("los casos del spike", () => {
    const p = (i: number, tp: number, max = 20) => planMasterGain({ medida: medida(i, tp), objetivo: OBJ, gananciaMaxDb: max });
    const a = p(-13.89, -3.82);
    expect(a.gananciaDb).toBeCloseTo(-0.11, 6);
    expect([a.lineal, a.nivel]).toEqual([true, "ok"]);
    const b = p(-22.69, -12.22);
    expect(b.gananciaDb).toBeCloseTo(8.69, 6);
    expect(b.margenDb).toBeCloseTo(10.22, 6);
    expect([b.lineal, b.nivel]).toEqual([true, "ok"]);
    const c = p(-33.34, -18.43);
    expect(c.gananciaDb).toBeCloseTo(19.34, 6);
    expect(c.margenDb).toBeCloseTo(16.43, 6);
    expect([c.lineal, c.nivel]).toEqual([false, "aviso"]);
    const d = p(-10.93, -0.81);
    expect(d.gananciaDb).toBeCloseTo(-3.07, 6);
    expect([d.lineal, d.nivel]).toEqual([true, "ok"]);
    const e = p(-13.69, 5.51);
    expect(e.gananciaDb).toBeCloseTo(-0.31, 6);
    expect(e.margenDb).toBeCloseTo(-7.51, 6);
    expect([e.lineal, e.nivel]).toEqual([false, "aviso"]);
    expect(p(-36, -20).nivel).toBe("rechazar");
    expect(p(-34, -30).nivel).toBe("aviso");
  });
  it("checkMaster: el pico tiene que quedar por debajo del techo, estricto", () => {
    const lim = { lufs: -14, picoMaxDb: -1.5, toleranciaLu: 0.5 };
    expect(checkMaster({ i: -13.8, tp: -3.9, lra: 1.7 }, lim)).toMatchObject({ cumple: true, motivos: [] });
    const c = checkMaster({ i: -14.1, tp: -1.5, lra: 2 }, lim);
    expect(c.cumple).toBe(false);
    expect(c.excesoPicoDb).toBe(0);
    expect(c.motivos.join(" ")).toMatch(/pico/);
    const d = checkMaster({ i: -14.0, tp: -1.4, lra: 2 }, lim);
    expect(d.cumple).toBe(false);
    expect(d.excesoPicoDb).toBeCloseTo(0.1, 6);
    const e = checkMaster({ i: -14.6, tp: -3, lra: 2 }, lim);
    expect(e.cumple).toBe(false);
    expect(e.desvioLu).toBeCloseTo(-0.6, 6);
    expect(e.motivos.join(" ")).toMatch(/volumen/);
    expect(checkMaster({ i: -14.5, tp: -3, lra: 2 }, lim).cumple).toBe(true);
  });
  it("retryCorrigiendo mueve el volumen por lo que midió y, si falló el pico, también lo baja (hallazgo 3)", () => {
    const lim = { lufs: -14, picoMaxDb: -1.5, toleranciaLu: 0.5 };
    expect(retryCorrigiendo({ objetivo: OBJ, check: checkMaster({ i: -15, tp: -3, lra: 2 }, lim) })).toEqual({ lufs: -13, tpDb: -2 });
    expect(retryCorrigiendo({ objetivo: OBJ, check: checkMaster({ i: -14.7, tp: -1.2, lra: 2 }, lim) })).toEqual({ lufs: -13.3, tpDb: -2.6 });
    expect(retryCorrigiendo({ objetivo: OBJ, check: checkMaster({ i: -14.2, tp: -3, lra: 2 }, lim) })).toBeNull();
  });
  it("retryTarget baja el pico objetivo cuando falló el pico", () => {
    const lim = { lufs: -14, picoMaxDb: -1.5, toleranciaLu: 0.5 };
    expect(retryTarget({ objetivo: OBJ, check: checkMaster({ i: -14, tp: -1.5, lra: 2 }, lim) })).toEqual({ lufs: -14, tpDb: -2.5 });
    const r = retryTarget({ objetivo: OBJ, check: checkMaster({ i: -14, tp: -1.1, lra: 2 }, lim) })!;
    expect(r.lufs).toBe(-14);
    expect(r.tpDb).toBeCloseTo(-2.7, 6);
  });
  it("retryTarget: si solo falló el volumen corrige el volumen y deja el pico", () => {
    const lim = { lufs: -14, picoMaxDb: -1.5, toleranciaLu: 0.5 };
    const c = checkMaster({ i: -14.8, tp: -4, lra: 2 }, lim);
    expect([c.fallaVolumen, c.fallaPico]).toEqual([true, false]);
    const r = retryTarget({ objetivo: OBJ, check: c })!;
    expect(r.tpDb).toBe(OBJ.tpDb);
    expect(r.lufs).toBeCloseTo(-13.2, 6);
    const alto = retryTarget({ objetivo: OBJ, check: checkMaster({ i: -13.2, tp: -4, lra: 2 }, lim) })!;
    expect(alto.lufs).toBeCloseTo(-14.8, 6);
    expect(alto.tpDb).toBe(OBJ.tpDb);
  });
  it("retryTarget: nada que corregir → null", () => {
    expect(retryTarget({ objetivo: OBJ, check: checkMaster({ i: -14, tp: -4, lra: 2 }, { lufs: -14, picoMaxDb: -1.5, toleranciaLu: 0.5 }) })).toBeNull();
  });
});

describe("master con espacio de sobra (hallazgo 3)", () => {
  const m = { inputI: -17.5, inputTp: -3, inputLra: 3, inputThresh: -27.5, targetOffset: 3.5, tipo: "dynamic" as const };
  it("con el limitador final, 3,5 dB de ganancia con solo 1 dB de margen sigue siendo lineal", () => {
    expect(planMasterGain({ medida: m, objetivo: OBJ, gananciaMaxDb: 20, conLimitador: true })).toMatchObject({ lineal: true, nivel: "ok" });
    expect(planMasterGain({ medida: m, objetivo: OBJ, gananciaMaxDb: 20 }).lineal).toBe(false);
  });
  it("la ganancia se aplica plana (sin loudnorm dinámico) y el grafo termina en el limitador de pico real", () => {
    const g = buildMixGraph({ musica: true, objetivo: OBJ, medida: m });
    expect(g).toContain("[mix]volume=3.5dB,");
    expect(g).not.toMatch(/\]loudnorm=I=-14:TP=-2:LRA=11:measured/);
    expect(g.endsWith("aresample=192000,alimiter=limit=0.794328:attack=1:release=20:level=0,aresample=48000[o]")).toBe(true);
  });
  it("el carrusel no lleva el limitador final", () => {
    expect(buildMixGraph({ musica: true, objetivo: OBJ, voz: false, medida: m })).not.toContain("192000");
  });
});

describe("el audio mezclado dura lo que el video (hallazgo 5)", () => {
  const base = { video: "v.mp4", voz: "voz.wav", efectos: "e.wav", musica: null, graph: "g" };
  it("con duracionS corta la salida con -t en medir, mezclar y mezclar a WAV", () => {
    for (const args of [buildMeasureArgs({ ...base, duracionS: 12.5 }), buildMixWavArgs({ ...base, duracionS: 12.5, output: "o.wav" }), buildMixArgs({ ...base, duracionS: 12.5, output: "o.mp4" })]) {
      expect(args[args.indexOf("-t") + 1]).toBe("12.5");
    }
  });
  it("sin duracionS no hay -t", () => {
    expect(buildMixWavArgs({ ...base, output: "o.wav" })).not.toContain("-t");
  });
});
