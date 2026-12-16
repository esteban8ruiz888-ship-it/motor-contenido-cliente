import { mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { findFontFiles, renderCarousel, resvgOptions } from "../../src/carousel/render.ts";
import { stepN, useTempDirs, validCarousel, validCarouselFor, visuals } from "./helpers.ts";

const tmp = useTempDirs();
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

describe("renderCarousel", () => {
  it("writes N svg and N png files with sequential names, creating the directory", async () => {
    const out = join(await tmp(), "nested", "deep");
    const carousel = validCarousel();
    const res = await renderCarousel(carousel, out, { handle: "mi.marca", topicMaxChars: 30, fontsDir: join(out, "no-fonts") });
    const n = carousel.slides.length;
    expect(n).toBe(7);
    expect(res.svg).toHaveLength(n);
    expect(res.png).toHaveLength(n);
    expect((await readdir(out)).sort()).toEqual(
      Array.from({ length: n }, (_, i) => String(i + 1).padStart(2, "0")).flatMap((k) => [`slide-${k}.png`, `slide-${k}.svg`]),
    );
    expect(res.png[0]).toBe(join(out, "slide-01.png"));
    for (const p of res.png) {
      const bytes = await readFile(p);
      expect([...bytes.subarray(0, 8)]).toEqual(PNG_SIGNATURE);
      expect((await stat(p)).size).toBeGreaterThan(1024);
    }
    const third = await readFile(res.svg[2]!, "utf8");
    expect(third).toContain("@mi.marca");
    expect(third).not.toContain("03 / 07");
  });

  it("colors every slide with the accent of the carousel's pillar", async () => {
    const out = await tmp();
    const read = async (pillar: string, sub: string) => {
      const res = await renderCarousel(validCarousel({ pillar }), join(out, sub), { fontsDir: join(out, "no-fonts") });
      return readFile(res.svg[1]!, "utf8");
    };
    expect(await read("automatizacion", "a")).toContain('<tspan fill="#059669">');
    expect(await read("ia-propiedad-horizontal", "b")).toContain('<tspan fill="#2563EB">');
    expect(await read("software-a-la-medida", "c")).toContain('<tspan fill="#7C3AED">');
    expect(await read("pillar-desconocido", "d")).toContain('<tspan fill="#0F766E">');
  }, 60_000);

  it("uses the accents map it is given, and the dots of the last slide use the accent too", async () => {
    const out = await tmp();
    const res = await renderCarousel(validCarousel({ pillar: "automatizacion" }), out, {
      accents: { automatizacion: "#0EA5E9" },
      fontsDir: join(out, "no-fonts"),
    });
    const last = await readFile(res.svg.at(-1)!, "utf8");
    expect(last).toContain("#0EA5E9");
    expect(last).not.toContain("#059669");
  });

  it("renders 1080x1350 pixels", async () => {
    const out = await tmp();
    const res = await renderCarousel(validCarousel(), out, { fontsDir: join(out, "no-fonts") });
    const head = await readFile(res.png[0]!);
    expect(head.readUInt32BE(16)).toBe(1080);
    expect(head.readUInt32BE(20)).toBe(1350);
  });

  it("passes the keyword to the cta slide", async () => {
    const out = await tmp();
    const res = await renderCarousel(validCarousel(), out, { fontsDir: join(out, "no-fonts") });
    expect(await readFile(res.svg.at(-1)!, "utf8")).toContain("Comenta CURSO");
  });

  it("embeds the avatar when one is given", async () => {
    const out = await tmp();
    const res = await renderCarousel(validCarousel(), out, {
      handle: "yo",
      avatar: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
      fontsDir: join(out, "no-fonts"),
    });
    expect(await readFile(res.svg[0]!, "utf8")).toContain("<image");
    expect((await stat(res.png[0]!)).size).toBeGreaterThan(1024);
  });
});

describe("re-render into an existing folder", () => {
  it("removes old slide files first, so fewer slides never leave stale PNGs behind", async () => {
    const out = await tmp();
    for (let i = 1; i <= 12; i++) {
      const k = String(i).padStart(2, "0");
      await writeFile(join(out, `slide-${k}.png`), "old");
      await writeFile(join(out, `slide-${k}.svg`), "old");
      await writeFile(join(out, `slide-${k}.html`), "old");
    }
    await writeFile(join(out, "notes.txt"), "keep");
    const carousel = validCarousel();
    await renderCarousel(carousel, out, { fontsDir: join(out, "no-fonts") });
    const files = (await readdir(out)).sort();
    expect(files.filter((f) => f.endsWith(".png"))).toHaveLength(carousel.slides.length);
    expect(files).not.toContain("slide-12.png");
    expect(files).not.toContain("slide-01.html");
    expect(files).toContain("notes.txt");
  });
});

describe("fonts folder", () => {
  it("findFontFiles returns the .ttf and .otf files, sorted, and ignores everything else", async () => {
    const dir = await tmp();
    await writeFile(join(dir, "Sora-Bold.ttf"), "x");
    await writeFile(join(dir, "Inter-Regular.OTF"), "x");
    await writeFile(join(dir, "LEEME.txt"), "x");
    await mkdir(join(dir, "sub.ttf"));
    expect(await findFontFiles(dir)).toEqual([join(dir, "Inter-Regular.OTF"), join(dir, "Sora-Bold.ttf")]);
  });

  it("findFontFiles ignores a missing folder", async () => {
    expect(await findFontFiles(join(await tmp(), "no-existe"))).toEqual([]);
  });

  it("resvgOptions always loads system fonts and adds the font files found", () => {
    expect(resvgOptions([]).font).toMatchObject({ loadSystemFonts: true });
    expect(resvgOptions(["/a/Sora.ttf", "/a/Inter.otf"]).font).toMatchObject({
      loadSystemFonts: true,
      fontFiles: ["/a/Sora.ttf", "/a/Inter.otf"],
    });
    expect(resvgOptions([]).fitTo).toEqual({ mode: "width", value: 1080 });
  });

  it("renderCarousel reports the font files it picked up, and none when the folder is absent", async () => {
    const out = await tmp();
    const fonts = await tmp();
    await writeFile(join(fonts, "Sora-Bold.ttf"), "not a real font");
    const withFonts = await renderCarousel(validCarousel(), join(out, "a"), { fontsDir: fonts });
    expect(withFonts.fontFiles).toEqual([join(fonts, "Sora-Bold.ttf")]);
    expect(withFonts.png).toHaveLength(7);
    const without = await renderCarousel(validCarousel(), join(out, "b"), { fontsDir: join(out, "ausente") });
    expect(without.fontFiles).toEqual([]);
  });
});

describe("renderCarousel styles and assets", () => {
  const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");

  it("draws the style stored in the carousel", async () => {
    const out = await tmp();
    const res = await renderCarousel(validCarousel({ style: "poster" }), out, { fontsDir: join(out, "x"), photosDir: join(out, "none") });
    expect(await readFile(res.svg[1]!, "utf8")).toContain('data-style="poster"');
  });

  it("noche uses the photos of the folder, a different one per slide, the same on every re-render", async () => {
    const out = await tmp();
    const photos = join(out, "fotos");
    await mkdir(photos);
    // Different bytes per file so each data URI is distinct.
    for (let i = 0; i < 8; i++) await writeFile(join(photos, `f${i}.png`), Buffer.concat([PNG, Buffer.from([i])]));
    const render = async (sub: string) => {
      const res = await renderCarousel(validCarousel({ style: "noche" }), join(out, sub), { fontsDir: join(out, "x"), photosDir: photos });
      return Promise.all(res.svg.map(async (p) => /data-role="photo"[^>]*href="([^"]+)"/.exec(await readFile(p, "utf8"))?.[1]));
    };
    const first = await render("a");
    expect(first.every((u) => u !== undefined)).toBe(true);
    expect(new Set(first).size).toBe(first.length);
    expect(await render("b")).toEqual(first);
  });

  it("explicit photos override the folder, and other styles never draw photos", async () => {
    const out = await tmp();
    const file = join(out, "solo.png");
    await writeFile(file, PNG);
    const noche = await renderCarousel(validCarousel({ style: "noche" }), join(out, "n"), { fontsDir: join(out, "x"), photos: [file] });
    expect(await readFile(noche.svg[0]!, "utf8")).toContain('data-role="photo"');
    const claro = await renderCarousel(validCarousel(), join(out, "c"), { fontsDir: join(out, "x"), photos: [file] });
    expect(await readFile(claro.svg[0]!, "utf8")).not.toContain('data-role="photo"');
  });

  it("embeds a screenshot from the captures folder", async () => {
    const out = await tmp();
    const caps = join(out, "capturas");
    await mkdir(caps);
    await writeFile(join(caps, "panel.png"), PNG);
    const c = validCarouselFor("paso_a_paso");
    c.slides[1] = stepN(1, { visual: visuals.screenshot({ file: "panel.png" }) });
    const res = await renderCarousel(c, join(out, "r"), { fontsDir: join(out, "x"), capturesDir: caps });
    expect(await readFile(res.svg[1]!, "utf8")).toContain('data-role="screenshot"');
  });

  it("numbers the mistakes among themselves", async () => {
    const out = await tmp();
    const res = await renderCarousel(validCarouselFor("errores", { style: "nota" }), out, { fontsDir: join(out, "x") });
    expect(await readFile(res.svg[2]!, "utf8")).toContain("ERROR 02");
  });
});
