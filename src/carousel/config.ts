import { readFile } from "node:fs/promises";
import { extname, isAbsolute, join } from "node:path";
import { z } from "zod";

export const CAROUSEL_CONFIG_FILE = "carrusel.json";

/** Accent used when a pillar has none in `accents`. */
export const FALLBACK_ACCENT = "#0F766E";

/** Default accent color per pillar id. */
export const DEFAULT_ACCENTS: Readonly<Record<string, string>> = {
  "ia-propiedad-horizontal": "#2563EB",
  "software-a-la-medida": "#7C3AED",
  automatizacion: "#059669",
  "herramientas-ia": "#DB2777",
  // Gold rather than the amber #D97706 (hue 32), which the no-orange rule rejects.
  "construir-con-ia": "#CA8A04",
};

/** Hue of a #RRGGBB color in degrees (0 to 360); 0 for greys. */
export function hueOf(hex: string): number {
  const r = parseInt(hex.slice(1, 3), 16) / 255;
  const g = parseInt(hex.slice(3, 5), 16) / 255;
  const b = parseInt(hex.slice(5, 7), 16) / 255;
  const max = Math.max(r, g, b);
  const delta = max - Math.min(r, g, b);
  if (delta === 0) return 0;
  const h = max === r ? ((g - b) / delta) % 6 : max === g ? (b - r) / delta + 2 : (r - g) / delta + 4;
  return (h * 60 + 360) % 360;
}

/** Orange family: hue 15 to 40 degrees. */
const ORANGE_HUE_MIN = 15;
const ORANGE_HUE_MAX = 40;

const AccentColorSchema = z
  .string()
  .regex(/^#[0-9a-fA-F]{6}$/, "debe ser un color #RRGGBB")
  .refine((hex) => {
    const hue = hueOf(hex);
    return hue < ORANGE_HUE_MIN || hue > ORANGE_HUE_MAX;
  }, "los tonos naranja (matiz 15 a 40) no están permitidos")
  .transform((hex) => hex.toUpperCase());

/** The accent color of a pillar, or the fallback when the pillar has none. */
export function accentFor(accents: Readonly<Record<string, string>>, pillarId: string): string {
  return accents[pillarId] ?? FALLBACK_ACCENT;
}

function isHttpsUrl(value: string): boolean {
  try {
    return new URL(value).protocol === "https:";
  } catch {
    return false;
  }
}

/** A real gift the owner sends to whoever comments a keyword. */
export const GiftSchema = z.object({
  /** Exact title of the document, as the owner sends it. */
  title: z.string().trim().min(1),
  /** What the reader receives, in one sentence. */
  receive: z.string().trim().min(1),
  /** Public link to the gift. Empty (or absent) means it is not ready yet; otherwise it must be https. */
  url: z
    .string()
    .trim()
    .refine((u) => u === "" || isHttpsUrl(u), "el enlace debe ser una URL https")
    .transform((u) => (u === "" ? undefined : u))
    .optional(),
  /** Reply template for the DM; placeholders: {usuario}, {titulo}, {enlace}. */
  message: z.string().trim().min(1).optional(),
});
export type Gift = z.infer<typeof GiftSchema>;

/** Real gifts by offer keyword. Keywords without an entry have no gift. */
export type Gifts = Readonly<Record<string, Gift>>;

/** The gift of a keyword (case- and space-insensitive), or undefined when the keyword has none. */
export function giftFor(gifts: Gifts | undefined, keyword: string): Gift | undefined {
  if (!gifts) return undefined;
  const wanted = keyword.trim().toLowerCase();
  return Object.entries(gifts).find(([k]) => k.trim().toLowerCase() === wanted)?.[1];
}

export const CarouselConfigSchema = z.object({
  /** Real gift per offer keyword (for example `PH`). Keywords not listed here have no gift. */
  gifts: z.record(z.string(), GiftSchema).optional(),
  /** Accent color per pillar id (#RRGGBB, never orange). Pillars not listed here use the defaults, then the fallback. */
  accents: z
    .record(z.string(), AccentColorSchema)
    .default({})
    .transform((a): Record<string, string> => ({ ...DEFAULT_ACCENTS, ...a })),
  /** Instagram handle shown in the header; a leading @ is optional. */
  handle: z.string().trim().min(1).default("tu.marca"),
  /** Path to a PNG or JPG (relative to the brand folder) embedded as the avatar; null draws initials. */
  avatar: z
    .string()
    .trim()
    .min(1)
    .refine((p) => [".png", ".jpg", ".jpeg"].includes(extname(p).toLowerCase()), "el avatar debe ser un PNG o un JPG")
    .nullable()
    .default(null),
  /** Hashtags per pillar id for the Instagram caption; `default` applies to pillars not listed. Absent means no hashtags. */
  hashtags: z.record(z.string(), z.array(z.string().trim().regex(/^#[\p{L}\p{N}_]+$/u, "cada hashtag empieza con # y no lleva espacios"))).optional(),
  /** Offer id per pillar id, to pick the comment keyword of the caption. A pillar not listed uses the offer with its own id, if any. */
  offerByPillar: z.record(z.string(), z.string().trim().min(1)).optional(),
  /** Followers goal of the /crecimiento page, per platform: how many by which day (YYYY-MM-DD). */
  growthGoal: z
    .object({
      followers: z.number().int().positive().default(10000),
      by: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "debe ser una fecha YYYY-MM-DD").default("2026-12-31"),
    })
    .default({ followers: 10000, by: "2026-12-31" }),
  /**
   * The small signature element on premium and foto covers and ctas: a 3D icon name from assets/iconos3d
   * (checked on load). null disables it.
   */
  mascot: z.string().trim().min(1).nullable().default("robot"),
  /** The owner's name, shown before the handle in the foto footer ("Nombre · @handle"). Absent shows only the handle. */
  name: z.string().trim().min(1).nullable().default(null),
  /** Maximum length of the short topic shown next to the slide counter. */
  topicMaxChars: z.number().int().min(4).max(60).default(22),
  /**
   * Animated carousels (one short MP4 per slide, drawn with the video style). Off by default: it takes minutes and
   * needs HyperFrames. `estilo` names a saved style or a file; absent uses the active `brand/estilo-video.json`.
   * `limiteMin` caps the daily run's animation time: the slides not done by then wait for the next run.
   */
  animado: z
    .object({ activo: z.boolean().default(false), estilo: z.string().trim().min(1).optional(), limiteMin: z.number().int().min(1).max(120).default(15) })
    .strict()
    .default({ activo: false, limiteMin: 15 }),
});
export type CarouselConfig = z.infer<typeof CarouselConfigSchema>;

export const DEFAULT_CAROUSEL_CONFIG: CarouselConfig = CarouselConfigSchema.parse({});

/** Reads `<brandDir>/carrusel.json`. A missing file gives the defaults; an invalid one throws. */
export async function loadCarouselConfig(brandDir = "brand"): Promise<CarouselConfig> {
  const file = join(brandDir, CAROUSEL_CONFIG_FILE);
  let raw: string;
  try {
    raw = await readFile(file, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return DEFAULT_CAROUSEL_CONFIG;
    throw err;
  }
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    throw new Error(`${CAROUSEL_CONFIG_FILE}: no es un JSON válido (${file}).`);
  }
  const res = CarouselConfigSchema.safeParse(json);
  if (!res.success) {
    const problems = res.error.issues.map((i) => `${i.path.join(".") || "valor"}: ${i.message}`);
    throw new Error(`${CAROUSEL_CONFIG_FILE}: configuración inválida (${problems.join("; ")}).`);
  }
  // Checked here and not in the schema: schema.ts imports this module, so its icon list is read only at call time.
  const { isIconName, ICON_NAMES } = await import("./schema.ts");
  if (res.data.mascot !== null && !isIconName(res.data.mascot)) {
    throw new Error(`${CAROUSEL_CONFIG_FILE}: configuración inválida (mascot: "${res.data.mascot}" no es un ícono 3D; usa uno de ${ICON_NAMES.join(", ")} o null).`);
  }
  return res.data;
}

export interface RenderConfig {
  handle: string;
  /** Avatar as a base64 data URI, or null to draw initials. */
  avatar: string | null;
  topicMaxChars: number;
  /** Accent color per pillar id. */
  accents: Record<string, string>;
  fontsDir: string;
  /** 3D icon name of the signature mascot, or null for none. */
  mascot: string | null;
  /** The owner's name for the foto footer, or null. */
  name: string | null;
}

/** Everything the renderer needs from the brand folder: handle, avatar image and fonts folder. */
export async function loadRenderConfig(brandDir = "brand"): Promise<RenderConfig> {
  const config = await loadCarouselConfig(brandDir);
  return {
    handle: config.handle,
    avatar: config.avatar ? await readAvatar(isAbsolute(config.avatar) ? config.avatar : join(brandDir, config.avatar)) : null,
    topicMaxChars: config.topicMaxChars,
    accents: config.accents,
    fontsDir: join(brandDir, "fonts"),
    mascot: config.mascot,
    name: config.name,
  };
}

/** The avatar file as a data URI; an unreadable file means "no avatar" so initials are drawn instead. */
async function readAvatar(path: string): Promise<string | null> {
  try {
    const mime = extname(path).toLowerCase() === ".png" ? "image/png" : "image/jpeg";
    return `data:${mime};base64,${(await readFile(path)).toString("base64")}`;
  } catch {
    return null;
  }
}
