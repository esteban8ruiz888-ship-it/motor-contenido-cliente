import { existsSync } from "node:fs";
import { readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { chromeArgs, chromePath, chromeScreenshot, DEFAULT_CHROME_PATH } from "../../src/carousel/chrome.ts";
import { iconsFor, premiumSlideHtml } from "../../src/carousel/premium.ts";
import { buildCarouselSystemPrompt } from "../../src/carousel/prompt.ts";
import { contrastRatio } from "../../src/carousel/layout.ts";
import { renderCarousel } from "../../src/carousel/render.ts";
import { ICON_MEANINGS, ICON_NAMES, STYLES, structureProblems, type Carousel, type Slide } from "../../src/carousel/schema.ts";
import { carouselValidationContext, validateCarousel } from "../../src/carousel/validate.ts";
import { completeKit, slides, stepN, TINY_PNG, useTempDirs, validCarouselFor, visuals } from "./helpers.ts";

const tmp = useTempDirs();
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

const premium = (over: Partial<Carousel> = {}): Carousel => validCarouselFor("paso_a_paso", { style: "premium", ...over });
const iconsCover = (icons: string[]): Slide => slides.cover({ visual: { type: "icons", icons } });

describe("premium style: content model", () => {
  it("is a style, and the icon list is the fixed set of 3D icons on disk with a Spanish meaning each", () => {
    expect(STYLES).toContain("premium");
    expect(ICON_NAMES).toHaveLength(24);
    for (const name of ICON_NAMES) {
      expect(existsSync(join("assets", "iconos3d", `${name}.png`)), name).toBe(true);
      expect(ICON_MEANINGS[name].length).toBeGreaterThan(2);
    }
    expect(ICON_MEANINGS.robot).toContain("agente");
  });

  it("an icons visual needs 2 to 3 known icon names", () => {
    const list = (icons: string[]) => [iconsCover(icons), stepN(1), stepN(2), stepN(3), slides.cta()];
    expect(structureProblems(list(["robot", "money_bag"]), { structure: "paso_a_paso" })).toEqual([]);
    expect(structureProblems(list(["robot", "unicornio"]), { structure: "paso_a_paso" }).join(" ")).toMatch(/unicornio/);
    expect(structureProblems(list(["robot"]), { structure: "paso_a_paso" }).join(" ")).toMatch(/2 to 3 icons/);
    expect(structureProblems(list(["robot", "key", "brain", "house"]), { structure: "paso_a_paso" }).join(" ")).toMatch(/2 to 3 icons/);
  });

  it("the validator accepts icons only in a premium carousel", async () => {
    const ctx = carouselValidationContext(await completeKit(), null, {}, []);
    const base = premium();
    const withIcons = { ...base, slides: [iconsCover(["robot", "speech_balloon", "money_bag"]), ...base.slides.slice(1)] };
    expect(validateCarousel(withIcons, ctx).errors.filter((e) => e.code === "bad_structure")).toEqual([]);
    const claro = validateCarousel({ ...withIcons, style: "claro" }, ctx);
    expect(claro.errors.find((e) => e.code === "bad_structure")?.message).toMatch(/premium/);
  });

  it("the prompt offers the icons (with their meanings) only for premium", () => {
    const p = buildCarouselSystemPrompt("paso_a_paso", { style: "premium" });
    expect(p).toContain('type: "icons"');
    expect(p).toContain("robot");
    expect(p).toContain(ICON_MEANINGS.speech_balloon);
    expect(p).toContain("office_building");
    expect(buildCarouselSystemPrompt("paso_a_paso", { style: "claro" })).not.toContain('type: "icons"');
    expect(buildCarouselSystemPrompt("paso_a_paso")).not.toContain('type: "icons"');
  });
});

describe("premium style: HTML slide", () => {
  const html = (slide: Slide, over: Partial<Parameters<typeof premiumSlideHtml>[1]> = {}) =>
    premiumSlideHtml(slide, { index: 0, total: 6, accent: "#059669", handle: "mi.marca", ...over });

  it("is a 1080x1350 page with the vendored fonts, the handle, the pill and the accent words in the pillar color", () => {
    const out = html(slides.cover({ chip: "Automatización" }), { accent: "#7C3AED" });
    expect(out).toContain("<!doctype html>");
    expect(out).toContain("width:1080px");
    expect(out).toContain("height:1350px");
    expect(out).toMatch(/@font-face\{font-family:"?Sora"?;src:url\("file:\/\/[^"]+Sora-Variable\.ttf"\)/);
    expect(out).toMatch(/Inter-Variable\.ttf/);
    expect(out).toContain("@mi.marca");
    expect(out).toContain(">AUTOMATIZACIÓN<");
    expect(out).toContain("#7C3AED");
    expect(out).not.toContain("#2563EB");
    expect(out).toContain('<b class="accent">te cuesta horas</b>');
    expect(out).not.toContain("fonts.googleapis");
    expect(out).not.toMatch(/https?:\/\//);
  });

  it("darkens a light accent just enough to read on the paper and under white text", () => {
    const out = html(slides.cover(), { accent: "#D4A017" });
    const color = /h1 \.accent\{color:(#[0-9A-F]{6})/i.exec(out)?.[1];
    expect(color).toBeDefined();
    expect(color!.toUpperCase()).not.toBe("#D4A017");
    expect(contrastRatio(color!, "#F6F7F9")).toBeGreaterThanOrEqual(3.6);
  });

  it("escapes every model text", () => {
    const out = html(slides.problem({ heading: "<script>alert(1)</script> *x & y*", body: 'Un "body" <img onerror=1>', teaser: "<b>t</b>" }));
    expect(out).not.toContain("<script>alert");
    expect(out).not.toContain("<img onerror");
    expect(out).toContain("&lt;script&gt;");
    expect(out).toContain("x &amp; y");
    expect(out).toContain("&lt;b&gt;t&lt;/b&gt;");
  });

  it("the cover shows three glossy icon tiles (the given icons, or ones picked from the text) with a NUEVO pill by default", () => {
    const given = html(iconsCover(["house", "robot", "calendar"]));
    expect(given.match(/class="tile[^"]*"/g)).toHaveLength(3);
    expect(given).toMatch(/class="tile hero"[^>]*>\s*<img[^>]+robot\.png/);
    expect(given).toContain("house.png");
    expect(given).toContain("calendar.png");
    const picked = html(slides.cover({ chip: undefined, heading: "Cómo un *agente* responde el WhatsApp de tus residentes" }));
    expect(picked.match(/class="tile[^"]*"/g)).toHaveLength(3);
    expect(picked).toContain(">NUEVO<");
    expect(picked).toContain("robot.png");
    expect(picked).toContain("speech_balloon.png");
  });

  it("a step shows PASO N and its visual as a big window; a sheet comes with a chat window and a curved arrow", () => {
    const out = html(stepN(2, { visual: visuals.sheet({ highlight: 1 }) }), { index: 2 });
    expect(out).toContain(">PASO 2<");
    expect(out.match(/class="win[ "]/g)?.length).toBeGreaterThanOrEqual(2);
    expect(out).toContain('class="curve"');
    expect(out).toContain('class="best"');
    expect(out).toContain("Propuestas de proveedores");
  });

  it("every visual type is drawn as a window with a floating 3D icon", () => {
    const chat: Slide = stepN(1, { visual: { type: "chat", messages: [{ from: "in", text: "Hola" }, { from: "out", text: "Recibido" }] } });
    for (const s of [chat, stepN(1, { visual: visuals.flow() }), stepN(1, { visual: visuals.sheet() }), slides.solution({ body: undefined, visual: { type: "cards", title: "T", cards: [{ label: "A" }, { label: "B" }] } })]) {
      const out = html(s);
      expect(out, s.visual?.type).toMatch(/class="win[ "]/);
      expect(out, s.visual?.type).toMatch(/class="float[^"]*"[^>]*src="file:\/\/[^"]+\.png"/);
    }
  });

  it("with a photo, a text-only slide becomes the dark photo variant", () => {
    const out = html(slides.solution({ chip: "La lección" }), { photo: "data:image/png;base64,AAAA" });
    expect(out).toContain('class="slide dark"');
    expect(out).toContain("data:image/png;base64,AAAA");
    const light = html(slides.solution({ chip: "La lección" }));
    expect(light).not.toContain("dark");
    expect(light.match(/class="tile[^"]*"/g)?.length).toBeGreaterThanOrEqual(2);
  });

  it("the cta shows the keyword and the gift", () => {
    const out = html(slides.cta(), { index: 5, keyword: "agente" });
    expect(out).toContain(">AGENTE<");
    expect(out).toContain("Comenta AGENTE");
    expect(out).toContain("Guía para automatizar");
  });

  it("picks known icons from Spanish text", () => {
    expect(iconsFor("Compara los precios de tus proveedores por WhatsApp", 3)).toEqual(expect.arrayContaining(["money_bag", "magnifying_glass_tilted_left"]));
    expect(iconsFor("", 3)).toHaveLength(3);
    for (const name of iconsFor("lo que sea", 3)) expect(ICON_NAMES).toContain(name);
  });
});

describe("premium style: Chrome", () => {
  it("uses CHROME_PATH when set, else the macOS default", () => {
    expect(chromePath({ CHROME_PATH: "/opt/chrome" })).toBe("/opt/chrome");
    expect(chromePath({})).toBe(DEFAULT_CHROME_PATH);
    expect(chromePath({ CHROME_PATH: "  " })).toBe(DEFAULT_CHROME_PATH);
  });

  it("screenshots one html file at 1080x1350 in headless mode", () => {
    const args = chromeArgs("/a/slide-01.html", "/a/slide-01.png", "/tmp/profile");
    expect(args).toEqual(expect.arrayContaining(["--headless=new", "--window-size=1080,1350", "--force-device-scale-factor=1", "--screenshot=/a/slide-01.png", "file:///a/slide-01.html"]));
  });

  it("fails when Chrome does not exist", async () => {
    const dir = await tmp();
    const shot = chromeScreenshot({ path: join(dir, "no-chrome"), timeoutMs: 5000 });
    await expect(shot(join(dir, "a.html"), join(dir, "a.png"))).rejects.toThrow();
  });
});

describe("premium style: render", () => {
  it("writes slide-NN.html and slide-NN.png (no svg) through the screenshot function", async () => {
    const out = await tmp();
    const shots: string[] = [];
    const res = await renderCarousel(premium(), out, {
      handle: "mi.marca",
      photos: [],
      screenshot: async (htmlPath, pngPath) => {
        shots.push(htmlPath);
        await writeFile(pngPath, Buffer.from(TINY_PNG, "base64"));
      },
    });
    const n = premium().slides.length;
    expect(res.engine).toBe("chrome");
    expect(res.fallback).toBeUndefined();
    expect(res.png).toHaveLength(n);
    expect(res.html).toHaveLength(n);
    expect(res.svg).toEqual([]);
    expect(shots).toEqual(res.html);
    expect((await readdir(out)).sort()).toEqual(Array.from({ length: n }, (_, i) => String(i + 1).padStart(2, "0")).flatMap((k) => [`slide-${k}.html`, `slide-${k}.png`]));
    expect(await readFile(res.html[1]!, "utf8")).toContain("PASO 1");
  });

  it("falls back to the claro renderer when Chrome fails, and says so", async () => {
    const out = await tmp();
    const res = await renderCarousel(premium(), out, {
      photos: [],
      fontsDir: join(out, "no-fonts"),
      screenshot: async () => {
        throw new Error("chrome no está");
      },
    });
    expect(res.engine).toBe("resvg");
    expect(res.fallback).toMatch(/chrome no está/);
    const files = await readdir(out);
    expect(files.filter((f) => f.endsWith(".html"))).toEqual([]);
    expect(files.filter((f) => f.endsWith(".png"))).toHaveLength(premium().slides.length);
    const svg = await readFile(res.svg[0]!, "utf8");
    expect(svg).toContain('data-role="grid"');
  });

  it("renders a real 1080x1350 PNG with the local Chrome when it is installed", { timeout: 60_000, skip: !existsSync(DEFAULT_CHROME_PATH) }, async () => {
    const out = await tmp();
    const one: Carousel = { ...premium(), slides: [iconsCover(["robot", "speech_balloon", "money_bag"]), ...premium().slides.slice(1)] };
    const res = await renderCarousel({ ...one, slides: one.slides.slice(0, 1) }, out, {
      photos: [],
      screenshot: chromeScreenshot({ path: DEFAULT_CHROME_PATH, timeoutMs: 30_000 }),
    });
    expect(res.engine).toBe("chrome");
    const png = await readFile(res.png[0]!);
    expect([...png.subarray(0, 8)]).toEqual(PNG_SIGNATURE);
    expect(png.readUInt32BE(16)).toBe(1080);
    expect(png.readUInt32BE(20)).toBe(1350);
  });
});
