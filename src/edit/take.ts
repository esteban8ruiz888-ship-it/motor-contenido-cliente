import { existsSync } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { basename, isAbsolute, join, relative, resolve } from "node:path";
import { z } from "zod";
import type { AjusteLado, CamaraDeLado } from "./ensamble.ts";

/** `tipo` lets the manifest say that a take is someone talking or support footage, whatever its transcription says. */
const ManifestSchema = z.object({ takes: z.array(z.object({ path: z.string(), tipo: z.string().optional() })) });
const LadoSchema = z.object({ camaraDeLado: z.unknown().optional(), takes: z.array(z.object({ path: z.string(), camaraDeLado: z.unknown().optional() })).default([]) });

const NO_TAKE = "No hay una toma para este guion. Indica el archivo con --toma <archivo>.";

async function exists(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isFile();
  } catch {
    return false;
  }
}

const dentroDe = (carpeta: string, ruta: string) => {
  const r = relative(resolve(carpeta), resolve(ruta));
  return r !== "" && !r.startsWith("..") && !isAbsolute(r);
};

/**
 * A project restored under another name (or copied) can keep takes pointing at the folder of ANOTHER project of the same `outRoot`:
 * the take is then read from this project's own `tomas/` folder when it has it. Paths outside `outRoot` (the person's own folders) stay as they are.
 */
function deEsteProyecto(path: string, a: { scriptId: string; outRoot: string }): string {
  const dir = join(a.outRoot, a.scriptId);
  if (!isAbsolute(path) && !/^[A-Za-z]:[\\/]/.test(path)) return path;
  if (dentroDe(dir, path) || !dentroDe(a.outRoot, path)) return path;
  const propia = join(dir, "tomas", basename(path));
  return existsSync(propia) ? propia : path;
}

/** The takes to edit, in order: the `--toma` file, or every take listed in the script's manifest. */
export async function resolveTake(a: { scriptId: string; outRoot: string; tomaArg?: string }): Promise<string[]> {
  if (a.tomaArg !== undefined) {
    if (!(await exists(a.tomaArg))) throw new Error(`No encuentro la toma «${a.tomaArg}».`);
    return [a.tomaArg];
  }
  let raw: string;
  try {
    raw = await readFile(join(a.outRoot, a.scriptId, "manifest.json"), "utf8");
  } catch {
    throw new Error(NO_TAKE);
  }
  let manifest: z.infer<typeof ManifestSchema>;
  try {
    manifest = ManifestSchema.parse(JSON.parse(raw));
  } catch {
    throw new Error("No pude leer manifest.json de este guion. Indica la toma con --toma <archivo>.");
  }
  if (manifest.takes.length === 0) throw new Error(NO_TAKE);
  return manifest.takes.map((t) => deEsteProyecto(t.path, a));
}

/** The type the manifest forces on a take (`"hablando"` or `"apoyo"`), by path. Takes without `tipo` are not listed. */
export async function resolveTomasTipos(a: { scriptId: string; outRoot: string }): Promise<Record<string, "hablando" | "apoyo">> {
  let raw: string;
  try {
    raw = await readFile(join(a.outRoot, a.scriptId, "manifest.json"), "utf8");
  } catch {
    return {};
  }
  const out: Record<string, "hablando" | "apoyo"> = {};
  try {
    for (const t of ManifestSchema.parse(JSON.parse(raw)).takes) {
      if (t.tipo === undefined) continue;
      if (t.tipo !== "hablando" && t.tipo !== "apoyo") throw new Error(`En manifest.json la toma «${t.path}» tiene el tipo «${t.tipo}»: tiene que ser «hablando» o «apoyo».`);
      out[deEsteProyecto(t.path, a)] = t.tipo;
    }
  } catch (err) {
    if (err instanceof Error && err.message.startsWith("En manifest.json")) throw err;
    return {};
  }
  return out;
}

const VALORES_LADO = ["auto", "si", "no", "encajar"];

/**
 * «¿Grabaste con la cámara de lado?»: `camaraDeLado` in manifest.json (`auto` | `si` | `no` | `encajar`), for the whole project and, optionally, per take.
 * Without it every landscape take is `auto`: not turned, and the editor asks. To redo an old project as it was made, put `"camaraDeLado": "si"`.
 */
export async function resolveCamaraDeLado(a: { scriptId: string; outRoot: string }): Promise<AjusteLado> {
  let raw: string;
  try {
    raw = await readFile(join(a.outRoot, a.scriptId, "manifest.json"), "utf8");
  } catch {
    return { defecto: "auto", porToma: {} };
  }
  let manifest: z.infer<typeof LadoSchema>;
  try {
    manifest = LadoSchema.parse(JSON.parse(raw));
  } catch {
    return { defecto: "auto", porToma: {} };
  }
  const malo = (v: unknown) => v !== undefined && !VALORES_LADO.includes(v as string);
  if (malo(manifest.camaraDeLado) || manifest.takes.some((t) => malo(t.camaraDeLado))) {
    throw new Error("En manifest.json, camaraDeLado tiene que ser «auto», «si», «no» o «encajar».");
  }
  const porToma: Record<string, "si" | "no" | "encajar"> = {};
  for (const t of manifest.takes) {
    if (t.camaraDeLado === "si" || t.camaraDeLado === "no" || t.camaraDeLado === "encajar") porToma[t.path.split(/[\\/]/).pop() ?? t.path] = t.camaraDeLado;
  }
  return { defecto: (manifest.camaraDeLado as CamaraDeLado | undefined) ?? "auto", porToma };
}
