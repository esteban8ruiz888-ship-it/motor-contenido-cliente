import { join } from "node:path";
import type { Client } from "@libsql/client";
import { isKitReady, type BrandKit } from "../brand/load.ts";
import { listCarousels, saveCarousel } from "../db/repo.ts";
import type { ScriptBrief } from "../planner/brief.ts";
import type { Runner } from "../runner/runner.ts";
import type { ScriptSource } from "../scripting/prompt.ts";
import { BrandKitNotReadyError } from "../scripting/write.ts";
import { CAPTURES_DIR, loadCaptures, PHOTOS_DIR } from "./assets.ts";
import { loadCarouselConfig, loadRenderConfig } from "./config.ts";
import { buildCarouselRequest, buildCarouselRetryPrompt } from "./prompt.ts";
import type { Screenshot } from "./chrome.ts";
import { renderCarousel } from "./render.ts";
import { CarouselAnswerSchema, DEFAULT_STRUCTURE, DEFAULT_STYLE, type Carousel, type Structure, type Style } from "./schema.ts";
import { carouselValidationContext, validateCarousel, type CarouselValidationError } from "./validate.ts";

export type WriteCarouselResult =
  | {
      ok: true;
      carouselId: string;
      carousel: Carousel;
      outDir: string;
      files: string[];
      /** Set when the requested look could not be drawn (premium without Chrome) and a fallback was used: why. */
      renderNote?: string;
    }
  | { ok: false; errors: CarouselValidationError[] };

export interface WriteCarouselArgs {
  db: Client;
  runner: Runner;
  brand: BrandKit;
  now: Date;
  pillar: string;
  source?: ScriptSource | null;
  /** The plan slot's audience brief (audience, scene, sales angle). */
  brief?: ScriptBrief | null;
  /** Daily plan this carousel belongs to (at most one carousel per plan). */
  planId?: string;
  outRoot?: string;
  /** Brand folder with carrusel.json and fonts/. Defaults to `brand`. */
  brandDir?: string;
  /** Overrides the handle from carrusel.json. */
  handle?: string;
  /** Narrative structure to ask for. Defaults to problema_solucion. */
  structure?: Structure;
  /** Visual style to draw. Defaults to claro. */
  style?: Style;
  /** Premium only: how each slide's HTML becomes a PNG. Defaults to the local headless Chrome. */
  screenshot?: Screenshot;
}

/** How many recent titles the writer sees (and the validator compares against). */
export const RECENT_TITLES = 30;

export function slugify(text: string): string {
  const slug = text
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}+/gu, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/g, "");
  return slug === "" ? "carrusel" : slug;
}

export async function writeCarousel(args: WriteCarouselArgs): Promise<WriteCarouselResult> {
  const { db, runner, brand, now, source, outRoot = "out/carousels" } = args;
  if (!isKitReady(brand)) throw new BrandKitNotReadyError(brand.placeholdersLeft);
  const pillar = brand.pillars.find((p) => p.id === args.pillar);
  if (!pillar) {
    throw new Error(`Unknown pillar "${args.pillar}". Valid ids: ${brand.pillars.map((p) => p.id).join(", ")}`);
  }

  // Read the look (handle, avatar, fonts) first: a broken carrusel.json should fail before any model call.
  const brandDir = args.brandDir ?? "brand";
  const look = await loadRenderConfig(brandDir);
  const gifts = (await loadCarouselConfig(brandDir)).gifts ?? {};
  const captures = await loadCaptures(brandDir);
  const structure = args.structure ?? DEFAULT_STRUCTURE;
  // An infografia is always a premium HTML page.
  const style: Style = structure === "infografia" ? "premium" : (args.style ?? DEFAULT_STYLE);

  // The last 30 titles: the model is told not to repeat them, and an identical title is sent back for another topic.
  const recentTitles = (await listCarousels(db)).slice(0, RECENT_TITLES).map((c) => c.title);
  const { system, prompt } = buildCarouselRequest(brand, pillar, source, gifts, { structure, captures, style, recentTitles, ...(args.brief && { brief: args.brief }) });
  const sourceText = source ? [source.caption, source.transcript].filter(Boolean).join("\n") : null;
  const ctx = { ...carouselValidationContext(brand, sourceText, gifts, captures.map((c) => c.file)), recentTitles };
  const cacheKeyParts = [String(now.getTime())];
  // Shape only: validateCarousel checks the structure (with the gift rule) so a structural miss earns the corrective retry.
  const schema = CarouselAnswerSchema;

  // The attempt number is part of the cache key: two retries with the same errors share a prompt and must not
  // get the cached bad answer back.
  // The format is ours, not the model's: whatever the answer says, it is the requested structure and style.
  const attempt = async (p: string, n: number): Promise<Carousel> => ({
    ...(await runner.runJson({ task: "write_carousel", system, prompt: p, schema, cacheKeyParts: [...cacheKeyParts, ...(n > 1 ? [`attempt-${n}`] : [])] })),
    structure,
    style,
  });

  let carousel = await attempt(prompt, 1);
  let verdict = validateCarousel(carousel, ctx);
  if (!verdict.ok) {
    carousel = await attempt(buildCarouselRetryPrompt(prompt, verdict.errors), 2);
    verdict = validateCarousel(carousel, ctx);
    // Answers that are only a few characters over a limit got thrown away (2026-11-20: 19/18 chip, then 72/70
    // heading). Trimming is an easy fix, so that case alone earns a third and last attempt.
    if (!verdict.ok && verdict.errors.every((e) => e.code === "too_dense")) {
      carousel = await attempt(buildCarouselRetryPrompt(prompt, verdict.errors), 3);
      verdict = validateCarousel(carousel, ctx);
    }
    if (!verdict.ok) return { ok: false, errors: verdict.errors };
  }

  const outDir = join(outRoot, `${now.toISOString().slice(0, 10)}-${slugify(carousel.title)}`);
  const rendered = await renderCarousel(carousel, outDir, {
    handle: args.handle ?? look.handle,
    avatar: look.avatar,
    topicMaxChars: look.topicMaxChars,
    accents: look.accents,
    fontsDir: look.fontsDir,
    photosDir: join(brandDir, PHOTOS_DIR),
    capturesDir: join(brandDir, CAPTURES_DIR),
    mascot: look.mascot,
    name: look.name,
    ...(args.screenshot && { screenshot: args.screenshot }),
  });
  const carouselId = await saveCarousel(db, {
    title: carousel.title,
    ...(args.planId && { planId: args.planId }),
    // Pillar and keyword travel with the slides: the publish page builds the caption ("Comenta KEYWORD", pillar hashtags) from them.
    // Structure and style too: the next day's rotation reads them, and a re-render draws the same look.
    slidesJson: JSON.stringify({ slides: carousel.slides, pillar: pillar.id, keyword: carousel.keyword, structure, style, ...(carousel.captureRequest !== undefined && { captureRequest: carousel.captureRequest }) }),
    outDir,
    createdAt: now.getTime(),
  });
  return {
    ok: true,
    carouselId,
    carousel,
    outDir,
    files: [...rendered.svg, ...rendered.html, ...rendered.png],
    ...(rendered.fallback && { renderNote: rendered.fallback }),
  };
}
