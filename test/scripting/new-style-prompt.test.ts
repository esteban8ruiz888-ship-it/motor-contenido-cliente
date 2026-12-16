import { describe, expect, it } from "vitest";
import type { BrandKit } from "../../src/brand/load.ts";
import { buildScriptRequest } from "../../src/scripting/prompt.ts";
import { completeKit } from "./helpers.ts";

const base = { hookPattern: "mistake", format: "talking_head", angle: "myth_busting" } as const;
const req = (brand: BrandKit, brief: Record<string, unknown>) => buildScriptRequest(brand, brand.pillars[0]!, null, { ...base, ...brief } as never);

describe("script prompt: new styles and fields", () => {
  it("always documents topTitle (max 42 chars)", async () => {
    const brand = await completeKit();
    const { system } = buildScriptRequest(brand, brand.pillars[0]!, null, null);
    expect(system).toMatch(/topTitle/);
    expect(system).toMatch(/42/);
  });

  it("narrado: voice-over rules, shots schema and range, duration, no greeting", async () => {
    const brand = await completeKit();
    const { system, prompt } = req(brand, { videoStyle: "narrado", mix: "historia" });
    expect(prompt).toContain("video style: narrado (30 to 50 seconds)");
    expect(prompt).toMatch(/mid-scene/i);
    expect(prompt).toMatch(/open question/i);
    expect(system).toMatch(/shots/);
    expect(system).toMatch(/5 to 10/);
    expect(system).toMatch(/image/);
    expect(system).toMatch(/one person/i);
    expect(system).not.toMatch(/- dialogue:/);
  });

  it("dialogo: A/B rules, dialogue schema, A closes, objection", async () => {
    const brand = await completeKit();
    const { system, prompt } = req(brand, { videoStyle: "dialogo", audience: brand.audiences[0]!.id, mix: "remix" });
    expect(prompt).toContain("video style: dialogo (25 to 45 seconds)");
    expect(prompt).toMatch(/"A"/);
    expect(prompt).toMatch(/"B"/);
    expect(prompt).toMatch(/objection/i);
    expect(prompt).toMatch(/pásamelo ya/);
    expect(system).toMatch(/dialogue/);
    expect(system).toMatch(/6 to 14/);
    expect(system).not.toMatch(/- shots:/);
  });

  it("other styles do not get the shots or dialogue fields", async () => {
    const brand = await completeKit();
    const { system } = req(brand, { videoStyle: "quick" });
    expect(system).not.toMatch(/- shots:/);
    expect(system).not.toMatch(/- dialogue:/);
  });

  it("opinion: asks for a clear human stance aimed at business owners, no invented facts", async () => {
    const brand = await completeKit();
    const { prompt } = req(brand, { videoStyle: "opinion" });
    expect(prompt).toMatch(/clear human stance/i);
    expect(prompt).toMatch(/business owners/i);
    expect(prompt).toMatch(/never invent/i);
  });

  it("comment_keyword allows the double ask and the answer-style ask, keyword still mandatory", async () => {
    const brand = await completeKit();
    const { system } = req(brand, { growthCta: "comment_keyword" });
    expect(system).toMatch(/comenta PALABRA/);
    expect(system).toMatch(/guárdalo/);
    expect(system).toMatch(/cuántos mensajes respondes al día/);
    expect(system).toMatch(/keyword/i);
  });

  it("tip slots: show the what and the result, keep the how for the comment", async () => {
    const brand = await completeKit();
    const { system, prompt } = req(brand, { mix: "tip", audience: brand.audiences[0]!.id, videoStyle: "quick" });
    const all = `${system}\n${prompt}`;
    expect(all).toMatch(/muestra el qué, guarda el cómo/i);
    expect(all).toMatch(/at most 3 high-level steps/i);
    expect(all).toMatch(/everyday business uses/i);
  });
});

describe("personal story (brand/historia.md)", () => {
  const story = "## Cómo empecé\nEmpecé vendiendo desde mi cuarto.\n## Un error que cometí\nConfié en un freelancer.";

  it("is injected for historia + caso-real / mi-historia when present", async () => {
    const brand = { ...(await completeKit()), historia: story };
    for (const salesAngle of ["caso-real", "mi-historia"]) {
      const { prompt } = req(brand, { mix: "historia", videoStyle: "narrado", audience: brand.audiences[0]!.id, salesAngle });
      expect(prompt).toContain("Empecé vendiendo desde mi cuarto");
      expect(prompt).toContain("brand/historia.md");
    }
  });

  it("is not injected for other angles, other slots, or when the file is missing", async () => {
    const brand = { ...(await completeKit()), historia: story };
    const other = req(brand, { mix: "historia", videoStyle: "story", audience: brand.audiences[0]!.id, salesAngle: "dolor" });
    expect(other.prompt).not.toContain("Empecé vendiendo");
    const tip = req(brand, { mix: "tip", videoStyle: "quick", audience: brand.audiences[0]!.id, salesAngle: "caso-real" });
    expect(tip.prompt).not.toContain("Empecé vendiendo");
    const none = req(await completeKit(), { mix: "historia", videoStyle: "story", audience: brand.audiences[0]!.id, salesAngle: "caso-real" });
    expect(none.prompt).not.toContain("brand/historia.md");
  });
});
