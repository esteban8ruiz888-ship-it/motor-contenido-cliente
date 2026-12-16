import { describe, expect, it } from "vitest";
import { buildCarouselRequest } from "../../src/carousel/prompt.ts";
import { buildScriptRequest } from "../../src/scripting/prompt.ts";
import { validateScript } from "../../src/scripting/validate.ts";
import { validationContext } from "../../src/scripting/validate.ts";
import { completeKit, validScript } from "./helpers.ts";

const base = { hookPattern: "mistake", format: "talking_head", angle: "myth_busting" } as const;

describe("made-to-be-sent rule", () => {
  it("is in the script system prompt even without a brief", async () => {
    const brand = await completeKit();
    const { system } = buildScriptRequest(brand, brand.pillars[0]!, null, null);
    expect(system).toMatch(/made to be sent/i);
    expect(system).toMatch(/specific person/i);
    expect(system).toMatch(/first 3 seconds/i);
    expect(system).toMatch(/one idea per video/i);
  });

  it("is in the carousel system prompt", async () => {
    const brand = await completeKit();
    const { system } = buildCarouselRequest(brand, brand.pillars[0]!, null, undefined, {});
    expect(system).toMatch(/made to be sent/i);
    expect(system).toMatch(/specific person/i);
    expect(system).toMatch(/first line/i);
  });
});

describe("growth CTA in the script prompt", () => {
  it("send: asks to send it to a person, one primary ask at most", async () => {
    const brand = await completeKit();
    const { system } = buildScriptRequest(brand, brand.pillars[0]!, null, { ...base, growthCta: "send" });
    expect(system).toContain("Mándaselo a ese amigo");
    expect(system).toMatch(/ctaType.*save_share/s);
    expect(system).toMatch(/never stack two asks/i);
  });

  it("follow: asks to follow, keyword only as a short secondary", async () => {
    const brand = await completeKit();
    const { system } = buildScriptRequest(brand, brand.pillars[0]!, null, { ...base, growthCta: "follow" });
    expect(system).toContain("Sígueme para más");
    expect(system).toMatch(/ctaType.*follow/s);
    expect(system).toMatch(/secondary/i);
  });

  it("comment_keyword keeps today's behaviour and no brief means no growth block", async () => {
    const brand = await completeKit();
    const kw = buildScriptRequest(brand, brand.pillars[0]!, null, { ...base, growthCta: "comment_keyword" });
    expect(kw.system).toMatch(/comment_keyword/);
    expect(kw.system).not.toContain("Mándaselo");
    const none = buildScriptRequest(brand, brand.pillars[0]!, null, base);
    expect(none.system).not.toContain("Mándaselo");
    expect(none.system).not.toContain("Sígueme");
  });
});

describe("validator stays goal-agnostic", () => {
  it("accepts every taxonomy cta type (the goal is steered by the prompt, so a mismatch never costs a retry call)", async () => {
    const ctx = validationContext(await completeKit(), null);
    for (const ctaType of ["comment_keyword", "follow", "save_share"] as const) {
      expect(validateScript(validScript({ ctaType }), ctx).ok).toBe(true);
    }
  });
});
