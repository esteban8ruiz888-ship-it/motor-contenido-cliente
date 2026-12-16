import { z } from "zod";
import { SlideSchema, type Slide } from "../schema.ts";

const StoredSchema = z.object({
  slides: z.array(SlideSchema).min(1),
  pillar: z.string().nullish(),
  keyword: z.string().nullish(),
});

/** The slides of a saved carousel (`slidesJson` of its row), or null when the blob is broken. */
export function parseStoredCarousel(slidesJson: string): { slides: Slide[]; pillar: string | null; keyword: string | null } | null {
  let raw: unknown;
  try {
    raw = JSON.parse(slidesJson);
  } catch {
    return null;
  }
  const r = StoredSchema.safeParse(raw);
  if (!r.success) return null;
  return { slides: r.data.slides, pillar: r.data.pillar ?? null, keyword: r.data.keyword ?? null };
}
