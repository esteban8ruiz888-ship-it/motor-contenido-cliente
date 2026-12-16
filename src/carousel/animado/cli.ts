import { readFileSync, statSync } from "node:fs";
import type { Client } from "@libsql/client";
import { loadBrandKit } from "../../brand/load.ts";
import { getCarousel } from "../../db/repo.ts";
import { editConfigFromEnv, type EditConfig } from "../../edit/config.ts";
import { resolveHyperframes } from "../../edit/hyperframes.ts";
import { createRunProcess, type RunProcess } from "../../edit/proc.ts";
import { loadCarouselConfig } from "../config.ts";
import { animarCarrusel, elegirEstiloCarrusel, SIN_ESTILO, type AnimadoResultado } from "./animar.ts";
import { parseStoredCarousel } from "./stored.ts";

export interface OpcionesAnimar {
  id: string;
  estilo: string | undefined;
  /** true = `--con-sonido`, false = `--sin-sonido`, undefined = what the style says. */
  sonido: boolean | undefined;
  rehacer: boolean;
}

export const CIERRE = "Revísalas en el panel (Carruseles). Esto no publica nada.";

/** The `--animar` flags, checked. */
export function leerOpcionesAnimar(v: { animar?: string; estilo?: string; "con-sonido"?: boolean; "sin-sonido"?: boolean; rehacer?: boolean }): { ok: true; opciones: OpcionesAnimar } | { ok: false; error: string } {
  const id = v.animar?.trim();
  if (!id) return { ok: false, error: "Falta el id del carrusel. Ejemplo: pnpm carousel --animar <id> (el id sale en el panel o cuando se guarda el carrusel)." };
  if (v["con-sonido"] && v["sin-sonido"]) return { ok: false, error: "Elige uno: --con-sonido o --sin-sonido, no los dos." };
  const sonido = v["con-sonido"] ? true : v["sin-sonido"] ? false : undefined;
  return { ok: true, opciones: { id, estilo: v.estilo?.trim() || undefined, sonido, rehacer: v.rehacer ?? false } };
}

const seg = (n: number) => String(Math.round(n * 10) / 10).replace(".", ",");
const kb = (b: number) => `${Math.max(1, Math.round(b / 1024))} KB`;
const NOMBRE: Record<string, string> = { portada: "portada", "titulo-cuerpo": "título y texto", lista: "lista", cifra: "cifra", comparar: "antes y después", fija: "imagen fija" };

/** What the command prints, in plain Spanish. */
export function lineasResultado(r: AnimadoResultado): string[] {
  if (r.estado === "rechazado" || r.estado === "sin-herramientas") return [r.motivo ?? "No pude animar el carrusel."];
  const out: string[] = [];
  for (const l of r.laminas) {
    if (l.error) out.push(`Lámina ${l.n}: no se pudo animar (${l.error})`);
    else if (l.diseno === "fija") out.push(`Lámina ${l.n}: se queda como imagen fija (${l.motivoFija ?? "sin animación"}); listo, ${seg(l.duracionS ?? 0)} s, ${kb(l.bytes ?? 0)}`);
    else out.push(`Lámina ${l.n} (${NOMBRE[l.diseno]}): listo, ${seg(l.duracionS ?? 0)} s, ${kb(l.bytes ?? 0)}${l.sinSonido ? " · quedó sin sonido (mira el aviso de abajo)" : ""}`);
  }
  if (r.hechasAhora < r.laminas.filter((l) => !l.error).length) out.push(`${r.laminas.filter((l) => !l.error).length - r.hechasAhora} ya estaban hechas y no cambiaron (para rehacerlas: --rehacer).`);
  for (const a of r.avisos) out.push(`Aviso: ${a}`);
  out.push(`Carpeta: ${r.carpeta}`);
  out.push(CIERRE);
  return out;
}

const isFile = (p: string) => {
  try {
    return statSync(p).isFile();
  } catch {
    return false;
  }
};
const readText = (p: string) => {
  try {
    return readFileSync(p, "utf8");
  } catch {
    return null;
  }
};

/** «tu.marca» → «@tu.marca». */
export const conArroba = (h: string): string => (h.startsWith("@") ? h : `@${h}`);

/**
 * Animates a saved carousel by id: reads the row, the brand proof, `carrusel.json` and the style, then runs the
 * orchestrator. A missing style (and nothing asked) or a broken row is a plain error; nothing is written then.
 */
export async function animarGuardado(
  db: Client,
  o: { id: string; estilo?: string | undefined; sonido?: boolean | undefined; rehacer?: boolean; brandDir?: string; configEstilo?: string | undefined; conLimite?: boolean },
  inject: { run?: RunProcess; config?: EditConfig } = {},
): Promise<AnimadoResultado> {
  const row = await getCarousel(db, o.id);
  if (!row) throw new Error(`No encuentro el carrusel «${o.id}». Revisa el id en el panel.`);
  if (!row.outDir) throw new Error("Ese carrusel no tiene carpeta de imágenes; vuelve a dibujarlo antes de animarlo.");
  const stored = parseStoredCarousel(row.slidesJson);
  if (!stored) throw new Error("No pude leer las láminas guardadas de ese carrusel.");
  const brandDir = o.brandDir ?? "brand";
  const cconf = await loadCarouselConfig(brandDir);
  const config = inject.config ?? editConfigFromEnv();
  const elegido = await elegirEstiloCarrusel({ arg: o.estilo, configEstilo: o.configEstilo ?? cconf.animado.estilo, config, isFile });
  if (elegido.origen === "defecto") throw new Error(SIN_ESTILO);
  const brand = await loadBrandKit(brandDir);
  const run = inject.run ?? createRunProcess();
  const tool = resolveHyperframes({ platform: process.platform, env: process.env, nodeBin: process.execPath, isFile, readText });
  return animarCarrusel(
    { run, tool, config, now: () => new Date() },
    {
      outDir: row.outDir,
      slides: stored.slides,
      pillar: stored.pillar,
      keyword: stored.keyword,
      handle: conArroba(cconf.handle),
      accents: cconf.accents,
      estilo: elegido.estilo,
      estiloNombre: elegido.nombre,
      proof: brand.proof,
      conSonido: o.sonido ?? elegido.estilo.carrusel.sonido.modo === "completo",
      rehacer: o.rehacer ?? false,
      ...(o.conLimite ? { limiteS: cconf.animado.limiteMin * 60 } : {}),
    },
  );
}

/** The daily run's summary of an animation: how many slides, how many stay pictures, or why there are none. */
export function resumenDiario(r: AnimadoResultado): { hechas: number; fijas: number; pendientes?: number; error?: string } {
  if (r.estado === "rechazado" || r.estado === "sin-herramientas") return { hechas: 0, fijas: 0, error: r.motivo ?? "no se pudo" };
  const listas = r.laminas.filter((l) => l.error === null);
  const pendientes = r.pendientes > 0 ? { pendientes: r.pendientes } : {};
  if (listas.length === 0 && r.pendientes === 0) return { hechas: 0, fijas: 0, error: r.laminas[0]?.error ?? "no se pudo animar ninguna lámina" };
  return { hechas: listas.length, fijas: listas.filter((l) => l.diseno === "fija").length, ...pendientes };
}

/** What the daily run calls after writing its carousel, when `carrusel.json` turns the animation on. */
export function animadorDiario(db: Client, brandDir = "brand"): (a: { carouselId: string; outDir: string }) => Promise<{ hechas: number; fijas: number; pendientes?: number; error?: string }> {
  return async ({ carouselId }) => {
    try {
      // The daily run has a time budget (`animado.limiteMin` in carrusel.json); a manual --animar does not.
      return resumenDiario(await animarGuardado(db, { id: carouselId, brandDir, conLimite: true }));
    } catch (err) {
      const m = err instanceof Error ? err.message : String(err);
      return { hechas: 0, fijas: 0, error: m === SIN_ESTILO ? "todavía no tienes un estilo de video" : m };
    }
  };
}
