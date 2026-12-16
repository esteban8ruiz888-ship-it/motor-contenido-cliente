import { mkdir, readdir, rm, writeFile } from "node:fs/promises";
import { basename, extname, join } from "node:path";
import { Resvg, type ResvgRenderOptions } from "@resvg/resvg-js";
import { findImages, matchCaptureName, readImage } from "./assets.ts";
import { chromeScreenshot, type Screenshot } from "./chrome.ts";
import { accentFor, DEFAULT_ACCENTS } from "./config.ts";
import { DEFAULT_THEME, SLIDE_WIDTH, slideToSvg, type ImageRef, type Theme } from "./layout.ts";
import { fotoSlideHtml } from "./foto.ts";
import { premiumSlideHtml } from "./premium.ts";
import { DEFAULT_STYLE, type Carousel, type Slide, type Style } from "./schema.ts";

export interface RenderOptions {
  theme?: Theme;
  /** Instagram handle shown in the header. */
  handle?: string;
  /** Avatar image as a data URI; without it the handle's initials are drawn. */
  avatar?: string | null;
  /** No longer drawn (v2 has no counter); accepted so older callers keep working. */
  topicMaxChars?: number;
  /** Accent color per pillar id; the carousel's pillar picks one. Defaults to the built-in accents. */
  accents?: Readonly<Record<string, string>>;
  /** Folder scanned for .ttf and .otf files (Sora, Inter, ...). A missing folder is fine. */
  fontsDir?: string;
  /** Folder with the owner's photos for the noche style. Defaults to `brand/fotos`; a missing folder means no photo. */
  photosDir?: string;
  /** Photo files for the noche style; when given, the photos folder is not read. */
  photos?: readonly string[];
  /** Folder with the captures that screenshot visuals show. Defaults to `brand/capturas`. */
  capturesDir?: string;
  /** Premium and foto: turns each slide's HTML into its PNG. Defaults to the local headless Chrome (CHROME_PATH). */
  screenshot?: Screenshot;
  /** The signature 3D icon on premium and foto covers and ctas (carrusel.json `mascot`); null or absent draws none. */
  mascot?: string | null;
  /** The owner's name for the foto footer. */
  name?: string | null;
}

/** The style a carousel is drawn in: an infografia is always a premium page. */
export function drawnStyle(carousel: Carousel): Style {
  return carousel.structure === "infografia" ? "premium" : (carousel.style ?? DEFAULT_STYLE);
}

/** Styles drawn as HTML by Chrome, and the SVG style each falls back to when Chrome cannot draw. */
const HTML_FALLBACK: Partial<Record<Style, Style>> = { premium: "claro", foto: "noche" };

/** The mistake label of a venta carousel. */
const mistakeLabelOf = (carousel: Carousel): string | undefined => (carousel.structure === "venta" ? "El error de la mayoría" : undefined);

/**
 * What the SVG styles can draw: an infographic becomes a list, and the cta's ask for an answer joins its body
 * (the SVG layouts have no place of their own for it).
 */
function forSvg(slide: Slide): Slide {
  if (slide.kind === "infographic") {
    const { itemIcons: _i, shape: _s, ...rest } = slide;
    return { ...rest, kind: "list" };
  }
  if (slide.kind === "cta" && slide.commentPrompt) {
    const { commentPrompt, ...rest } = slide;
    return { ...rest, body: [slide.body, commentPrompt].filter(Boolean).join(" ") };
  }
  return slide;
}

/** FNV-1a hash: picks the photos of a carousel from its title, so re-renders pick the same ones. */
function hash(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** One photo data URI per slide: consecutive photos from a seeded start, so they differ while there are enough. */
async function photosFor(carousel: Carousel, opts: RenderOptions): Promise<(string | null)[]> {
  const n = carousel.slides.length;
  const style = drawnStyle(carousel);
  if (style !== "noche" && style !== "premium" && style !== "foto") return Array.from({ length: n }, () => null);
  const files = opts.photos ? [...opts.photos] : await findImages(opts.photosDir ?? "brand/fotos");
  const images = (await Promise.all(files.map(readImage))).filter((i): i is ImageRef => i !== null);
  if (images.length === 0) return Array.from({ length: n }, () => null);
  const start = hash(carousel.title) % images.length;
  return Array.from({ length: n }, (_, i) => images[(start + i) % images.length]!.uri);
}

/** The captures the screenshot visuals of the carousel name, read once each. Missing files are left out. */
async function capturesFor(carousel: Carousel, dir: string): Promise<Record<string, ImageRef>> {
  const files = [...new Set(carousel.slides.flatMap((s) => (s.visual?.type === "screenshot" ? [s.visual.file] : [])))];
  const out: Record<string, ImageRef> = {};
  const onDisk = files.length > 0 ? (await findImages(dir)).map((p) => basename(p)) : [];
  for (const file of files) {
    // Only plain file names: a screenshot never reaches outside the captures folder.
    if (file !== basename(file)) continue;
    // The name the model wrote may differ from the real one in Unicode form or spaces (macOS screenshot names).
    const real = matchCaptureName(file, onDisk) ?? file;
    const image = await readImage(join(dir, real));
    if (image) out[file] = image;
  }
  return out;
}

export interface RenderedCarousel {
  /** The SVG of each slide; empty when Chrome drew a premium carousel. */
  svg: string[];
  png: string[];
  /** The HTML page of each premium slide (what Chrome screenshotted); empty for the other styles. */
  html: string[];
  /** Font files loaded from the fonts folder. */
  fontFiles: string[];
  /** Who drew the PNGs: resvg (the SVG styles) or Chrome (premium). */
  engine: "resvg" | "chrome";
  /** Set when a premium carousel could not be drawn by Chrome and was drawn in claro instead: why. */
  fallback?: string;
}

const FONT_EXTENSIONS: ReadonlySet<string> = new Set([".ttf", ".otf"]);

/** The .ttf and .otf files directly inside `dir`, sorted by name. A missing folder gives an empty list. */
export async function findFontFiles(dir: string): Promise<string[]> {
  try {
    const entries = await readdir(dir, { withFileTypes: true });
    return entries
      .filter((e) => e.isFile() && FONT_EXTENSIONS.has(extname(e.name).toLowerCase()))
      .map((e) => join(dir, e.name))
      .sort();
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT" || (err as NodeJS.ErrnoException).code === "ENOTDIR") return [];
    throw err;
  }
}

/** resvg options: always the system fonts, plus any font files found in the fonts folder. */
export function resvgOptions(fontFiles: readonly string[] = []): ResvgRenderOptions {
  return {
    fitTo: { mode: "width", value: SLIDE_WIDTH },
    font: { loadSystemFonts: true, ...(fontFiles.length > 0 && { fontFiles: [...fontFiles] }) },
  };
}

export function svgToPng(svg: string, fontFiles: readonly string[] = []): Buffer {
  return new Resvg(svg, resvgOptions(fontFiles)).render().asPng();
}

const slideName = (index: number, total: number): string => `slide-${String(index + 1).padStart(Math.max(2, String(total).length), "0")}`;
const ordinalOf = (carousel: Carousel, index: number): number => carousel.slides.slice(0, index + 1).filter((s) => s.kind === carousel.slides[index]!.kind).length;

/** Premium and foto: slide-NN.html drawn by Chrome into slide-NN.png, one slide at a time. Throws on the first failure. */
async function renderHtml(carousel: Carousel, style: Style, outDir: string, opts: RenderOptions, fontFiles: string[]): Promise<RenderedCarousel> {
  const total = carousel.slides.length;
  const accent = accentFor(opts.accents ?? DEFAULT_ACCENTS, carousel.pillar);
  const photos = await photosFor(carousel, opts);
  const images = await capturesFor(carousel, opts.capturesDir ?? "brand/capturas");
  const screenshot = opts.screenshot ?? chromeScreenshot();
  const result: RenderedCarousel = { svg: [], png: [], html: [], fontFiles, engine: "chrome" };
  for (const [index, slide] of carousel.slides.entries()) {
    const name = slideName(index, total);
    const common = {
      index,
      total,
      handle: opts.handle,
      keyword: carousel.keyword,
      photo: photos[index] ?? null,
      images,
      ordinal: ordinalOf(carousel, index),
      mascot: opts.mascot ?? null,
      ...(mistakeLabelOf(carousel) && { mistakeLabel: mistakeLabelOf(carousel) }),
    };
    const html = style === "foto" ? fotoSlideHtml(slide, { ...common, name: opts.name ?? null }) : premiumSlideHtml(slide, { ...common, accent, avatar: opts.avatar });
    const htmlPath = join(outDir, `${name}.html`);
    const pngPath = join(outDir, `${name}.png`);
    await writeFile(htmlPath, html, "utf8");
    await screenshot(htmlPath, pngPath);
    result.html.push(htmlPath);
    result.png.push(pngPath);
  }
  return result;
}

/**
 * Writes slide-01.png ... slide-NN.png (plus the .svg of each slide, or the .html of each premium slide); creates
 * the directory if needed. A premium carousel that Chrome cannot draw is drawn in claro instead, never lost.
 */
const SLIDE_FILE = /^slide-\d+\.(html|png|svg)$/;

/** Removes every slide file of an earlier render, so a re-render with fewer slides never leaves old PNGs to publish. */
async function clearSlides(outDir: string): Promise<void> {
  for (const f of await readdir(outDir)) if (SLIDE_FILE.test(f)) await rm(join(outDir, f), { force: true });
}

export async function renderCarousel(carousel: Carousel, outDir: string, opts: RenderOptions = {}): Promise<RenderedCarousel> {
  await mkdir(outDir, { recursive: true });
  await clearSlides(outDir);
  const fontFiles = await findFontFiles(opts.fontsDir ?? "brand/fonts");
  const style = drawnStyle(carousel);
  const fallback = HTML_FALLBACK[style];
  if (fallback) {
    try {
      return await renderHtml(carousel, style, outDir, opts, fontFiles);
    } catch (err) {
      await clearSlides(outDir);
      const drawn = await renderSvgCarousel({ ...carousel, style: fallback }, outDir, opts, fontFiles);
      return { ...drawn, fallback: `${style} no se pudo dibujar con Chrome (${(err as Error).message}); se dibujó en ${fallback}` };
    }
  }
  return renderSvgCarousel(carousel, outDir, opts, fontFiles);
}

async function renderSvgCarousel(carousel: Carousel, outDir: string, opts: RenderOptions, fontFiles: string[]): Promise<RenderedCarousel> {
  const total = carousel.slides.length;
  const accent = accentFor(opts.accents ?? DEFAULT_ACCENTS, carousel.pillar);
  const result: RenderedCarousel = { svg: [], png: [], html: [], fontFiles, engine: "resvg" };
  const style = carousel.style ?? DEFAULT_STYLE;
  const photos = await photosFor(carousel, opts);
  const images = await capturesFor(carousel, opts.capturesDir ?? "brand/capturas");
  for (const [index, slide] of carousel.slides.entries()) {
    const ordinal = ordinalOf(carousel, index);
    const name = slideName(index, total);
    const svg = slideToSvg(forSvg(slide), {
      index,
      total,
      theme: opts.theme ?? DEFAULT_THEME,
      accent,
      handle: opts.handle,
      avatar: opts.avatar,
      keyword: carousel.keyword,
      style,
      photo: photos[index] ?? null,
      images,
      ordinal,
    });
    const svgPath = join(outDir, `${name}.svg`);
    const pngPath = join(outDir, `${name}.png`);
    await writeFile(svgPath, svg, "utf8");
    await writeFile(pngPath, svgToPng(svg, fontFiles));
    result.svg.push(svgPath);
    result.png.push(pngPath);
  }
  return result;
}
