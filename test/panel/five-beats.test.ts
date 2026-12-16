import { describe, expect, it } from "vitest";
import { parseScriptMd } from "../../src/export/parse.ts";
import { getScript, saveScript } from "../../src/db/repo.ts";
import { grabarView, scriptDetailView } from "../../src/panel/views.ts";
import { renderScriptMd } from "../../src/scripting/schema.ts";
import { memDb } from "../runner/helpers.ts";
import { LEGACY_BODY_MD, validScript } from "../scripting/helpers.ts";

async function row(bodyMd: string) {
  const db = await memDb();
  const id = await saveScript(db, { title: "T", bodyMd, pillar: "herramientas-ia", createdAt: 1 });
  return (await getScript(db, id))!;
}

describe("panel with old (4C) and new (5-beat) stored scripts", () => {
  it("an old stored script still renders on the script page", async () => {
    const html = scriptDetailView(await row(LEGACY_BODY_MD), "csrf", undefined, null, new Map());
    expect(html).toContain("Si respondes WhatsApp a mano, esto es para ti.");
    expect(html).toContain("Responder rápido vende más.");
  });

  it("an old stored script opens in the teleprompter with the 5 beats, nothing lost", async () => {
    const r = await row(LEGACY_BODY_MD);
    const html = grabarView({ script: r, parsed: parseScriptMd(r.bodyMd), takes: [], csrf: "c", nonce: "n" });
    expect(html).not.toContain("No se pudo leer la estructura");
    for (const label of ["Atención", "Problema", "Solución", "Prueba social", "Acción"]) expect(html).toContain(label);
    for (const text of ["Tu negocio pierde clientes de noche.", "Si respondes WhatsApp a mano", "Anota las preguntas", "Responder rápido vende más.", "ahorra 5 horas", "Comenta CURSO."]) {
      expect(html).toContain(text);
    }
    expect(html).toContain("de 5");
  });

  it("a new script shows its beats in order in the teleprompter", async () => {
    const s = validScript();
    const r = await row(renderScriptMd(s));
    const html = grabarView({ script: r, parsed: parseScriptMd(r.bodyMd), takes: [], csrf: "c", nonce: "n" });
    const at = [s.hook, s.sections.problema, s.sections.solucion, s.sections.prueba, s.cta].map((t) => html.indexOf(t));
    expect(at.every((i) => i >= 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
  });

  it("the script page shows the content type", async () => {
    const html = scriptDetailView(await row(renderScriptMd(validScript())), "csrf", undefined, { contentType: "caso_exito", mix: "historia" }, new Map());
    expect(html).toContain("Tipo: Caso de éxito");
  });
});
