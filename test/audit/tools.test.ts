import { cp, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { isKitReady, loadBrandKit } from "../../src/brand/load.ts";
import { premiumSlideHtml } from "../../src/carousel/premium.ts";
import { buildCarouselRequest, buildCarouselSystemPrompt } from "../../src/carousel/prompt.ts";
import { MAX_INFO_ROW_CHARS } from "../../src/carousel/schema.ts";
import { carouselValidationContext, validateCarousel } from "../../src/carousel/validate.ts";
import { buildScriptRequest } from "../../src/scripting/prompt.ts";
import { slides, validCarousel, validCarouselFor } from "../carousel/helpers.ts";
import { completeKit } from "../scripting/helpers.ts";

const FIX = join(import.meta.dirname, "..", "fixtures", "brand", "complete");
const HERR = "# Herramientas\n\n- Claude: programo agentes.\n- Investigar con fuentes: Perplexity.\n- Reuniones: por ejemplo Fireflies.\n";
async function kitWith(herramientas?: string) {
  const dir = await mkdtemp(join(tmpdir(), "brand-herr-"));
  await cp(FIX, dir, { recursive: true });
  if (herramientas !== undefined) await writeFile(join(dir, "herramientas.md"), herramientas);
  return loadBrandKit(dir);
}
const base = { hookPattern: "mistake", format: "talking_head", angle: "myth_busting" } as const;


describe("C1 brand/herramientas.md", () => {
  it("is optional free text: missing changes nothing, present is loaded, marks are counted", async () => {
    expect((await kitWith()).herramientas).toBeUndefined();
    const kit = await kitWith(HERR);
    expect(kit.herramientas).toContain("Perplexity");
    expect(isKitReady(kit)).toBe(true);
    const marked = await kitWith("- <<COMPLETAR: algo>>\n");
    expect(marked.placeholdersLeft).toContainEqual({ file: "herramientas.md", count: 1 });
  });

  it("goes into the script prompt for tip slots only, and the carousel prompt for tool pillars and infografia", async () => {
    const kit = await kitWith(HERR);
    const pillar = kit.pillars[0]!;
    expect(buildScriptRequest(kit, pillar, null, { ...base, mix: "tip" }).prompt).toContain("Fireflies");
    expect(buildScriptRequest(kit, pillar, null, { ...base, mix: "historia" }).prompt).not.toContain("Fireflies");
    const tool = { ...pillar, id: "herramientas-ia" };
    const other = { ...pillar, id: "ia-propiedad-horizontal" };
    expect(buildCarouselRequest(kit, tool, null, {}).prompt).toContain("Fireflies");
    expect(buildCarouselRequest(kit, other, null, {}).prompt).not.toContain("Fireflies");
    expect(buildCarouselRequest(kit, other, null, {}, { structure: "infografia" }).prompt).toContain("Fireflies");
  });
});

describe("C2 naming real tools is allowed and required in tips", () => {
  it("script tip and carousel prompts require a named tool plus an action and forbid vague category names", async () => {
    const kit = await completeKit();
    const tip = buildScriptRequest(kit, kit.pillars[0]!, null, { ...base, mix: "tip" }).system;
    const carousel = buildCarouselSystemPrompt("infografia");
    for (const text of [tip, carousel]) {
      expect(text).toContain("ChatGPT");
      expect(text).toContain("NotebookLM");
      expect(text).toContain("chat de IA");
      expect(text).toMatch(/specific tool/i);
    }
  });
  it("the carousel visuals rule restricts only claims about the owner's clients and results", () => {
    const p = buildCarouselSystemPrompt();
    expect(p).not.toContain("Do not make up products, clients or features.");
    expect(p).toMatch(/third-party tools/i);
    expect(p).toMatch(/owner's own clients/i);
  });
});

describe("C3 vague tool rows are rejected (retryable)", () => {
  it("infografia: fewer than half the rows naming a tool, or a vague row, gives vague_tools", async () => {
    const kit = await kitWith(HERR);
    const ctx = carouselValidationContext(kit);
    const vague = validCarouselFor("infografia", { slides: [slides.infographic({ items: ["Redactar y resumir: chat de IA", "Investigar: buscador con IA", "Automatizar: un automatizador", "Diseñar: una herramienta"] })] });
    expect(validateCarousel(vague, ctx).errors.map((e) => e.code)).toContain("vague_tools");
    const good = validCarouselFor("infografia", { slides: [slides.infographic({ items: ["Claude: resume un PDF largo en 5 puntos", "Perplexity: investiga con fuentes citadas", "NotebookLM: estudia 20 documentos a la vez", "Fireflies: graba y resume tus reuniones"] })] });
    expect(validateCarousel(good, ctx).errors.map((e) => e.code)).not.toContain("vague_tools");
  });
  it("applies to the tool pillars' lists but not to other pillars", async () => {
    const kit = await kitWith(HERR);
    const ctx = carouselValidationContext(kit);
    const vagueList = slides.list({ items: ["Un chat de IA para todo", "Una herramienta para resumir", "Un automatizador de tareas"] });
    const withList = (pillar: string) => validCarousel({ pillar, slides: [...validCarousel().slides.slice(0, 3), vagueList, ...validCarousel().slides.slice(4)] });
    expect(validateCarousel(withList("herramientas-ia"), ctx).errors.map((e) => e.code)).toContain("vague_tools");
    expect(validateCarousel(withList(kit.pillars[0]!.id === "herramientas-ia" ? kit.pillars[1]!.id : kit.pillars[0]!.id), ctx).errors.map((e) => e.code)).not.toContain("vague_tools");
  });
});

describe("C4 infographic rows", () => {
  it("allow 70 characters and render the tool name bold before the colon", () => {
    expect(MAX_INFO_ROW_CHARS).toBe(70);
    const html = premiumSlideHtml(slides.infographic({ items: ["Claude: resume un PDF largo en cinco puntos clave", "Sin dos puntos aquí"] }), { index: 0, total: 1 } as never);
    expect(html).toContain("<b>Claude</b>: resume un PDF largo en cinco puntos clave");
    expect(html).toContain("Sin dos puntos aquí");
  });
});

describe("C5 no repeated topics", () => {
  it("passes recent titles to the prompts and rejects a carousel whose title repeats one (case/accent-insensitive)", async () => {
    const kit = await completeKit();
    const p = buildCarouselRequest(kit, kit.pillars[0]!, null, {}, { recentTitles: ["Cómo responder rápido", "Otro tema"] }).prompt;
    expect(p).toContain("do not repeat these topics or titles");
    expect(p).toContain("Cómo responder rápido");
    const s = buildScriptRequest(kit, kit.pillars[0]!, null, base, { recentTitles: ["Guion viejo"] }).prompt;
    expect(s).toContain("Guion viejo");
    const ctx = { ...carouselValidationContext(kit), recentTitles: ["AUTOMATIZA LO REPETITIVO"] };
    expect(validateCarousel(validCarousel({ title: "Automatizá lo repetitivo" }), ctx).errors.map((e) => e.code)).toContain("repeated_topic");
    expect(validateCarousel(validCarousel({ title: "Algo nuevo" }), ctx).errors.map((e) => e.code)).not.toContain("repeated_topic");
  });
});
