import { createHash } from "node:crypto";
import { z } from "zod";
import type { Word } from "./schemas.ts";
import type { EstiloVideo } from "./style.ts";
import { buildSubtitleEvents } from "./subtitles.ts";
import type { Vocabulario } from "./vocabulario.ts";

export const sha256Hex = (data: string | Buffer): string => createHash("sha256").update(data).digest("hex");

export const SubtitlePlanSchema = z.object({
  version: z.literal(1),
  /** Hash of the style numbers the plan was made with: a changed style regenerates the plan. */
  estiloHuella: z.string(),
  /** Hash of the words the plan was made from: changed cuts regenerate the plan. */
  palabrasHuella: z.string(),
  duracionS: z.number().gt(0),
  omitidas: z.array(z.number().int().min(0)),
  eventos: z.array(
    z.object({
      id: z.number().int().min(0),
      texto: z.string().min(1),
      palabras: z.array(z.number().int().min(0)).min(1),
      inicio: z.number().min(0),
      fin: z.number(),
      fontPx: z.number().gt(0),
      /** Shown in the keyword colour of the style. Absent means false. */
      clave: z.boolean().optional(),
    }),
  ),
});
export type SubtitlePlan = z.infer<typeof SubtitlePlanSchema>;

const ms = (n: number) => Math.round(n * 1000) / 1000;

export function buildSubtitlePlan(a: {
  words: Word[];
  duracionS: number;
  estilo: EstiloVideo;
  estiloHuella: string;
  palabrasHuella: string;
  /** Names and spellings of the brand, applied to the text shown. */
  vocabulario?: Vocabulario;
}): { plan: SubtitlePlan; fusionadas: number } {
  const built = buildSubtitleEvents(a.words, a.duracionS, a.estilo, a.vocabulario);
  const plan: SubtitlePlan = {
    version: 1,
    estiloHuella: a.estiloHuella,
    palabrasHuella: a.palabrasHuella,
    duracionS: a.duracionS,
    omitidas: built.omitidas,
    eventos: built.eventos.map(({ clave, ...e }) => ({ ...e, inicio: ms(e.inicio), fin: ms(e.fin), ...(clave ? { clave: true } : {}) })),
  };
  return { plan, fusionadas: built.fusionadas };
}

const digitsOf = (s: string) => s.replace(/\D/g, "");
const EPS = 1e-6;

export function validateSubtitlePlan(
  plan: unknown,
  words: Word[],
  duracionS: number,
  estilo: EstiloVideo,
): { ok: true; avisos: string[] } | { ok: false; errores: string[] } {
  const parsed = SubtitlePlanSchema.safeParse(plan);
  if (!parsed.success) {
    const detail = parsed.error.issues.slice(0, 3).map((i) => `${i.path.join(".") || "(raíz)"}: ${i.message}`).join("; ");
    return { ok: false, errores: [`subtitulos.json no es un plan válido (${detail}).`] };
  }
  const p = parsed.data;
  const byIndex = new Map(words.map((w) => [w.i, w]));
  const errores: string[] = [];
  const avisos: string[] = [];
  const { palabra, tipografia, modo, frase } = estilo.subtitulos;
  const maxS = modo === "frase" ? frase.maxS : palabra.maxS;
  const covered = new Set<number>();
  let prevFin = 0;

  p.eventos.forEach((e, k) => {
    const nombre = `El subtítulo «${e.texto}» (${k + 1})`;
    if (e.texto.trim() === "") errores.push(`El subtítulo ${k + 1} está vacío.`);
    if (e.fin <= e.inicio) errores.push(`${nombre} termina antes de empezar o no dura nada.`);
    if (e.inicio < prevFin - EPS) errores.push(`${nombre} se pisa con el anterior.`);
    if (e.inicio < 0 || e.fin > duracionS + 0.001) errores.push(`${nombre} termina después del final del video.`);
    prevFin = Math.max(prevFin, e.fin);

    const shown: Word[] = [];
    for (const i of e.palabras) {
      const w = byIndex.get(i);
      if (!w) {
        errores.push(`${nombre} usa la palabra ${i}, que no existe.`);
        continue;
      }
      if (covered.has(i)) errores.push(`La palabra «${w.texto}» sale dos veces en los subtítulos.`);
      covered.add(i);
      shown.push(w);
    }
    // Never show a figure the speaker did not say.
    const said = digitsOf(shown.map((w) => w.texto).join(" "));
    const written = digitsOf(e.texto);
    if (written !== "" && !said.includes(written)) {
      errores.push(`${nombre} muestra una cifra que no dijiste (${written}). Las cifras tienen que ser las que dijiste.`);
    }

    const dur = e.fin - e.inicio;
    const isLast = k === p.eventos.length - 1;
    if (!isLast && (modo === "frase" || e.palabras.length === 1) && dur > maxS + 0.001) {
      avisos.push(`${nombre} dura ${dur.toFixed(2).replace(".", ",")} s, más larga de lo habitual (hasta ${maxS} s).`);
    }
    if (e.fontPx < tipografia.minPx) avisos.push(`${nombre} usa una letra de ${e.fontPx} px, más chica que el mínimo (${tipografia.minPx} px).`);
  });

  for (const i of p.omitidas) if (!byIndex.has(i)) errores.push(`La palabra omitida ${i} no existe.`);
  const omitted = new Set(p.omitidas);
  for (const w of words) {
    if (!covered.has(w.i) && !omitted.has(w.i)) errores.push(`La palabra «${w.texto}» no sale en ningún subtítulo ni está marcada como omitida.`);
  }

  return errores.length > 0 ? { ok: false, errores } : { ok: true, avisos };
}
