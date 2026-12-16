import { describe, expect, it } from "vitest";
import { buildCarouselSystemPrompt } from "../../src/carousel/prompt.ts";

describe("prompt for the venta structure", () => {
  const p = buildCarouselSystemPrompt("venta", { style: "premium" });
  it("sells to the buyer in the agreed order", () => {
    expect(p).toMatch(/sales carousel/i);
    expect(p).toMatch(/what the business stops losing/i);
    expect(p).toMatch(/"Antes"/);
    expect(p).toMatch(/"Hoy"/);
    expect(p).toMatch(/what it costs/i);
    expect(p).toMatch(/El error de la mayoría/);
    expect(p).toMatch(/exactly 3 items/);
    expect(p).toMatch(/7 to 8 slides/);
  });
  it("has its own hook shapes and never invents numbers", () => {
    expect(p).toMatch(/hook shapes/i);
    expect(p).toMatch(/never invent/i);
    expect(p).toContain("cover | compare | problem | proof | mistake | list | solution | cta");
  });
});

describe("prompt for the infografia structure", () => {
  const p = buildCarouselSystemPrompt("infografia", { style: "premium" });
  it("asks for ONE image with 4 to 7 short rows and the keyword in the caption", () => {
    expect(p).toMatch(/single image/i);
    expect(p).toMatch(/exactly 1 slide/);
    expect(p).toMatch(/kind "infographic"/);
    expect(p).toMatch(/4 to 7/);
    expect(p).toMatch(/itemIcons/);
    expect(p).toMatch(/ranking \| checklist \| piramide/);
    expect(p).toMatch(/caption must invite the reader to comment the keyword/i);
    expect(p).toMatch(/Guárdalo/);
  });
});

describe("cta that asks for an answer", () => {
  it("is offered in every multi-slide structure, never with the keyword", () => {
    const p = buildCarouselSystemPrompt("problema_solucion");
    expect(p).toMatch(/commentPrompt/);
    expect(p).toMatch(/Comenta cuántos mensajes respondes al día/);
    expect(p).toMatch(/never in its commentPrompt/i);
  });
});

describe("foto style", () => {
  it("asks for little text: at most 3 points and a short body", () => {
    const p = buildCarouselSystemPrompt("historia", { style: "foto" });
    expect(p).toMatch(/owner's photo/i);
    expect(p).toMatch(/at most 3 items/);
    expect(p).toMatch(/body at most 150/);
  });
});
