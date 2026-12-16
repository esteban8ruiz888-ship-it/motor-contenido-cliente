import { createHash } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { planLamina, type LaminaPlan } from "../../../src/carousel/animado/plan.ts";
import { eventosDeLamina, limitarMezcla, MARGEN_LIMITADOR_DB, NIVEL_BASE_LUFS, sonorizarLamina } from "../../../src/carousel/animado/sonido.ts";
import { parseWav16 } from "../../../src/edit/audio.ts";
import { createFakeRunProcess, type FakeCall } from "../../../src/edit/fake-proc.ts";
import { integratedLufs, peakDb, SAMPLE_RATE } from "../../../src/edit/sound-dsp.ts";
import { DEFAULT_ESTILO, type EstiloVideo } from "../../../src/edit/style.ts";
import { slides, useTempDirs } from "../helpers.ts";

const tmp = useTempDirs();
const conSonido = (f: (e: EstiloVideo) => void = () => {}): EstiloVideo => {
  const e = structuredClone(DEFAULT_ESTILO);
  e.carrusel.sonido.modo = "completo";
  f(e);
  return e;
};
const estilo = conSonido();
const plan = (s = slides.cover(), i = 0, e = estilo): LaminaPlan => planLamina(s, i, { estilo: e, conSonido: true, handle: "@marca", tienePng: true });

const loud = (i: number, tp: number) =>
  `{\n\t"input_i" : "${i}",\n\t"input_tp" : "${tp}",\n\t"input_lra" : "1.50",\n\t"input_thresh" : "${i - 10}",\n\t"output_i" : "-14.00",\n\t"output_tp" : "-4.00",\n\t"output_lra" : "1.30",\n\t"output_thresh" : "-24.00",\n\t"normalization_type" : "linear",\n\t"target_offset" : "0.00"\n}\n`;
const ebur = (i: number, tp: number) => `Summary:\n\n  Integrated loudness:\n    I:         ${i} LUFS\n    Threshold: ${i - 10} LUFS\n\n  Loudness range:\n    LRA:         1.7 LU\n\n  True peak:\n    Peak:       ${tp} dBFS\n`;

function fake(verify: { i: number; tp: number }[] = [{ i: -14.1, tp: -2.4 }]) {
  let v = 0;
  return createFakeRunProcess((c: FakeCall) => {
    if (c.args.some((a) => a.startsWith("ebur128"))) {
      const r = verify[Math.min(v++, verify.length - 1)]!;
      return { stdout: "", stderr: ebur(r.i, r.tp) };
    }
    if (c.args.includes("aac")) {
      writeFileSync(c.args.at(-1)!, "mp4-con-sonido");
      return { stdout: "", stderr: loud(-17, -6) };
    }
    if (c.args.some((a) => a.includes("loudnorm"))) return { stdout: "", stderr: loud(-17, -6) };
    throw new Error(`llamada inesperada ${c.args.join(" ")}`);
  });
}

async function sonorizar(p: LaminaPlan, e = estilo, verify?: { i: number; tp: number }[]) {
  const dir = await tmp();
  const video = join(dir, "slide-01.mp4");
  writeFileSync(video, "mp4-mudo");
  const f = fake(verify);
  const r = await sonorizarLamina({ run: f.run, ffmpegBin: "ffmpeg", video, workDir: dir, output: video, plan: p, estilo: e });
  return { dir, f, r, video };
}

describe("eventosDeLamina", () => {
  it("un whoosh cuando entra el título", () => {
    const p = plan();
    const t = p.bloques.find((b) => b.tipo === "titulo")!.entradaS;
    expect(eventosDeLamina(p, estilo).eventos).toEqual([{ t, sonido: "whoosh" }]);
  });
  it("un título que entra a los 0,02 s pierde el whoosh, con aviso (foco 5)", () => {
    const p = plan();
    const pronto = { ...p, bloques: p.bloques.map((b) => (b.tipo === "chip" ? { ...b, entradaS: 0.5 } : b.tipo === "titulo" ? { ...b, entradaS: 0.02 } : b)) };
    const r = eventosDeLamina(pronto, estilo);
    expect(r.eventos.filter((e) => e.sonido === "whoosh")).toEqual([]);
    expect(r.avisos.join(" ")).toMatch(/whoosh/);
  });
  it("una cifra: whoosh y golpe separados, o solo el golpe", () => {
    const r = eventosDeLamina(plan(slides.proof(), 4), estilo).eventos;
    expect(r.some((e) => e.sonido === "golpe")).toBe(true);
    if (r.length === 2) expect(Math.abs(r[1]!.t - r[0]!.t)).toBeGreaterThanOrEqual(estilo.sonido.efectos.separacionMinS);
    else expect(r).toHaveLength(1);
  });
  it("una lámina fija: un whoosh; nunca un evento después del último cuadro", () => {
    const p = plan(slides.step(), 2);
    const r = eventosDeLamina(p, estilo).eventos;
    expect(r.map((e) => e.sonido)).toEqual(["whoosh"]);
    for (const s of Object.values(slides)) for (const e of eventosDeLamina(plan(s(), 1), estilo).eventos) expect(e.t).toBeLessThan(p.finS);
  });
});

describe("sonorizarLamina", () => {
  const muestras = (dir: string, f: string) => parseWav16(readFileSync(join(dir, f))).samples;
  it("las dos pistas miden exactamente la lámina, con 120 y con 118 cuadros (foco 5)", async () => {
    for (const frames of [118, 120]) {
      const p = { ...plan(), frames, duracionS: frames / 30, finS: (frames - 1) / 30 };
      const { dir } = await sonorizar(p);
      const n = Math.round((frames / 30) * SAMPLE_RATE);
      expect(muestras(dir, "efectos.wav").length).toBe(n);
      expect(muestras(dir, "musica.wav").length).toBe(n);
    }
  });
  it("dos corridas dan pistas idénticas", async () => {
    const h = (b: Buffer) => createHash("sha256").update(b).digest("hex");
    const a = await sonorizar(plan());
    const b = await sonorizar(plan());
    for (const f of ["efectos.wav", "musica.wav"]) expect(h(readFileSync(join(a.dir, f)))).toBe(h(readFileSync(join(b.dir, f))));
  });
  it("la música da la vuelta sin salto en la unión", async () => {
    const { dir } = await sonorizar(plan());
    const m = muestras(dir, "musica.wav");
    let maxSalto = 0;
    for (let i = 1; i < m.length; i++) maxSalto = Math.max(maxSalto, Math.abs(m[i]! - m[i - 1]!));
    const union = Math.abs(m[0]! - m[m.length - 1]!);
    expect(union).toBeLessThanOrEqual(maxSalto);
  });
  it("los efectos callan después del último cuadro", async () => {
    const p = plan(slides.proof(), 4);
    const { dir } = await sonorizar(p);
    const e = muestras(dir, "efectos.wav");
    const desde = Math.ceil(p.finS * SAMPLE_RATE);
    expect(e.slice(desde).every((v) => v === 0)).toBe(true);
  });
  it("la mezcla copia el video y usa el grafo sin voz", async () => {
    const { f, r, video } = await sonorizar(plan());
    const mezcla = f.calls.find((c) => c.args.includes("aac"))!;
    expect(mezcla.args.join(" ")).toContain("-c:v copy");
    expect(mezcla.args[mezcla.args.indexOf("-filter_complex") + 1]).toContain("[sf][mu]amix=inputs=2");
    expect(readFileSync(video, "utf8")).toBe("mp4-con-sonido");
    expect(r.medicion.cumple).toBe(true);
    expect(r.medicion.nivelEfectosDb.whoosh).toBeTypeOf("number");
  });
  it("el pico en −1,5 o más no cumple", async () => {
    const { r } = await sonorizar(plan(), estilo, [{ i: -14, tp: -1.5 }]);
    expect(r.medicion.cumple).toBe(false);
    expect(r.medicion.motivos.join(" ")).toMatch(/techo/);
  });
  it("la tolerancia es la del carrusel", async () => {
    const ancho = conSonido((e) => (e.carrusel.sonido.toleranciaLu = 1));
    expect((await sonorizar(plan(slides.cover(), 0, ancho), ancho, [{ i: -14.8, tp: -3 }])).r.medicion.cumple).toBe(true);
    const estrecho = conSonido((e) => (e.carrusel.sonido.toleranciaLu = 0.5));
    expect((await sonorizar(plan(slides.cover(), 0, estrecho), estrecho, [{ i: -14.8, tp: -3 }])).r.medicion.cumple).toBe(false);
  });
  it("−15 LUFS no pasa: se corrige con lo que midió ebur128 y llega a −14 (hallazgo 3)", async () => {
    expect(estilo.carrusel.sonido.toleranciaLu).toBe(0.5);
    const { f, r, video } = await sonorizar(plan(), estilo, [{ i: -15, tp: -2.6 }, { i: -14.05, tp: -1.8 }]);
    expect(r.medicion.cumple).toBe(true);
    expect(r.medicion.final.i).toBe(-14.05);
    const mezclas = f.calls.filter((c) => c.args.includes("aac")).map((c) => c.args[c.args.indexOf("-filter_complex") + 1]!);
    expect(mezclas).toHaveLength(2);
    expect(mezclas[0]).toContain("loudnorm=I=-14:");
    expect(mezclas[1]).toContain("loudnorm=I=-13:");
    expect(readFileSync(video, "utf8")).toBe("mp4-con-sonido");
  });
  it("si el pico no baja del techo, no se entrega la versión con sonido: queda la muda (hallazgo 3)", async () => {
    const { f, r, video, dir } = await sonorizar(plan(), estilo, [{ i: -14, tp: -1.2 }]);
    expect(r.medicion.cumple).toBe(false);
    expect(r.medicion.motivos.join(" ")).toMatch(/techo/);
    expect(f.calls.filter((c) => c.args.includes("aac")).length).toBeGreaterThan(2);
    expect(readFileSync(video, "utf8")).toBe("mp4-mudo");
    expect(readdirSync(dir).filter((x) => /tmp|intento/.test(x))).toEqual([]);
  });
  it("la base de trabajo es −18 LUFS", () => {
    expect(NIVEL_BASE_LUFS).toBe(-18);
  });
});

describe("limitarMezcla (hallazgo 3)", () => {
  const cama = Float32Array.from({ length: SAMPLE_RATE }, (_, i) => 0.05 * Math.sin((2 * Math.PI * 110 * i) / SAMPLE_RATE));
  const golpe = () => {
    const e = new Float32Array(SAMPLE_RATE);
    for (let i = 0; i < 2400; i++) e[24_000 + i] = 0.9 * Math.exp(-i / 600) * Math.sin((2 * Math.PI * 60 * i) / SAMPLE_RATE);
    return e;
  };
  it("baja solo alrededor del pico, las dos pistas igual: la suma queda bajo el techo y lo lejano no se toca", () => {
    const techo = 0.3;
    const r = limitarMezcla(golpe(), cama, techo);
    let max = 0;
    for (let i = 0; i < cama.length; i++) max = Math.max(max, Math.abs(r.cama[i]! + r.efectos[i]!));
    expect(max).toBeLessThanOrEqual(techo + 1e-6);
    expect(r.reduccionDb).toBeGreaterThan(0);
    expect(r.cama.slice(0, 23_000)).toEqual(cama.slice(0, 23_000));
    expect(r.cama.slice(40_000)).toEqual(cama.slice(40_000));
    const original = golpe();
    for (const i of [24_100, 24_400]) expect(r.efectos[i]! / original[i]!).toBeCloseTo(r.cama[i]! / cama[i]!, 5);
  });
  it("un pico al comienzo se prepara al final: la ganancia no salta en la vuelta", () => {
    const e = new Float32Array(SAMPLE_RATE);
    e[10] = 0.9;
    const r = limitarMezcla(e, cama, 0.3);
    expect(r.cama[SAMPLE_RATE - 1]! / cama[SAMPLE_RATE - 1]!).toBeLessThan(1);
  });
  it("sin picos sobre el techo no cambia nada; es determinista", () => {
    const r = limitarMezcla(golpe(), cama, 2);
    expect(r.reduccionDb).toBe(0);
    expect(r.efectos).toEqual(golpe());
    expect(r.cama).toEqual(cama);
    expect(limitarMezcla(golpe(), cama, 0.3).efectos).toEqual(limitarMezcla(golpe(), cama, 0.3).efectos);
  });
  it("sonorizarLamina deja margen para que el máster suba el volumen sin pasar el techo", async () => {
    const { dir } = await sonorizar(plan(slides.proof(), 4));
    const e = parseWav16(readFileSync(join(dir, "efectos.wav"))).samples;
    const m = parseWav16(readFileSync(join(dir, "musica.wav"))).samples;
    const mezcla = Float32Array.from(e, (v, i) => (v + m[i]!) / 32768);
    const estereo = integratedLufs([mezcla, mezcla]);
    const margen = estilo.sonido.master.picoMaxDb - estilo.sonido.master.margenPicoDb - estilo.sonido.master.lufs;
    expect(peakDb(mezcla)).toBeLessThanOrEqual(estereo + margen - MARGEN_LIMITADOR_DB + 0.2);
  });
});
