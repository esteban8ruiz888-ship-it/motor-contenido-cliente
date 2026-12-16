import { describe, expect, it } from "vitest";
import { buildCarouselCaption, buildReelCaption, commentKeywordFor, countHashtags, validateCaption } from "../../src/publish/caption.ts";

describe("validateCaption", () => {
  it("accepts a normal caption", () => {
    expect(validateCaption("Hola #ia #automatizacion")).toEqual([]);
  });
  it("rejects empty or blank captions", () => {
    expect(validateCaption("   ")).toHaveLength(1);
  });
  it("accepts exactly 2200 characters and rejects 2201", () => {
    expect(validateCaption("a".repeat(2200))).toEqual([]);
    expect(validateCaption("a".repeat(2201))[0]).toMatch(/2200/);
  });
  it("counts characters as Instagram does for emoji (by code point)", () => {
    expect(validateCaption("😀".repeat(2200))).toEqual([]);
  });
  it("accepts 30 hashtags and rejects 31", () => {
    const tags = (n: number) => Array.from({ length: n }, (_, i) => `#t${i}`).join(" ");
    expect(validateCaption(tags(30))).toEqual([]);
    expect(validateCaption(tags(31))[0]).toMatch(/30/);
  });
  it("rejects more than 20 mentions", () => {
    const m = (n: number) => Array.from({ length: n }, (_, i) => `@u${i}`).join(" ");
    expect(validateCaption(m(20))).toEqual([]);
    expect(validateCaption(m(21))[0]).toMatch(/20/);
  });
});

describe("countHashtags", () => {
  it("counts unicode hashtags and ignores a lone #", () => {
    expect(countHashtags("#ia #automatización # nada #x_1")).toBe(3);
  });
});

describe("buildReelCaption", () => {
  it("joins hook, the solucion (old scripts: compass + learning) and CTA", () => {
    const md = "# T\n\n## Hook\nGancho fuerte\n\n## Call Out\na\n\n## Credibility\nb\n\n## Compass\nc\n\n## Core Learning\nd\n\n## CTA\nComenta PH y te lo mando.\n\n## On-screen text\n- x\n";
    expect(buildReelCaption("T", md)).toBe("Gancho fuerte\n\nc d\n\nComenta PH y te lo mando.");
  });
  it("falls back to the title when the script cannot be parsed", () => {
    expect(buildReelCaption("Mi título", "texto suelto")).toBe("Mi título");
  });
});

const slides = [
  { kind: "cover", heading: "Una pañalera recibe *15 proveedores* por WhatsApp", body: "Fíjate cómo lo resolví.", teaser: "t" },
  { kind: "problem", heading: "Revisar a mano te come el día", body: "Cada propuesta llega distinta.", teaser: "t" },
  {
    kind: "solution",
    heading: "El agente hace lo pesado",
    visual: { type: "cards", title: "Agente", cards: [{ label: "Lee", detail: "cada propuesta" }, { label: "Compara" }] },
    teaser: "t",
  },
  { kind: "proof", heading: "Resultado", body: "Ahora revisa en minutos.", teaser: "t" },
  { kind: "cta", heading: "¿Qué tarea te come el día?", body: "Cuéntame cuál." },
];
const tags = { "automatizacion": ["#automatizacion", "#ia"], default: ["#general"] };

describe("buildCarouselCaption", () => {
  const json = JSON.stringify(slides);
  it("builds hook, value, cta, keyword and hashtags separated by blank lines", () => {
    const c = buildCarouselCaption("T", json, { pillar: "automatizacion", keyword: "AGENTE", hashtags: tags });
    expect(c).toBe(
      [
        "Una pañalera recibe 15 proveedores por WhatsApp. Fíjate cómo lo resolví.",
        "Revisar a mano te come el día. Cada propuesta llega distinta.",
        "El agente hace lo pesado\n✅ Lee: cada propuesta\n✅ Compara",
        "Ahora revisa en minutos.",
        "¿Qué tarea te come el día? Cuéntame cuál.\nComenta AGENTE y te escribo.",
        "#automatizacion #ia",
      ].join("\n\n"),
    );
    expect(c).not.toContain("*");
    expect(validateCaption(c)).toEqual([]);
  });
  it("omits the keyword line without keyword and hashtags without config", () => {
    const c = buildCarouselCaption("T", json);
    expect(c).not.toContain("Comenta");
    expect(c).not.toContain("#");
  });
  it("uses default hashtags for unknown pillars and none when the default is missing", () => {
    expect(buildCarouselCaption("T", json, { pillar: "x", hashtags: tags })).toMatch(/#general$/);
    expect(buildCarouselCaption("T", json, { pillar: "x", hashtags: { a: ["#a"] } })).not.toContain("#");
  });
  it("reads slides from an object with a slides key", () => {
    expect(buildCarouselCaption("T", JSON.stringify({ slides }))).toContain("El agente hace lo pesado");
  });
  it("drops value blocks from the end, never hook, cta or hashtags", () => {
    const long = slides.map((s) => (s.kind === "solution" || s.kind === "proof" ? { ...s, body: "x".repeat(900), visual: undefined } : s));
    const c = buildCarouselCaption("T", JSON.stringify(long), { pillar: "automatizacion", keyword: "AGENTE", hashtags: tags });
    expect(validateCaption(c)).toEqual([]);
    expect(c).toContain("Una pañalera");
    expect(c).toContain("Comenta AGENTE");
    expect(c).toContain("#automatizacion");
    expect(c).toContain("Revisar a mano");
  });
  it("falls back to the title when slides cannot be parsed", () => {
    expect(buildCarouselCaption("Mi título", "no json")).toBe("Mi título");
    expect(buildCarouselCaption("Mi título", "[]")).toBe("Mi título");
  });
});

describe("buildReelCaption extras", () => {
  const md = "# T\n\n## Hook\nGancho\n\n## Call Out\na\n\n## Credibility\nb\n\n## Compass\nTres pasos *claros*.\n\n## Core Learning\nResuelve una tarea.\n\n## CTA\nCuéntame qué haces.\n\n## On-screen text\n- x\n";
  it("adds value, keyword line and hashtags", () => {
    expect(buildReelCaption("T", md, { pillar: "automatizacion", keyword: "AGENTE", hashtags: tags })).toBe(
      "Gancho\n\nTres pasos claros. Resuelve una tarea.\n\nCuéntame qué haces.\nComenta AGENTE y te escribo.\n\n#automatizacion #ia",
    );
  });
  it("skips the keyword line when the CTA already has the keyword", () => {
    const c = buildReelCaption("T", md.replace("Cuéntame qué haces.", "Comenta AGENTE y te cuento."), { keyword: "agente" });
    expect(c.match(/AGENTE/gi)).toHaveLength(1);
  });
  it("trims value blocks to fit", () => {
    const big = md.replace("Resuelve una tarea.", "y".repeat(2300));
    expect(validateCaption(buildReelCaption("T", big, { keyword: "AGENTE" }))).toEqual([]);
  });
});

describe("commentKeywordFor", () => {
  const offers = [
    { id: "agentes", keyword: "AGENTE", cta: "comment_keyword" },
    { id: "ph", keyword: "PH", cta: "follow" },
    { id: "automatizacion", keyword: "AUTO", cta: "comment_keyword" },
  ] as never;
  it("maps through offerByPillar, then by same id, and ignores non comment_keyword offers", () => {
    expect(commentKeywordFor("p", offers, { p: "agentes" })).toBe("AGENTE");
    expect(commentKeywordFor("automatizacion", offers)).toBe("AUTO");
    expect(commentKeywordFor("p", offers, { p: "ph" })).toBeNull();
    expect(commentKeywordFor(null, offers)).toBeNull();
  });
});
