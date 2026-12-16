import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";

/** The passes a note can belong to. Pass 2 (the cutout) is decided by the style only. */
export type PasadaConNotas = 1 | 3 | 4 | 5;
const PasadaSchema = z.union([z.literal(1), z.literal(3), z.literal(4), z.literal(5)]);

export const AjusteGuardadoSchema = z
  .object({
    ruta: z.string().min(1),
    delta: z.number(),
    de: z.number(),
    a: z.number(),
    decision: z.enum(["propuesto", "aceptado", "rechazado"]),
  })
  .strict();
export type AjusteGuardado = z.infer<typeof AjusteGuardadoSchema>;

export const NotaSchema = z
  .object({
    id: z.string().regex(/^n\d+$/),
    texto: z.string().min(1).max(500),
    pasada: PasadaSchema.nullable(),
    fecha: z.iso.datetime(),
    estado: z.enum(["pendiente", "aplicada", "sin-pasada", "reemplazada", "descartada"]),
    aplicadaEn: z.iso.datetime().nullable(),
    ajuste: AjusteGuardadoSchema.nullable(),
    reemplazadaPor: z.string().nullable(),
    motivo: z.string().nullable(),
  })
  .strict();
export type Nota = z.infer<typeof NotaSchema>;

export const NotasFileSchema = z.object({ version: z.literal(1), siguiente: z.number().int().min(1), notas: z.array(NotaSchema) }).strict();
export type NotasFile = z.infer<typeof NotasFileSchema>;

export const MOTIVO_ESTILO = "esa pasada la decide el estilo, no Claude";

export class NotaNoExisteError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "NotaNoExisteError";
  }
}

export class NotasDanadasError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "NotasDanadasError";
  }
}

export function emptyNotas(): NotasFile {
  return { version: 1, siguiente: 1, notas: [] };
}

const normalizar = (t: string) => t.trim().replace(/\s+/g, " ").toLowerCase();
const FINALES: Nota["estado"][] = ["reemplazada", "descartada"];

export function addNota(
  file: NotasFile,
  a: { texto: string; pasada: PasadaConNotas | null; ajuste: AjusteGuardado | null; motivo: string | null; now: Date },
): { file: NotasFile; nota: Nota; repetida: boolean } {
  const clave = normalizar(a.texto);
  const igual = file.notas.find((n) => (n.estado === "pendiente" || n.estado === "sin-pasada") && normalizar(n.texto) === clave);
  if (igual) return { file, nota: igual, repetida: true };
  const id = `n${file.siguiente}`;
  const nota: Nota = {
    id,
    texto: a.texto.trim().replace(/\s+/g, " "),
    pasada: a.pasada,
    fecha: a.now.toISOString(),
    estado: a.pasada === null ? "sin-pasada" : "pendiente",
    aplicadaEn: null,
    ajuste: a.ajuste,
    reemplazadaPor: null,
    motivo: a.motivo,
  };
  return { file: { ...file, siguiente: file.siguiente + 1, notas: [...reemplazarMismoAjuste(file.notas, nota), nota] }, nota, repetida: false };
}

/** A newer adjustment of the same style number replaces the older ones that are still open. */
function reemplazarMismoAjuste(notas: Nota[], nueva: Nota): Nota[] {
  const ruta = nueva.ajuste?.ruta;
  return notas.map((n) =>
    ruta !== undefined && n.id !== nueva.id && n.ajuste?.ruta === ruta && !FINALES.includes(n.estado) ? { ...n, estado: "reemplazada" as const, reemplazadaPor: nueva.id } : n,
  );
}

/** A note stored without a pass (e.g. Claude was unreachable), analysed again: same id, new pass, adjustment and reason. */
export function reanalizarNota(
  file: NotasFile,
  id: string,
  a: { pasada: PasadaConNotas | null; ajuste: AjusteGuardado | null; motivo: string | null; now: Date },
): { file: NotasFile; nota: Nota } {
  const n = find(file, id);
  const nota: Nota = { ...n, pasada: a.pasada, ajuste: a.ajuste, motivo: a.motivo, fecha: a.now.toISOString(), estado: a.pasada === null ? "sin-pasada" : "pendiente" };
  const notas = reemplazarMismoAjuste(file.notas, nota).map((x) => (x.id === id ? nota : x));
  return { file: { ...file, notas }, nota };
}

export function markApplied(file: NotasFile, ids: string[], now: Date): NotasFile {
  const set = new Set(ids);
  return {
    ...file,
    notas: file.notas.map((n) => (set.has(n.id) && n.estado === "pendiente" ? { ...n, estado: "aplicada" as const, aplicadaEn: now.toISOString() } : n)),
  };
}

function find(file: NotasFile, id: string): Nota {
  const n = file.notas.find((x) => x.id === id);
  if (!n) throw new NotaNoExisteError(`No hay ninguna nota número ${id.replace(/^n/, "")} en este video. Míralas con --notas.`);
  return n;
}

export function decidirAjuste(file: NotasFile, id: string, decision: "aceptado" | "rechazado", now: Date): NotasFile {
  const n = find(file, id);
  if (!n.ajuste || n.ajuste.decision !== "propuesto" || FINALES.includes(n.estado)) {
    throw new NotaNoExisteError(`La nota ${id.replace(/^n/, "")} no tiene un cambio de estilo esperando tu respuesta.`);
  }
  const ajuste = { ...n.ajuste, decision };
  let next: Nota;
  if (decision === "aceptado") next = { ...n, ajuste, estado: "aplicada", aplicadaEn: now.toISOString() };
  else if (n.pasada === 1 || n.pasada === 4) next = { ...n, ajuste, estado: "pendiente" };
  else next = { ...n, ajuste, estado: "sin-pasada", motivo: MOTIVO_ESTILO };
  return { ...file, notas: file.notas.map((x) => (x.id === id ? next : x)) };
}

export function descartar(file: NotasFile, id: string): NotasFile {
  find(file, id);
  return { ...file, notas: file.notas.map((x) => (x.id === id ? { ...x, estado: "descartada" as const } : x)) };
}

const esTexto = (n: Nota) => n.ajuste === null || n.ajuste.decision === "rechazado";

/** The notes of this video that go to Claude as text when pass `pasada` is planned, oldest first. */
export function notasParaPasada(file: NotasFile, pasada: 1 | 4): Nota[] {
  return file.notas.filter((n) => n.pasada === pasada && (n.estado === "pendiente" || n.estado === "aplicada") && esTexto(n)).sort((a, b) => a.fecha.localeCompare(b.fecha));
}

/** The notes that may be kept as rules for later videos: applied text notes (an accepted adjustment already lives in the style). */
export function candidatasAReglas(file: NotasFile): Nota[] {
  return file.notas.filter((n) => n.estado === "aplicada" && n.pasada !== null && esTexto(n));
}

export async function readNotas(dir: string): Promise<NotasFile> {
  let raw: string;
  try {
    raw = await readFile(join(dir, "notas.json"), "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return emptyNotas();
    throw err;
  }
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    throw new NotasDanadasError("notas.json está dañado (no es un JSON válido). Arréglalo o bórralo para empezar sin notas.");
  }
  const r = NotasFileSchema.safeParse(json);
  if (!r.success) {
    const issue = r.error.issues[0];
    throw new NotasDanadasError(`notas.json está dañado (${issue ? `${issue.path.join(".") || "raíz"}: ${issue.message}` : "formato"}). Arréglalo o bórralo para empezar sin notas.`);
  }
  return r.data;
}

export async function writeNotas(dir: string, file: NotasFile): Promise<void> {
  await mkdir(dir, { recursive: true });
  const tmp = join(dir, "notas.json.tmp");
  await writeFile(tmp, `${JSON.stringify(file, null, 2)}\n`);
  await rename(tmp, join(dir, "notas.json"));
}
