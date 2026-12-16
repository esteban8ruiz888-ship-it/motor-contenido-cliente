import { z } from "zod";
import { DialogueLineSchema, ShotSchema, type Script } from "../scripting/schema.ts";
import { estimateDurationS } from "../scripting/text.ts";

/** Atención (hook) → Problema → Solución → Prueba social → Acción (cta). Old stored scripts arrive adapted by parseScriptMd. */
export const SEGMENT_IDS = ["hook", "problema", "solucion", "prueba", "cta"] as const;

export const EditManifestSchema = z.object({
  version: z.literal(1),
  scriptId: z.string().min(1),
  title: z.string(),
  createdAt: z.string(),
  language: z.literal("es"),
  target: z.object({
    platform: z.literal("instagram"),
    aspectRatio: z.literal("9:16"),
    maxDurationS: z.literal(90),
  }),
  hook: z.string(),
  segments: z.array(
    z.object({
      id: z.enum(SEGMENT_IDS),
      text: z.string(),
      estimatedStartS: z.number(),
      estimatedDurationS: z.number(),
    }),
  ),
  onScreenText: z.array(z.string()),
  cta: z.object({ type: z.string(), text: z.string() }),
  takes: z.array(z.object({ path: z.string(), sizeBytes: z.number() })),
  /** The fixed title shown at the top of the whole video, when the script has one. */
  topTitle: z.string().optional(),
  /** The b-roll list: which image goes over which spoken line. */
  shots: z.array(ShotSchema).optional(),
  /** The lines of a two-person dialogue, in order. */
  dialogue: z.array(DialogueLineSchema).optional(),
  notes: z.array(z.string()),
});
export type EditManifest = z.infer<typeof EditManifestSchema>;

/** The parts of a script the manifest needs; a full `Script` fits. */
export type ManifestScript = Pick<Script, "title" | "hook" | "sections" | "cta" | "onScreenText"> &
  Partial<Pick<Script, "topTitle" | "shots" | "dialogue">> & {
    ctaType?: string | null;
  };

const round2 = (n: number): number => Math.round(n * 100) / 100;

export function buildEditManifest(input: {
  script: ManifestScript;
  scriptId: string;
  takes: { path: string; sizeBytes: number }[];
  now: Date;
}): EditManifest {
  const { script, scriptId, takes, now } = input;
  const texts: Record<(typeof SEGMENT_IDS)[number], string> = {
    hook: script.hook,
    problema: script.sections.problema,
    solucion: script.sections.solucion,
    prueba: script.sections.prueba,
    cta: script.cta,
  };
  let start = 0;
  const segments = SEGMENT_IDS.map((id) => {
    const duration = estimateDurationS(texts[id]);
    const seg = { id, text: texts[id], estimatedStartS: round2(start), estimatedDurationS: round2(duration) };
    start += duration;
    return seg;
  });

  return EditManifestSchema.parse({
    version: 1,
    scriptId,
    title: script.title,
    createdAt: now.toISOString(),
    language: "es",
    target: { platform: "instagram", aspectRatio: "9:16", maxDurationS: 90 },
    hook: script.hook,
    segments,
    onScreenText: script.onScreenText,
    cta: { type: script.ctaType ?? "unknown", text: script.cta },
    takes,
    ...(script.topTitle && { topTitle: script.topTitle }),
    ...(script.shots && script.shots.length > 0 && { shots: script.shots }),
    ...(script.dialogue && script.dialogue.length > 0 && { dialogue: script.dialogue }),
    notes: [
      "Los tiempos son estimados a partir de la cantidad de palabras (170 palabras por minuto), no medidos sobre el material grabado.",
    ],
  });
}
