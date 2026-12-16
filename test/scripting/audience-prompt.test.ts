import { describe, expect, it } from "vitest";
import { audienceBlock, buildScriptRequest } from "../../src/scripting/prompt.ts";
import { completeKit } from "./helpers.ts";

const base = { hookPattern: "mistake", format: "talking_head", angle: "myth_busting", videoStyle: "story" } as const;
const SCENE = "Son las 10 de la noche y sigue contestando por WhatsApp si tienen domicilio.";

describe("script prompt with an audience brief", () => {
  it("adds who they are, the scene, the sales angle, two objections and how they talk", async () => {
    const brand = await completeKit();
    const { prompt } = buildScriptRequest(brand, brand.pillars[0]!, null, {
      ...base, awareness: "problem_aware", audience: "pequeno-negocio", salesAngle: "dolor", scene: SCENE, mix: "historia",
    });
    expect(prompt).toContain("pequeno-negocio (Dueños de negocios pequeños)");
    expect(prompt).toContain("tiendas, ferreterías, restaurantes");
    expect(prompt).toContain(SCENE);
    expect(prompt).toContain("dolor: una escena del día que duele.");
    expect(prompt).toContain("no doy abasto");
    const objections = prompt.split("\n").filter((l) => l.startsWith("  - \""));
    expect(objections).toHaveLength(2);
  });

  it("system rules: business life first, typical framing, never a real client, only proof is real", async () => {
    const brand = await completeKit();
    const { system } = buildScriptRequest(brand, brand.pillars[0]!, null, {
      ...base, awareness: "problem_aware", audience: "administrador-ph", salesAngle: "dolor", scene: SCENE,
    });
    expect(system).toMatch(/business life first/i);
    expect(system).toContain("imagina");
    expect(system).toContain("un caso muy común");
    expect(system).toContain("seguro te ha pasado");
    expect(system).toMatch(/never present .* as a real client/i);
    expect(system).toMatch(/only the cases in the proof list are real/i);
    expect(system).toMatch(/character/i);
    // existing rules stay
    expect(system).toContain("Cite a number only if it appears in the brand proof list");
  });

  it("unaware: no mention of IA / agente until after the first third", async () => {
    const brand = await completeKit();
    const unaware = buildScriptRequest(brand, brand.pillars[0]!, null, { ...base, awareness: "unaware", audience: "administrador-ph", salesAngle: "dolor", scene: SCENE });
    expect(unaware.system).toMatch(/first third/i);
    const aware = buildScriptRequest(brand, brand.pillars[0]!, null, { ...base, awareness: "problem_aware", audience: "administrador-ph", salesAngle: "dolor", scene: SCENE });
    expect(aware.system).not.toMatch(/first third/i);
  });

  it("caso-real angle tells the model to use a proof-list case as a real story", async () => {
    const brand = await completeKit();
    const { prompt } = buildScriptRequest(brand, brand.pillars[0]!, null, { ...base, audience: "administrador-ph", salesAngle: "caso-real", scene: SCENE });
    expect(prompt).toMatch(/proof list/i);
    expect(prompt).toContain("caso-real: uno de los casos de proof.md");
  });

  it("a tip has no scene: the block asks for a light, no-pain-scene tip", async () => {
    const brand = await completeKit();
    const { prompt } = buildScriptRequest(brand, brand.pillars[0]!, null, { ...base, videoStyle: "quick", audience: "administrador-ph", salesAngle: "deseo", mix: "tip" });
    expect(prompt).toMatch(/tip/i);
    expect(prompt).toMatch(/no fixed pain scene/i);
    expect(prompt).not.toContain("Scene to open from");
  });

  it("states the slot's role in the mix", async () => {
    const brand = await completeKit();
    const remix = buildScriptRequest(brand, brand.pillars[0]!, null, { ...base, audience: "administrador-ph", salesAngle: "dolor", scene: SCENE, mix: "remix" }).prompt;
    expect(remix).toMatch(/remix/i);
  });

  it("an unknown audience id adds no audience block, and no audience means the old prompt", async () => {
    const brand = await completeKit();
    const unknown = buildScriptRequest(brand, brand.pillars[0]!, null, { ...base, audience: "nadie", salesAngle: "dolor" }).prompt;
    expect(unknown).not.toContain("Audience for this script");
    const old = buildScriptRequest(brand, brand.pillars[0]!, null, base);
    expect(old.prompt).not.toContain("Audience for this script");
    expect(old.system).not.toMatch(/business life first/i);
  });

  it("audienceBlock rotates the two objections with the scene", async () => {
    const brand = await completeKit();
    const a = brand.audiences[0]!;
    const first = audienceBlock(a, brand.salesAngles, { ...base, audience: a.id, salesAngle: "dolor", scene: a.scenes[0]! });
    const second = audienceBlock(a, brand.salesAngles, { ...base, audience: a.id, salesAngle: "dolor", scene: a.scenes[1]! });
    expect(first).not.toEqual(second);
  });
});
