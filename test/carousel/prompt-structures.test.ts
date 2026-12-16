import { describe, expect, it } from "vitest";
import { buildCarouselRequest, buildCarouselSystemPrompt } from "../../src/carousel/prompt.ts";
import { STRUCTURES } from "../../src/carousel/schema.ts";
import { completeKit } from "./helpers.ts";

describe("carousel prompt per structure", () => {
  it("the default prompt is the problema_solucion prompt", () => {
    expect(buildCarouselSystemPrompt()).toBe(buildCarouselSystemPrompt("problema_solucion"));
  });

  it("every structure gets a different order and its own hook shapes", () => {
    const prompts = STRUCTURES.map((s) => buildCarouselSystemPrompt(s));
    expect(new Set(prompts).size).toBe(STRUCTURES.length);
    for (const p of prompts) {
      expect(p).toMatch(/hook shapes/i);
      expect(p).toMatch(/never copy/i);
      // The shared rules stay identical in every structure.
      expect(p).toMatch(/never repeat the keyword in the heading or the body of the cta/i);
      expect(p).toMatch(/Cite a number only if it appears in the brand proof list/);
      expect(p).toMatch(/typical examples/i);
      expect(p).toContain("Gift rule");
    }
  });

  it("paso_a_paso promises a concrete result and asks for one step per slide with a large visual", () => {
    const p = buildCarouselSystemPrompt("paso_a_paso");
    expect(p).toContain("Cómo dejar de");
    expect(p).toMatch(/kind "step"/);
    expect(p).toMatch(/stepNumber/);
    expect(p).toMatch(/3 to 5 step/);
    expect(p).toMatch(/ONE short sentence/);
    expect(p).toContain("step | ");
  });

  it("historia tells a business story using only proof facts", () => {
    const p = buildCarouselSystemPrompt("historia");
    expect(p).toMatch(/story/i);
    expect(p).toMatch(/kind "compare"/);
    expect(p).toMatch(/only facts from the brand proof list/i);
    expect(p).toMatch(/típicos/);
  });

  it("errores asks for one mistake per slide with what to do instead", () => {
    const p = buildCarouselSystemPrompt("errores");
    expect(p).toMatch(/kind "mistake"/);
    expect(p).toMatch(/fix/);
    expect(p).toMatch(/3 to 5 mistake/);
    expect(p).toContain("errores");
  });

  it("antes_despues asks for 2 to 4 compare slides", () => {
    const p = buildCarouselSystemPrompt("antes_despues");
    expect(p).toMatch(/2 to 4 compare/);
    expect(p).toMatch(/before/i);
  });

  it("offers flow and sheet visuals in every structure", () => {
    for (const s of STRUCTURES) {
      const p = buildCarouselSystemPrompt(s);
      expect(p).toContain('type: "flow"');
      expect(p).toContain('type: "sheet"');
    }
  });

  it("never offers screenshots when there are no captures", () => {
    for (const s of STRUCTURES) expect(buildCarouselSystemPrompt(s)).not.toContain("screenshot");
    expect(buildCarouselSystemPrompt("paso_a_paso", { captures: [] })).not.toContain("screenshot");
  });

  it("lists the available captures with their descriptions and allows only those", () => {
    const p = buildCarouselSystemPrompt("paso_a_paso", {
      captures: [
        { file: "panel-ph.png", description: "Panel del agente PH con las solicitudes del día" },
        { file: "sin-desc.png" },
      ],
    });
    expect(p).toContain('type: "screenshot"');
    expect(p).toContain("panel-ph.png: Panel del agente PH con las solicitudes del día");
    expect(p).toContain("sin-desc.png");
    expect(p).toMatch(/only these files/i);
  });

  it("buildCarouselRequest passes the structure and captures to the system prompt", async () => {
    const brand = await completeKit();
    const req = buildCarouselRequest(brand, brand.pillars[0]!, null, {}, { structure: "errores", captures: [{ file: "x.png" }] });
    // The kit's first pillar teaches tools, so the request also carries the tools rule.
    expect(req.system).toBe(buildCarouselSystemPrompt("errores", { captures: [{ file: "x.png" }], toolFocus: brand.pillars[0]!.id === "herramientas-ia" || brand.pillars[0]!.id === "construir-con-ia" }));
  });
});
