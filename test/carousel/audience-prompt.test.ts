import { describe, expect, it } from "vitest";
import { buildCarouselRequest } from "../../src/carousel/prompt.ts";
import { completeKit } from "./helpers.ts";

const SCENE = "Domingo por la tarde respondiendo en el grupo a qué hora abre la piscina.";
const brief = {
  hookPattern: "list", format: "carousel", angle: "tutorial", awareness: "unaware", audience: "administrador-ph",
  salesAngle: "dolor", scene: SCENE, mix: "historia",
} as const;

describe("carousel prompt with an audience brief", () => {
  it("adds the audience block (scene, angle, objections, phrases) to the prompt and the rules to the system prompt", async () => {
    const brand = await completeKit();
    const { system, prompt } = buildCarouselRequest(brand, brand.pillars[0]!, null, {}, { brief });
    expect(prompt).toContain("administrador-ph (Administradores de propiedad horizontal)");
    expect(prompt).toContain(SCENE);
    expect(prompt).toContain("dolor: una escena del día que duele.");
    expect(prompt).toContain("otra vez la misma pregunta");
    expect(system).toMatch(/business life first/i);
    expect(system).toContain("imagina");
    expect(system).toMatch(/first third/i);
    expect(system).toMatch(/only the cases in the proof list are real/i);
    // the carousel's own hard rules stay
    expect(system).toContain("Cite a number only if it appears in the brand proof list");
  });

  it("is unchanged without a brief or with an unknown audience", async () => {
    const brand = await completeKit();
    const plain = buildCarouselRequest(brand, brand.pillars[0]!, null, {});
    const none = buildCarouselRequest(brand, brand.pillars[0]!, null, {}, { brief: { ...brief, audience: "nadie" } });
    expect(plain.prompt).not.toContain("Audience for this script");
    expect(plain.system).not.toMatch(/business life first/i);
    expect(none.prompt).toBe(plain.prompt);
  });
});
