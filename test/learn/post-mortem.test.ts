import { describe, expect, it } from "vitest";
import { classifyForPostMortem } from "../../src/learn/post-mortem.ts";

describe("classifyForPostMortem", () => {
  it("new_best has priority over breakout", () => {
    expect(classifyForPostMortem(3, 2)).toBe("new_best");
  });

  it("breakout when x >= 2 but not above the previous best", () => {
    expect(classifyForPostMortem(2.5, 4)).toBe("breakout");
    expect(classifyForPostMortem(2, 4)).toBe("breakout");
    expect(classifyForPostMortem(1.99, 4)).toBeNull();
  });

  it("new_best needs x above the previous best (not equal) and at least 1", () => {
    expect(classifyForPostMortem(1.5, 1.5)).toBeNull();
    expect(classifyForPostMortem(1.6, 1.5)).toBe("new_best");
    expect(classifyForPostMortem(0.9, 0.5)).toBeNull();
    expect(classifyForPostMortem(1, 0.5)).toBe("new_best");
  });

  it("flop when x < 0.6, strictly", () => {
    expect(classifyForPostMortem(0.59, 3)).toBe("flop");
    expect(classifyForPostMortem(0.6, 3)).toBeNull();
    expect(classifyForPostMortem(0, 3)).toBe("flop");
  });

  it("with no previous best any x >= 1 is a new best", () => {
    expect(classifyForPostMortem(1.2, null)).toBe("new_best");
    expect(classifyForPostMortem(0.3, null)).toBe("flop");
    expect(classifyForPostMortem(0.8, null)).toBeNull();
  });

  it("accepts custom thresholds", () => {
    expect(classifyForPostMortem(1.5, 3, { breakoutX: 1.5 })).toBe("breakout");
    expect(classifyForPostMortem(0.8, 3, { flopX: 0.9 })).toBe("flop");
  });
});
