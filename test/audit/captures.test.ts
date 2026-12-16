import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadCaptures, matchCaptureName } from "../../src/carousel/assets.ts";
import { renderCarousel } from "../../src/carousel/render.ts";
import { carouselValidationContext, validateCarousel } from "../../src/carousel/validate.ts";
import { completeKit, stepN, TINY_PNG, useTempDirs, validCarouselFor, visuals } from "../carousel/helpers.ts";

const tmp = useTempDirs();
const PNG = Buffer.from(TINY_PNG, "base64");
// macOS screenshot names carry a NARROW NO-BREAK SPACE (U+202F) before "a. m." and may be NFD.
const REAL = "Captura de pantalla 2026-11-18 a las 10.00.00 a. m..png".normalize("NFD");
const TYPED = "Captura de pantalla 2026-11-18 a las 10.00.00 a. m..png";

describe("B8 capture names: NFC + whitespace folding", () => {
  it("matchCaptureName maps a typed name back to the real file name", () => {
    expect(matchCaptureName(TYPED, [REAL, "otra.png"])).toBe(REAL);
    expect(matchCaptureName("nada.png", [REAL])).toBeUndefined();
  });

  it("the validator accepts the typed name and the renderer embeds the real file", async () => {
    const out = await tmp();
    const caps = join(out, "capturas");
    await mkdir(caps);
    await writeFile(join(caps, REAL), PNG);
    const c = validCarouselFor("paso_a_paso");
    c.slides[1] = stepN(1, { visual: visuals.screenshot({ file: TYPED }) });
    const brand = await completeKit();
    const files = (await loadCaptures(out)).map((x) => x.file);
    const errors = validateCarousel(c, carouselValidationContext(brand, null, undefined, files)).errors;
    expect(errors.map((e) => e.message).join(" ")).not.toMatch(/not an available capture/);
    const res = await renderCarousel(c, join(out, "r"), { fontsDir: join(out, "x"), capturesDir: caps });
    expect(await readFile(res.svg[1]!, "utf8")).toContain('data-role="screenshot"');
  });

  it("descriptions typed with plain spaces still attach to the real file", async () => {
    const out = await tmp();
    const caps = join(out, "capturas");
    await mkdir(caps);
    await writeFile(join(caps, REAL), PNG);
    await writeFile(join(caps, "descripciones.json"), JSON.stringify({ [TYPED]: "El panel" }));
    expect(await loadCaptures(out)).toEqual([{ file: REAL, description: "El panel" }]);
  });
});

describe("B9 foto needs photos that decode", () => {
  it("hasReadablePhotos counts only images whose header can be read, not extensions", async () => {
    const { hasReadablePhotos } = await import("../../src/carousel/assets.ts");
    const dir = await tmp();
    await writeFile(join(dir, "fake.png"), "not a png");
    await writeFile(join(dir, "fake.jpg"), "");
    expect(await hasReadablePhotos(dir)).toBe(false);
    await writeFile(join(dir, "real.png"), PNG);
    expect(await hasReadablePhotos(dir)).toBe(true);
    expect(await hasReadablePhotos(join(dir, "missing"))).toBe(false);
  });
});
