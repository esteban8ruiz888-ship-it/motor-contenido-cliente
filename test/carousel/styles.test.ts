import { describe, expect, it } from "vitest";
import { AREA_BOTTOM, contrastRatio, DEFAULT_THEME, layoutSlide, posterBackground, SLIDE_HEIGHT, slideToSvg } from "../../src/carousel/layout.ts";
import { STYLES, type Slide, type Style } from "../../src/carousel/schema.ts";
import { attr, expectNoOverflow, slides, stepN, tagsOf, textsOf, TINY_PNG, visuals } from "./helpers.ts";

const ACC = "#2563EB";
const base = { index: 2, total: 7, theme: DEFAULT_THEME, accent: ACC, handle: "tumarca", keyword: "PH" };
const svgOf = (s: Slide, style: Style, o: Record<string, unknown> = {}) => slideToSvg(s, { ...base, style, ...o });
const bgFill = (svg: string) => attr(tagsOf(svg, "background")[0], "fill")!;
const lum = (hex: string) => {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!;
};
const PHOTO = `data:image/png;base64,${TINY_PNG}`;

/** One slide of every kind, with every visual type on a step. */
const ALL: Slide[] = [
  slides.cover({ visual: visuals.chat() }),
  slides.problem(),
  slides.solution({ visual: visuals.cards() }),
  slides.list(),
  slides.proof(),
  stepN(1, { visual: visuals.flow() }),
  stepN(2, { visual: visuals.sheet({ highlight: 1 }) }),
  stepN(3, { visual: visuals.chat() }),
  stepN(4, { visual: visuals.cards() }),
  stepN(5, { visual: visuals.screenshot() }),
  slides.compare(),
  slides.mistake(),
  slides.cta(),
];

describe("visual styles", () => {
  it("claro is the default and draws exactly what it drew before", () => {
    for (const s of ALL) expect(svgOf(s, "claro")).toBe(slideToSvg(s, base));
  });

  it("marks the style on the svg", () => {
    for (const style of STYLES) expect(svgOf(slides.problem(), style)).toContain(`data-style="${style}"`);
  });

  for (const style of STYLES) {
    it(`${style}: no text overflows and the content stays between header and footer, for every kind and visual`, () => {
      ALL.forEach((s, i) => {
        const opts = { index: i, total: ALL.length, images: { "panel.png": { uri: PHOTO, width: 1200, height: 800 } }, ordinal: 2 };
        const layout = layoutSlide(s, { ...base, ...opts, style });
        expectNoOverflow(layout.svg);
        expect(layout.bottom, `${s.kind} bottom`).toBeLessThanOrEqual(AREA_BOTTOM + 30);
      });
    }, 60_000);
  }

  describe("noche", () => {
    it("is a deep color of the accent family, not pure black, with white headings and a bright accent tint", () => {
      const svg = svgOf(slides.problem(), "noche");
      const bg = bgFill(svg);
      expect(bg).not.toBe("#000000");
      expect(lum(bg)).toBeLessThan(0.03);
      const [r, , b] = [1, 3, 5].map((i) => parseInt(bg.slice(i, i + 2), 16));
      expect(b!).toBeGreaterThan(r!); // blue pillar: a navy, not a grey
      const heading = tagsOf(svg, "heading")[0];
      expect(attr(heading, "fill")).toBe("#FFFFFF");
      const accent = /<tspan fill="(#[0-9A-F]{6})"/.exec(svg)?.[1];
      expect(accent).toBeDefined();
      expect(accent).not.toBe(ACC);
      expect(lum(accent!)).toBeGreaterThan(lum(ACC));
      expect(contrastRatio(accent!, bg)).toBeGreaterThan(4.5);
    });

    it("without a photo draws a soft radial glow and no image", () => {
      const svg = svgOf(slides.problem(), "noche");
      expect(svg).toContain("<radialGradient");
      expect(tagsOf(svg, "photo")).toHaveLength(0);
    });

    it("with a photo draws it full-bleed under a darkening gradient", () => {
      const svg = svgOf(slides.problem(), "noche", { photo: PHOTO });
      const photo = tagsOf(svg, "photo")[0];
      expect(photo).toBeDefined();
      expect(attr(photo, "width")).toBe("1080");
      expect(attr(photo, "height")).toBe("1350");
      expect(attr(photo, "preserveAspectRatio")).toBe("xMidYMid slice");
      expect(tagsOf(svg, "photo-shade").length).toBeGreaterThan(0);
      expect(svg.indexOf('data-role="photo"')).toBeLessThan(svg.indexOf('data-role="photo-shade"'));
    });

    it("ignores the photo in the other styles", () => {
      for (const style of ["claro", "poster", "nota"] as const) expect(tagsOf(svgOf(slides.problem(), style, { photo: PHOTO }), "photo")).toHaveLength(0);
    });
  });

  describe("poster", () => {
    it("paints the cover and the cta full-bleed with the accent family, white text readable on it", () => {
      for (const s of [slides.cover(), slides.cta()]) {
        const svg = svgOf(s, "poster");
        const bg = bgFill(svg);
        expect(bg).toBe(posterBackground(ACC));
        expect(contrastRatio("#FFFFFF", bg)).toBeGreaterThanOrEqual(4.5);
        expect(attr(tagsOf(svg, "heading")[0], "fill")).toBe("#FFFFFF");
      }
      // Gold is too light for white text: the background is darkened until it reads.
      expect(contrastRatio("#FFFFFF", posterBackground("#CA8A04"))).toBeGreaterThanOrEqual(4.5);
    });

    it("fills the width with a huge cover heading", () => {
      const svg = svgOf(slides.cover({ heading: "Deja de responder *lo mismo*" }), "poster");
      const size = Number(attr(tagsOf(svg, "heading")[0], "font-size"));
      expect(size).toBeGreaterThanOrEqual(110);
      expect(tagsOf(svg, "heading").length).toBeGreaterThanOrEqual(2);
      expect(tagsOf(svg, "heading").length).toBeLessThanOrEqual(4);
      expect(tagsOf(svg, "window")).toHaveLength(0);
    });

    it("draws inner slides on white with one oversized number and no grid", () => {
      const svg = svgOf(slides.problem(), "poster", { index: 1 });
      expect(bgFill(svg)).toBe("#FFFFFF");
      expect(tagsOf(svg, "grid")).toHaveLength(0);
      const big = tagsOf(svg, "big-number")[0];
      expect(big).toBeDefined();
      expect(Number(attr(big, "font-size"))).toBeGreaterThanOrEqual(160);
      expect(textsOf(svg, "big-number")[0]).toBe("02");
      expect(textsOf(svgOf(stepN(3), "poster"), "big-number")[0]).toBe("03");
    });
  });

  describe("nota", () => {
    it("puts each slide on one large note card with the avatar and handle inside it at the top", () => {
      const svg = svgOf(slides.problem(), "nota");
      const card = tagsOf(svg, "note-card")[0];
      expect(card).toBeDefined();
      const [x, y, w, h] = ["x", "y", "width", "height"].map((a) => Number(attr(card, a)));
      expect(w!).toBeGreaterThan(900);
      expect(h!).toBeGreaterThan(1000);
      const avatar = tagsOf(svg, "avatar")[0];
      const cx = Number(attr(avatar, "cx"));
      const cy = Number(attr(avatar, "cy"));
      expect(cx).toBeGreaterThan(x!);
      expect(cx).toBeLessThan(x! + 200);
      expect(cy).toBeGreaterThan(y!);
      expect(cy).toBeLessThan(y! + 160);
      const heading = tagsOf(svg, "heading")[0];
      expect(attr(heading, "text-anchor")).toBeUndefined();
      expect(Number(attr(heading, "x"))).toBeGreaterThan(x!);
    });
  });

  describe("new kinds", () => {
    it("a step shows 'Paso N' and a visual at least 45% of the slide high", () => {
      for (const style of STYLES) {
        for (const visual of [visuals.flow(), visuals.chat(), visuals.cards(), visuals.sheet()]) {
          const svg = svgOf(stepN(2, { visual }), style);
          if (style === "poster") expect([textsOf(svg, "big-number")[0], textsOf(svg, "big-number-label")[0]]).toEqual(["02", "PASO"]);
          else expect(textsOf(svg, "chip-text")[0]).toBe("PASO 2");
          const win = tagsOf(svg, "window")[0];
          expect(Number(attr(win, "height")), `${style} ${visual.type}`).toBeGreaterThanOrEqual(0.45 * SLIDE_HEIGHT);
        }
      }
    });

    it("a compare shows both sides with default labels", () => {
      const svg = svgOf(slides.compare(), "claro");
      expect(textsOf(svg, "compare-label")).toEqual(["ANTES", "DESPUÉS"]);
      expect(textsOf(svg, "compare-before").join(" ")).toContain("Revisabas cada propuesta");
      expect(textsOf(svg, "compare-after").join(" ")).toContain("mejor precio");
      const custom = svgOf(slides.compare({ compare: { before: "A mano", after: "Solo", beforeLabel: "Tú", afterLabel: "El agente" } }), "claro");
      expect(textsOf(custom, "compare-label")).toEqual(["TÚ", "EL AGENTE"]);
    });

    it("a mistake shows its number, a ✗ mark and the fix with a ✓ mark", () => {
      const svg = svgOf(slides.mistake(), "nota", { ordinal: 2 });
      expect(textsOf(svg, "mistake-label")[0]).toBe("ERROR 02");
      expect(tagsOf(svg, "mark-wrong")).toHaveLength(1);
      expect(tagsOf(svg, "mark-right")).toHaveLength(1);
      expect(textsOf(svg, "fix").join(" ")).toContain("Empieza por una sola tarea");
    });

    it("a flow draws one box per node and an arrow between each pair", () => {
      const svg = svgOf(stepN(1, { visual: visuals.flow() }), "claro");
      expect(tagsOf(svg, "flow-node")).toHaveLength(3);
      expect(tagsOf(svg, "flow-arrow")).toHaveLength(2);
      expect(textsOf(svg, "flow-label")).toEqual(["WhatsApp", "Agente", "Hoja de precios"]);
    });

    it("a sheet draws the header, every row and marks the highlighted one", () => {
      const svg = svgOf(stepN(1, { visual: visuals.sheet({ highlight: 1 }) }), "claro");
      expect(textsOf(svg, "sheet-head")).toEqual(["Proveedor", "Pañales", "Toallitas"]);
      expect(tagsOf(svg, "sheet-row")).toHaveLength(3);
      expect(tagsOf(svg, "sheet-highlight")).toHaveLength(1);
    });

    it("a screenshot embeds the capture in a window, or a placeholder when it is missing", () => {
      const images = { "panel.png": { uri: PHOTO, width: 1200, height: 800 } };
      const svg = svgOf(stepN(1, { visual: visuals.screenshot({ title: "Panel" }) }), "claro", { images });
      const img = tagsOf(svg, "screenshot")[0];
      expect(img).toBeDefined();
      expect(img).toContain(PHOTO);
      const missing = svgOf(stepN(1, { visual: visuals.screenshot() }), "claro");
      expect(tagsOf(missing, "screenshot")).toHaveLength(0);
      expect(tagsOf(missing, "screenshot-missing")).toHaveLength(1);
    });
  });
});

describe("contrast of white text on accent panels", () => {
  it("the after side, the agent node and the noche keyword pill stay readable with a gold accent", () => {
    const GOLD = "#CA8A04";
    const fillOf = (svg: string, role: string) => attr(tagsOf(svg, role).at(-1), "fill")!;
    const compare = slideToSvg(slides.compare(), { ...base, accent: GOLD, style: "noche" });
    expect(contrastRatio("#FFFFFF", fillOf(compare, "compare-side"))).toBeGreaterThanOrEqual(4.5);
    const flow = slideToSvg(stepN(1, { visual: visuals.flow() }), { ...base, accent: GOLD });
    const agent = tagsOf(flow, "flow-node").map((t) => attr(t, "fill")!).find((f) => f !== "#FFFFFF")!;
    expect(contrastRatio("#FFFFFF", agent)).toBeGreaterThanOrEqual(4.5);
    const cta = slideToSvg(slides.cta(), { ...base, accent: GOLD, style: "noche" });
    expect(contrastRatio("#FFFFFF", fillOf(cta, "keyword-pill"))).toBeGreaterThanOrEqual(4.5);
  });
});
