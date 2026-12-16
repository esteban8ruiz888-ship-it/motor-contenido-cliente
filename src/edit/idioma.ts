import { readFile } from "node:fs/promises";
import { join } from "node:path";

/** The languages the person can pick for a video's voice: the code goes to whisper `-l`. */
export const IDIOMAS: readonly { id: string; nombre: string }[] = [
  { id: "es", nombre: "Español" },
  { id: "en", nombre: "Inglés" },
  { id: "pt", nombre: "Portugués" },
  { id: "auto", nombre: "Que lo detecte solo" },
];

/** The language chosen for this video (`idioma` in `proyecto.json`), or null when none was chosen: then `WHISPER_LANG` (Spanish by default) applies. */
export async function idiomaDelProyecto(dir: string): Promise<string | null> {
  try {
    const json = JSON.parse(await readFile(join(dir, "proyecto.json"), "utf8")) as { idioma?: unknown };
    return typeof json.idioma === "string" && IDIOMAS.some((i) => i.id === json.idioma) ? json.idioma : null;
  } catch {
    return null;
  }
}
