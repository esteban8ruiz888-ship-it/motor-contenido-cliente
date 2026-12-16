import { describe, expect, it } from "vitest";
import { TIMING_DEFAULTS } from "../../src/edit/params.ts";

describe("TIMING_DEFAULTS", () => {
  it("fija los números medidos en el spike", () => {
    expect(TIMING_DEFAULTS).toEqual({
      chunkPadS: 0.15,
      minVoicedS: 0.1,
      shortRunS: 0.2,
      shortRunLettersPerS: 20,
      kappa: 0.45,
      snapRadiusS: 0.08,
      snapPenalty: 40,
      minWordS: 0.06,
      lettersWeight: 0.15,
      edgeSearchS: 0.15,
      edgeAboveFloorDb: 12,
      edgeMinDb: -60,
      fineWindowMs: 10,
      riseHalfSpan: 3,
    });
  });
});
