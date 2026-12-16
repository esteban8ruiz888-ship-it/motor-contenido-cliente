import { describe, expect, it } from "vitest";
import { parseStoredCarousel } from "../../../src/carousel/animado/stored.ts";
import { slides } from "../helpers.ts";

describe("parseStoredCarousel", () => {
  it("lee la forma guardada", () => {
    const json = JSON.stringify({ slides: [slides.cover(), slides.problem()], pillar: "pilar-uno", keyword: "GUIA", structure: "problema_solucion", style: "claro" });
    expect(parseStoredCarousel(json)).toEqual({ slides: [slides.cover(), slides.problem()], pillar: "pilar-uno", keyword: "GUIA" });
  });
  it("sin pilar ni palabra clave", () => {
    expect(parseStoredCarousel(JSON.stringify({ slides: [slides.cover()] }))).toEqual({ slides: [slides.cover()], pillar: null, keyword: null });
  });
  it("null con un JSON roto, sin láminas o con un tipo desconocido", () => {
    expect(parseStoredCarousel("{no")).toBeNull();
    expect(parseStoredCarousel(JSON.stringify({ pillar: "x" }))).toBeNull();
    expect(parseStoredCarousel(JSON.stringify({ slides: [{ ...slides.cover(), kind: "rara" }] }))).toBeNull();
  });
});
