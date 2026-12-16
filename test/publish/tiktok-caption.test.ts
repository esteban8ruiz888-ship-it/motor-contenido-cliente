import { describe, expect, it } from "vitest";
import { buildTikTokCaption, MAX_TIKTOK_HASHTAGS } from "../../src/publish/caption.ts";

const IG = [
  "Tu negocio no necesita más horas, necesita menos tareas repetidas",
  "Primero anota lo que repites. Después elige una tarea y pídele a la IA que la haga.",
  "Comenta AGENTE y te escribo.",
  "#automatizacion #inteligenciaartificial #productividad #emprendedores #agentesdeia",
].join("\n\n");

describe("buildTikTokCaption", () => {
  it("is the hook, a short Comenta line and at most four hashtags", () => {
    const out = buildTikTokCaption(IG, "AGENTE");
    expect(out.split("\n\n")).toEqual([
      "Tu negocio no necesita más horas, necesita menos tareas repetidas",
      "Comenta AGENTE y te escribo.",
      "#automatizacion #inteligenciaartificial #productividad #emprendedores",
    ]);
    expect(MAX_TIKTOK_HASHTAGS).toBe(4);
  });

  it("is much shorter than the Instagram caption and drops the value paragraphs", () => {
    const out = buildTikTokCaption(IG, "AGENTE");
    expect(out.length).toBeLessThan(IG.length);
    expect(out).not.toContain("Primero anota");
  });

  it("without a keyword there is no Comenta line", () => {
    const out = buildTikTokCaption(IG, null);
    expect(out).not.toContain("Comenta");
    expect(out.split("\n\n")).toHaveLength(2);
  });

  it("does not repeat the keyword when the hook already carries it", () => {
    const out = buildTikTokCaption("Comenta AGENTE y te cuento cómo.\n\n#ia", "AGENTE");
    expect(out.match(/AGENTE/g)).toHaveLength(1);
  });

  it("takes hashtags from anywhere in the text, dedupes them, and strips them from the hook", () => {
    const out = buildTikTokCaption("Un gancho #ia con tag\n\nCuerpo #IA #uno\n\n#dos #tres #cuatro", null);
    expect(out.split("\n\n")[0]).toBe("Un gancho con tag");
    expect(out.split("\n\n")[1]).toBe("#ia #uno #dos #tres");
  });

  it("keeps the first line only when the hook spans several", () => {
    expect(buildTikTokCaption("Primera línea\nSegunda línea\n\n#a", null).split("\n\n")[0]).toBe("Primera línea");
  });

  it("returns an empty string for an empty caption and never throws on hashtag-only text", () => {
    expect(buildTikTokCaption("", "X")).toBe("Comenta X y te escribo.");
    expect(buildTikTokCaption("#a #b", null)).toBe("#a #b");
    expect(buildTikTokCaption("   ", null)).toBe("");
  });
});
