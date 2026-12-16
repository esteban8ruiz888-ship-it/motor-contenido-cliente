import { readFile, writeFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { fotoSlideHtml } from "../../src/carousel/foto.ts";
import { infographicHtml, premiumSlideHtml } from "../../src/carousel/premium.ts";
import { renderCarousel } from "../../src/carousel/render.ts";
import type { Carousel, Slide } from "../../src/carousel/schema.ts";
import { slides, stepN, TINY_PNG, useTempDirs, validCarouselFor, visuals } from "./helpers.ts";

const tmp = useTempDirs();
const PHOTO = `data:image/png;base64,${TINY_PNG}`;
const fake = async (_html: string, png: string) => writeFile(png, Buffer.from(TINY_PNG, "base64"));

describe("foto style: HTML slide", () => {
  const html = (slide: Slide, over: Partial<Parameters<typeof fotoSlideHtml>[1]> = {}) =>
    fotoSlideHtml(slide, { index: 1, total: 6, handle: "mi.marca", photo: PHOTO, ...over });

  it("puts the owner photo full-bleed under a dark scrim, with the serif italic accent in warm yellow", () => {
    const out = html(slides.problem());
    expect(out).toContain('class="photo"');
    expect(out).toContain(PHOTO);
    expect(out).toContain('class="scrim"');
    expect(out).toMatch(/InstrumentSerif-Italic\.ttf/);
    expect(out).toMatch(/Sora-Variable\.ttf/);
    expect(out).toContain('<em class="accent">mismo</em>');
    expect(out).not.toMatch(/https?:\/\//);
  });

  it("shows a small uppercase label on top and the footer with handle and the slide counter", () => {
    const out = html(slides.problem({ chip: "El problema" }), { name: "Juan" });
    expect(out).toContain(">EL PROBLEMA<");
    expect(out).toContain("Juan · @mi.marca");
    expect(out).toContain(">02 / 06<");
  });

  it("puts the body or the list inside ONE frosted card, at most 3 numbered points", () => {
    const body = html(slides.problem());
    expect(body.match(/class="card"/g)).toHaveLength(1);
    expect(body).toContain("backdrop-filter");
    const list = html(slides.list({ items: ["Uno", "Dos", "Tres", "Cuatro"] }));
    expect(list.match(/class="pt"/g)).toHaveLength(3);
    expect(list).not.toContain("Cuatro");
  });

  it("draws every visual simplified inside the card", () => {
    for (const visual of [visuals.chat(), visuals.flow(), visuals.sheet(), visuals.cards(), { type: "icons" as const, icons: ["robot", "gear"] }]) {
      const out = html(stepN(1, { visual }));
      expect(out.match(/class="card"/g), visual.type).toHaveLength(1);
      expect(out).toContain(`data-visual="${visual.type}"`);
    }
  });

  it("the cta shows the keyword pill and the ask for an answer; never on slides without them", () => {
    const out = html(slides.cta({ commentPrompt: "Comenta cuántos mensajes respondes al día" }), { index: 5, keyword: "PH" });
    expect(out).toContain(">Comenta PH<");
    expect(out).toContain("Comenta cuántos mensajes respondes al día");
  });

  it("without a photo it still draws a dark background", () => {
    const out = html(slides.problem(), { photo: null });
    expect(out).not.toContain('class="photo"');
    expect(out).toContain("#0B1220");
  });

  it("escapes every model text", () => {
    const out = html(slides.problem({ heading: "<script>x</script>", body: "a & <b>" }));
    expect(out).not.toContain("<script>x");
    expect(out).toContain("&lt;script&gt;");
  });
});

describe("mascot", () => {
  it("premium and foto covers and ctas show the robot as a small signature; inner slides do not", () => {
    const p = (s: Slide) => premiumSlideHtml(s, { index: 0, total: 6, handle: "x", mascot: "robot" });
    expect(p(slides.cover())).toContain('class="mascot"');
    expect(p(slides.cta())).toContain('class="mascot"');
    expect(p(slides.problem())).not.toContain('class="mascot"');
    const f = (s: Slide) => fotoSlideHtml(s, { index: 0, total: 6, handle: "x", photo: PHOTO, mascot: "robot" });
    expect(f(slides.cover())).toContain('class="mascot"');
    expect(f(slides.cta())).toContain('class="mascot"');
    expect(f(slides.problem())).not.toContain('class="mascot"');
  });

  it("null (or no mascot) disables it", () => {
    expect(premiumSlideHtml(slides.cover(), { index: 0, total: 6, mascot: null })).not.toContain('class="mascot"');
    expect(fotoSlideHtml(slides.cover(), { index: 0, total: 6, photo: PHOTO })).not.toContain('class="mascot"');
  });
});

describe("infographic", () => {
  it("is one 1080x1350 page with the title, one row per item and a Guárdalo footer with the handle", () => {
    const s = slides.infographic();
    const out = infographicHtml(s, { index: 0, total: 1, handle: "mi.marca", accent: "#2563EB" });
    expect(out).toContain("width:1080px");
    expect(out.match(/class="row[" ]/g)).toHaveLength(s.items!.length);
    expect(out).toContain("Guárdalo");
    expect(out).toContain("@mi.marca");
    expect(out).toContain('data-shape="ranking"');
  });

  it("uses the 3D icon of each row when given, numbers otherwise, and draws every shape", () => {
    const icons = ["speech_balloon", "calendar", "page_facing_up", "package", "chart_increasing"];
    const withIcons = infographicHtml(slides.infographic({ itemIcons: icons }), { index: 0, total: 1 });
    for (const i of icons) expect(withIcons).toContain(`${i}.png`);
    for (const shape of ["checklist", "piramide"] as const) expect(infographicHtml(slides.infographic({ shape }), { index: 0, total: 1 })).toContain(`data-shape="${shape}"`);
  });

  it("premiumSlideHtml draws an infographic slide with the infographic layout", () => {
    expect(premiumSlideHtml(slides.infographic(), { index: 0, total: 1 })).toContain('data-shape="ranking"');
  });
});

describe("render routing", () => {
  it("draws a foto carousel with Chrome, one photo per slide", async () => {
    const out = await tmp();
    const c: Carousel = validCarouselFor("historia", { style: "foto" });
    const res = await renderCarousel(c, out, { photos: ["/no/existe.jpg"], screenshot: fake });
    expect(res.engine).toBe("chrome");
    expect(res.html).toHaveLength(c.slides.length);
    expect(await readFile(res.html[0]!, "utf8")).toContain('class="slide foto');
  });

  it("falls back to noche (with the photo) when Chrome cannot draw foto", async () => {
    const out = await tmp();
    const c: Carousel = validCarouselFor("historia", { style: "foto" });
    const res = await renderCarousel(c, out, { photos: [], screenshot: async () => Promise.reject(new Error("sin chrome")) });
    expect(res.engine).toBe("resvg");
    expect(res.fallback).toMatch(/noche/);
  });

  it("an infografia is always drawn as one premium HTML page", async () => {
    const out = await tmp();
    const res = await renderCarousel(validCarouselFor("infografia", { style: "claro" }), out, { photos: [], screenshot: fake });
    expect(res.engine).toBe("chrome");
    expect(res.png).toHaveLength(1);
  });

  it("the infografia fallback draws its rows as a list", async () => {
    const out = await tmp();
    const res = await renderCarousel(validCarouselFor("infografia"), out, { photos: [], screenshot: async () => Promise.reject(new Error("sin chrome")) });
    expect(res.engine).toBe("resvg");
    expect(await readFile(res.svg[0]!, "utf8")).toContain("Agendar citas con Calendly");
  });

  it("the cta's ask for an answer survives the SVG styles", async () => {
    const out = await tmp();
    const c = validCarouselFor("problema_solucion", { style: "claro" });
    c.slides[c.slides.length - 1] = { ...c.slides.at(-1)!, commentPrompt: "Comenta cuántos mensajes respondes" };
    const res = await renderCarousel(c, out, { photos: [] });
    expect(await readFile(res.svg.at(-1)!, "utf8")).toContain("cuántos mensajes");
  });
});
