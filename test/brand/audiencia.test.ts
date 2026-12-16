import { cp, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadBrandKit, parseAudiencia, PLACEHOLDER_MARK } from "../../src/brand/load.ts";

const FIX = join(import.meta.dirname, "..", "fixtures", "brand");
const REAL = join(import.meta.dirname, "..", "..", "brand");

async function kitWith(file: string, content: string | null): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "brand-aud-"));
  await cp(join(FIX, "complete"), dir, { recursive: true });
  if (content === null) await rm(join(dir, file));
  else await writeFile(join(dir, file), content);
  return dir;
}

const ONE = (extra = "") =>
  `## pn — Negocio\nQuiénes son: dueños\nEscenas de dolor:\n- una escena\nDeseos:\n- un deseo\nMiedos y objeciones:\n- "una objeción"\nCómo hablan: "no doy abasto"\n${extra}\n## Ángulos de venta\n- dolor: una escena que duele.\n`;

describe("parseAudiencia", () => {
  it("parses audiences with all fields and the sales angles", async () => {
    const kit = await loadBrandKit(join(FIX, "complete"));
    expect(kit.audiences).toHaveLength(2);
    expect(kit.audiences[0]).toEqual({
      id: "pequeno-negocio",
      name: "Dueños de negocios pequeños",
      who: "tiendas, ferreterías, restaurantes. El dueño atiende el WhatsApp él mismo.",
      scenes: [
        "Son las 10 de la noche y sigue contestando por WhatsApp si tienen domicilio.",
        "Un cliente escribió a las 7 de la tarde, nadie le contestó y le compró a la competencia.",
        "Pasa la mañana del lunes comparando listas de precios de los proveedores.",
      ],
      desires: ["Que el negocio venda aunque él no esté pegado al celular.", "Tener tiempo para su familia."],
      objections: ['"Eso es para empresas grandes, no para mí."', '"Debe ser carísimo."', '"Yo no sé nada de tecnología."'],
      voice: '"no doy abasto", "todo pasa por mí", "se me fue la venta".',
    });
    // Bullets of one label never leak into the next label's list.
    expect(kit.audiences[1]?.scenes).toHaveLength(2);
    expect(kit.audiences[1]?.desires).toHaveLength(1);
    expect(kit.salesAngles.map((a) => a.id)).toEqual(["dolor", "deseo", "plata", "objecion", "caso-real"]);
    expect(kit.salesAngles[0]?.description).toBe("una escena del día que duele.");
  });

  it("a kit without audiencia.md still loads, with no audiences and no placeholders", async () => {
    const kit = await loadBrandKit(await kitWith("audiencia.md", null));
    expect(kit.audiences).toEqual([]);
    expect(kit.salesAngles).toEqual([]);
    expect(kit.placeholdersLeft.map((p) => p.file)).not.toContain("audiencia.md");
  });

  it("counts placeholders only when the file has the mark", async () => {
    const dir = await kitWith("audiencia.md", ONE().replace("un deseo", `${PLACEHOLDER_MARK}: deseo>>`));
    const kit = await loadBrandKit(dir);
    expect(kit.placeholdersLeft.find((p) => p.file === "audiencia.md")?.count).toBe(1);
  });

  it("rejects a malformed heading", () => {
    expect(() => parseAudiencia("## sin-guion Nombre\n")).toThrow(/audiencia\.md.*encabezado inválido/);
  });

  it("rejects an audience with no scenes, naming the file, the section and the field", () => {
    const text = ONE().replace("Escenas de dolor:\n- una escena\n", "Escenas de dolor:\n");
    expect(() => parseAudiencia(text)).toThrow(/audiencia\.md.*"pn".*Escenas de dolor/s);
  });

  it("rejects missing objections and a missing voice line", () => {
    expect(() => parseAudiencia(ONE().replace('- "una objeción"\n', ""))).toThrow(/Miedos y objeciones/);
    expect(() => parseAudiencia(ONE().replace('Cómo hablan: "no doy abasto"\n', ""))).toThrow(/Cómo hablan/);
  });

  it("rejects an uppercase id and duplicated audience ids", () => {
    expect(() => parseAudiencia(ONE().replace("## pn", "## PN"))).toThrow(/id/);
    expect(() => parseAudiencia(ONE().split("## Ángulos")[0]! + ONE())).toThrow(/duplicado/);
  });

  it("requires the sales angles section when there are audiences, with well-formed bullets", () => {
    expect(() => parseAudiencia(ONE().split("## Ángulos")[0]!)).toThrow(/Ángulos de venta/);
    expect(() => parseAudiencia(ONE().replace("- dolor: una escena que duele.", "- dolor sin descripcion"))).toThrow(/Ángulos de venta.*dolor sin descripcion/s);
    expect(() => parseAudiencia(ONE() + "- dolor: otra vez.\n")).toThrow(/duplicado/);
  });

  it("an empty file yields nothing", () => {
    expect(parseAudiencia("# Audiencia\n\nSolo texto.\n")).toEqual({ audiences: [], salesAngles: [] });
  });

  it.skip("the real brand/audiencia.md parses: 3 audiences and 7 angles", async () => {
    const kit = await loadBrandKit(REAL);
    expect(kit.audiences.map((a) => a.id)).toEqual(["pequeno-negocio", "empresa", "administrador-ph"]);
    expect(kit.audiences.every((a) => a.scenes.length >= 3 && a.objections.length >= 3)).toBe(true);
    expect(kit.salesAngles).toHaveLength(7);
  });
});
