import { describe, expect, it } from "vitest";
import {
  ENTRADA_RECORTE_MS,
  SAMPLE_RATE,
  addInto,
  applyGainDb,
  blockLoudness,
  dbToGain,
  duckGainDb,
  integratedLufs,
  kWeight,
  loopToLength,
  momentaryMaxLufs,
  peakDb,
  speechMask,
  toPcm16,
} from "../../src/edit/sound-dsp.ts";

const SR = SAMPLE_RATE;
const tone = (hz: number, amp: number, s: number) => {
  const x = new Float32Array(Math.round(s * SR));
  for (let i = 0; i < x.length; i++) x[i] = amp * Math.sin((2 * Math.PI * hz * i) / SR);
  return x;
};
const concat = (...parts: Float32Array[]) => {
  const out = new Float32Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
};
/** A tiny seeded generator so the test noise is the same every run. */
const lcg = (seed: number) => () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32) * 2 - 1;

describe("medidor BS.1770", () => {
  it("SAMPLE_RATE es 48 kHz y kWeight conserva el largo", () => {
    expect(SAMPLE_RATE).toBe(48000);
    expect(kWeight(tone(1000, 0.5, 0.1)).length).toBe(4800);
  });
  it("un tono de 1 kHz a escala completa mide −3.00 LUFS, a la mitad −9.02", () => {
    expect(integratedLufs(tone(1000, 1, 2))).toBeCloseTo(-3.0, 1);
    expect(Math.abs(integratedLufs(tone(1000, 1, 2)) + 3.0)).toBeLessThan(0.05);
    expect(Math.abs(integratedLufs(tone(1000, 0.5, 2)) + 9.02)).toBeLessThan(0.05);
  });
  it("100 Hz pesa menos (ponderación K): −10.86 LUFS a la mitad de escala", () => {
    expect(Math.abs(integratedLufs(tone(100, 0.5, 2)) + 10.86)).toBeLessThan(0.1);
  });
  it("el silencio es −Infinity", () => {
    expect(integratedLufs(new Float32Array(SR))).toBe(-Infinity);
  });
  it("bloques de 400 ms cada 100 ms; lo corto se rellena a un bloque", () => {
    expect(blockLoudness(tone(1000, 0.5, 1)).length).toBe(7);
    expect(blockLoudness(tone(1000, 0.5, 0.1)).length).toBe(1);
  });
  it("máximo momentáneo: 0.4 s de tono es −9.02; 0.2 s se diluye en la ventana a −12.03", () => {
    expect(Math.abs(momentaryMaxLufs(tone(1000, 0.5, 0.4)) + 9.02)).toBeLessThan(0.1);
    expect(Math.abs(momentaryMaxLufs(tone(1000, 0.5, 0.2)) + 12.03)).toBeLessThan(0.2);
  });
  it("peakDb lee el mayor valor absoluto", () => {
    const x = new Float32Array(10);
    x[3] = -0.5;
    expect(peakDb(x)).toBeCloseTo(-6.02, 2);
  });
  it("5 000 000 muestras no revientan la pila y terminan rápido", () => {
    const x = new Float32Array(5_000_000);
    for (let i = 0; i < x.length; i++) x[i] = 0.25 * Math.sin(i / 7);
    const t0 = performance.now();
    expect(Number.isFinite(peakDb(x))).toBe(true);
    expect(Number.isFinite(integratedLufs(x))).toBe(true);
    expect(performance.now() - t0).toBeLessThan(5000);
  });
});

describe("medición de varios canales, como ebur128", () => {
  const cos = (hz: number, amp: number, s: number) => {
    const x = new Float32Array(Math.round(s * SR));
    for (let i = 0; i < x.length; i++) x[i] = amp * Math.cos((2 * Math.PI * hz * i) / SR);
    return x;
  };
  it("integratedLufs suma la potencia de los canales", () => {
    const l = tone(1000, 0.5, 2);
    const uno = integratedLufs(l);
    // Uncorrelated (sine and cosine) and identical channels: both read +3.01 dB over one channel.
    expect(integratedLufs([l, cos(1000, 0.5, 2)]) - uno).toBeCloseTo(3.01, 1);
    expect(integratedLufs([l, l]) - uno).toBeCloseTo(3.01, 1);
    expect(integratedLufs([l])).toBeCloseTo(uno, 9);
    expect(momentaryMaxLufs([l, l]) - momentaryMaxLufs(l)).toBeCloseTo(3.01, 1);
  });
  it("speechMask con dos canales usa la potencia sumada", () => {
    const l = tone(200, 0.2, 1);
    const voiceLufs = integratedLufs([l, cos(200, 0.2, 1)]);
    const mask = speechMask([l, cos(200, 0.2, 1)], { voiceLufs, relDb: 2, windowMs: 20 });
    expect(Array.from(mask).every((v) => v === 1)).toBe(true);
  });
});

describe("speechMask", () => {
  it("marca el tono y no el silencio ni el ruido 40 dB más bajo", () => {
    const rnd = lcg(5);
    const noise = new Float32Array(SR / 2);
    for (let i = 0; i < noise.length; i++) noise[i] = 0.001 * rnd();
    const x = concat(tone(1000, 0.1, 1), new Float32Array(SR / 2), noise, tone(1000, 0.1, 1));
    const voiceLufs = integratedLufs(x);
    const m = speechMask(x, { voiceLufs, relDb: 15, windowMs: 20 });
    expect(m.length).toBe(150);
    const at = (s: number) => m[Math.floor(s / 0.02)];
    for (const s of [0.1, 0.5, 0.9, 2.1, 2.5, 2.9]) expect(at(s), `${s}`).toBe(1);
    for (const s of [1.1, 1.3, 1.6, 1.9]) expect(at(s), `${s}`).toBe(0);
  });
});

describe("duckGainDb", () => {
  // Speech 0–1 s with a 0.2 s gap at 0.4–0.6 s, silence 1–3 s, speech 3–4 s; windows of 20 ms.
  const mask = new Uint8Array(200);
  for (let w = 0; w < 200; w++) {
    const s = w * 0.02;
    mask[w] = (s < 1 && !(s >= 0.4 && s < 0.6)) || s >= 3 ? 1 : 0;
  }
  const nSamples = 4 * SR;
  const g = duckGainDb(mask, { windowMs: 20, nSamples, duckDb: 7, mantenerMs: 250, ataqueMs: 30, liberacionMs: 350 });
  const at = (s: number) => g[Math.round(s * SR)]!;

  it("respeta el largo y nunca sube de 0 ni baja de −duckDb", () => {
    expect(g.length).toBe(nSamples);
    let lo = 0;
    let hi = -Infinity;
    for (const v of g) {
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
    expect(hi).toBeLessThanOrEqual(0);
    expect(lo).toBeGreaterThanOrEqual(-7.01);
  });
  it("−7 dB mientras se habla, y se mantiene en el hueco corto", () => {
    expect(Math.abs(at(0.3) + 7)).toBeLessThan(0.05);
    expect(Math.abs(at(0.5) + 7)).toBeLessThan(0.05);
  });
  it("ataque de 30 ms: una constante de tiempo es el 63 % de 7 dB", () => {
    expect(Math.abs(at(0.03) + 4.42)).toBeLessThan(0.3);
  });
  it("después de hablar, la música vuelve a su nivel (liberación 350 ms)", () => {
    expect(at(2.5)).toBeGreaterThanOrEqual(-0.3);
    expect(at(2.5)).toBeLessThanOrEqual(0);
  });
});

describe("ayudantes de muestras", () => {
  it("dbToGain y applyGainDb", () => {
    expect(dbToGain(-6)).toBeCloseTo(0.501187, 5);
    const y = applyGainDb(Float32Array.from([1, -0.5]), Float32Array.from([-6, 6]));
    expect(y[0]!).toBeCloseTo(0.501187, 5);
    expect(y[1]!).toBeCloseTo(-0.997631, 5);
  });
  it("loopToLength repite con fundido y sin saltos", () => {
    const src = tone(220, 0.5, 1);
    const n = Math.round(3.5 * SR);
    const y = loopToLength(src, n, { crossfadeS: 0.1, fadeInS: 0.05, fadeOutS: 0.5 });
    expect(y.length).toBe(n);
    expect(Math.abs(y[0]!)).toBeLessThan(1e-3);
    expect(Math.abs(y[n - 1]!)).toBeLessThan(1e-3);
    let maxJump = 0;
    for (let i = 1; i < n; i++) maxJump = Math.max(maxJump, Math.abs(y[i]! - y[i - 1]!));
    expect(maxJump).toBeLessThan(0.25);
  });
  it("una fuente más larga se corta y una vacía da silencio", () => {
    const src = tone(220, 0.5, 5);
    const y = loopToLength(src, 2 * SR, { crossfadeS: 0.1, fadeInS: 0.05, fadeOutS: 0.5 });
    expect(y.length).toBe(2 * SR);
    for (const i of [SR / 10, SR / 2, SR]) expect(y[i]!).toBeCloseTo(src[i]!, 6);
    const z = loopToLength(new Float32Array(0), 1000, { crossfadeS: 0.1, fadeInS: 0.05, fadeOutS: 0.5 });
    expect(z.length).toBe(1000);
    expect(z.every((v) => v === 0)).toBe(true);
  });
  it("addInto recorta la cabeza, ignora lo que sale del final y nunca lanza", () => {
    const src = new Float32Array(900);
    for (let i = 0; i < src.length; i++) src[i] = i / 1000;
    const dst = new Float32Array(1000);
    addInto(dst, src, -100, 2);
    // Past the short fade-in the trimmed sound is untouched.
    expect(dst[600]!).toBeCloseTo(src[700]! * 2, 6);
    expect(dst[799]!).toBeCloseTo(src[899]! * 2, 6);
    expect(dst[800]).toBe(0);
    const before = Float32Array.from(dst);
    addInto(dst, src, 5000, 1);
    expect(dst).toEqual(before);
    const tail = new Float32Array(1000);
    addInto(tail, src, 900, 1);
    expect(tail[999]!).toBeCloseTo(src[99]!, 6);
    expect(() => addInto(new Float32Array(10), src, 0, 1)).not.toThrow();
    expect(() => addInto(new Float32Array(10), src, 9, 1)).not.toThrow();
    expect(() => addInto(new Float32Array(10), src, -1000, 1)).not.toThrow();
  });
  it("addInto: un sonido recortado al principio entra con un fundido corto, sin clic", () => {
    const src = new Float32Array(4000).fill(1);
    const dst = new Float32Array(4000);
    addInto(dst, src, -500, 1);
    const fade = Math.round((ENTRADA_RECORTE_MS * SAMPLE_RATE) / 1000);
    expect(ENTRADA_RECORTE_MS).toBeGreaterThanOrEqual(5);
    expect(ENTRADA_RECORTE_MS).toBeLessThanOrEqual(10);
    expect(Math.abs(dst[0]!)).toBeLessThan(0.01);
    expect(dst[1]!).toBeLessThan(0.01);
    for (let i = 1; i < fade; i++) expect(dst[i]!).toBeGreaterThan(dst[i - 1]!);
    expect(dst[Math.floor(fade / 2)]!).toBeGreaterThan(0.2);
    expect(dst[Math.floor(fade / 2)]!).toBeLessThan(0.8);
    expect(dst[fade]!).toBeCloseTo(1, 6);
    expect(dst[3000]!).toBeCloseTo(1, 6);
    // Not trimmed: the sound starts as it is (its own attack is already shaped).
    const entero = new Float32Array(4000);
    addInto(entero, src, 10, 1);
    expect(entero[10]!).toBeCloseTo(1, 6);
  });
  it("toPcm16 recorta y no deja NaN", () => {
    expect(Array.from(toPcm16(Float32Array.from([1.5, -1.5, 0.5, Number.NaN])))).toEqual([32767, -32768, 16384, 0]);
  });
});
