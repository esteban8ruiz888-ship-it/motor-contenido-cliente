import { createHash } from "node:crypto";
import { readFile, rename, stat, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { z } from "zod";
import type { LienzoUnion } from "./ensamble.ts";
import { resolveCamaraDeLado, resolveTomasTipos } from "./take.ts";
import { cargarVocabularioProyecto } from "./vocabulario.ts";

/**
 * What the cut plan was built from. `plan-cortes.json` (and everything after it) is only good for the inputs it was made
 * with: the takes, what the person marked each one as («Hablando» / «Casa»), the answer to «¿grabaste con la cámara de
 * lado?», the proper names, the language and the canvas of the style. A fingerprint of all that is kept next to the plan
 * (`plan-cortes.entradas.json`); when it no longer matches, the plan is stale and the cuts are made again instead of
 * being resumed. Without this a failed edit kept failing with the same error after the person fixed the marks.
 */
export const ENTRADAS_CORTE_JSON = "plan-cortes.entradas.json";

const PARTES = ["tomas", "tipos", "lado", "nombres", "idioma", "lienzo"] as const;
export type ParteDeEntrada = (typeof PARTES)[number];

const EntradasSchema = z.object({
  version: z.literal(1),
  huella: z.string(),
  /** `cierre` is only there when the video carries the closing card's tail: a project with no card keeps the fingerprint it always had. */
  partes: z.object({ tomas: z.string(), tipos: z.string(), lado: z.string(), nombres: z.string(), idioma: z.string(), lienzo: z.string(), cierre: z.string().optional() }),
});
export type EntradasDeCorte = z.infer<typeof EntradasSchema>;

const sha = (v: unknown) => createHash("sha256").update(JSON.stringify(v)).digest("hex").slice(0, 16);
const ordenado = <T>(o: Record<string, T>): [string, T][] => Object.entries(o).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));

/** The fingerprint of the inputs as they are now. Takes are told apart by file name and size, so a project restored under another folder keeps its plan. */
export async function entradasDeCorte(a: {
  dir: string;
  scriptId: string;
  outRoot: string;
  /** Every take the person gave, in order. */
  tomas: readonly string[];
  idioma: string;
  /** File name of the voice model: another model hears other words. */
  modelo?: string;
  lienzo?: LienzoUnion | undefined;
  /** Seconds the cut video is made longer for the closing card (0 or nothing: no card). */
  colaCierreS?: number | undefined;
}): Promise<EntradasDeCorte> {
  const tomas = await Promise.all(a.tomas.map(async (t) => [basename(t), (await stat(t).catch(() => null))?.size ?? null] as const));
  const tipos = await resolveTomasTipos({ scriptId: a.scriptId, outRoot: a.outRoot }).catch(() => ({}) as Record<string, string>);
  const lado = await resolveCamaraDeLado({ scriptId: a.scriptId, outRoot: a.outRoot }).catch(() => null);
  let nombres: unknown = null;
  try {
    const v = cargarVocabularioProyecto(a.dir);
    nombres = { nombres: v.nombres, correcciones: ordenado(v.correcciones) };
  } catch {
    // a broken vocabulary is reported by the transcriber, not here
  }
  const partes = {
    tomas: sha(tomas),
    tipos: sha(ordenado(Object.fromEntries(Object.entries(tipos).map(([ruta, tipo]) => [basename(ruta), tipo])))),
    lado: sha(lado ? { defecto: lado.defecto, porToma: ordenado(lado.porToma) } : null),
    nombres: sha(nombres),
    idioma: sha([a.idioma, a.modelo ?? ""]),
    lienzo: sha(a.lienzo ? [a.lienzo.ancho, a.lienzo.alto, a.lienzo.fps] : null),
  };
  const cola = a.colaCierreS !== undefined && a.colaCierreS > 0 ? a.colaCierreS : 0;
  if (cola === 0) return { version: 1, huella: sha(PARTES.map((p) => partes[p])), partes };
  const cierre = sha(["cierre", cola]);
  return { version: 1, huella: sha([...PARTES.map((p) => partes[p]), cierre]), partes: { ...partes, cierre } };
}

/** The fingerprint kept with the plan, or null when there is none (a plan made before fingerprints existed is left alone). */
export async function leerEntradasDeCorte(dir: string): Promise<EntradasDeCorte | null> {
  try {
    return EntradasSchema.parse(JSON.parse(await readFile(join(dir, ENTRADAS_CORTE_JSON), "utf8")));
  } catch {
    return null;
  }
}

export async function escribirEntradasDeCorte(dir: string, e: EntradasDeCorte): Promise<void> {
  const tmp = join(dir, `${ENTRADAS_CORTE_JSON}.tmp`);
  await writeFile(tmp, `${JSON.stringify(e, null, 2)}\n`);
  await rename(tmp, join(dir, ENTRADAS_CORTE_JSON));
}

const EN_PALABRAS: Record<ParteDeEntrada, string> = {
  tomas: "las tomas",
  tipos: "lo que marcaste como «Hablando» o «Casa»",
  lado: "la respuesta a «¿grabaste con la cámara de lado?»",
  nombres: "los nombres propios",
  idioma: "el idioma de la voz",
  lienzo: "el tamaño del video del estilo",
};

/** What is different between the inputs the plan was made with and the ones of now, in plain words. Empty: the plan still holds. */
export function cambiosDeEntradas(antes: EntradasDeCorte | null, ahora: EntradasDeCorte): string[] {
  if (antes === null || antes.huella === ahora.huella) return [];
  const cierre = (antes.partes.cierre ?? "") !== (ahora.partes.cierre ?? "") ? ["la tarjeta de cierre de «Mi marca»"] : [];
  return [...PARTES.filter((p) => antes.partes[p] !== ahora.partes[p]).map((p) => EN_PALABRAS[p]), ...cierre];
}

/** «a», «a y b», «a, b y c». */
export function enumerar(cosas: readonly string[]): string {
  if (cosas.length <= 1) return cosas[0] ?? "";
  return `${cosas.slice(0, -1).join(", ")} y ${cosas[cosas.length - 1]}`;
}
