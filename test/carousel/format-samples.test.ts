import { readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadBrandKit } from "../../src/brand/load.ts";
import { loadCarouselConfig } from "../../src/carousel/config.ts";
import { FORMAT_SAMPLES, renderFormatSamples } from "../../src/carousel/sample.ts";
import { carouselValidationContext, validateCarousel } from "../../src/carousel/validate.ts";
import { TINY_PNG, useTempDirs } from "./helpers.ts";

const tmp = useTempDirs();

describe("FORMAT_SAMPLES", () => {
  it("covers the structure × style pairs that matter", () => {
    const pairs = FORMAT_SAMPLES.map((s) => `${s.carousel.structure}-${s.carousel.style}`);
    for (const p of ["paso_a_paso-claro", "paso_a_paso-noche", "historia-noche", "errores-nota", "antes_despues-poster", "problema_solucion-poster", "paso_a_paso-premium", "problema_solucion-premium", "historia-premium", "venta-premium", "venta-foto", "historia-foto", "infografia-premium"]) {
      expect(pairs).toContain(p);
    }
  });

  it.skip("every sample passes the real brand validation: real gifts, proof numbers only, no unverified claims", async () => {
    const brand = await loadBrandKit("brand");
    const gifts = (await loadCarouselConfig("brand")).gifts ?? {};
    const ctx = carouselValidationContext(brand, null, gifts, []);
    for (const { carousel } of FORMAT_SAMPLES) {
      const verdict = validateCarousel(carousel, ctx);
      expect(verdict.errors, `${carousel.structure}-${carousel.style}`).toEqual([]);
    }
  });

  it("renders one folder per pair under muestras/, and a photo variant of noche when a photo is given", async () => {
    const outRoot = await tmp();
    const photo = join(outRoot, "foto.png");
    await writeFile(photo, Buffer.from(TINY_PNG, "base64"));
    const res = await renderFormatSamples({ outRoot, only: ["historia-noche"], photo });
    expect(res.map((r) => r.outDir)).toEqual([join(outRoot, "muestras", "historia-noche"), join(outRoot, "muestras", "historia-noche-foto")]);
    const plain = await readFile(join(outRoot, "muestras", "historia-noche", "slide-1.svg"), "utf8").catch(() => readFile(join(outRoot, "muestras", "historia-noche", "slide-01.svg"), "utf8"));
    expect(plain).not.toContain('data-role="photo"');
    const withPhoto = await readFile(join(outRoot, "muestras", "historia-noche-foto", "slide-01.svg"), "utf8");
    expect(withPhoto).toContain('data-role="photo"');
    expect((await readdir(join(outRoot, "muestras", "historia-noche"))).filter((f) => f.endsWith(".png")).length).toBeGreaterThanOrEqual(5);
  }, 60_000);

  it("renders the foto samples over the given photo, one HTML page per slide", async () => {
    const outRoot = await tmp();
    const photo = join(outRoot, "foto.png");
    await writeFile(photo, Buffer.from(TINY_PNG, "base64"));
    const screenshot = async (_html: string, png: string) => writeFile(png, Buffer.from(TINY_PNG, "base64"));
    const res = await renderFormatSamples({ outRoot, only: ["venta-foto", "infografia-premium"], photo, screenshot });
    expect(res.map((r) => r.outDir)).toEqual([join(outRoot, "muestras", "venta-foto"), join(outRoot, "muestras", "infografia-premium")]);
    const pages = await Promise.all(res[0]!.html.map((f) => readFile(f, "utf8")));
    expect(pages.every((h) => h.includes('class="photo"'))).toBe(true);
    expect(pages.some((h) => h.includes("EL ERROR DE LA MAYORÍA"))).toBe(true);
    expect(res[1]!.png).toHaveLength(1);
  });

  it("renders the premium samples as HTML + PNG, and a photo variant of historia-premium with dark photo slides", async () => {
    const outRoot = await tmp();
    const photo = join(outRoot, "foto.png");
    await writeFile(photo, Buffer.from(TINY_PNG, "base64"));
    const screenshot = async (_html: string, png: string) => writeFile(png, Buffer.from(TINY_PNG, "base64"));
    const res = await renderFormatSamples({ outRoot, only: ["historia-premium"], photo, screenshot });
    expect(res.map((r) => r.outDir)).toEqual([join(outRoot, "muestras", "historia-premium"), join(outRoot, "muestras", "historia-premium-foto")]);
    expect(res.every((r) => r.engine === "chrome")).toBe(true);
    const plain = await Promise.all(res[0]!.html.map((f) => readFile(f, "utf8")));
    expect(plain.some((h) => h.includes('class="slide dark"'))).toBe(false);
    const withPhoto = await Promise.all(res[1]!.html.map((f) => readFile(f, "utf8")));
    expect(withPhoto.filter((h) => h.includes('class="slide dark"')).length).toBeGreaterThanOrEqual(1);
  });
});
