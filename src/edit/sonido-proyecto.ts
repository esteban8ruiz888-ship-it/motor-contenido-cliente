import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import type { EstiloVideo } from "./style.ts";

// The sound the owner chose for ONE video (music, how loud, effects on or off). It lives in the project's `manifest.json`
// under `sonido`, and the sound pass reads it: nothing else decides it. A video without that block sounds as it always did.

export type Volumen = "baja" | "media" | "alta";
export const VOLUMENES: readonly Volumen[] = ["baja", "media", "alta"];

/** How far under the voice the music sits. The style allows 10 to 14 dB (it is never louder than 10 nor quieter than 14). */
export const NIVEL_DB_POR_VOLUMEN: Record<Volumen, number> = { baja: 14, media: 12, alta: 10 };

export type MusicaElegida = { modo: "estilo" } | { modo: "sintetizada" } | { modo: "ninguna" } | { modo: "archivo"; archivo: string };

export interface SonidoProyecto {
  musica: MusicaElegida;
  /** null = the loudness the style says. */
  volumen: Volumen | null;
  efectos: boolean;
}

/** Where the client keeps their music, inside the brand folder. The style's own default (`sonido.musica.carpeta`) points at the same place. */
export const CARPETA_MUSICA = ["recursos", "musica"] as const;

const EXTENSIONES_AUDIO = [".mp3", ".wav", ".m4a", ".aac", ".flac", ".ogg"];

/** A plain file name with an audio extension: no folders, no «..», nothing a path could be built from. */
export function esNombreDeMusica(nombre: string): boolean {
  if (nombre === "" || nombre.startsWith(".") || /[\\/\0]/.test(nombre)) return false;
  const l = nombre.toLowerCase();
  return EXTENSIONES_AUDIO.some((e) => l.endsWith(e));
}

const obj = (x: unknown): Record<string, unknown> => (typeof x === "object" && x !== null && !Array.isArray(x) ? (x as Record<string, unknown>) : {});

/** The `sonido` block of a parsed `manifest.json`, or null when the owner chose nothing. What cannot be understood falls back to «lo que dice el estilo». */
export function sonidoDeManifest(manifest: unknown): SonidoProyecto | null {
  const bloque = obj(manifest).sonido;
  if (typeof bloque !== "object" || bloque === null || Array.isArray(bloque)) return null;
  const s = obj(bloque);
  const m = obj(s.musica);
  let musica: MusicaElegida = { modo: "estilo" };
  if (m.modo === "sintetizada" || m.modo === "ninguna") musica = { modo: m.modo };
  else if (m.modo === "archivo" && typeof m.archivo === "string" && esNombreDeMusica(m.archivo)) musica = { modo: "archivo", archivo: m.archivo };
  const volumen = VOLUMENES.find((v) => v === s.volumen) ?? null;
  return { musica, volumen, efectos: s.efectos !== false };
}

export async function leerSonidoDelProyecto(dir: string): Promise<SonidoProyecto | null> {
  try {
    return sonidoDeManifest(JSON.parse(await readFile(join(dir, "manifest.json"), "utf8")));
  } catch {
    return null;
  }
}

/** The audio files of the client's music folder, by name; no folder is no music (not an error). */
export async function listarMusicaDelCliente(carpeta: string): Promise<string[]> {
  const nombres = await readdir(carpeta).catch(() => [] as string[]);
  return nombres.filter(esNombreDeMusica).sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()));
}

/** What the sound pass is given for the music: the same values `--musica <archivo>`, `--sin-musica` and `--musica estilo` carry. */
export function entradaDeSonido(s: SonidoProyecto, carpeta: string): { musica?: string; sinMusica?: boolean } {
  if (s.musica.modo === "ninguna") return { sinMusica: true };
  if (s.musica.modo === "archivo") return { musica: join(carpeta, s.musica.archivo) };
  // «estilo» and «sintetizada» both forget a file chosen earlier; the synthesized one is forced through the style (`aplicarSonidoAlEstilo`).
  return { musica: "estilo" };
}

/** The style with the owner's sound applied: a copy, the original is not touched. Everything the pass plans and mixes reads it from here. */
export function aplicarSonidoAlEstilo(estilo: EstiloVideo, s: SonidoProyecto): EstiloVideo {
  const e = structuredClone(estilo);
  if (s.musica.modo === "sintetizada") e.sonido.musica.modo = "sintetizada";
  if (s.volumen !== null) e.sonido.musica.nivelDb = NIVEL_DB_POR_VOLUMEN[s.volumen];
  if (!s.efectos) {
    e.sonido.efectos.cortes.modo = "ninguno";
    e.sonido.efectos.gancho = false;
    e.sonido.efectos.cifra = false;
  }
  return e;
}
