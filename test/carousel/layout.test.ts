import { describe, expect, it } from "vitest";
import {
  accentInk,
  accentTint,
  AREA_BOTTOM,
  AREA_TOP,
  CONTENT_BOTTOM,
  counterText,
  DEFAULT_THEME,
  escapeXml,
  initialsOf,
  layoutSlide,
  shortTopic,
  slideToSvg,
  textWidth,
  wrapText,
} from "../../src/carousel/layout.ts";
import { parseAccent, type Slide } from "../../src/carousel/schema.ts";
import { attr, contentBox, estimateLines, expectNoOverflow, linesOf, slides, tagsOf, textsOf, visuals } from "./helpers.ts";

const T = DEFAULT_THEME;
const ACC = "#2563EB";
const opts = { index: 2, total: 7, theme: T, accent: ACC };
const svgOf = (s: Slide, o: Partial<Parameters<typeof slideToSvg>[1]> = {}) => slideToSvg(s, { ...opts, ...o });
const bgFill = (svg: string) => attr(tagsOf(svg, "background")[0], "fill");

describe("theme tokens", () => {
  it("matches the v2 palette and keeps the font stack", () => {
    expect(T).toMatchObject({ paper: "#F7F5F0", ink: "#15181D", body: "#4B5563", white: "#FFFFFF" });
    expect(T.fontFamily).toBe("Sora, Inter, 'Helvetica Neue', Helvetica, Arial, sans-serif");
  });

  it("has no navy and no yellow left", () => {
    const json = JSON.stringify(T).toLowerCase();
    expect(json).not.toContain("navy");
    expect(json).not.toContain("#0f1c2e");
    expect(json).not.toContain("#16273d");
    expect(json).not.toContain("#ffd23f");
  });
});

describe("accent tint", () => {
  it("is the accent at about 10% over white", () => {
    expect(accentTint("#2563EB")).toBe("#E9EFFD");
    expect(accentTint("#000000")).toBe("#E6E6E6");
  });

  it("accentInk is a darker shade of the accent", () => {
    const hex = accentInk("#2563EB");
    expect(hex).toMatch(/^#[0-9A-F]{6}$/);
    const lum = (h: string) => parseInt(h.slice(1, 3), 16) + parseInt(h.slice(3, 5), 16) + parseInt(h.slice(5, 7), 16);
    expect(lum(hex)).toBeLessThan(lum("#2563EB"));
  });
});

describe("wrapText", () => {
  it("returns no lines for empty or blank text", () => {
    expect(wrapText("", 500, 30, false)).toEqual([]);
    expect(wrapText("   \n ", 500, 30, false)).toEqual([]);
  });

  it("keeps text that fits on one line", () => {
    expect(wrapText("hola mundo", 10_000, 30, false)).toEqual(["hola mundo"]);
  });

  it("wraps on word boundaries without exceeding the width", () => {
    const text = "uno dos tres cuatro cinco seis siete ocho nueve diez";
    const max = textWidth("uno dos tres cuatro", 30, false) + 1;
    const lines = wrapText(text, max, 30, false);
    expect(lines.length).toBeGreaterThan(1);
    expect(lines.join(" ")).toBe(text);
    for (const l of lines) expect(textWidth(l, 30, false)).toBeLessThanOrEqual(max);
  });

  it("splits a single word only when it alone exceeds the line", () => {
    const lines = wrapText("hola supercalifragilisticoespialidoso fin", 200, 30, false);
    for (const l of lines) expect(textWidth(l, 30, false)).toBeLessThanOrEqual(200);
    expect(lines.join("").replaceAll(" ", "")).toBe("holasupercalifragilisticoespialidosofin");
  });

  it("collapses repeated whitespace", () => {
    expect(wrapText("a   b\n\nc", 10_000, 30, false)).toEqual(["a b c"]);
  });
});

describe("helpers", () => {
  it("textWidth grows with size and bold, and bold text is wider", () => {
    expect(textWidth("Hola", 40, false)).toBeGreaterThan(textWidth("Hola", 20, false));
    expect(textWidth("Hola mundo", 40, true)).toBeGreaterThan(textWidth("Hola mundo", 40, false));
  });

  it("counterText pads to two digits and appends the topic", () => {
    expect(counterText(0, 7, "Automatiza")).toBe("01 / 07 · Automatiza");
    expect(counterText(6, 7, "x")).toBe("07 / 07 · x");
    expect(counterText(2, 12)).toBe("03 / 12");
  });

  it("shortTopic truncates with an ellipsis and trims the title", () => {
    expect(shortTopic("Automatiza", 22)).toBe("Automatiza");
    const cut = shortTopic("Automatiza lo repetitivo de tu negocio hoy", 22);
    expect(cut.length).toBeLessThanOrEqual(22);
    expect(cut.endsWith("…")).toBe(true);
    expect(shortTopic("  Título  ", 22)).toBe("Título");
  });

  it("initialsOf takes two letters from the handle", () => {
    expect(initialsOf("tumarca")).toBe("TU");
    expect(initialsOf("@ana.perez")).toBe("AP");
    expect(initialsOf("mi_marca_ia")).toBe("MM");
    expect(initialsOf("x")).toBe("X");
    expect(initialsOf("")).toBe("?");
  });

  it("escapeXml escapes the five XML characters", () => {
    expect(escapeXml(`a<b>&"c'`)).toBe("a&lt;b&gt;&amp;&quot;c&apos;");
  });
});

describe("slideToSvg: frame", () => {
  it("is a 1080x1350 svg", () => {
    const svg = svgOf(slides.problem());
    expect(svg).toContain('width="1080"');
    expect(svg).toContain('height="1350"');
    expect(svg).toContain('viewBox="0 0 1080 1350"');
    expect(svg).toContain("una y otra vez");
  });

  it("paints every kind on the light paper background", () => {
    for (const s of Object.values(slides)) expect(bgFill(svgOf(s(), { keyword: "PH" }))).toBe("#F7F5F0");
  });

  it("has no navy or dark background anywhere", () => {
    for (const s of Object.values(slides)) {
      const svg = svgOf(s(), { keyword: "PH", handle: "yo" });
      expect(svg).not.toMatch(/#0F1C2E|#16273D|#FFD23F/i);
      expect(svg.match(/data-role="background"/g)).toHaveLength(1);
    }
  });

  it("draws a subtle ink grid with 60 px spacing on every slide", () => {
    for (const s of Object.values(slides)) {
      const svg = svgOf(s(), { keyword: "PH" });
      const grid = tagsOf(svg, "grid")[0];
      expect(grid).toBeDefined();
      expect(attr(grid, "stroke")).toBe(T.ink);
      expect(Number(attr(grid, "stroke-opacity"))).toBeCloseTo(0.045, 3);
      expect(attr(grid, "d")).toContain("M60 0V1350");
      expect(attr(grid, "d")).toContain("M0 60H1080");
    }
  });

  it("never paints a slide with the accent as background", () => {
    for (const s of Object.values(slides)) expect(bgFill(svgOf(s()))).not.toBe(ACC);
  });
});

describe("slideToSvg: header", () => {
  const handle = "tumarca";

  it("centers the avatar and the @handle as one group", () => {
    const svg = svgOf(slides.problem(), { handle });
    const avatar = tagsOf(svg, "avatar")[0];
    const cx = Number(attr(avatar, "cx"));
    const handleTag = tagsOf(svg, "handle")[0];
    const size = Number(attr(handleTag, "font-size"));
    const right = Number(attr(handleTag, "x")) + textWidth(`@${handle}`, size, true, false);
    const left = cx - 32;
    expect((left + right) / 2).toBeGreaterThan(540 - 14);
    expect((left + right) / 2).toBeLessThan(540 + 14);
    expect(Number(attr(handleTag, "x"))).toBeGreaterThan(cx + 32);
  });

  it("centers the avatar alone when there is no handle", () => {
    const svg = svgOf(slides.problem());
    expect(Number(attr(tagsOf(svg, "avatar")[0], "cx"))).toBe(540);
    expect(tagsOf(svg, "handle")).toHaveLength(0);
  });

  it("puts the header at the same height on every slide, above the content area", () => {
    const ys = Object.values(slides).map((s) => attr(tagsOf(svgOf(s(), { handle, keyword: "PH" }), "avatar")[0], "cy"));
    expect(new Set(ys).size).toBe(1);
    expect(Number(ys[0]) + 32).toBeLessThanOrEqual(AREA_TOP);
  });

  it("shows @handle and adds the @ when missing", () => {
    expect(svgOf(slides.problem(), { handle })).toContain(">@tumarca<");
    expect(svgOf(slides.problem(), { handle: "@ya.con.arroba" })).toContain(">@ya.con.arroba<");
  });

  it("has no counter, no topic and no verification badge", () => {
    for (const s of Object.values(slides)) {
      const svg = svgOf(s(), { handle: "@tumarca", topic: "Un tema", keyword: "PH" });
      expect(svg).not.toContain('data-role="counter"');
      expect(svg).not.toContain("Un tema");
      expect(svg).not.toMatch(/badge|verified|verificad|✓|✔/i);
    }
  });

  it("draws a 64 px avatar circle with initials", () => {
    const svg = svgOf(slides.problem(), { handle: "ana.perez" });
    expect(attr(tagsOf(svg, "avatar")[0], "r")).toBe("32");
    expect(textsOf(svg, "avatar-initials")).toEqual(["AP"]);
    expect(svg).not.toContain("<image");
  });

  it("embeds the avatar image instead of initials when configured", () => {
    const uri = "data:image/png;base64,AAAA";
    const svg = svgOf(slides.problem(), { handle: "ana.perez", avatar: uri });
    expect(svg).toContain("<image");
    expect(svg).toContain(`href="${uri}"`);
    expect(svg).toContain("<clipPath");
    expect(svg).not.toContain('data-role="avatar-initials"');
  });
});

describe("slideToSvg: chip, heading, body", () => {
  it("renders the chip as a solid accent pill with a soft shadow", () => {
    const svg = svgOf(slides.cover());
    const chip = tagsOf(svg, "chip")[0];
    expect(attr(chip, "fill")).toBe(ACC);
    expect(attr(chip, "filter")).toMatch(/^url\(#/);
    expect(Number(attr(chip, "rx"))).toBeGreaterThan(8);
    expect(svg).toMatch(/<filter id="pill-shadow"/);
  });

  it("writes the chip in white, uppercase, bold and letter-spaced, centered in the pill", () => {
    const svg = svgOf(slides.cover());
    const text = tagsOf(svg, "chip-text")[0];
    expect(attr(text, "fill")).toBe("#FFFFFF");
    expect(Number(attr(text, "font-weight"))).toBeGreaterThanOrEqual(700);
    expect(Number(attr(text, "letter-spacing"))).toBeGreaterThan(0);
    expect(attr(text, "text-anchor")).toBe("middle");
    expect(textsOf(svg, "chip-text")).toEqual(["AUTOMATIZACIÓN"]);
    const chip = tagsOf(svg, "chip")[0];
    const centre = Number(attr(chip, "x")) + Number(attr(chip, "width")) / 2;
    expect(Math.abs(Number(attr(text, "x")) - centre)).toBeLessThan(8);
    expect(centre).toBe(540);
  });

  it("draws no chip when there is none", () => {
    expect(svgOf(slides.cover({ chip: undefined }))).not.toContain('data-role="chip"');
  });

  it("stacks chip above heading above body above the visual", () => {
    const svg = svgOf(slides.solution({ chip: "Paso 2", body: "Un cuerpo", visual: visuals.cards() }));
    const y = (role: string) => Number(attr(tagsOf(svg, role)[0], "y"));
    expect(y("chip")).toBeLessThan(y("heading"));
    expect(y("heading")).toBeLessThan(y("body"));
    expect(y("body")).toBeLessThan(y("window"));
  });

  it("centers the heading, near-black and extra bold, one text per line", () => {
    const svg = svgOf(slides.problem());
    const tags = tagsOf(svg, "heading");
    expect(tags.length).toBeGreaterThanOrEqual(1);
    for (const t of tags) {
      expect(attr(t, "text-anchor")).toBe("middle");
      expect(attr(t, "x")).toBe("540");
      expect(attr(t, "fill")).toBe("#15181D");
      expect(attr(t, "font-weight")).toBe("800");
    }
  });

  it("colors the accent phrase in the accent color and draws no underline bar", () => {
    const svg = svgOf(slides.problem());
    expect(svg).toContain(`<tspan fill="${ACC}">mismo</tspan>`);
    expect(svg).not.toContain("accent-bar");
    expect(svg).not.toContain("*");
  });

  it("draws no tspan when the heading has no accent phrase", () => {
    const svg = svgOf(slides.problem({ heading: "Sin acento alguno" }));
    expect(svg).not.toContain("<tspan");
  });

  /** Words of each heading line with their accent flag, read back from the svg. */
  function headingWords(svg: string): { lines: number; words: { w: string; accent: boolean }[]; accentLines: number } {
    const inners = [...svg.matchAll(/<text [^>]*data-role="heading"[^>]*>(.*?)<\/text>/g)].map((m) => m[1]!);
    const words: { w: string; accent: boolean }[] = [];
    let accentLines = 0;
    for (const inner of inners) {
      let lineHasAccent = false;
      for (const m of inner.matchAll(/<tspan fill="([^"]+)">([^<]*)<\/tspan>|([^<]+)/g)) {
        const accent = m[1] !== undefined;
        if (accent) {
          expect(m[1]).toBe(ACC);
          lineHasAccent = true;
        }
        for (const w of (m[2] ?? m[3]!).split(/\s+/).filter(Boolean)) words.push({ w, accent });
      }
      if (lineHasAccent) accentLines++;
    }
    return { lines: inners.length, words, accentLines };
  }

  const expectedWords = (heading: string) =>
    parseAccent(heading).parts.flatMap((p) => p.text.split(/\s+/).filter(Boolean).map((w) => ({ w, accent: p.accent })));

  it("puts exactly the accent words inside the colored tspan, on a single line", () => {
    const heading = "El error que *te cuesta horas* cada semana";
    const got = headingWords(svgOf(slides.problem({ heading })));
    expect(got.words).toEqual(expectedWords(heading));
  });

  it("puts exactly the accent words inside the colored tspans when the phrase spans a line break", () => {
    const heading = "Esto es *una frase de acento bastante larga que cruza varias líneas del título* fin";
    const got = headingWords(svgOf(slides.problem({ heading })));
    expect(got.lines).toBeGreaterThan(1);
    expect(got.accentLines).toBeGreaterThan(1);
    expect(got.words).toEqual(expectedWords(heading));
  });

  it("keeps the accent right when the phrase begins at the start of a wrapped line", () => {
    const heading = "Una frase inicial bastante larga que ocupa la primera línea *y luego el acento final*";
    const got = headingWords(svgOf(slides.problem({ heading })));
    expect(got.words).toEqual(expectedWords(heading));
  });

  it("never positions runs by hand: no x or dx on tspans", () => {
    const svg = svgOf(slides.problem({ heading: "Esto es *una frase de acento bastante larga que cruza varias líneas del título* fin" }));
    for (const t of svg.matchAll(/<tspan[^>]*>/g)) expect(t[0]).not.toMatch(/\s(x|dx|y|dy)=/);
  });

  it("renders the body centered in gray, lighter than the heading, only when present", () => {
    const svg = svgOf(slides.problem());
    const body = tagsOf(svg, "body")[0];
    expect(attr(body, "fill")).toBe("#4B5563");
    expect(attr(body, "text-anchor")).toBe("middle");
    expect(attr(body, "x")).toBe("540");
    expect(attr(body, "font-weight")).toBe("400");
    expect(svgOf(slides.problem({ body: undefined }))).not.toContain('data-role="body"');
  });

  it("steps the heading font size down for a long heading", () => {
    const short = linesOf(svgOf(slides.solution({ heading: "Corto" })), "heading").size;
    const long = linesOf(svgOf(slides.solution({ heading: "Una frase muy larga que necesita bastante más espacio para caber bien" })), "heading").size;
    expect(short).toBeGreaterThan(0);
    expect(long).toBeLessThan(short);
  });

  it("uses a larger heading on the cover than on other slides", () => {
    const h = "Título de prueba";
    expect(linesOf(svgOf(slides.cover({ heading: h })), "heading").size).toBeGreaterThan(
      linesOf(svgOf(slides.solution({ heading: h })), "heading").size,
    );
  });
});

describe("slideToSvg: footer", () => {
  const dotXs = (svg: string) => tagsOf(svg, "progress-dot").map((t) => Number(attr(t, "cx")));

  it("shows the teaser on the left and an accent arrow on the right", () => {
    const svg = svgOf(slides.cover());
    const teaser = tagsOf(svg, "teaser")[0];
    expect(textsOf(svg, "teaser").join(" ")).toBe("Mira lo que pasa en tu día");
    expect(attr(teaser, "x")).toBe("72");
    expect(attr(teaser, "text-anchor")).toBeUndefined();
    const arrow = tagsOf(svg, "arrow")[0];
    expect(attr(arrow, "fill")).toBe(ACC);
    expect(attr(arrow, "text-anchor")).toBe("end");
    expect(Number(attr(arrow, "x"))).toBe(1008);
    expect(textsOf(svg, "arrow")).toEqual(["→"]);
  });

  it("centers one progress dot per slide and colors the current one with the accent", () => {
    const svg = svgOf(slides.problem(), { index: 2, total: 7 });
    const xs = dotXs(svg);
    expect(xs).toHaveLength(7);
    expect((xs[0]! + xs.at(-1)!) / 2).toBe(540);
    const dots = tagsOf(svg, "progress-dot");
    const active = dots.filter((t) => attr(t, "data-active") === "true");
    expect(active).toHaveLength(1);
    expect(attr(active[0], "fill")).toBe(ACC);
    expect(Number(attr(active[0], "cx"))).toBe(xs[2]);
    for (const d of dots.filter((t) => attr(t, "data-active") !== "true")) expect(attr(d, "fill")).not.toBe(ACC);
  });

  it("keeps the teaser clear of the dots, even with 8 slides and a 40 character teaser", () => {
    const svg = svgOf(slides.problem({ teaser: "Un teaser de cuarenta caracteres exactos!" }), { index: 0, total: 8 });
    const teaser = tagsOf(svg, "teaser");
    expect(teaser.length).toBeGreaterThan(0);
    const firstDot = Math.min(...dotXs(svg));
    for (const t of teaser) expect(Number(attr(t, "x")) + Number(attr(t, "data-maxw"))).toBeLessThan(firstDot - 8);
  });

  it("shows only the dots on the cta", () => {
    const svg = svgOf(slides.cta({ teaser: "no se muestra" }), { index: 6, total: 7, keyword: "PH" });
    expect(svg).not.toContain('data-role="teaser"');
    expect(svg).not.toContain('data-role="arrow"');
    expect(tagsOf(svg, "progress-dot")).toHaveLength(7);
    expect(tagsOf(svg, "progress-dot").filter((t) => attr(t, "data-active") === "true")).toHaveLength(1);
  });
});

describe("slideToSvg: kinds", () => {
  it("list: white rounded cards with a two-digit accent number, left-aligned text inside a centered block", () => {
    const svg = svgOf(slides.list());
    const cards = tagsOf(svg, "item-card");
    expect(cards).toHaveLength(3);
    for (const c of cards) {
      expect(attr(c, "fill")).toBe("#FFFFFF");
      expect(Number(attr(c, "rx"))).toBeGreaterThanOrEqual(20);
      expect(Number(attr(c, "x")) + Number(attr(c, "width")) / 2).toBe(540);
    }
    for (const n of ["01", "02", "03"]) expect(textsOf(svg, "item-number")).toContain(n);
    for (const t of tagsOf(svg, "item-number")) expect(attr(t, "fill")).toBe(ACC);
    for (const t of tagsOf(svg, "item")) expect(attr(t, "text-anchor")).toBeUndefined();
    expect(svg).toContain("Las respuestas que repites a diario");
    expect(svg).not.toContain(">04<");
  });

  it("list: renders up to six items", () => {
    const items = ["Uno", "Dos", "Tres", "Cuatro", "Cinco", "Seis"];
    expect(tagsOf(svgOf(slides.list({ items })), "item-card")).toHaveLength(6);
  });

  it("proof: shows the stat as a large accent number, centered, inside a white card, with the label below", () => {
    const svg = svgOf(slides.proof());
    const card = tagsOf(svg, "stat-card")[0];
    expect(attr(card, "fill")).toBe("#FFFFFF");
    const value = tagsOf(svg, "stat-value")[0];
    expect(attr(value, "fill")).toBe(ACC);
    expect(attr(value, "text-anchor")).toBe("middle");
    expect(textsOf(svg, "stat-value")).toEqual(["5 horas"]);
    expect(textsOf(svg, "stat-label")).toEqual(["ahorradas por semana"]);
    expect(linesOf(svg, "stat-value").size).toBeGreaterThanOrEqual(100);
    expect(Number(attr(tagsOf(svg, "stat-label")[0], "y"))).toBeGreaterThan(Number(attr(value, "y")));
    expect(attr(tagsOf(svg, "stat-label")[0], "text-anchor")).toBe("middle");
  });

  it("proof without a stat renders the heading and body only", () => {
    const svg = svgOf(slides.proof({ stat: undefined, body: "Una automatización que ahorra tiempo." }));
    expect(svg).not.toContain("stat-value");
    expect(svg).toContain("Una automatización que ahorra tiempo.");
  });

  describe("cta", () => {
    const svg = svgOf(slides.cta(), { keyword: "ph", index: 6 });

    it("draws a document cover: a white card tilted -3 degrees with an accent band on top", () => {
      const card = tagsOf(svg, "gift-card")[0];
      expect(attr(card, "fill")).toBe("#FFFFFF");
      expect(svg).toMatch(/<g data-role="gift"[^>]*transform="rotate\(-3 /);
      expect(attr(tagsOf(svg, "gift-band")[0], "fill")).toBe(ACC);
    });

    it("writes the giftTitle in bold, a small 'PDF · Guía' line, and the body below", () => {
      expect(textsOf(svg, "gift-title").join(" ")).toBe("Guía para automatizar");
      for (const t of tagsOf(svg, "gift-title")) expect(Number(attr(t, "font-weight"))).toBeGreaterThanOrEqual(700);
      expect(textsOf(svg, "gift-pdf")).toEqual(["PDF · Guía"]);
      const y = (role: string) => Number(attr(tagsOf(svg, role)[0], "y"));
      expect(y("gift-title")).toBeLessThan(y("gift-pdf"));
      expect(y("gift-pdf")).toBeLessThan(y("gift-text"));
      expect(textsOf(svg, "gift-text").join(" ")).toBe("Te envío la guía con los pasos para empezar");
      expect(svg).not.toContain("gift-icon");
    });

    it("draws the keyword in a large accent pill with white text, and 'Comenta KEYWORD' under it", () => {
      const pill = tagsOf(svg, "keyword-pill")[0];
      expect(attr(pill, "fill")).toBe(ACC);
      const kw = tagsOf(svg, "keyword")[0];
      expect(attr(kw, "fill")).toBe("#FFFFFF");
      expect(textsOf(svg, "keyword")).toEqual(["PH"]);
      expect(linesOf(svg, "keyword").size).toBeGreaterThanOrEqual(70);
      expect(textsOf(svg, "comment-line")).toEqual(["Comenta PH"]);
      expect(Number(attr(tagsOf(svg, "comment-line")[0], "y"))).toBeGreaterThan(Number(attr(kw, "y")));
      expect(Number(attr(tagsOf(svg, "gift-text")[0], "y"))).toBeLessThan(Number(attr(pill, "y")));
    });

    it("without a giftTitle there is no gift, so the card never says 'PDF · Guía'", () => {
      const s = svgOf(slides.cta({ giftTitle: undefined }), { keyword: "AGENTE" });
      expect(s).toContain('data-role="gift-text"');
      expect(s).not.toContain('data-role="gift-pdf"');
      expect(s).not.toContain("PDF · Guía");
    });

    it("without a body the card still shows the title; without a giftTitle nothing breaks", () => {
      const a = svgOf(slides.cta({ body: undefined }), { keyword: "SOFTWARE" });
      expect(a).toContain('data-role="gift-card"');
      expect(a).not.toContain('data-role="gift-text"');
      expect(a).toContain(">Comenta SOFTWARE<");
      const b = svgOf(slides.cta({ giftTitle: undefined }), { keyword: "SOFTWARE" });
      expect(b).toContain(">Comenta SOFTWARE<");
      expect(b).not.toContain('data-role="gift-title"');
    });

    it("draws nothing for the gift when there is neither title nor body, but keeps the keyword", () => {
      const s = svgOf(slides.cta({ body: undefined, giftTitle: undefined }), { keyword: "SOFTWARE" });
      expect(s).not.toContain("gift-card");
      expect(s).toContain(">Comenta SOFTWARE<");
    });
  });
});

describe("slideToSvg: visuals", () => {
  const WINDOW_DOTS = ["#FF5F57", "#FEBC2E", "#28C840"];

  it("chat: a white rounded window with a soft shadow and three traffic-light dots", () => {
    const svg = svgOf(slides.cover({ visual: visuals.chat() }));
    const win = tagsOf(svg, "window")[0];
    expect(attr(win, "fill")).toBe("#FFFFFF");
    expect(Number(attr(win, "rx"))).toBeGreaterThanOrEqual(24);
    expect(attr(win, "filter")).toMatch(/^url\(#/);
    expect(svg).toMatch(/<filter id="window-shadow"/);
    expect(tagsOf(svg, "window-dot").map((t) => attr(t, "fill"))).toEqual(WINDOW_DOTS);
    expect(textsOf(svg, "visual-title")).toEqual(["Asistente del conjunto"]);
  });

  it("chat: incoming bubbles are white, outgoing light green, on a beige chat background", () => {
    const svg = svgOf(slides.cover({ visual: visuals.chat() }));
    const bubbles = tagsOf(svg, "chat-bubble");
    expect(bubbles.map((b) => attr(b, "data-from"))).toEqual(["in", "out", "in"]);
    expect(bubbles.map((b) => attr(b, "fill"))).toEqual(["#FFFFFF", "#D9FDD3", "#FFFFFF"]);
    expect(attr(tagsOf(svg, "chat-bg")[0], "fill")).toBe("#EFEAE2");
    const win = tagsOf(svg, "window")[0];
    const mid = Number(attr(win, "x")) + Number(attr(win, "width")) / 2;
    const centre = (b: string) => Number(attr(b as never, "x")) + Number(attr(b as never, "width")) / 2;
    expect(centre(bubbles[0]!)).toBeLessThan(mid);
    expect(centre(bubbles[1]!)).toBeGreaterThan(mid);
    expect(textsOf(svg, "chat-text").join(" ")).toContain("¿hasta qué hora está abierta la piscina?");
  });

  it("chat: works without a title", () => {
    const svg = svgOf(slides.cover({ visual: visuals.chat({ title: undefined }) }));
    expect(tagsOf(svg, "visual-title")).toHaveLength(0);
    expect(tagsOf(svg, "window")).toHaveLength(1);
  });

  it("cards: a 2-column grid of tiles tinted with the accent", () => {
    const visual = visuals.cards({ cards: [{ label: "Uno", detail: "a" }, { label: "Dos" }, { label: "Tres", detail: "c" }, { label: "Cuatro" }] });
    const svg = svgOf(slides.solution({ visual }));
    const tiles = tagsOf(svg, "tile");
    expect(tiles).toHaveLength(4);
    for (const t of tiles) expect(attr(t, "fill")).toBe(accentTint(ACC));
    const xs = new Set(tiles.map((t) => attr(t, "x")));
    expect(xs.size).toBe(2);
    expect(textsOf(svg, "visual-title")).toEqual(["Inventario en tiempo real"]);
    expect(textsOf(svg, "visual-subtitle")).toEqual(["Cotización lista en segundos"]);
    expect(textsOf(svg, "tile-label")).toEqual(["Uno", "Dos", "Tres", "Cuatro"]);
    expect(textsOf(svg, "tile-detail")).toEqual(["a", "c"]);
    expect(tagsOf(svg, "window-dot")).toHaveLength(3);
  });

  it("cards: the tint follows the accent of the pillar", () => {
    const svg = svgOf(slides.solution({ visual: visuals.cards() }), { accent: "#059669" });
    for (const t of tagsOf(svg, "tile")) expect(attr(t, "fill")).toBe(accentTint("#059669"));
    expect(svg).not.toContain(accentTint(ACC));
  });

  it("draws no window without a visual", () => {
    expect(svgOf(slides.solution())).not.toContain('data-role="window"');
  });
});

describe("slideToSvg: accent color", () => {
  it("falls back to the teal accent when none is given", () => {
    const svg = slideToSvg(slides.problem(), { index: 0, total: 7 });
    expect(svg).toContain('<tspan fill="#0F766E">mismo</tspan>');
  });

  it("uses the given accent everywhere an accent is drawn", () => {
    const green = "#059669";
    const svg = svgOf(slides.cover({ visual: visuals.cards() }), { accent: green });
    expect(attr(tagsOf(svg, "chip")[0], "fill")).toBe(green);
    expect(attr(tagsOf(svg, "arrow")[0], "fill")).toBe(green);
    expect(svg).not.toContain(ACC);
  });
});

describe("slideToSvg: escaping", () => {
  it("escapes <, &, > and quotes in every text", () => {
    const nasty = `A <b> & "c" 'd'`;
    const all: Slide[] = [
      slides.cover({
        chip: nasty,
        heading: `${nasty} *<i>*`,
        teaser: nasty,
        visual: visuals.chat({ title: nasty, messages: [{ from: "in", text: nasty }, { from: "out", text: nasty }] }),
      }),
      slides.solution({ visual: visuals.cards({ title: nasty, subtitle: nasty, cards: [{ label: nasty, detail: nasty }, { label: nasty }] }) }),
      slides.list({ heading: nasty, items: [nasty, nasty, nasty], teaser: nasty }),
      slides.proof({ stat: { value: "<5>", label: nasty } }),
      slides.cta({ heading: nasty, body: nasty, giftTitle: nasty }),
    ];
    for (const s of all) {
      const svg = svgOf(s, { handle: `@a&b"c`, keyword: "<K>", avatar: null });
      expect(svg).not.toContain("<b>");
      expect(svg).not.toContain("<i>");
      expect(svg).not.toContain("<K>");
      expect(svg).toContain("@a&amp;b&quot;c");
      expect(svg).not.toMatch(/&(?!amp;|lt;|gt;|quot;|apos;)/);
    }
  });
});

const LONG_HEADING = "Lo que separa a quienes administran bien de quienes apagan incendios cada día";
const LONG_BODY =
  "Cada mes repites el mismo proceso a mano, revisas correos, copias datos entre planillas y respondes lo mismo a decenas de personas mientras tu día se escapa sin avanzar en nada importante ni estratégico para tu negocio.";
const LONG_ITEM = "Reconciliar cobros pendientes de cada conjunto residencial";
const TEASER = "Un teaser de cuarenta caracteres exactos!";
const MSG = "Hola, quiero saber hasta qué hora puedo usar el salón comunal esta semana".padEnd(80, "x").slice(0, 80);
const LONG_CHAT = visuals.chat({
  title: "Asistente del conjunto residencial".slice(0, 30),
  messages: [
    { from: "in", text: MSG },
    { from: "out", text: MSG },
    { from: "in", text: MSG },
    { from: "out", text: MSG },
  ],
});
const LONG_CARDS = visuals.cards({
  title: "Inventario en tiempo real de bodega".slice(0, 34),
  subtitle: "Cotización lista en segundos para tus clientes".slice(0, 44),
  cards: Array.from({ length: 4 }, () => ({ label: "Pañales talla dos grandes".slice(0, 24), detail: "Proveedor siete con mejor precio".slice(0, 28) })),
});
const WIDE_CHAT = visuals.chat({
  title: "W".repeat(30),
  messages: Array.from({ length: 4 }, (_, i) => ({ from: i % 2 ? ("out" as const) : ("in" as const), text: "W".repeat(80) })),
});
const WIDE_CARDS = visuals.cards({
  title: "W".repeat(34),
  subtitle: "W".repeat(44),
  cards: Array.from({ length: 4 }, () => ({ label: "W".repeat(24), detail: "W".repeat(28) })),
});

describe("slideToSvg: no overflow with the longest allowed inputs", () => {
  const chip = "Administradores!"; // 16 chars; the limit is 18
  const heading = LONG_HEADING.slice(0, 70);
  const body = LONG_BODY.slice(0, 220);
  const cases: [string, Slide, string?][] = [
    ["cover with chat", slides.cover({ chip, heading, body, teaser: TEASER, visual: LONG_CHAT })],
    ["cover with cards", slides.cover({ chip, heading, body, teaser: TEASER, visual: LONG_CARDS })],
    ["problem with chat", slides.problem({ chip, heading, body, teaser: "t".repeat(40), visual: LONG_CHAT })],
    ["solution with cards", slides.solution({ chip, heading: `*${LONG_HEADING.slice(0, 68)}*`, body, teaser: TEASER, visual: LONG_CARDS })],
    ["solution with chat", slides.solution({ chip, heading, body, teaser: TEASER, visual: LONG_CHAT })],
    ["list", slides.list({ chip, heading, body, items: Array.from({ length: 6 }, () => LONG_ITEM.slice(0, 48)), teaser: TEASER })],
    ["proof", slides.proof({ chip, heading, body, stat: { value: "12.000 USD", label: "facturados cada mes con agentes" }, teaser: TEASER })],
    ["cta", slides.cta({ chip, heading, body, giftTitle: "Guía completa para automatizar tareas".slice(0, 40) }), "SOFTWARE"],
  ];

  for (const [name, slide, keyword] of cases) {
    it(`${name}: fits the area and every line fits its width`, () => {
      const out = layoutSlide(slide, { ...opts, handle: "tumarca", keyword: keyword ?? "PH" });
      expect(out.bottom).toBeLessThanOrEqual(CONTENT_BOTTOM);
      expect(out.top).toBeGreaterThanOrEqual(AREA_TOP);
      expectNoOverflow(out.svg);
    });
  }

  it("wide uppercase text, a 12-char stat and long words still fit", () => {
    const caps = "CÓMO LOS ADMINISTRADORES MÁS OCUPADOS RECUPERAN SU TIEMPO SIN CONTRATAR GENTE".slice(0, 70);
    const words = "Responsabilidades extraordinariamente administrativas";
    const shout = LONG_BODY.toUpperCase().slice(0, 220);
    for (const s of [
      // all-W fields (the widest glyph) one at a time, with a short heading
      slides.cover({ heading: "Corto", chip: "W".repeat(18), teaser: "W".repeat(40), visual: WIDE_CHAT }),
      slides.problem({ heading: "Corto", body: "W".repeat(220) }),
      slides.solution({ heading: "Corto", visual: WIDE_CARDS }),
      slides.proof({ stat: { value: "WWWWWWWWWWWW", label: "W".repeat(40) } }),
      slides.list({ items: Array.from({ length: 6 }, () => "W".repeat(48)), heading: "Corto" }),
      slides.cta({ heading: "Corto", chip: "W".repeat(18), giftTitle: "W".repeat(40), body: "W".repeat(100) }),
      // everything at once, in wide capitals
      slides.cover({ heading: caps, chip: "W".repeat(18), teaser: "W".repeat(40), body: shout, visual: LONG_CHAT }),
      slides.solution({ heading: words, body: shout, visual: LONG_CARDS }),
      slides.cta({ heading: caps, chip: "W".repeat(18), giftTitle: "W".repeat(40), body: shout }),
    ]) {
      const out = layoutSlide(s, { ...opts, handle: "tumarca", keyword: "WWWWWWWW" });
      expect(out.bottom).toBeLessThanOrEqual(CONTENT_BOTTOM);
      expect(out.top).toBeGreaterThanOrEqual(AREA_TOP);
      expectNoOverflow(out.svg);
    }
  }, 120_000);

  it("wrapped line counts stay within a pessimistic estimate", () => {
    const svg = svgOf(slides.problem({ body: LONG_BODY.slice(0, 220), heading: LONG_HEADING.slice(0, 70) }));
    const b = linesOf(svg, "body");
    expect(b.count).toBeGreaterThan(0);
    expect(b.count).toBeLessThanOrEqual(estimateLines(LONG_BODY.slice(0, 220), b.size, 936));
    const h = linesOf(svg, "heading");
    expect(h.count).toBeLessThanOrEqual(estimateLines(LONG_HEADING.slice(0, 70), h.size, 936) + 1);
  });
});

describe("slideToSvg: vertical balance", () => {
  const CENTER = (AREA_TOP + AREA_BOTTOM) / 2;
  const cases: [string, Slide, string?][] = [
    ["cover (heading only)", slides.cover({ chip: undefined })],
    ["cover with chat", slides.cover({ visual: visuals.chat() })],
    ["problem (heading and body)", slides.problem()],
    ["problem (heading only)", slides.problem({ body: undefined })],
    ["solution with cards", slides.solution({ visual: visuals.cards() })],
    ["solution (text only)", slides.solution()],
    ["list", slides.list()],
    ["list with six items", slides.list({ items: ["Uno", "Dos", "Tres", "Cuatro", "Cinco", "Seis"] })],
    ["proof", slides.proof()],
    ["proof (heading only)", slides.proof({ stat: undefined, body: undefined })],
    ["cta", slides.cta(), "PH"],
    ["cta (keyword only)", slides.cta({ body: undefined, giftTitle: undefined }), "PH"],
    ["cover with long chat", slides.cover({ body: LONG_BODY.slice(0, 220), visual: LONG_CHAT })],
  ];

  for (const [name, slide, keyword] of cases) {
    it(`${name}: the content block is centered between header and footer (within 60 px)`, () => {
      const out = layoutSlide(slide, { ...opts, handle: "yo", keyword: keyword ?? "PH" });
      const box = contentBox(out.svg);
      expect(Math.abs(box.y + box.height / 2 - CENTER)).toBeLessThanOrEqual(60);
      expect(Math.abs((out.top + out.bottom) / 2 - CENTER)).toBeLessThanOrEqual(60);
    });
  }

  it("leaves no large empty area at the bottom", () => {
    for (const [, slide, keyword] of cases) {
      const out = layoutSlide(slide, { ...opts, handle: "yo", keyword: keyword ?? "PH" });
      expect(AREA_BOTTOM - out.bottom).toBeLessThanOrEqual(AREA_BOTTOM - CENTER + 60);
      expect(out.top - AREA_TOP).toBeLessThanOrEqual(CENTER - AREA_TOP + 60);
    }
  });
});
