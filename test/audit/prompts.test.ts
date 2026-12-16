import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadBrandKit } from "../../src/brand/load.ts";
import { buildCarouselSystemPrompt } from "../../src/carousel/prompt.ts";
import { AWARENESS_GUIDE } from "../../src/planner/brief.ts";
import { buildScriptRequest, buildScriptSystemPrompt, growthCtaRules } from "../../src/scripting/prompt.ts";
import { completeKit } from "../scripting/helpers.ts";

const ROOT = join(import.meta.dirname, "..", "..");
const base = { hookPattern: "mistake", format: "talking_head", angle: "myth_busting" } as const;

describe("B1 numbers in words", () => {
  it("script and carousel system prompts tell the model to write clock times, durations and counts in words", () => {
    for (const system of [buildScriptSystemPrompt(), buildCarouselSystemPrompt()]) {
      expect(system).toContain("diez de la noche");
      expect(system).toContain("dos horas");
      expect(system).toMatch(/in words/i);
    }
  });

  it("the real brand scenes carry no digits outside the proof numbers", async () => {
    const brand = await loadBrandKit(join(ROOT, "brand"));
    const proofNumbers = new Set(brand.proof.join(" ").match(/\d+/g) ?? []);
    for (const a of brand.audiences) for (const s of a.scenes) for (const d of s.match(/\d+/g) ?? []) expect(proofNumbers.has(d), `${d} in "${s}"`).toBe(true);
  });
});

describe("B5 cover visuals for premium and foto", () => {
  it("premium and foto: no visual on the cover except icons (premium); other styles keep the chat on the cover", () => {
    const premium = buildCarouselSystemPrompt("problema_solucion", { style: "premium" });
    expect(premium).toMatch(/cover.*only.*icons/i);
    expect(premium).not.toContain("Use one on the cover (a chat)");
    const foto = buildCarouselSystemPrompt("problema_solucion", { style: "foto" });
    expect(foto).toMatch(/no visual on the cover/i);
    expect(foto).not.toContain("Use one on the cover (a chat)");
    expect(buildCarouselSystemPrompt("problema_solucion", { style: "noche" })).toContain("Use one on the cover (a chat)");
    expect(buildCarouselSystemPrompt("problema_solucion", { style: "claro" })).toContain("Use one on the cover (a chat)");
  });
});

describe("B12 topTitle for unaware", () => {
  it("unaware briefs: topTitle is benefit-only, with a benefit example and no IA/agente/automatización", () => {
    const system = buildScriptSystemPrompt({ ...base, awareness: "unaware" });
    const line = system.split("\n").find((l) => l.startsWith("- topTitle"))!;
    expect(line).not.toMatch(/agente|\bIA\b|automatizaci/i);
    expect(line).toMatch(/benefit/i);
  });
  it("the default example is a benefit too", () => {
    const line = buildScriptSystemPrompt().split("\n").find((l) => l.startsWith("- topTitle"))!;
    expect(line).not.toContain("Tu agente de WhatsApp 24/7");
  });
});

describe("B14 prompt trimming", () => {
  it("includes only the chosen awareness level's guide", async () => {
    const brand = await completeKit();
    const { prompt } = buildScriptRequest(brand, brand.pillars[0]!, null, { ...base, awareness: "problem_aware" });
    expect(prompt).toContain(AWARENESS_GUIDE.problem_aware);
    expect(prompt).not.toContain(AWARENESS_GUIDE.unaware);
    expect(prompt).not.toContain(AWARENESS_GUIDE.most_aware);
  });
  it("narrado / dialogo guidance appears once", async () => {
    const brand = await completeKit();
    const narrado = buildScriptRequest(brand, brand.pillars[0]!, null, { ...base, videoStyle: "narrado" }).prompt;
    expect(narrado.match(/does NOT talk to camera/g)).toHaveLength(1);
    const dialogo = buildScriptRequest(brand, brand.pillars[0]!, null, { ...base, videoStyle: "dialogo" }).prompt;
    expect(dialogo.match(/voices what the viewer thinks/g)).toHaveLength(1);
  });
  it("never stack two asks is said once", () => {
    for (const g of ["comment_keyword", "send", "follow"] as const) {
      expect(growthCtaRules({ ...base, growthCta: g }).match(/stack two asks/g)).toHaveLength(1);
    }
  });
  it("typical scene framing is said once across system + prompt", async () => {
    const brand = await completeKit();
    const brief = { ...base, awareness: "problem_aware", audience: brand.audiences[0]!.id, salesAngle: "dolor", scene: brand.audiences[0]!.scenes[0]! } as const;
    const r = buildScriptRequest(brand, brand.pillars[0]!, null, brief);
    expect(`${r.system}\n${r.prompt}`.match(/tell it as typical/gi) ?? []).toHaveLength(0);
    expect(r.prompt).toContain(brief.scene);
  });
});

describe("B11 / B16 brief lines", () => {
  it("script and carousel prompts name the ONE client case, or say there is none, and the preferred keyword", async () => {
    const { buildCarouselRequest } = await import("../../src/carousel/prompt.ts");
    const brand = await completeKit();
    const withCase = { ...base, proofFocus: { index: 0, text: "Caso pañalera: compara proveedores." }, offerKeyword: "CURSO" };
    const s = buildScriptRequest(brand, brand.pillars[0]!, null, withCase).prompt;
    expect(s).toContain("Caso pañalera: compara proveedores.");
    expect(s).toMatch(/only this client case/i);
    expect(s).toContain("Preferred offer keyword for this piece: CURSO");
    const c = buildCarouselRequest(brand, brand.pillars[0]!, null, {}, { brief: withCase }).prompt;
    expect(c).toContain("Caso pañalera: compara proveedores.");
    expect(c).toContain("Preferred offer keyword for this piece: CURSO");
    const none = buildScriptRequest(brand, brand.pillars[0]!, null, { ...base, proofFocus: { none: true } }).prompt;
    expect(none).toMatch(/no client case/i);
  });
});

describe("B16 script keyword validator", () => {
  it("rejects a comment_keyword cta whose keyword is not an offer keyword", async () => {
    const { validateScript, validationContext } = await import("../../src/scripting/validate.ts");
    const { validScript } = await import("../scripting/helpers.ts");
    const brand = await completeKit();
    const ctx = validationContext(brand);
    expect(validateScript(validScript(), ctx).errors.map((e) => e.code)).not.toContain("unknown_keyword");
    const bad = validScript({ cta: "Comenta PH y te mando el recorrido completo." });
    expect(validateScript(bad, ctx).errors.map((e) => e.code)).toContain("unknown_keyword");
    expect(validateScript({ ...bad, ctaType: "follow" }, ctx).errors.map((e) => e.code)).not.toContain("unknown_keyword");
  });
});
