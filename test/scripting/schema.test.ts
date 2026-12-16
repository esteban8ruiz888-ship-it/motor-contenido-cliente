import { describe, expect, it } from "vitest";
import { renderScriptMd, ScriptSchema } from "../../src/scripting/schema.ts";
import { validScript } from "./helpers.ts";

describe("ScriptSchema", () => {
  it("accepts a complete script", () => {
    expect(ScriptSchema.safeParse(validScript()).success).toBe(true);
  });
  it("rejects values outside the taxonomy", () => {
    expect(ScriptSchema.safeParse({ ...validScript(), hookPattern: "made_up" }).success).toBe(false);
    expect(ScriptSchema.safeParse({ ...validScript(), ctaType: "nope" }).success).toBe(false);
  });
  it("rejects missing sections and empty text", () => {
    const s = validScript();
    expect(ScriptSchema.safeParse({ ...s, sections: { ...s.sections, solucion: "" } }).success).toBe(false);
    const { cta: _cta, ...noCta } = s;
    expect(ScriptSchema.safeParse(noCta).success).toBe(false);
  });
});

describe("renderScriptMd", () => {
  it("renders the title and every 5-beat heading", () => {
    const md = renderScriptMd(validScript());
    for (const h of ["# Tres herramientas gratis", "## Hook", "## Problema", "## Solución", "## Prueba social", "## CTA", "## On-screen text"]) {
      expect(md).toContain(h);
    }
    expect(md).toContain("- Comenta CURSO");
    expect(md).toContain("Si vendes servicios");
  });
});
