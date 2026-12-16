import { describe, expect, it } from "vitest";
import { parseScriptMd } from "../../src/export/parse.ts";
import { getScript, saveScript } from "../../src/db/repo.ts";
import { grabarView, scriptDetailView } from "../../src/panel/views.ts";
import { renderScriptMd } from "../../src/scripting/schema.ts";
import { memDb } from "../runner/helpers.ts";
import { validScript } from "../scripting/helpers.ts";

const shots = Array.from({ length: 5 }, (_, i) => ({ line: `Línea ${i + 1} & más`, image: `tu celular con WhatsApp ${i + 1}` }));
const dialogue = [
  { speaker: "A" as const, text: "Eso debe ser carísimo" },
  { speaker: "B" as const, text: "Cuesta menos que un empleado" },
  { speaker: "A" as const, text: "¿Y funciona de noche?" },
  { speaker: "B" as const, text: "Sí, 24/7" },
  { speaker: "A" as const, text: "¿Cuánto trabajo es?" },
  { speaker: "A" as const, text: "Pásamelo ya" },
];

async function load(script = validScript()) {
  const db = await memDb();
  const id = await saveScript(db, { title: script.title, bodyMd: renderScriptMd(script), pillar: script.pillar, createdAt: 1 });
  const row = (await getScript(db, id))!;
  return row;
}

const grabar = (row: Awaited<ReturnType<typeof load>>) =>
  grabarView({ script: row, parsed: parseScriptMd(row.bodyMd), takes: [], csrf: "c", nonce: "n" });

describe("script page", () => {
  it("shows the fixed title, the shots table and the dialogue with Amigo / Tú labels, without raw duplicates", async () => {
    const row = await load(validScript({ topTitle: "Tu agente de WhatsApp 24/7", shots, dialogue }));
    const html = scriptDetailView(row, "csrf", undefined, null, new Map());
    expect(html).toContain("Título fijo arriba");
    expect(html).toContain("Tu agente de WhatsApp 24/7");
    expect(html).toContain("Lo que dices");
    expect(html).toContain("Qué imagen grabar");
    expect(html).toContain("tu celular con WhatsApp 3");
    expect(html).toContain("Línea 1 &amp; más");
    expect(html).toContain("Amigo");
    expect(html).toContain("Tú");
    expect(html.match(/tu celular con WhatsApp 3/g)).toHaveLength(1);
    expect(html.match(/Eso debe ser carísimo/g)).toHaveLength(1);
  });
  it("old scripts render as before (no extra blocks)", async () => {
    const html = scriptDetailView(await load(), "csrf", undefined, null, new Map());
    expect(html).not.toContain("Título fijo arriba");
    expect(html).not.toContain("Qué imagen grabar");
  });
});

describe("teleprompter", () => {
  it("narrado: full spoken text in order plus the shots and the fixed title", async () => {
    const s = validScript({ topTitle: "Tu agente de WhatsApp 24/7", shots });
    const html = grabar(await load(s));
    expect(html).toContain(s.hook);
    expect(html).toContain(s.sections.prueba);
    expect(html).toContain(s.cta);
    expect(html).toContain("Qué imagen grabar");
    expect(html).toContain("Tu agente de WhatsApp 24/7");
    expect(html).toContain("Parte <span data-prompter-pos>1</span> de 5");
  });
  it("dialogo: each line is a part with its speaker label, then the CTA", async () => {
    const s = validScript({ dialogue });
    const html = grabar(await load(s));
    expect(html).toContain("Amigo");
    expect(html).toContain("Tú");
    expect(html).toContain("Eso debe ser carísimo");
    expect(html).toContain("Pásamelo ya");
    expect(html).toContain(s.cta);
    expect(html).toContain("de 7");
    expect(html).not.toContain(s.sections.problema);
  });
  it("classic scripts have the five beats", async () => {
    expect(grabar(await load())).toContain("de 5");
  });
});
