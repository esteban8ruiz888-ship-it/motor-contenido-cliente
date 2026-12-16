import { cp, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadBrandKit } from "../../src/brand/load.ts";

const FIX = join(import.meta.dirname, "..", "fixtures", "brand");
const REAL = join(import.meta.dirname, "..", "..", "brand");

async function tweakedKit(file: string, content: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "brand-"));
  await cp(join(FIX, "complete"), dir, { recursive: true });
  await writeFile(join(dir, file), content);
  return dir;
}

describe("loadBrandKit", () => {
  it("parses pillars with all fields", async () => {
    const kit = await loadBrandKit(join(FIX, "complete"));
    expect(kit.pillars).toHaveLength(2);
    expect(kit.pillars[0]).toEqual({
      id: "herramientas-ia",
      name: "Herramientas de IA",
      stage: "awareness",
      audience: "Emprendedores que recién empiezan con IA",
      promise: "Ahorrar horas con una herramienta concreta",
      angles: ["Demo de una herramienta en una tarea real", "Tres herramientas gratis para ventas"],
    });
    expect(kit.pillars[1]?.stage).toBe("conversion");
  });

  it("parses offers with all fields", async () => {
    const kit = await loadBrandKit(join(FIX, "complete"));
    expect(kit.offers).toEqual([
      { id: "curso-ia", name: "Curso de IA", type: "curso", cta: "comment_keyword", keyword: "CURSO", link: "https://example.com/curso" },
      { id: "saas-generico", name: "SaaS", type: "saas", cta: "link_in_bio", keyword: "APP", link: "https://example.com/app" },
    ]);
  });

  it("parses voice, proof and lessons", async () => {
    const kit = await loadBrandKit(join(FIX, "complete"));
    expect(kit.voice).toContain("frases cortas");
    expect(kit.proof).toEqual(["Dicté un taller de IA para 40 personas", "Construí una automatización que ahorra 5 horas semanales"]);
    expect(kit.lessons).toEqual([
      { date: "2026-01-10", scope: "hook", rule: 'No abrir con "Hola a todos"', evidence: "Retención bajó 30 % en tres reels" },
      { date: "2026-02-03", scope: "cta", rule: "Pedir una sola acción por video", evidence: "Los CTA dobles tuvieron menos comentarios" },
    ]);
  });

  it("counts remaining placeholders per file", async () => {
    const complete = await loadBrandKit(join(FIX, "complete"));
    expect(complete.placeholdersLeft.every((p) => p.count === 0)).toBe(true);
    const kit = await loadBrandKit(join(FIX, "placeholders"));
    const counts = Object.fromEntries(kit.placeholdersLeft.map((p) => [p.file, p.count]));
    expect(counts).toEqual({ "voice.md": 2, "pillars.md": 3, "offers.md": 1, "proof.md": 2, "lessons.md": 0 });
  });

  it("throws a clear error naming a missing file", async () => {
    await expect(loadBrandKit(join(FIX, "missing"))).rejects.toThrow(/proof\.md/);
  });

  it("rejects an invalid funnel stage", async () => {
    const dir = await tweakedKit(
      "pillars.md",
      "## p-uno — Uno\nEtapa del embudo: viral\nPara quién: a\nPromesa: b\nÁngulos de ejemplo:\n- c\n",
    );
    await expect(loadBrandKit(dir)).rejects.toThrow(/pillars\.md.*p-uno.*Etapa del embudo/s);
  });

  it("rejects an invalid CTA", async () => {
    const dir = await tweakedKit(
      "offers.md",
      "## o-uno — Uno\nTipo: curso\nCTA: gritar\nPalabra clave: X\nEnlace: y\n",
    );
    await expect(loadBrandKit(dir)).rejects.toThrow(/offers\.md.*o-uno.*CTA/s);
  });

  it("rejects an offer with an invalid type", async () => {
    const dir = await tweakedKit(
      "offers.md",
      "## o-uno — Uno\nTipo: regalo\nCTA: none\nPalabra clave: X\nEnlace: y\n",
    );
    await expect(loadBrandKit(dir)).rejects.toThrow(/offers\.md.*Tipo/s);
  });

  it("accepts a service offer", async () => {
    const dir = await tweakedKit(
      "offers.md",
      "## o-uno — Uno\nTipo: servicio\nCTA: comment_keyword\nPalabra clave: X\nEnlace: y\n",
    );
    const kit = await loadBrandKit(dir);
    expect(kit.offers.map((o) => o.type)).toEqual(["servicio"]);
  });

  it("rejects a malformed lesson line", async () => {
    const dir = await tweakedKit("lessons.md", "# L\n\n## Reglas\n\n- esto no tiene formato\n");
    await expect(loadBrandKit(dir)).rejects.toThrow(/lessons\.md/);
  });

  it("loads the real brand/ directory without throwing", async () => {
    const kit = await loadBrandKit(REAL);
    expect(kit.pillars.length).toBeGreaterThanOrEqual(3);
    expect(kit.pillars.length).toBeLessThanOrEqual(5);
    expect(kit.offers.length).toBeGreaterThan(0);
    expect(kit.placeholdersLeft.every((p) => p.count >= 0)).toBe(true);
  });
});
