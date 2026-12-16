import { describe, expect, it } from "vitest";
import { fineEnvelope, refineRunEdges, voicedRuns } from "../../src/edit/voice-runs.ts";
import type { Interval } from "../../src/edit/interval.ts";
import { energyFrom } from "./helpers.ts";

const iv = (inicio: number, fin: number) => ({ inicio, fin });

function samplesOf(durationS: number, loud: Interval[], rate = 16000): Int16Array {
  const out = new Int16Array(Math.round(durationS * rate));
  for (let i = 0; i < out.length; i++) {
    const t = i / rate;
    if (loud.some((l) => t >= l.inicio && t < l.fin)) out[i] = 8000;
  }
  return out;
}

describe("voicedRuns", () => {
  it("une los huecos de hasta 0,4 s y separa los más largos", () => {
    const e = energyFrom(10, [iv(1, 3), iv(3.3, 4), iv(5, 6)]);
    expect(voicedRuns(e)).toEqual([iv(1, 4), iv(5, 6)]);
  });
  it("un hueco de 0,45 s es una pausa: dos zonas", () => {
    expect(voicedRuns(energyFrom(10, [iv(1, 3), iv(3.45, 4)]))).toEqual([iv(1, 3), iv(3.45, 4)]);
  });
  it("ignora un chasquido de una sola ventana (menos de 0,1 s de voz)", () => {
    expect(voicedRuns(energyFrom(10, [iv(2, 2.05)]))).toEqual([]);
  });
  it("una palabra corta y aislada («sí», 0,15 s) con silencio a los lados sí es una zona", () => {
    expect(voicedRuns(energyFrom(10, [iv(2, 2.15)]))).toEqual([iv(2, 2.15)]);
  });
  it("una toma sin pausas es una sola zona", () => {
    expect(voicedRuns(energyFrom(4, [iv(0, 4)]))).toEqual([iv(0, 4)]);
  });
  it("sin ventanas no hay zonas", () => {
    expect(voicedRuns({ windowMs: 50, db: [] })).toEqual([]);
  });
});

describe("fineEnvelope", () => {
  const env = fineEnvelope(samplesOf(2, [iv(0.5, 1.5)]), 16000);
  it("mide cada 10 ms y suaviza con las vecinas", () => {
    expect(env.windowS).toBe(0.01);
    expect(env.db).toHaveLength(200);
    expect(env.smooth).toHaveLength(200);
    expect(env.db[100]).toBeGreaterThan(-20);
    expect(env.smooth[0]).toBeCloseTo(((env.db[0] as number) + (env.db[1] as number)) / 2, 6);
    expect(env.smooth[100]).toBeCloseTo(((env.db[99] as number) + (env.db[100] as number) + (env.db[101] as number)) / 3, 6);
  });
  it("el piso es el percentil 10", () => {
    expect(env.floorDb).toBeLessThan(-60);
  });
});

describe("refineRunEdges", () => {
  const env = fineEnvelope(samplesOf(2, [iv(0.5, 1.5)]), 16000);
  it("lleva los bordes gruesos a los bordes reales de la voz", () => {
    const r = refineRunEdges(iv(0.45, 1.6), env);
    expect(Math.abs(r.inicio - 0.5)).toBeLessThan(0.011);
    expect(Math.abs(r.fin - 1.5)).toBeLessThan(0.011);
  });
  it("si no encuentra voz deja la zona igual", () => {
    const silent = fineEnvelope(new Int16Array(32000), 16000);
    expect(refineRunEdges(iv(0.2, 0.4), silent)).toEqual(iv(0.2, 0.4));
  });
});
