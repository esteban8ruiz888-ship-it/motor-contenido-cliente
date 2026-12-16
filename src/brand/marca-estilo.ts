import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import type { EstiloVideo } from "../edit/style.ts";

// The part of «Mi marca» the style resolver needs: the saved look and how it lays over a style. It imports only types
// from the style module, so `style.ts` can use it without a cycle.

export const MARCA_JSON = "marca.json";

const Hex = z.string().regex(/^#[0-9A-Fa-f]{6}$/, "tiene que ser un color como #FFFFFF");

export const FuenteMarcaSchema = z.object({ familia: z.string().min(1), archivo: z.string().min(1), peso: z.number().int().min(100).max(900) }).strict();
export type FuenteMarca = z.infer<typeof FuenteMarcaSchema>;

export const MarcaSchema = z
  .object({
    version: z.literal(1),
    /** None (only the logo was loaded) or 2 to 4: principal, de apoyo, del texto (optional) and de la palabra que dices (optional). */
    colores: z.array(Hex).max(4).refine((c) => c.length !== 1, { message: "tienen que ser al menos 2 colores" }),
    fuente: FuenteMarcaSchema.nullable(),
    logo: z.string().regex(/^logo\.(png|jpg|webp)$/).nullable(),
  })
  .strict();
export type Marca = z.infer<typeof MarcaSchema>;

export function parseMarca(json: unknown, archivo = `brand/${MARCA_JSON}`): Marca {
  const r = MarcaSchema.safeParse(json);
  if (r.success) return r.data;
  throw new Error(`${archivo} no es válido: ${r.error.issues.slice(0, 4).map((i) => `${i.path.join(".") || "(raíz)"}: ${i.message}`).join("; ")}`);
}

/** The saved brand look, or null when there is none (or it does not read: a broken file must never stop an edit). */
export async function cargarMarca(brandDir: string): Promise<Marca | null> {
  try {
    return parseMarca(JSON.parse(await readFile(join(brandDir, MARCA_JSON), "utf8")));
  } catch {
    return null;
  }
}

/** A file with every weight: the titles are drawn heavier than the subtitles. */
const esVariable = (archivo: string): boolean => /Variable|\[wght\]/.test(archivo);

/**
 * The style with the brand over it: principal and support colours on the graphics, the letter on subtitles and titles,
 * the text colour and the colour of the word being said. Pure. Only what the brand says changes; the rest stays.
 */
export function aplicarMarca(estilo: EstiloVideo, marca: Marca): EstiloVideo {
  const e = structuredClone(estilo);
  const [principal, apoyo, texto, palabra] = marca.colores;
  if (principal !== undefined) e.graficos.acento.principal = principal;
  if (apoyo !== undefined) e.graficos.acento.lujo = apoyo;
  if (texto !== undefined) {
    e.graficos.texto = texto;
    e.subtitulos.color = texto;
  }
  if (palabra !== undefined) {
    if (e.subtitulos.palabraActiva) e.subtitulos.palabraActiva.color = palabra;
    if (e.subtitulos.acento) e.subtitulos.acento.color = palabra;
  }
  if (marca.fuente) {
    const { familia, archivo, peso } = marca.fuente;
    e.subtitulos.tipografia = { ...e.subtitulos.tipografia, familia, archivo, peso };
    const pesada = { familia, archivo, peso: esVariable(archivo) ? 800 : peso, cursiva: false };
    e.graficos.gancho.pesada = pesada;
    e.graficos.cifra.pesada = pesada;
  }
  return e;
}
