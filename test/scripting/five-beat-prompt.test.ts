import { describe, expect, it } from "vitest";
import { buildCarouselRequest } from "../../src/carousel/prompt.ts";
import type { ScriptBrief } from "../../src/planner/brief.ts";
import { buildScriptPrompt, buildScriptSystemPrompt } from "../../src/scripting/prompt.ts";
import { completeKit } from "./helpers.ts";

const brief = (over: Partial<ScriptBrief> = {}): ScriptBrief => ({ hookPattern: "question", format: "talking_head", angle: "tutorial", ...over });

describe("script system prompt: 5-beat sales structure and speed", () => {
  const sys = buildScriptSystemPrompt(brief({ videoStyle: "quick" }));
  it("names the five beats and the JSON fields", () => {
    for (const beat of ["Atención", "Problema", "Solución", "Prueba social", "Acción"]) expect(sys).toContain(beat);
    expect(sys).toContain("sections: { problema, solucion, prueba }");
    expect(sys).not.toMatch(/callOut|coreLearning|credibility|compass/);
  });
  it("states the speed rules checked by code", () => {
    expect(sys).toContain("170 words per minute");
    expect(sys).toContain("15 to 30 seconds");
    expect(sys).toMatch(/hook has at most 10 words/);
    expect(sys).toMatch(/at most 14 words/);
    expect(sys).toMatch(/problema.*at most 2 sentences.*35 words/s);
    expect(sys).toMatch(/solucion.*at most 3 sentences/s);
    expect(sys).toMatch(/prueba.*at most 2 sentences/s);
  });
  it("teaches tension in the hook with patterns and bans weak openings and filler", () => {
    expect(sys).toMatch(/tension/i);
    for (const p of ["consequence", "contradiction", "scene", "number from the proof list", "Deja de"]) expect(sys).toContain(p);
    for (const banned of ["Hola", "En este video", "Hoy te voy a", "¿Sabías que", "vamos al grano"]) expect(sys).toContain(banned);
  });
});

describe("content type guide in the script prompt", () => {
  it.each([
    ["problema", /pain and why it happens/],
    ["solucion", /how it is solved/],
    ["caso_exito", /before and after/],
    ["mentalidad", /stance/],
  ] as const)("%s gets its guide", async (contentType, re) => {
    const kit = await completeKit();
    const text = buildScriptPrompt(kit, kit.pillars[0]!, null, brief({ contentType }));
    expect(text).toMatch(new RegExp(`content type: ${contentType}`));
    expect(text).toMatch(re);
  });
  it("a solucion piece gets the tools block even outside a tip slot", async () => {
    const kit = await completeKit();
    const withTools = { ...kit, herramientas: "- Claude: escribe propuestas" };
    expect(buildScriptPrompt(withTools, kit.pillars[0]!, null, brief({ contentType: "solucion" }))).toContain("brand/herramientas.md");
    expect(buildScriptPrompt(withTools, kit.pillars[0]!, null, brief({ contentType: "problema" }))).not.toContain("brand/herramientas.md");
  });
  it("story beats use the new field names", async () => {
    const kit = await completeKit();
    const text = buildScriptPrompt(kit, kit.pillars[0]!, null, brief({ videoStyle: "story" }));
    expect(text).toMatch(/problema, solucion and prueba/);
    expect(text).not.toMatch(/callOut|coreLearning/);
  });
});

describe("carousel prompt: same 5-beat logic and content types", () => {
  it("cover = Atención with tension, short slide copy, content type guide", async () => {
    const kit = await completeKit();
    const { system, prompt } = buildCarouselRequest(kit, kit.pillars[0]!, null, undefined, { brief: brief({ contentType: "caso_exito" }) });
    expect(system).toMatch(/Atención/);
    expect(system).toMatch(/cover.*tension/is);
    expect(system).toMatch(/at most 14 words/);
    for (const banned of ["vamos al grano", "¿Sabías que"]) expect(system).toContain(banned);
    expect(prompt).toMatch(/content type: caso_exito/);
    expect(prompt).toMatch(/before and after/);
  });
  it("keeps the existing carousel rules", async () => {
    const kit = await completeKit();
    const { system } = buildCarouselRequest(kit, kit.pillars[0]!, null);
    expect(system).toContain("Gift rule");
    expect(system).toContain("Claims rule");
    expect(system).toContain("teaser");
  });
});
