import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { encodeWav16, parseWav16 } from "../../src/edit/audio.ts";
import { createFakeRunProcess } from "../../src/edit/fake-proc.ts";
import type { FakeCall } from "../../src/edit/fake-proc.ts";
import { ProcessError } from "../../src/edit/proc.ts";
import { SAMPLE_RATE, blockLoudness, integratedLufs, momentaryMaxLufs, toPcm16 } from "../../src/edit/sound-dsp.ts";
import type { SoundEvent } from "../../src/edit/sound-events.ts";
import { elegirCodecAac, MusicReadError, NoVoiceError, VoiceTooQuietError, VozCortadaFaltaError, renderSound } from "../../src/edit/sound-render.ts";
import type { MusicSource } from "../../src/edit/sound-render.ts";
import { onsetS } from "../../src/edit/sound-synth.ts";
import { DEFAULT_ESTILO } from "../../src/edit/style.ts";
import type { EstiloVideo } from "../../src/edit/style.ts";
import { expectVozUnaVez } from "./helpers/grafo-entradas.ts";

const SR = SAMPLE_RATE;

/** A voice-like signal: a 200 Hz tone at `amp`, silent inside `gaps` (seconds). */
function voice(durS: number, gaps: [number, number][] = [], amp = 0.2): Float32Array {
  const n = Math.round(durS * SR);
  const x = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    if (gaps.some(([a, b]) => t >= a && t < b)) continue;
    x[i] = amp * Math.sin(2 * Math.PI * 200 * t);
  }
  return x;
}

const floatOf = (buf: Buffer) => Float32Array.from(parseWav16(buf).samples, (v) => v / 32768);

function loudnormStderr(i: number, tp: number, tipo = "linear"): string {
  return `[Parsed_loudnorm_5 @ 0x1] \n{\n\t"input_i" : "${i}",\n\t"input_tp" : "${tp}",\n\t"input_lra" : "1.50",\n\t"input_thresh" : "${i - 10}",\n\t"output_i" : "-14.00",\n\t"output_tp" : "-4.00",\n\t"output_lra" : "1.30",\n\t"output_thresh" : "-24.00",\n\t"normalization_type" : "${tipo}",\n\t"target_offset" : "0.00"\n}\n`;
}

function eburStderr(i: number, tp: number): string {
  return `[Parsed_ebur128_0 @ 0x1] Summary:\n\n  Integrated loudness:\n    I:         ${i} LUFS\n    Threshold: ${i - 10} LUFS\n\n  Loudness range:\n    LRA:         1.7 LU\n    Threshold: -33.7 LUFS\n    LRA low:   -14.5 LUFS\n    LRA high:  -12.8 LUFS\n\n  True peak:\n    Peak:       ${tp} dBFS\n`;
}

interface FakeOpts {
  /** The cut voice, mono. */
  voz?: Float32Array;
  /** Does `ffmpeg -encoders` list aac_at? */
  aacAt?: boolean;
  /** Do not write voz-cortada.wav. */
  sinVoz?: boolean;
  inputI?: number;
  inputTp?: number;
  pass2Tipo?: string;
  verify?: { i: number; tp: number }[];
  musicFails?: boolean;
  musicEmpty?: boolean;
  pass2Fails?: string;
}

const isProbe = (c: FakeCall) => c.args.includes("-encoders");
const isDecode = (c: FakeCall) => c.args.includes("-ac") && c.args.includes("pcm_s16le");
const isPass1 = (c: FakeCall) => c.args.includes("-f") && c.args.some((a) => a.includes("loudnorm"));
/** The PCM render of the mastered mix (pass 2). */
const isPass2 = (c: FakeCall) => c.args.includes("-filter_complex") && c.args.includes("pcm_s16le") && !c.args.includes("-f");
/** The one lossy encode. */
const isEncode = (c: FakeCall) => c.args.includes("-c:a") && ["aac", "aac_at"].includes(c.args[c.args.indexOf("-c:a") + 1]!);
const isVerify = (c: FakeCall) => c.args.some((a) => a.startsWith("ebur128"));
const graphOf = (c: FakeCall) => c.args[c.args.indexOf("-filter_complex") + 1] as string;

function fake(o: FakeOpts = {}) {
  const verify = o.verify ?? [{ i: -13.8, tp: -3.9 }];
  let v = 0;
  let mezclas = 0;
  return createFakeRunProcess((c) => {
    const out = c.args[c.args.length - 1] as string;
    if (isProbe(c)) return { stdout: o.aacAt ? " A....D aac_at               aac (AudioToolbox)\n" : " A....D aac                  AAC\n", stderr: "" };
    if (isDecode(c)) {
      if (o.musicFails) throw new ProcessError("ffmpeg falló (código 1)", { code: 1, stderr: "Invalid data found" });
      writeFileSync(out, o.musicEmpty ? encodeWav16(new Int16Array(0), SR) : encodeWav16(toPcm16(voice(3, [], 0.3)), SR));
      return;
    }
    if (isVerify(c)) {
      const r = verify[Math.min(v, verify.length - 1)]!;
      v++;
      return { stdout: "", stderr: eburStderr(r.i, r.tp) };
    }
    if (isEncode(c)) {
      mezclas++;
      writeFileSync(out, `fake-mp4-${mezclas}`);
      return;
    }
    if (isPass2(c)) {
      if (o.pass2Fails !== undefined) throw new ProcessError(`ffmpeg falló (código 1): ${o.pass2Fails}`, { code: 1, stderr: o.pass2Fails });
      writeFileSync(out, "fake-wav");
      return { stdout: "", stderr: loudnormStderr(o.inputI ?? -13.89, o.inputTp ?? -3.82, o.pass2Tipo ?? "linear") };
    }
    if (isPass1(c)) return { stdout: "", stderr: loudnormStderr(o.inputI ?? -13.89, o.inputTp ?? -3.82, "dynamic") };
  });
}

function estiloCon(f: (e: EstiloVideo) => void): EstiloVideo {
  const e = structuredClone(DEFAULT_ESTILO);
  f(e);
  return e;
}

async function render(o: FakeOpts & { eventos?: SoundEvent[]; musica?: MusicSource; estilo?: EstiloVideo; duracionS?: number } = {}) {
  const dir = await mkdtemp(join(tmpdir(), "sonido-"));
  const f = fake(o);
  const output = join(dir, "sonorizado.tmp.mp4");
  const vozWav = join(dir, "voz-cortada.wav");
  if (!o.sinVoz) writeFileSync(vozWav, encodeWav16(toPcm16(o.voz ?? voice(4)), SR));
  const p = renderSound({
    run: f.run,
    ffmpegBin: "ffmpeg",
    video: join(dir, "graficado.mp4"),
    vozWav,
    workDir: dir,
    output,
    duracionS: o.duracionS ?? 4,
    eventos: o.eventos ?? [],
    musica: o.musica ?? { tipo: "sintetizada" },
    estilo: o.estilo ?? DEFAULT_ESTILO,
  });
  return { dir, f, output, p };
}

const ev = (t: number, sonido: "whoosh" | "golpe", tipo: SoundEvent["tipo"] = sonido === "golpe" ? "entrada-cifra" : "corte"): SoundEvent => ({ id: `e-${t}`, t, tipo, sonido });

describe("renderSound: llamadas", () => {
  it("con música sintetizada: voz, pasada 1, pasada 2, verificación", async () => {
    const { f, p, dir, output } = await render();
    const m = await p;
    expect(f.calls.map((c) => (isProbe(c) ? "codec" : isVerify(c) ? "verifica" : isEncode(c) ? "codifica" : isPass2(c) ? "p2" : isPass1(c) ? "p1" : "?"))).toEqual(["codec", "p1", "p2", "codifica", "verifica"]);
    expect(existsSync(join(dir, "musica.wav"))).toBe(true);
    expect(existsSync(join(dir, "efectos.wav"))).toBe(true);
    expect(existsSync(output)).toBe(true);
    expect(graphOf(f.calls[1]!)).toContain("inputs=3");
    expect(graphOf(f.calls[2]!)).toContain("linear=true");
    for (const c of [f.calls[1]!, f.calls[2]!]) expectVozUnaVez(graphOf(c), { voz: 1, otros: [2, 3] });
    expect(existsSync(join(dir, "mezcla-final.wav"))).toBe(true);
    expect(m.pcm.mezclaWav).toBe(join(dir, "mezcla-final.wav"));
    expect(m.cumple).toBe(true);
    expect(m.final).toEqual({ i: -13.8, tp: -3.9, lra: 1.7 });
    expect(m.musica.fuente).toBe("sintetizada");
  });

  it("con música propia: la decodifica en la segunda llamada y avisa de los derechos", async () => {
    const { f, p } = await render({ musica: { tipo: "propia", archivo: "/x/mi tema.mp3" } });
    const m = await p;
    expect(f.calls).toHaveLength(6);
    expect(isDecode(f.calls[0]!)).toBe(true);
    expect(f.calls[0]!.args).toContain("/x/mi tema.mp3");
    expect(m.musica).toMatchObject({ fuente: "propia", archivo: "/x/mi tema.mp3" });
    expect(m.avisos.join(" ")).toContain("derechos");
  });

  it("sin música: no hay musica.wav y el grafo tiene dos entradas", async () => {
    const { f, p, dir } = await render({ musica: { tipo: "ninguna" } });
    const m = await p;
    expect(f.calls).toHaveLength(5);
    expect(existsSync(join(dir, "musica.wav"))).toBe(false);
    expect(graphOf(f.calls[1]!)).toContain("inputs=2");
    expect(graphOf(f.calls[2]!)).not.toContain("[mu]");
    expectVozUnaVez(graphOf(f.calls[1]!), { voz: 1, otros: [2] });
    expect(m.musica).toEqual({ fuente: "ninguna", archivo: null, nivelLufs: null, duckDb: null });
  });
});

describe("renderSound: niveles en las unidades de la mezcla final", () => {
  it("cada efecto queda 22 dB bajo la voz (máximo momentáneo)", async () => {
    const voz = voice(6);
    const q0 = floatOf(encodeWav16(toPcm16(voz), SR));
    const vozLufs = integratedLufs([q0, q0]);
    for (const sonido of ["whoosh", "golpe"] as const) {
      const { p, dir } = await render({ voz, duracionS: 6, eventos: [ev(3, sonido)], musica: { tipo: "ninguna" } });
      const m = await p;
      expect(m.vozLufs).toBeCloseTo(vozLufs, 2);
      const ef = floatOf(readFileSync(join(dir, "efectos.wav")));
      expect(ef.length).toBe(6 * SR);
      expect(Math.abs(momentaryMaxLufs(ef) - (vozLufs - 22))).toBeLessThan(0.5);
    }
  });

  it("la voz es mono centrada: se mide con los dos canales iguales (+3 dB sobre el mono) y los efectos siguen a esa medida", async () => {
    const voz = voice(6);
    const q = floatOf(encodeWav16(toPcm16(voz), SR));
    const medidor = integratedLufs([q, q]);
    const { p, dir } = await render({ voz, duracionS: 6, eventos: [ev(3, "golpe")], musica: { tipo: "ninguna" } });
    const m = await p;
    expect(m.vozLufs).toBeCloseTo(medidor, 2);
    expect(m.vozLufs - integratedLufs(q)).toBeCloseTo(3.01, 1);
    const ef = floatOf(readFileSync(join(dir, "efectos.wav")));
    expect(Math.abs(momentaryMaxLufs(ef) - (medidor - 22))).toBeLessThan(0.5);
  });

  it("la música queda 12 dB bajo la voz y además atenuada duckDb mientras habla", async () => {
    const voz = voice(10, [
      [2, 2.1],
      [5, 5.1],
    ]);
    const q0 = floatOf(encodeWav16(toPcm16(voz), SR));
    const vozLufs = integratedLufs([q0, q0]);
    const niveles: number[] = [];
    for (const duck of [5, 7, 9]) {
      const { p, dir } = await render({ voz, duracionS: 10, estilo: estiloCon((e) => (e.sonido.musica.duckDb = duck)) });
      await p;
      const mu = floatOf(readFileSync(join(dir, "musica.wav")));
      niveles.push(integratedLufs(mu));
    }
    expect(Math.abs(niveles[1]! - (vozLufs - 12 - 7))).toBeLessThan(0.7);
    expect(Math.abs(niveles[0]! - niveles[2]! - 4)).toBeLessThan(0.5);
  });

  it("en un silencio de la voz la música sube duckDb", async () => {
    const musicaCon = async (voz: Float32Array) => {
      const { p, dir } = await render({ voz, duracionS: 8 });
      await p;
      return blockLoudness(floatOf(readFileSync(join(dir, "musica.wav"))));
    };
    const conHueco = await musicaCon(voice(8, [[3, 5]]));
    const sinHueco = await musicaCon(voice(8));
    const at = (bl: number[], t: number) => bl[Math.round((t - 0.2) * 10)]!;
    // Same bed in both: the difference in the middle of the gap is the ducking released; while speaking, none.
    expect(Math.abs(at(conHueco, 4) - at(sinHueco, 4) - 7)).toBeLessThan(1);
    expect(Math.abs(at(conHueco, 1.5) - at(sinHueco, 1.5))).toBeLessThan(0.3);
  });
});

describe("renderSound: colocación", () => {
  it("el inicio audible de cada efecto cae adelantoMs antes del evento", async () => {
    for (const sonido of ["whoosh", "golpe"] as const) {
      const { p, dir } = await render({ eventos: [ev(2, sonido)], musica: { tipo: "ninguna" } });
      await p;
      const ef = floatOf(readFileSync(join(dir, "efectos.wav")));
      const ventana = ef.subarray(SR * 1, SR * 3);
      const onset = 1 + onsetS(ventana);
      expect(Math.abs(2 - onset - 0.03)).toBeLessThanOrEqual(0.01);
    }
  });

  it("un whoosh que empezaría antes de 0 s se recorta, sin error", async () => {
    const { p, dir } = await render({ eventos: [ev(0.1, "whoosh")], musica: { tipo: "ninguna" } });
    await p;
    const ef = floatOf(readFileSync(join(dir, "efectos.wav")));
    expect(ef.some((v) => v !== 0)).toBe(true);
    // No click: the first samples ramp up from silence.
    let pico = 0;
    for (let i = 0; i < 2000; i++) pico = Math.max(pico, Math.abs(ef[i]!));
    expect(Math.abs(ef[0]!)).toBeLessThan(pico * 0.01);
    expect(Math.abs(ef[1]!)).toBeLessThan(pico * 0.01);
  });
});

describe("renderSound: reproducible", () => {
  it("dos renders dan efectos.wav y musica.wav idénticos", async () => {
    const sha = (f: string) => createHash("sha256").update(readFileSync(f)).digest("hex");
    const a = await render({ eventos: [ev(1, "whoosh"), ev(2.5, "golpe")] });
    const b = await render({ eventos: [ev(1, "whoosh"), ev(2.5, "golpe")] });
    await a.p;
    await b.p;
    for (const f of ["efectos.wav", "musica.wav"]) expect(sha(join(a.dir, f))).toBe(sha(join(b.dir, f)));
  });
});

describe("renderSound: voz bajita (Review Focus 4)", () => {
  it("a −36 LUFS se niega antes de la pasada 2", async () => {
    const { p, f } = await render({ inputI: -36, inputTp: -20 });
    const err = await p.catch((e: unknown) => e);
    expect(err).toBeInstanceOf(VoiceTooQuietError);
    expect((err as VoiceTooQuietError).vozLufs).toBe(-36);
    expect((err as VoiceTooQuietError).gananciaDb).toBeCloseTo(22, 5);
    expect((err as VoiceTooQuietError).objetivoLufs).toBe(-14);
    expect(f.calls).toHaveLength(2);
  });

  it("a −30 LUFS (16 dB, no lineal) renderiza con aviso", async () => {
    const m = await (await render({ inputI: -30, inputTp: -4 })).p;
    expect(m.ganancia).toMatchObject({ gananciaDb: 16, lineal: false });
    expect(m.avisos.length).toBeGreaterThan(0);
  });

  it("a −26 LUFS (12 dB justos, lineal) no avisa", async () => {
    const m = await (await render({ inputI: -26, inputTp: -16 })).p;
    expect(m.avisos).toEqual([]);
  });
});

describe("renderSound: pico (Review Focus 5)", () => {
  it("un pico justo en el techo reintenta una vez con TP más bajo", async () => {
    const { p, f } = await render({ verify: [{ i: -14, tp: -1.5 }, { i: -14, tp: -2.1 }] });
    const m = await p;
    expect(m.intentos).toHaveLength(2);
    expect(m.intentos.map((x) => x.tpObjetivo)).toEqual([-2, -2.5]);
    const p1s = f.calls.filter((c) => isPass1(c) && !isPass2(c));
    expect(p1s).toHaveLength(2);
    expect(graphOf(p1s[1]!)).toContain("TP=-2.5:");
    expect(graphOf(f.calls.filter(isPass2)[1]!)).toContain("TP=-2.5:");
    expect(f.calls.filter(isProbe)).toHaveLength(1);
    expect(m.cumple).toBe(true);
    expect(m.final.tp).toBe(-2.1);
  });

  it("si solo falla el volumen, el reintento corrige el volumen y no toca el pico", async () => {
    const { p, f } = await render({ verify: [{ i: -14.8, tp: -4 }, { i: -14.1, tp: -3.3 }] });
    const m = await p;
    expect(m.intentos).toHaveLength(2);
    expect(m.intentos.map((x) => x.tpObjetivo)).toEqual([-2, -2]);
    const p2s = f.calls.filter(isPass2);
    expect(graphOf(p2s[1]!)).toContain("loudnorm=I=-13.2:TP=-2:");
    expect(m.cumple).toBe(true);
  });

  it("si el reintento sale peor, se queda el primer intento (archivo y medición)", async () => {
    const { p, f, output, dir } = await render({ verify: [{ i: -14.6, tp: -3 }, { i: -15.5, tp: -3 }] });
    const m = await p;
    expect(m.intentos).toHaveLength(2);
    expect(m.final).toMatchObject({ i: -14.6, tp: -3 });
    expect(m.cumple).toBe(false);
    expect(m.motivos.join(" ")).toContain("-14.6");
    expect(readFileSync(output, "utf8")).toBe("fake-mp4-1");
    // Each attempt was verified on its own file; the second one is gone.
    expect(readFileSync(join(dir, "mezcla-final.wav"), "utf8")).toBe("fake-wav");
    expect(existsSync(join(dir, "mezcla-final.intento2.wav"))).toBe(false);
    const verificados = f.calls.filter(isVerify).map((c) => c.args[c.args.indexOf("-i") + 1]);
    expect(verificados[0]).toBe(output);
    expect(verificados[1]).not.toBe(output);
    expect(existsSync(verificados[1]!)).toBe(false);
    expect(existsSync(join(dir, "sonorizado.tmp.mp4"))).toBe(true);
  });

  it("si el reintento sale mejor, queda el reintento", async () => {
    const { p, output } = await render({ verify: [{ i: -14.6, tp: -3 }, { i: -14.1, tp: -2.5 }] });
    const m = await p;
    expect(m.final).toMatchObject({ i: -14.1 });
    expect(m.cumple).toBe(true);
    expect(readFileSync(output, "utf8")).toBe("fake-mp4-2");
  });

  it("dos fallos: cumple false con motivos", async () => {
    const m = await (await render({ verify: [{ i: -14, tp: -1.2 }, { i: -14, tp: -1.4 }] })).p;
    expect(m.intentos).toHaveLength(2);
    expect(m.cumple).toBe(false);
    expect(m.motivos.length).toBeGreaterThan(0);
  });

  it("si falla la pasada 2 lanza y no deja el archivo a medias", async () => {
    const { p, output } = await render({ pass2Fails: "boom" });
    await expect(p).rejects.toThrow();
    expect(existsSync(output)).toBe(false);
  });

  it("un ffmpeg viejo sin normalize da el mensaje claro", async () => {
    const { p } = await render({ pass2Fails: "Option 'normalize' not found" });
    await expect(p).rejects.toThrow("Tu ffmpeg es muy viejo para mezclar el sonido: instala una versión 4.4 o más nueva.");
  });
});

describe("renderSound: entradas que fallan (Review Focus 3)", () => {
  it("una música propia que ffmpeg no puede leer → MusicReadError con el nombre", async () => {
    const { p } = await render({ musica: { tipo: "propia", archivo: "/x/rota.mp3" }, musicFails: true });
    const err = await p.catch((e: unknown) => e);
    expect(err).toBeInstanceOf(MusicReadError);
    expect((err as MusicReadError).archivo).toBe("/x/rota.mp3");
    expect((err as Error).message).toContain("rota.mp3");
  });

  it("una música propia vacía → MusicReadError", async () => {
    const { p } = await render({ musica: { tipo: "propia", archivo: "/x/vacia.wav" }, musicEmpty: true });
    await expect(p).rejects.toBeInstanceOf(MusicReadError);
  });

  it("una voz en silencio → NoVoiceError", async () => {
    const { p } = await render({ voz: new Float32Array(4 * SR) });
    const err = await p.catch((e: unknown) => e);
    expect(err).toBeInstanceOf(NoVoiceError);
    expect((err as Error).message).toBe("No encuentro voz en este video, así que no hay a qué ponerle sonido.");
  });
});

describe("renderSound: una sola codificación", () => {
  it("con aac_at en la lista de ffmpeg codifica con aac_at a 256k, copiando el video", async () => {
    const { p, f } = await render({ aacAt: true });
    await p;
    const enc = f.calls.find(isEncode)!;
    expect(enc.args).toEqual(expect.arrayContaining(["-c:v", "copy", "-c:a", "aac_at", "-b:a", "256k"]));
    expect(enc.args.filter((a) => a === "-i")).toHaveLength(2);
    expect(f.calls.filter(isEncode)).toHaveLength(1);
  });

  it("sin aac_at usa aac a 256k", async () => {
    const { p, f } = await render({ aacAt: false });
    await p;
    expect(f.calls.find(isEncode)!.args).toEqual(expect.arrayContaining(["-c:a", "aac", "-b:a", "256k"]));
  });

  it("el sondeo de códecs se hace una sola vez por render aunque haya reintento", async () => {
    const { p, f } = await render({ aacAt: true, verify: [{ i: -14.8, tp: -4 }, { i: -14.1, tp: -3.3 }] });
    await p;
    expect(f.calls.filter(isProbe)).toHaveLength(1);
    expect(f.calls.filter(isEncode)).toHaveLength(2);
    for (const c of f.calls.filter(isEncode)) expect(c.args).toContain("aac_at");
  });

  it("la voz se lee solo de voz-cortada.wav: ninguna llamada la saca de un MP4", async () => {
    const { p, f, dir } = await render();
    await p;
    expect(f.calls.some((c) => c.args.some((a) => a.endsWith("voz.wav")))).toBe(false);
    const medida = f.calls.find(isPass1)!;
    const ins = medida.args.flatMap((a, i) => (medida.args[i - 1] === "-i" ? [a] : []));
    expect(ins[1]).toBe(join(dir, "voz-cortada.wav"));
  });

  it("si falta voz-cortada.wav, error claro que manda a rehacer la pasada 1 y no llama a ffmpeg", async () => {
    const { p, f } = await render({ sinVoz: true });
    const err = await p.catch((e: unknown) => e);
    expect(err).toBeInstanceOf(VozCortadaFaltaError);
    expect((err as Error).message).toContain("pasada 1");
    expect(f.calls).toHaveLength(0);
  });
});

describe("renderSound: master con espacio y duración (hallazgos 3, 4 y 5)", () => {
  it("−17,5 LUFS con pico −3 dB: elige la ruta lineal, la ganancia va plana y el grafo termina en el limitador", async () => {
    const { p, f } = await render({ inputI: -17.5, inputTp: -3, verify: [{ i: -14, tp: -2.2 }] });
    const m = await p;
    expect(m.ganancia).toMatchObject({ lineal: true });
    expect(m.avisos.join(" ")).not.toMatch(/comprimirla/);
    const g = graphOf(f.calls.find(isPass2)!);
    expect(g).toContain("volume=3.5dB");
    expect(g.endsWith("alimiter=limit=0.794328:attack=1:release=20:level=0,aresample=48000[o]")).toBe(true);
  });
  it("la mezcla se corta a lo que dura el video con -t", async () => {
    const { p, f } = await render({ duracionS: 4 });
    await p;
    for (const c of [f.calls.find(isPass2)!, f.calls.find(isPass1)!]) expect(c.args[c.args.indexOf("-t") + 1]).toBe("4");
  });
  it("si el sondeo de códecs falla no se guarda el aac de respaldo: la próxima vez se vuelve a probar", async () => {
    let n = 0;
    const f = createFakeRunProcess(() => {
      n++;
      if (n === 1) throw new ProcessError("ffmpeg falló (código 1)", { code: 1, stderr: "boom" });
      return { stdout: " A....D aac_at               aac (AudioToolbox)\n", stderr: "" };
    });
    expect(await elegirCodecAac(f.run, "ffmpeg")).toBe("aac");
    expect(await elegirCodecAac(f.run, "ffmpeg")).toBe("aac_at");
    expect(await elegirCodecAac(f.run, "ffmpeg")).toBe("aac_at");
    expect(n).toBe(2);
  });
});
