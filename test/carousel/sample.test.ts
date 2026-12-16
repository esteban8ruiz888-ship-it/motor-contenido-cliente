import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { DEFAULT_ACCENTS } from "../../src/carousel/config.ts";
import { renderCarousel } from "../../src/carousel/render.ts";
import { renderSample, SAMPLE_CAROUSEL, sampleFor } from "../../src/carousel/sample.ts";
import { CarouselSchema } from "../../src/carousel/schema.ts";
import { useTempDirs } from "./helpers.ts";

const tmp = useTempDirs();

describe("SAMPLE_CAROUSEL", () => {
  it("is a valid 7-slide carousel in the approved narrative order", () => {
    expect(CarouselSchema.safeParse(SAMPLE_CAROUSEL).success).toBe(true);
    expect(SAMPLE_CAROUSEL.slides.map((s) => s.kind)).toEqual(["cover", "problem", "solution", "list", "proof", "solution", "cta"]);
    expect(SAMPLE_CAROUSEL.keyword).toBe("PH");
  });

  it("belongs to the propiedad horizontal pillar, so it renders in blue", () => {
    expect(SAMPLE_CAROUSEL.pillar).toBe("ia-propiedad-horizontal");
    expect(DEFAULT_ACCENTS["ia-propiedad-horizontal"]).toBe("#2563EB");
  });

  it("uses a clearly fake placeholder stat", () => {
    expect(SAMPLE_CAROUSEL.slides[4]?.stat).toEqual({ value: "X horas", label: "ejemplo" });
  });

  it("has a chat on the cover, cards on a solution, and a gift title with keyword PH on the cta", () => {
    expect(SAMPLE_CAROUSEL.slides[0]?.visual?.type).toBe("chat");
    expect(SAMPLE_CAROUSEL.slides[2]?.visual?.type).toBe("cards");
    expect(SAMPLE_CAROUSEL.slides[6]?.giftTitle).toBeTruthy();
  });

  it("contains no digits at all, so no real-looking number slips in", () => {
    const text = JSON.stringify(SAMPLE_CAROUSEL.slides.map((s) => ({ ...s, kind: undefined })));
    expect(text.replace(/X horas/g, "")).not.toMatch(/\d/);
  });

  it("keeps bypassing the brand validation, so its placeholder gift never counts as a wrong gift", async () => {
    const source = await readFile(join("src", "carousel", "sample.ts"), "utf8");
    expect(source).not.toMatch(/validateCarousel|validate\.ts/);
    expect(CarouselSchema.safeParse(SAMPLE_CAROUSEL).success).toBe(true);
  });

  it("renders seven PNGs", async () => {
    const out = await tmp();
    const res = await renderCarousel(SAMPLE_CAROUSEL, out, { fontsDir: `${out}/sin-fuentes` });
    expect(res.png).toHaveLength(7);
    expect((await readdir(out)).filter((f) => f.endsWith(".png"))).toHaveLength(7);
  });
});

describe("sampleFor / renderSample", () => {
  it("sampleFor swaps only the pillar", () => {
    const other = sampleFor("automatizacion");
    expect(other.pillar).toBe("automatizacion");
    expect({ ...other, pillar: SAMPLE_CAROUSEL.pillar }).toEqual(SAMPLE_CAROUSEL);
  });

  it("renders the default sample in blue under <root>/sample", async () => {
    const root = await tmp();
    const res = await renderSample({ outRoot: root, brandDir: join(root, "sin-brand") });
    expect(res.outDir).toBe(join(root, "sample"));
    const svg = await readFile(join(res.outDir, "slide-01.svg"), "utf8");
    expect(svg).toContain("#2563EB");
    expect(svg).not.toContain("#059669");
  });

  it("--sample-pillar renders the same sample with the chosen accent under <root>/sample-<pillar>", async () => {
    const root = await tmp();
    const res = await renderSample({ pillar: "automatizacion", outRoot: root, brandDir: join(root, "sin-brand") });
    expect(res.outDir).toBe(join(root, "sample-automatizacion"));
    expect(res.png).toHaveLength(7);
    for (const f of res.svg) {
      const svg = await readFile(f, "utf8");
      expect(svg).toContain("#059669");
      expect(svg).not.toContain("#2563EB");
    }
  });

  it("rejects a pillar that has no accent, listing the valid ones", async () => {
    const root = await tmp();
    await expect(renderSample({ pillar: "inventado", outRoot: root, brandDir: join(root, "sin-brand") })).rejects.toThrow(/inventado.*automatizacion/s);
  });
});
