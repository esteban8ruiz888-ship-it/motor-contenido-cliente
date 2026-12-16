import { describe, expect, it } from "vitest";
import { buildEditManifest } from "../../src/export/manifest.ts";
import { parsedSpoken, parseScriptMd } from "../../src/export/parse.ts";
import { buildReelCaption } from "../../src/publish/caption.ts";
import { renderScriptMd, ScriptSchema, sectionsFromLegacy, spokenText } from "../../src/scripting/schema.ts";
import { LEGACY_BODY_MD, validScript } from "./helpers.ts";

describe("5-beat script schema (Atención → Problema → Solución → Prueba social → Acción)", () => {
  it("the model answers with sections { problema, solucion, prueba }", () => {
    expect(ScriptSchema.safeParse(validScript()).success).toBe(true);
    const old = { ...validScript(), sections: { callOut: "a", credibility: "b", compass: "c", coreLearning: "d" } };
    expect(ScriptSchema.safeParse(old).success).toBe(false);
  });

  it("spoken text runs hook, problema, solucion, prueba, cta in order", () => {
    const s = validScript();
    expect(spokenText(s)).toBe([s.hook, s.sections.problema, s.sections.solucion, s.sections.prueba, s.cta].join(" "));
  });

  it("renders the new headings", () => {
    const md = renderScriptMd(validScript());
    const at = ["## Hook", "## Problema", "## Solución", "## Prueba social", "## CTA"].map((h) => md.indexOf(h));
    expect(at.every((i) => i >= 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    expect(md).not.toMatch(/## (Call Out|Credibility|Compass|Core Learning)/);
  });
});

describe("legacy adapter (old 4C → new beats)", () => {
  it("maps callOut → problema, compass + coreLearning → solucion, credibility → prueba", () => {
    expect(sectionsFromLegacy({ callOut: "A.", credibility: "B.", compass: "C.", coreLearning: "D." })).toEqual({
      problema: "A.",
      solucion: "C. D.",
      prueba: "B.",
    });
  });
  it("drops empty legacy parts without leaving stray spaces", () => {
    expect(sectionsFromLegacy({ callOut: "A.", credibility: "B.", compass: "", coreLearning: "D." }).solucion).toBe("D.");
  });
});

describe("parseScriptMd reads both stored shapes", () => {
  it("new markdown round-trips", () => {
    const s = validScript();
    const p = parseScriptMd(renderScriptMd(s))!;
    expect(p.sections).toEqual(s.sections);
    expect(p.hook).toBe(s.hook);
    expect(p.cta).toBe(s.cta);
  });

  it("old 4C markdown is adapted to the new sections", () => {
    const p = parseScriptMd(LEGACY_BODY_MD)!;
    expect(p).not.toBeNull();
    expect(p.sections).toEqual({
      problema: "Si respondes WhatsApp a mano, esto es para ti.",
      solucion: "Anota las preguntas que más te hacen. Responder rápido vende más.",
      prueba: "Construí una automatización que ahorra 5 horas semanales.",
    });
    expect(parsedSpoken(p)).toContain("Responder rápido vende más.");
    expect(p.onScreenText).toEqual(["Responde rápido"]);
  });

  it("accepts the Atención / Acción aliases for hook and cta", () => {
    const md = renderScriptMd(validScript()).replace("## Hook", "## Atención").replace("## CTA", "## Acción");
    const p = parseScriptMd(md)!;
    expect(p.hook).toBe(validScript().hook);
    expect(p.cta).toBe(validScript().cta);
  });

  it("is still null when a required part is missing", () => {
    expect(parseScriptMd(renderScriptMd(validScript()).replace(/## Prueba social\n[^\n]*\n/, ""))).toBeNull();
    expect(parseScriptMd(LEGACY_BODY_MD.replace("## Call Out\nSi respondes WhatsApp a mano, esto es para ti.\n", ""))).toBeNull();
  });
});

describe("consumers work for old and new scripts", () => {
  it("manifest segments follow the 5 beats", () => {
    const m = buildEditManifest({ script: validScript(), scriptId: "s1", takes: [], now: new Date(0) });
    expect(m.segments.map((s) => s.id)).toEqual(["hook", "problema", "solucion", "prueba", "cta"]);
    expect(m.notes.join(" ")).toContain("170 palabras por minuto");
  });
  it("manifest builds from an old stored script", () => {
    const m = buildEditManifest({ script: parseScriptMd(LEGACY_BODY_MD)!, scriptId: "s1", takes: [], now: new Date(0) });
    expect(m.segments.find((s) => s.id === "prueba")?.text).toBe("Construí una automatización que ahorra 5 horas semanales.");
  });
  it("reel caption uses the solucion of new and old scripts", () => {
    expect(buildReelCaption("T", renderScriptMd(validScript()))).toContain("Primero anota las tareas");
    const old = buildReelCaption("T", LEGACY_BODY_MD);
    expect(old).toContain("Anota las preguntas que más te hacen.");
    expect(old).toContain("Responder rápido vende más.");
  });
});
