import { DEFAULT_STRUCTURE, DEFAULT_STYLE, ROTATION_STRUCTURES, Structure, Style, STYLES } from "./schema.ts";

/** The narrative structure and visual style of one carousel. */
export interface CarouselFormat {
  structure: Structure;
  style: Style;
}

/**
 * How well each style suits each structure (relative weight; 0 or absent never picks it).
 * paso_a_paso needs room for big mockups (claro, noche); errores reads like opinion notes (nota, poster);
 * historia wants the dark, photographic mood (noche).
 * premium is the owner's favourite: its heavy weight makes it come roughly every other day (it can never come two
 * days in a row, since yesterday's style is excluded), paired with every structure but errores.
 */
const PREMIUM_WEIGHT = 24;
/**
 * foto (the owner's photo on every slide) only exists when brand/fotos has photos; it sells best (venta) and tells
 * stories (historia). Text-heavy structures (paso_a_paso, errores) never get it.
 */
const FOTO_WEIGHT = 10;
export const STYLE_AFFINITY: Readonly<Record<Structure, Partial<Record<Style, number>>>> = {
  problema_solucion: { claro: 2, noche: 2, poster: 2, nota: 1, premium: PREMIUM_WEIGHT, foto: 4 },
  paso_a_paso: { claro: 3, noche: 3, premium: PREMIUM_WEIGHT },
  historia: { noche: 4, claro: 1, nota: 1, premium: PREMIUM_WEIGHT, foto: FOTO_WEIGHT },
  errores: { nota: 3, poster: 3, noche: 1 },
  antes_despues: { poster: 2, claro: 2, noche: 1, nota: 1, premium: PREMIUM_WEIGHT },
  venta: { premium: PREMIUM_WEIGHT, noche: 4, foto: FOTO_WEIGHT },
  // Never rotated: the infographic is made on its own days and always drawn in premium.
  infografia: { premium: 1 },
};

export interface PickOptions {
  /** Whether brand/fotos has photos. Without them foto is never picked. Defaults to false. */
  hasPhotos?: boolean;
}

/** FNV-1a hash of a string: the seed of the day. */
function hash(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** mulberry32: a small seeded generator returning numbers in [0, 1). */
function rng(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function weighted<T>(options: readonly (readonly [T, number])[], r: number): T {
  const total = options.reduce((sum, [, w]) => sum + w, 0);
  let x = r * total;
  for (const [value, w] of options) {
    if (x < w) return value;
    x -= w;
  }
  return options.at(-1)![0];
}

/**
 * The format of the carousel of `date` (YYYY-MM-DD): seeded by the date, never yesterday's structure nor
 * yesterday's style, and biased toward the styles that suit the chosen structure.
 */
export function pickFormat(date: string, previous?: Partial<CarouselFormat> | null, opts: PickOptions = {}): CarouselFormat {
  const next = rng(hash(`carrusel:${date}`));
  const structures = ROTATION_STRUCTURES.filter((s) => s !== previous?.structure);
  const structure = structures[Math.floor(next() * structures.length)]!;
  const allowed = STYLES.filter((s) => s !== previous?.style && (opts.hasPhotos || s !== "foto"));
  const suited = allowed.map((s) => [s, STYLE_AFFINITY[structure][s] ?? 0] as const);
  const options = suited.some(([, w]) => w > 0) ? suited.filter(([, w]) => w > 0) : suited.map(([s]) => [s, 1] as const);
  return { structure, style: weighted(options, next()) };
}

/** The format stored in a carousel's slidesJson. Carousels stored before formats existed are problema_solucion in claro. */
export function storedFormat(slidesJson: string): CarouselFormat {
  let raw: unknown;
  try {
    raw = JSON.parse(slidesJson);
  } catch {
    raw = null;
  }
  const stored = (raw ?? {}) as { structure?: unknown; style?: unknown };
  const structure = Structure.safeParse(stored.structure);
  const style = Style.safeParse(stored.style);
  return {
    structure: structure.success ? structure.data : DEFAULT_STRUCTURE,
    style: style.success ? style.data : DEFAULT_STYLE,
  };
}
