import { createHash } from "node:crypto";
import { mkdirSync, readFileSync } from "node:fs";
import { rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import type { Runner } from "../runner/runner.ts";
import type { PiezaConcreta } from "./graphics-plan.ts";
import { ms, seg } from "./piezas/util.ts";
import type { RunProcess } from "./proc.ts";
import type { Word } from "./schemas.ts";

/** The spec's six questions, one id each. */
export const REGLAS_BASE = ["cara", "zona-segura", "texto-cortado", "una-idea", "subtitulo-repetido", "logos"] as const;
/** Every rule id the critic may answer with: the six, plus the behind word's (asked only when the plan has one). */
export const REGLAS_CRITICO = [...REGLAS_BASE, "detras-cara"] as const;
export type Regla = (typeof REGLAS_CRITICO)[number];

export const PREGUNTAS_CRITICO: Record<Regla, string> = {
  cara: "¿Algún texto o gráfico toca la cara?",
  "zona-segura": "¿Todo está dentro de la zona segura (lejos de los bordes y de los botones de Instagram)?",
  "texto-cortado": "¿Hay algún texto cortado o que se sale de la pantalla?",
  "una-idea": "¿Hay una sola idea en pantalla a la vez?",
  "subtitulo-repetido": "¿El subtítulo repite lo mismo que dice un gráfico al mismo tiempo?",
  logos: "¿Aparecen logos o marcas reales?",
  "detras-cara": "¿La palabra de detrás se lee entera a los dos lados de la cabeza, y la cabeza queda por delante sin que el texto la toque?",
};

/** The questions asked for a plan: the six, and the behind word's only when there is one. */
export const reglasPara = (detras: boolean): readonly Regla[] => (detras ? REGLAS_CRITICO : REGLAS_BASE);

export const CriticoSchema = z.object({
  cuadros: z
    .array(
      z.object({
        n: z.number().int().min(1),
        problemas: z
          .array(z.object({ regla: z.enum(REGLAS_CRITICO), gravedad: z.enum(["bloquea", "aviso"]), detalle: z.string().min(1).max(240) }))
          .max(6),
      }),
    )
    .min(1)
    .max(9),
  sugerencias: z.array(z.string()).max(5).default([]),
});
export type Critico = z.infer<typeof CriticoSchema>;

/** Code decides the verdict, never the model: any blocker means "corregir". */
export function veredictoDe(c: Critico): "ok" | "corregir" {
  return c.cuadros.some((q) => q.problemas.some((p) => p.gravedad === "bloquea")) ? "corregir" : "ok";
}

const MIN_GAP_S = 0.04;

/**
 * The seconds to look at: per graphic its settled moment, just before its exit and its middle; the first hook
 * word mid-entrance; one moment with no graphic; the first and last second. Sorted, unique, inside the video.
 * `ctx` (optional) gives the hook's real word times and the entrance numbers of the style.
 */
export function pickFrameTimes(
  concretas: PiezaConcreta[],
  duracionS: number,
  planOpts: { min: number; max: number } = { min: 6, max: 9 },
  ctx: { words?: Word[]; popS?: number; adelantoS?: number } = {},
): number[] {
  const popS = ctx.popS ?? 0.2;
  const adelantoS = ctx.adelantoS ?? 0.03;
  const top = Math.max(0, duracionS - 0.05);
  const fit = (t: number) => ms(Math.min(Math.max(t, 0), top));

  const out: number[] = [];
  const add = (t: number) => {
    if (out.length >= planOpts.max) return;
    const v = fit(t);
    if (out.some((x) => Math.abs(x - v) < MIN_GAP_S)) return;
    out.push(v);
  };

  if (concretas.length === 0) {
    for (let k = 1; k <= planOpts.min; k++) add((k * duracionS) / (planOpts.min + 1));
    return out.sort((a, b) => a - b);
  }

  const span = (c: PiezaConcreta): { inicio: number; fin: number; settled: number } => {
    const p = c.pieza;
    if (p.tipo === "gancho-apilado") {
      const op = p.opciones[c.opcion] ?? p.opciones[0];
      const inicio = op?.inicio ?? c.ventana.inicio;
      const fin = op?.fin ?? c.ventana.fin;
      const lastI = op?.lineas[op.lineas.length - 1]?.i;
      const last = lastI !== undefined ? ctx.words?.[lastI] : undefined;
      const settled = last ? last.inicio - adelantoS + popS + 0.05 : inicio + 0.75 * (fin - inicio);
      return { inicio, fin, settled: Math.min(settled, fin - 0.1) };
    }
    return { inicio: p.inicio, fin: p.fin, settled: Math.min(p.inicio + popS + 0.1, p.fin - 0.1) };
  };
  const spans = concretas.map(span);

  const firstHook = concretas.findIndex((c) => c.pieza.tipo === "gancho-apilado");
  if (firstHook >= 0) add((spans[firstHook] as { inicio: number }).inicio + popS / 2);
  // The behind word is judged in the middle of its window, where the head is in front of it.
  concretas.forEach((c, k) => {
    if (c.pieza.capa === "detras") add(((spans[k] as { inicio: number; fin: number }).inicio + (spans[k] as { fin: number }).fin) / 2);
  });
  for (const s of spans) add(s.settled);
  const control = quietMoment(concretas, duracionS);
  if (control !== null) add(control);
  for (const s of spans) add(s.fin - 0.1);
  for (const s of spans) add((s.inicio + s.fin) / 2);
  add(0.5);
  add(duracionS - 0.5);

  for (let n = planOpts.min; out.length < planOpts.min && n <= 60; n++) {
    for (let k = 1; k <= n && out.length < planOpts.min; k++) add((k * duracionS) / (n + 1));
  }
  return out.sort((a, b) => a - b);
}

/** The middle of the longest stretch with no graphic on screen, or null when there is none. */
function quietMoment(concretas: PiezaConcreta[], duracionS: number): number | null {
  const vs = concretas.map((c) => c.ventana).sort((a, b) => a.inicio - b.inicio);
  let best: { a: number; b: number } | null = null;
  let cursor = 0;
  const consider = (a: number, b: number) => {
    if (b - a > 0.1 && (!best || b - a > best.b - best.a)) best = { a, b };
  };
  for (const v of vs) {
    consider(cursor, v.inicio);
    cursor = Math.max(cursor, v.fin);
  }
  consider(cursor, duracionS);
  const found = best as { a: number; b: number } | null;
  return found ? (found.a + found.b) / 2 : null;
}

const FFMPEG_QUIET = ["-nostdin", "-hide_banner", "-loglevel", "error", "-y"];

/** One JPEG per second asked, then a 3×3 contact sheet of them (`hoja.jpg`). */
export async function extractFrames(a: {
  run: RunProcess;
  ffmpegBin: string;
  video: string;
  outDir: string;
  tiempos: number[];
  ancho?: number;
}): Promise<{ cuadros: { n: number; t: number; archivo: string }[]; hoja: string }> {
  mkdirSync(a.outDir, { recursive: true });
  const ancho = a.ancho ?? 540;
  const cuadros: { n: number; t: number; archivo: string }[] = [];
  for (const [k, t] of a.tiempos.entries()) {
    const archivo = join(a.outDir, `cuadro-${k + 1}.jpg`);
    await a.run(a.ffmpegBin, [
      ...FFMPEG_QUIET,
      "-ss", t.toFixed(3), "-i", a.video,
      "-frames:v", "1", "-vf", `scale=${ancho}:-2`, "-q:v", "4",
      archivo,
    ]);
    cuadros.push({ n: k + 1, t, archivo });
  }
  const hoja = join(a.outDir, "hoja.jpg");
  await a.run(a.ffmpegBin, [
    ...FFMPEG_QUIET,
    ...cuadros.flatMap((c) => ["-i", c.archivo]),
    "-filter_complex", `concat=n=${cuadros.length}:v=1:a=0,tile=3x3`,
    "-frames:v", "1", "-q:v", "4",
    hoja,
  ]);
  return { cuadros, hoja };
}

const sha256 = (b: Buffer | string): string => createHash("sha256").update(b).digest("hex");

const GRAVEDADES =
  "Gravedad «bloquea»: algo tapa la cara, un texto está cortado o fuera de la zona segura, o hay dos ideas en pantalla a la vez. " +
  "Gravedad «aviso»: todo lo demás que valga la pena mirar.";

function criticPrompt(cuadros: { n: number; t: number }[], resumenPlan: string, detras = false): { system: string; prompt: string } {
  const system =
    "Revisas cuadros de un reel vertical con gráficos. Solo informas lo que ves; no apruebas ni corriges nada, " +
    "y no inventas problemas que no se vean en el cuadro.";
  const lista = cuadros.map((c) => `- Cuadro ${c.n}: segundo ${seg(c.t)} s`).join("\n");
  const preguntas = reglasPara(detras).map((r) => `- ${r}: ${PREGUNTAS_CRITICO[r]}`).join("\n");
  const prompt = [
    `Te paso ${cuadros.length} cuadros del video, en este orden:`,
    lista,
    "",
    `Lo que el plan quiere mostrar: ${resumenPlan}`,
    "",
    `Para cada cuadro responde estas ${detras ? "siete" : "seis"} preguntas (usa el id de la izquierda como «regla»):`,
    preguntas,
    "",
    GRAVEDADES,
    "No apruebes el video: solo informa. Si un cuadro no tiene problemas, deja su lista vacía.",
    "Puedes dar hasta 5 sugerencias cortas, en español simple.",
    "",
    'Responde solo con este JSON: {"cuadros":[{"n":1,"problemas":[{"regla":"cara","gravedad":"bloquea","detalle":"..."}]}],"sugerencias":["..."]}',
  ].join("\n");
  return { system, prompt };
}

/** Asks Claude to look at the frames. It reports; code decides the verdict and the person approves. */
export async function reviewFrames(a: {
  runner: Pick<Runner, "runJson">;
  cuadros: { n: number; t: number; jpg: Buffer }[];
  resumenPlan: string;
  planHuella: string;
  /** The plan has a behind word: ask its question too. */
  detras?: boolean;
}): Promise<Critico> {
  const { system, prompt } = criticPrompt(a.cuadros, a.resumenPlan, a.detras === true);
  return a.runner.runJson({
    task: "critico_graficos",
    system,
    prompt,
    schema: CriticoSchema,
    images: a.cuadros.map((c) => ({ mediaType: "image/jpeg" as const, base64: c.jpg.toString("base64") })),
    cacheKeyParts: [a.planHuella, ...a.cuadros.map((c) => sha256(c.jpg))],
  });
}

export const MAX_RONDAS_CRITICO = 3;
const RONDAS_FILE = "critico-graficos.json";

export const RondaSchema = z.object({
  fecha: z.string(),
  planHuella: z.string(),
  veredicto: z.enum(["ok", "corregir", "sin-revisar"]),
  cuadros: CriticoSchema.shape.cuadros.element.array(),
  sugerencias: z.array(z.string()),
});
export type Ronda = z.infer<typeof RondaSchema>;
/** A review that could not be done (Claude down, daily budget spent…). It is kept apart and never uses up a round. */
export const FalloSchema = z.object({ fecha: z.string(), planHuella: z.string(), motivo: z.string() });
export type Fallo = z.infer<typeof FalloSchema>;
export const RondasSchema = z.object({ version: z.literal(1), rondas: z.array(RondaSchema), fallos: z.array(FalloSchema).optional() });
export type Rondas = z.infer<typeof RondasSchema>;

/** The critic rounds so far. A missing or broken file counts as none: the pass never dies for it. */
export function readRondas(dir: string): Rondas {
  try {
    const parsed = RondasSchema.safeParse(JSON.parse(readFileSync(join(dir, RONDAS_FILE), "utf8")));
    if (parsed.success) return parsed.data;
  } catch {
    // missing or not JSON
  }
  return { version: 1, rondas: [] };
}

async function writeRondas(dir: string, next: Rondas): Promise<Rondas> {
  const file = join(dir, RONDAS_FILE);
  const tmp = `${file}.tmp`;
  await writeFile(tmp, JSON.stringify(next, null, 2) + "\n");
  await rename(tmp, file);
  return next;
}

/** A review Claude completed. */
export async function appendRonda(dir: string, ronda: Ronda): Promise<Rondas> {
  const prev = readRondas(dir);
  return writeRondas(dir, { ...prev, rondas: [...prev.rondas, ronda] });
}

/** A review that failed: recorded, but it does not count against the limit. */
export async function appendFallo(dir: string, fallo: Fallo): Promise<Rondas> {
  const prev = readRondas(dir);
  return writeRondas(dir, { ...prev, fallos: [...(prev.fallos ?? []), fallo] });
}

/** Only completed reviews count (an old file may hold «sin-revisar» rounds from before failures were kept apart). */
export function canReview(rondas: Rondas): boolean {
  return rondas.rondas.filter((r) => r.veredicto !== "sin-revisar").length < MAX_RONDAS_CRITICO;
}

const NOMBRE_REGLA: Record<Regla, string> = {
  cara: "cara",
  "zona-segura": "zona segura",
  "texto-cortado": "texto cortado",
  "una-idea": "una sola idea",
  "subtitulo-repetido": "subtítulo repetido",
  logos: "logos",
  "detras-cara": "palabra detrás de la cabeza",
};

/** Plain lines for the person: blockers first, each with the frame's second, then the suggestions. */
export function describeCritico(c: Critico, tiempos: number[]): string[] {
  const lineas: { orden: number; texto: string }[] = [];
  for (const q of c.cuadros) {
    const t = tiempos[q.n - 1];
    const cuando = t !== undefined ? `Cuadro ${q.n} (${seg(t)} s)` : `Cuadro ${q.n}`;
    for (const p of q.problemas) {
      const tipo = p.gravedad === "bloquea" ? "hay que corregir" : "para mirar";
      lineas.push({ orden: p.gravedad === "bloquea" ? 0 : 1, texto: `${cuando}, ${NOMBRE_REGLA[p.regla]} (${tipo}): ${p.detalle}` });
    }
  }
  const out = lineas.sort((a, b) => a.orden - b.orden).map((l) => l.texto);
  for (const s of c.sugerencias) out.push(`Sugerencia: ${s}`);
  return out;
}
