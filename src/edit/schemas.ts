import { z } from "zod";

const WordSchema = z.object({
  i: z.number().int().min(0),
  texto: z.string().min(1),
  inicio: z.number().min(0),
  fin: z.number(),
  origen: z.object({ i: z.number().int(), inicio: z.number(), fin: z.number() }).optional(),
});
export type Word = z.infer<typeof WordSchema>;

export const WordsFileSchema = z
  .object({
    version: z.literal(1),
    linea: z.enum(["original", "cortado"]),
    duracionS: z.number().min(0),
    idioma: z.string(),
    /** How the word times were obtained; absent in files made before accurate timing existed. */
    metodo: z.enum(["dtw+energia", "proporcional+energia"]).optional(),
    /** Seconds at the end of the cut video that are only there for the closing card: the picture holds and nobody speaks. Counted in `duracionS`. */
    colaCierreS: z.number().gt(0).optional(),
    palabras: z.array(WordSchema),
  })
  .superRefine((f, ctx) => {
    let prev = 0;
    f.palabras.forEach((w, k) => {
      const issue = (message: string) => ctx.addIssue({ code: "custom", message, path: ["palabras", k] });
      if (w.i !== k) issue(`el índice de la palabra ${k} debe ser ${k}`);
      if (w.fin < w.inicio) issue(`la palabra ${k} termina antes de empezar`);
      if (w.inicio < prev) issue(`la palabra ${k} empieza antes que la anterior`);
      if (w.fin > f.duracionS + 0.001) issue(`la palabra ${k} termina después del final del video`);
      if (f.linea === "cortado" && !w.origen) issue(`la palabra ${k} no indica de dónde viene`);
      prev = w.inicio;
    });
  });
export type WordsFile = z.infer<typeof WordsFileSchema>;

export const PauseSchema = z.object({ inicio: z.number(), fin: z.number() }).refine((p) => p.fin > p.inicio, {
  message: "la pausa debe terminar después de empezar",
});

export const RemovalSchema = z
  .object({
    desde: z.number().int().min(0),
    hasta: z.number().int().min(0),
    tipo: z.enum(["toma-repetida", "muletilla", "error", "voz-de-fondo"]),
    motivo: z.string().min(1).max(200),
  })
  .refine((r) => r.hasta >= r.desde, { message: "«hasta» no puede ser menor que «desde»" });
export type Removal = z.infer<typeof RemovalSchema>;

export const CutProposalSchema = z.object({ quitar: z.array(RemovalSchema).max(40) });
export type CutProposal = z.infer<typeof CutProposalSchema>;

export const CutPlanSchema = z.object({
  version: z.literal(1),
  toma: z.object({ archivo: z.string(), duracionS: z.number().gt(0) }),
  pausas: z.array(PauseSchema),
  quitar: z.array(RemovalSchema),
  /** Extra stretches (on the take timeline) to put in digital silence, by hand. The gaps between words are found on their own. */
  silencios: z.array(PauseSchema).default([]),
});
export type CutPlan = z.infer<typeof CutPlanSchema>;

export const PassStatusSchema = z.enum(["pendiente", "generada", "validada", "aprobada", "omitida"]);
export type PassStatus = z.infer<typeof PassStatusSchema>;

export const PassSchema = z.object({
  numero: z.number().int().min(1).max(5),
  nombre: z.enum(["cortar", "recortar", "subtitulos", "graficos", "sonido"]),
  estado: PassStatusSchema,
  actualizado: z.iso.datetime().nullable(),
  huellaPlan: z.string().nullable(),
  archivos: z.array(z.string()),
  avisos: z.array(z.string()),
});
export type Pass = z.infer<typeof PassSchema>;

export const EditStateSchema = z
  .object({
    version: z.literal(1),
    scriptId: z.string(),
    toma: z.object({
      archivo: z.string(),
      duracionS: z.number(),
      ancho: z.number().int(),
      alto: z.number().int(),
      tieneAudio: z.boolean(),
      /** Average frame rate of the take; the cut video is written at this constant rate. Older states lack it. */
      fps: z.number().positive().nullable().optional(),
    }),
    creado: z.iso.datetime(),
    actualizado: z.iso.datetime(),
    pasadas: z.array(PassSchema),
  })
  .superRefine((s, ctx) => {
    if (s.pasadas.length !== 5 || s.pasadas.some((p, k) => p.numero !== k + 1)) {
      ctx.addIssue({ code: "custom", message: "deben ser exactamente 5 pasadas, numeradas de 1 a 5 en orden", path: ["pasadas"] });
    }
  });
export type EditState = z.infer<typeof EditStateSchema>;
