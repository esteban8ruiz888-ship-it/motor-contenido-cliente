import { describe, expect, it } from "vitest";
import { estimateDurationS, jaccard, longestSharedRun, normalizeWords } from "../../src/scripting/text.ts";

describe("normalizeWords", () => {
  it("lowercases, strips accents and punctuation, drops stop words", () => {
    expect(normalizeWords("¡La Automatización, de los NEGOCIOS!")).toEqual(["automatizacion", "negocios"]);
  });
  it("drops English stop words and keeps numbers", () => {
    expect(normalizeWords("The 3 tools for you")).toEqual(["3", "tools", "you"]);
  });
  it("returns an empty list for empty text", () => {
    expect(normalizeWords("  ...  ")).toEqual([]);
  });
});

describe("jaccard", () => {
  it("is 1 for identical sets and 0 for disjoint sets", () => {
    expect(jaccard(["a", "b"], ["b", "a", "a"])).toBe(1);
    expect(jaccard(["a"], ["b"])).toBe(0);
  });
  it("is the intersection over the union", () => {
    expect(jaccard(["a", "b", "c"], ["b", "c", "d"])).toBeCloseTo(0.5);
  });
  it("is 0 when both are empty", () => {
    expect(jaccard([], [])).toBe(0);
  });
});

describe("longestSharedRun", () => {
  it("returns the longest consecutive identical run", () => {
    expect(longestSharedRun(["x", "a", "b", "c", "y"], ["q", "a", "b", "c", "z"])).toBe(3);
  });
  it("is 0 when nothing is shared or an input is empty", () => {
    expect(longestSharedRun(["a"], ["b"])).toBe(0);
    expect(longestSharedRun([], ["b"])).toBe(0);
  });
});

describe("estimateDurationS", () => {
  it("uses 170 words per minute by default", () => {
    expect(estimateDurationS(Array(85).fill("palabra").join(" "))).toBeCloseTo(30);
  });
  it("accepts a custom pace", () => {
    expect(estimateDurationS(Array(60).fill("w").join(" "), 120)).toBeCloseTo(30);
  });
  it("is 0 for empty text", () => {
    expect(estimateDurationS("")).toBe(0);
  });
});
