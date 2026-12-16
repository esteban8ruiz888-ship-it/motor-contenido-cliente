import { createHash } from "node:crypto";
import { CUT_DEFAULTS } from "./params.ts";
import type { CutParams } from "./params.ts";
import type { Pause } from "./pauses.ts";
import { CutPlanSchema, CutProposalSchema } from "./schemas.ts";
import type { CutPlan, Removal, Word } from "./schemas.ts";
import type { Runner } from "../runner/runner.ts";

export function buildCutPlan(a: { toma: { archivo: string; duracionS: number }; pausas: Pause[]; quitar: Removal[] }): CutPlan {
  return {
    version: 1,
    toma: { archivo: a.toma.archivo, duracionS: a.toma.duracionS },
    pausas: a.pausas.map((p) => ({ inicio: p.inicio, fin: p.fin })),
    quitar: [...a.quitar].sort((x, y) => x.desde - y.desde),
    silencios: [],
  };
}

/**
 * Cleans up what Claude proposed so a plan is always writable: drops ranges that fall outside the words,
 * sorts them and merges the ones that overlap or touch.
 */
export function normalizeRemovals(quitar: Removal[], wordCount: number): { quitar: Removal[]; avisos: string[] } {
  const avisos: string[] = [];
  const inRange = quitar.filter((q) => q.desde < wordCount && q.hasta < wordCount);
  if (inRange.length < quitar.length) {
    avisos.push("Descarté algunos cortes que Claude propuso fuera de lo que dijiste.");
  }
  const sorted = [...inRange].sort((a, b) => a.desde - b.desde || a.hasta - b.hasta);
  const out: Removal[] = [];
  for (const q of sorted) {
    const last = out[out.length - 1];
    if (last && q.desde <= last.hasta + 1) out[out.length - 1] = { ...last, hasta: Math.max(last.hasta, q.hasta) };
    else out.push({ ...q });
  }
  return { quitar: out, avisos };
}

export type PlanCheck = { ok: true; avisos: string[] } | { ok: false; errores: string[] };

const MAX_REMOVED_FRACTION = 0.4;
const MAX_FINAL_S = 90;

/** Checks a plan (maybe edited by hand) against the words and the take. Never throws. */
export function validateCutPlan(plan: unknown, words: Word[], durationS: number, params: CutParams = CUT_DEFAULTS): PlanCheck {
  const parsed = CutPlanSchema.safeParse(plan);
  if (!parsed.success) {
    return {
      ok: false,
      errores: parsed.error.issues.map((i) => {
        const where = i.path.length > 0 ? ` (${i.path.join(".")})` : "";
        return `El plan no es válido${where}: ${i.message}`;
      }),
    };
  }
  const p = parsed.data;
  const errores: string[] = [];

  p.quitar.forEach((q, k) => {
    for (const idx of [q.desde, q.hasta]) {
      if (idx >= words.length) errores.push(`El plan quita la palabra ${idx}, pero la toma solo tiene ${words.length} palabras.`);
    }
    const prev = p.quitar[k - 1];
    if (prev) {
      if (q.desde < prev.desde) errores.push(`Los tramos a quitar no están en orden (palabra ${q.desde} después de la ${prev.desde}).`);
      else if (q.desde <= prev.hasta) errores.push(`Dos tramos a quitar se pisan (palabras ${prev.desde}–${prev.hasta} y ${q.desde}–${q.hasta}).`);
    }
  });

  p.pausas.forEach((z, k) => {
    if (z.inicio < 0 || z.fin > durationS) errores.push(`La pausa ${k + 1} (${z.inicio}–${z.fin} s) queda fuera de la toma.`);
    if (!(z.fin - z.inicio > params.pauseMinS)) errores.push(`La pausa ${k + 1} no dura más de ${params.pauseMinS} s.`);
    const prev = p.pausas[k - 1];
    if (prev && z.inicio < prev.fin) errores.push(`Las pausas ${k} y ${k + 1} están desordenadas o se pisan.`);
  });

  if (errores.length > 0) return { ok: false, errores };

  const removed = new Set<number>();
  for (const q of p.quitar) for (let i = q.desde; i <= q.hasta; i++) removed.add(i);
  if (words.length > 0 && removed.size >= words.length) {
    return { ok: false, errores: ["El plan quita todo y no dejaría ninguna palabra en el video."] };
  }

  const avisos: string[] = [];
  if (words.length > 0 && removed.size / words.length > MAX_REMOVED_FRACTION) {
    avisos.push("Se quita más del 40 % de lo que dijiste. Revisa el plan antes de aprobar.");
  }
  let finalS = durationS - p.pausas.reduce((s, z) => s + (z.fin - z.inicio), 0);
  for (const i of removed) {
    const w = words[i];
    if (w) finalS -= w.fin - w.inicio;
  }
  if (finalS > MAX_FINAL_S) avisos.push("El video final pasa de 90 s; para un reel conviene que sea más corto.");
  return { ok: true, avisos };
}

export function buildCutPrompt(a: { words: Word[]; pausas: Pause[]; notas?: string | undefined; /** Phrases the program already removes because they are said far below the main voice. */ fondo?: readonly Removal[] | undefined }): { system: string; prompt: string } {
  const system =
    "Eres editor de video de reels hablados. Recibes la transcripción de una toma, palabra por palabra, " +
    "y decides qué partes se quitan. La voz que importa es la de la persona que le habla a la cámara sobre el tema del video. Respondes solo con JSON válido.";
  const list = a.words.map((w) => `[${w.i}] ${w.texto} (${w.inicio.toFixed(2)} s)`).join("\n");
  const prompt = [
    "Esta es la transcripción de una toma, una palabra por línea con su número y su tiempo de inicio:",
    "",
    list,
    "",
    `Las pausas largas (${a.pausas.length} detectadas) ya las quita el programa por su cuenta; no te ocupes de ellas.`,
    "",
    ...(a.fondo && a.fondo.length > 0
      ? [`Estas palabras se oyen mucho más bajo que la voz principal (no son de quien habla a la cámara) y el programa ya las quita; no las cuentes como parte del guion: ${a.fondo.map((q) => `[${q.desde}–${q.hasta}]`).join(", ")}.`, ""]
      : []),
    "Propón solo estas cuatro cosas:",
    "- toma-repetida: la misma idea dicha otra vez. Quita el intento anterior y conserva el último.",
    "- muletilla: palabras de relleno (eh, mmm, o sea…) que no aportan.",
    "- error: un arranque falso o una frase que se corta y se retoma.",
    "- voz-de-fondo: lo que no es la persona hablándole a la cámara sobre el tema del video. Una conversación de fondo o de otro tema (alguien que charla de otra cosa), una pregunta o un comentario de quien graba, indicaciones («grabando», «otra vez», «listo») o un conteo antes de empezar («uno, dos, tres»). Quítalo entero aunque esté bien dicho.",
    "",
    "Nunca toques números, nombres propios ni afirmaciones: si dudas, no quites nada.",
    "Usa solo los números de la lista. Cada rango es inclusivo (desde y hasta son índices de palabras).",
    ...(a.notas
      ? ["Notas de la persona:", a.notas, "Si una nota choca con la regla de no tocar números, nombres propios ni afirmaciones, esa regla manda.", ""]
      : []),
    'Responde únicamente con este JSON: {"quitar":[{"desde":i,"hasta":j,"tipo":"toma-repetida"|"muletilla"|"error"|"voz-de-fondo","motivo":"…"}]}',
    'Si no hay nada que quitar, responde {"quitar":[]}.',
  ].join("\n");
  return { system, prompt };
}

export async function proposeCuts(a: { runner: Pick<Runner, "runJson">; words: Word[]; pausas: Pause[]; notas?: string | undefined; fondo?: readonly Removal[] | undefined }): Promise<Removal[]> {
  const { system, prompt } = buildCutPrompt({ words: a.words, pausas: a.pausas, notas: a.notas, fondo: a.fondo });
  const huella = createHash("sha256").update(a.words.map((w) => w.texto).join(" ")).digest("hex");
  const res = await a.runner.runJson({ task: "plan_cortes", system, prompt, schema: CutProposalSchema, cacheKeyParts: [huella] });
  return res.quitar;
}
