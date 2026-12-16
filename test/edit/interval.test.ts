import { describe, expect, it } from "vitest";
import { mergeIntervals, overlapS, subtractIntervals, totalS } from "../../src/edit/interval.ts";
import { CUT_DEFAULTS } from "../../src/edit/params.ts";

const iv = (inicio: number, fin: number) => ({ inicio, fin });

describe("intervalos", () => {
  it("mergeIntervals ordena y une los que se tocan o pisan", () => {
    expect(mergeIntervals([iv(3, 4), iv(1, 2), iv(1.5, 2.5), iv(2.5, 3)])).toEqual([iv(1, 4)]);
  });
  it("subtractIntervals", () => {
    expect(subtractIntervals([iv(0, 10)], [iv(2, 3), iv(5, 6)])).toEqual([iv(0, 2), iv(3, 5), iv(6, 10)]);
    expect(subtractIntervals([iv(0, 10)], [iv(-1, 11)])).toEqual([]);
    expect(subtractIntervals([iv(0, 10)], [])).toEqual([iv(0, 10)]);
  });
  it("overlapS y totalS", () => {
    expect(overlapS(iv(1, 3), iv(2, 5))).toBe(1);
    expect(overlapS(iv(1, 2), iv(2, 5))).toBe(0);
    expect(totalS([iv(0, 1.5), iv(4, 5)])).toBe(2.5);
  });
  it("CUT_DEFAULTS fija los números del diseño", () => {
    expect(CUT_DEFAULTS).toEqual({
      pauseMinS: 0.4, breathS: 0.1, fadeMs: 12, windowMs: 50, noiseDb: -35,
      overlapMinS: 0.15, overlapMinFraction: 0.5, minSegmentS: 0.05, snapRadiusS: 0.1,
      silenciarHuecoDesdeS: 0.15, silencioMargenS: 0.07,
      silencioRampaMs: 10, vacioMaxS: 0.45,
    });
  });
});
