import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { SAMPLE_RATE, peakDb } from "../../src/edit/sound-dsp.ts";
import { SONIDOS, mulberry32, onsetS, synthBed, synthGolpe, synthWhoosh } from "../../src/edit/sound-synth.ts";
import { SONIDO_DEFECTO } from "../../src/edit/style.ts";

const SR = SAMPLE_RATE;
const WHOOSH = { duracionS: 0.55, graveHz: 250, agudoHz: 5000, semilla: 11 };
const GOLPE = { duracionS: 0.4, semilla: 12 };
const same = (a: Float32Array, b: Float32Array) => Buffer.from(a.buffer, a.byteOffset, a.byteLength).equals(Buffer.from(b.buffer, b.byteOffset, b.byteLength));
const allFinite = (x: Float32Array) => x.every((v) => Number.isFinite(v));
const rms = (x: Float32Array, from: number, n: number) => {
  let s = 0;
  for (let i = from; i < from + n; i++) s += x[i]! * x[i]!;
  return Math.sqrt(s / n);
};

describe("mulberry32", () => {
  it("da lo mismo con la misma semilla, en [0, 1)", () => {
    const a = mulberry32(7);
    const b = mulberry32(7);
    const xs = Array.from({ length: 1000 }, () => a());
    expect(xs).toEqual(Array.from({ length: 1000 }, () => b()));
    expect(xs.every((v) => v >= 0 && v < 1)).toBe(true);
    expect(mulberry32(8)()).not.toBe(mulberry32(7)());
  });
});

describe("onsetS", () => {
  it("encuentra dónde la envolvente llega a la mitad de su máximo", () => {
    const x = new Float32Array(SR / 2);
    for (let i = SR / 10; i < x.length; i++) x[i] = Math.sin(i / 3);
    expect(onsetS(x)).toBeGreaterThan(0.09);
    expect(onsetS(x)).toBeLessThan(0.1);
  });
});

describe("sonidos propios", () => {
  it("son deterministas, finitos, del largo justo y con pico a −3 dBFS", () => {
    const cases: [() => Float32Array, () => Float32Array, number][] = [
      [() => synthWhoosh(WHOOSH).muestras, () => synthWhoosh({ ...WHOOSH, semilla: 99 }).muestras, 0.55],
      [() => synthGolpe(GOLPE).muestras, () => synthGolpe({ ...GOLPE, semilla: 99 }).muestras, 0.4],
      [() => synthBed({ bpm: 122, duracionS: 8, semilla: 21 }), () => synthBed({ bpm: 122, duracionS: 8, semilla: 22 }), 8],
    ];
    for (const [make, other, dur] of cases) {
      const a = make();
      expect(same(a, make())).toBe(true);
      expect(same(a, other())).toBe(false);
      expect(allFinite(a)).toBe(true);
      expect(a.length).toBe(Math.round(dur * SR));
      expect(Math.abs(peakDb(a) + 3)).toBeLessThan(0.02);
    }
  });
  it("el whoosh sube de brillo, empieza y termina en silencio", () => {
    const w = synthWhoosh(WHOOSH);
    expect(w.ataqueS).toBeGreaterThanOrEqual(0.15);
    expect(w.ataqueS).toBeLessThanOrEqual(0.3);
    expect(w.ataqueS).toBe(onsetS(w.muestras));
    const x = w.muestras;
    const third = Math.floor(x.length / 3);
    const diffEnergy = (from: number, to: number) => {
      let s = 0;
      for (let i = from + 1; i < to; i++) s += (x[i]! - x[i - 1]!) ** 2;
      return s;
    };
    expect(diffEnergy(x.length - third, x.length)).toBeGreaterThan(4 * diffEnergy(0, third));
    expect(Math.abs(x[0]!)).toBeLessThan(0.01);
    expect(Math.abs(x[x.length - 1]!)).toBeLessThan(0.01);
  });
  it("el golpe es grave, inmediato y se apaga", () => {
    const g = synthGolpe(GOLPE);
    expect(g.ataqueS).toBeLessThanOrEqual(0.005);
    const x = g.muestras;
    let crossings = 0;
    for (let i = 1; i < SR / 10; i++) if (Math.sign(x[i]!) !== Math.sign(x[i - 1]!) && x[i] !== 0) crossings++;
    expect(crossings / 0.1).toBeLessThan(300);
    let tail = 0;
    for (let i = Math.round(0.3 * SR); i < x.length; i++) tail = Math.max(tail, Math.abs(x[i]!));
    expect(20 * Math.log10(tail) - peakDb(x)).toBeLessThan(-30);
  });
  it("la base marca el pulso a 122 BPM y nunca es lenta", () => {
    const x = synthBed({ bpm: 122, duracionS: 8, semilla: 21 });
    const beat = 60 / 122;
    const win = Math.round(0.03 * SR);
    let on = 0;
    let off = 0;
    for (let b = 1; b <= 13; b++) {
      on += rms(x, Math.round(b * beat * SR), win);
      off += rms(x, Math.round((b + 0.37) * beat * SR), win);
    }
    expect(on).toBeGreaterThan(3 * off);
    const w10 = SR / 100;
    const env: number[] = [];
    for (let i = 0; i + w10 <= x.length; i += w10) env.push(rms(x, i, w10));
    const ac = (lag: number) => {
      let s = 0;
      for (let k = 0; k + lag < env.length; k++) s += env[k]! * env[k + lag]!;
      return s / (env.length - lag);
    };
    expect(ac(Math.round(beat * 100)) - ac(Math.round(0.37 * beat * 100))).toBeGreaterThan(0.003);
    expect(() => synthBed({ bpm: 80, duracionS: 2, semilla: 1 })).toThrow(RangeError);
    expect(() => synthBed({ bpm: 80, duracionS: 2, semilla: 1 })).toThrow(/lenta/);
  });
  it("SONIDOS arma cada sonido con los números del estilo", () => {
    expect(same(SONIDOS.whoosh(SONIDO_DEFECTO).muestras, synthWhoosh(SONIDO_DEFECTO.efectos.whoosh).muestras)).toBe(true);
    expect(same(SONIDOS.golpe(SONIDO_DEFECTO).muestras, synthGolpe(SONIDO_DEFECTO.efectos.golpe).muestras)).toBe(true);
  });
  it("no hay ningún archivo de audio en el repositorio (solo sonido propio)", () => {
    const tracked = execFileSync("git", ["ls-files"], { encoding: "utf8" }).split("\n");
    expect(tracked.filter((f) => /\.(wav|mp3|m4a|aac|flac|ogg)$/i.test(f))).toEqual([]);
  });
});
