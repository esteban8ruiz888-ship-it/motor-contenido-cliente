import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  accentFor,
  CarouselConfigSchema,
  DEFAULT_ACCENTS,
  DEFAULT_CAROUSEL_CONFIG,
  FALLBACK_ACCENT,
  giftFor,
  hueOf,
  loadCarouselConfig,
  loadRenderConfig,
} from "../../src/carousel/config.ts";
import { useTempDirs } from "./helpers.ts";

describe("accent per pillar", () => {
  it("ships the approved default accent for each pillar", () => {
    expect(DEFAULT_ACCENTS["ia-propiedad-horizontal"]).toBe("#2563EB");
    expect(DEFAULT_ACCENTS["software-a-la-medida"]).toBe("#7C3AED");
    expect(DEFAULT_ACCENTS.automatizacion).toBe("#059669");
    expect(DEFAULT_ACCENTS["herramientas-ia"]).toBe("#DB2777");
    expect(Object.keys(DEFAULT_ACCENTS)).toContain("construir-con-ia");
    expect(FALLBACK_ACCENT).toBe("#0F766E");
  });

  it("no default accent is in the orange family (hue 15 to 40)", () => {
    for (const hex of Object.values(DEFAULT_ACCENTS)) {
      const h = hueOf(hex);
      expect(h < 15 || h > 40, `${hex} has hue ${h}`).toBe(true);
    }
    expect(CarouselConfigSchema.safeParse({}).success).toBe(true);
  });

  it("accentFor returns the pillar accent, or the fallback for an unknown pillar", () => {
    expect(accentFor(DEFAULT_ACCENTS, "automatizacion")).toBe("#059669");
    expect(accentFor(DEFAULT_ACCENTS, "ia-propiedad-horizontal")).toBe("#2563EB");
    expect(accentFor(DEFAULT_ACCENTS, "ejemplo")).toBe(FALLBACK_ACCENT);
  });

  it("rejects an orange accent", () => {
    const res = CarouselConfigSchema.safeParse({ accents: { automatizacion: "#F97316" } });
    expect(res.success).toBe(false);
    expect(CarouselConfigSchema.safeParse({ accents: { automatizacion: "#EA580C" } }).success).toBe(false);
    expect(CarouselConfigSchema.safeParse({ accents: { automatizacion: "#FF8000" } }).success).toBe(false);
  });

  it("rejects a value that is not a 6-digit hex color", () => {
    expect(CarouselConfigSchema.safeParse({ accents: { automatizacion: "verde" } }).success).toBe(false);
    expect(CarouselConfigSchema.safeParse({ accents: { automatizacion: "#12F" } }).success).toBe(false);
  });

  it("merges a partial accents map over the defaults", () => {
    const res = CarouselConfigSchema.parse({ accents: { automatizacion: "#0EA5E9" } });
    expect(res.accents.automatizacion).toBe("#0EA5E9");
    expect(res.accents["ia-propiedad-horizontal"]).toBe("#2563EB");
  });

  it("a carrusel.json with an orange accent fails to load with a readable error", async () => {
    const dir = await tmp();
    await writeFile(join(dir, "carrusel.json"), JSON.stringify({ accents: { automatizacion: "#F97316" } }));
    await expect(loadCarouselConfig(dir)).rejects.toThrow(/carrusel\.json.*accents/s);
  });

  it("the render config carries the accents", async () => {
    const dir = await tmp();
    expect((await loadRenderConfig(dir)).accents).toEqual(DEFAULT_ACCENTS);
  });
});

const tmp = useTempDirs();
const PNG_1X1 = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

describe("loadCarouselConfig", () => {
  it("falls back to defaults when brand/carrusel.json does not exist", async () => {
    expect(await loadCarouselConfig(await tmp())).toEqual(DEFAULT_CAROUSEL_CONFIG);
  });

  it("parses a valid file", async () => {
    const dir = await tmp();
    await writeFile(join(dir, "carrusel.json"), JSON.stringify({ handle: "tumarca", avatar: null, topicMaxChars: 22 }));
    expect(await loadCarouselConfig(dir)).toEqual({
      handle: "tumarca",
      avatar: null,
      topicMaxChars: 22,
      accents: DEFAULT_ACCENTS,
      growthGoal: { followers: 10000, by: "2026-12-31" },
      mascot: "robot",
      name: null,
      animado: { activo: false, limiteMin: 15 },
    });
  });

  it("fills missing fields with defaults", async () => {
    const dir = await tmp();
    await writeFile(join(dir, "carrusel.json"), JSON.stringify({ handle: "otra.marca" }));
    expect(await loadCarouselConfig(dir)).toEqual({ ...DEFAULT_CAROUSEL_CONFIG, handle: "otra.marca" });
  });

  it("rejects invalid content with a readable error", async () => {
    const dir = await tmp();
    await writeFile(join(dir, "carrusel.json"), JSON.stringify({ handle: "x", topicMaxChars: -3 }));
    await expect(loadCarouselConfig(dir)).rejects.toThrow(/carrusel\.json/);
    await writeFile(join(dir, "carrusel.json"), "{ no es json");
    await expect(loadCarouselConfig(dir)).rejects.toThrow(/carrusel\.json/);
  });
});

describe("gifts", () => {
  const PH_GIFT = {
    title: "Tareas que un agente de IA le quita a un administrador",
    receive: "La guía en PDF con las tareas que puedes delegar, lo que no, y cómo empezar en 3 pasos.",
  };

  it("loads the gifts per keyword from carrusel.json", async () => {
    const dir = await tmp();
    await writeFile(join(dir, "carrusel.json"), JSON.stringify({ gifts: { PH: PH_GIFT } }));
    expect((await loadCarouselConfig(dir)).gifts).toEqual({ PH: PH_GIFT });
  });

  it("a missing gifts field is fine", async () => {
    const dir = await tmp();
    await writeFile(join(dir, "carrusel.json"), JSON.stringify({ handle: "yo" }));
    const config = await loadCarouselConfig(dir);
    expect(config.gifts ?? {}).toEqual({});
    expect(CarouselConfigSchema.safeParse({}).success).toBe(true);
  });

  it("rejects a gift without a title or without a description", async () => {
    expect(CarouselConfigSchema.safeParse({ gifts: { PH: { title: "Solo título" } } }).success).toBe(false);
    expect(CarouselConfigSchema.safeParse({ gifts: { PH: { title: " ", receive: "x" } } }).success).toBe(false);
    expect(CarouselConfigSchema.safeParse({ gifts: { PH: { receive: "x" } } }).success).toBe(false);
  });

  it("accepts an https url, an empty url and a custom message", () => {
    const ok = CarouselConfigSchema.safeParse({ gifts: { PH: { ...PH_GIFT, url: "https://example.com/guia", message: "Hola {usuario}" } } });
    expect(ok.success).toBe(true);
    const empty = CarouselConfigSchema.safeParse({ gifts: { PH: { ...PH_GIFT, url: "" } } });
    expect(empty.success).toBe(true);
    expect(empty.data?.gifts?.PH?.url).toBeUndefined();
  });

  it("rejects a gift url that is not https", () => {
    for (const url of ["http://example.com/g", "javascript:alert(1)", "ftp://example.com/g", "example.com/g", "not a url"]) {
      expect(CarouselConfigSchema.safeParse({ gifts: { PH: { ...PH_GIFT, url } } }).success, url).toBe(false);
    }
  });

  it("giftFor finds the gift of a keyword ignoring case and spaces, and returns undefined without one", () => {
    const gifts = { PH: PH_GIFT };
    expect(giftFor(gifts, "ph")).toEqual(PH_GIFT);
    expect(giftFor(gifts, " PH ")).toEqual(PH_GIFT);
    expect(giftFor(gifts, "SOFTWARE")).toBeUndefined();
    expect(giftFor(undefined, "PH")).toBeUndefined();
  });

  it.skip("the real brand/carrusel.json ships the PH gift with the title of guia-ph", async () => {
    const config = await loadCarouselConfig(resolve("brand"));
    expect(config.gifts?.PH?.title).toBe(PH_GIFT.title);
    expect(config.gifts?.PH?.receive).toBe(PH_GIFT.receive);
    const html = await readFile(resolve("regalos/guia-ph/guia-ph.html"), "utf8");
    expect(html).toContain(`<title>Guía · ${PH_GIFT.title}</title>`);
  });
});

describe("loadRenderConfig", () => {
  it("returns the handle, no avatar and the fonts folder by default", async () => {
    const dir = await tmp();
    const cfg = await loadRenderConfig(dir);
    expect(cfg.handle).toBe(DEFAULT_CAROUSEL_CONFIG.handle);
    expect(cfg.avatar).toBeNull();
    expect(cfg.topicMaxChars).toBe(DEFAULT_CAROUSEL_CONFIG.topicMaxChars);
    expect(cfg.fontsDir).toBe(join(dir, "fonts"));
  });

  it("embeds a PNG avatar (path relative to the brand dir) as a base64 data URI", async () => {
    const dir = await tmp();
    await mkdir(join(dir, "img"));
    await writeFile(join(dir, "img", "yo.png"), PNG_1X1);
    await writeFile(join(dir, "carrusel.json"), JSON.stringify({ handle: "yo", avatar: "img/yo.png", topicMaxChars: 22 }));
    const cfg = await loadRenderConfig(dir);
    expect(cfg.avatar).toBe(`data:image/png;base64,${PNG_1X1.toString("base64")}`);
  });

  it("uses the jpeg mime type for .jpg files", async () => {
    const dir = await tmp();
    await writeFile(join(dir, "yo.jpg"), Buffer.from([0xff, 0xd8, 0xff, 0xd9]));
    await writeFile(join(dir, "carrusel.json"), JSON.stringify({ handle: "yo", avatar: "yo.jpg", topicMaxChars: 22 }));
    expect((await loadRenderConfig(dir)).avatar).toMatch(/^data:image\/jpeg;base64,/);
  });

  it("falls back to initials (no avatar) when the image file is missing", async () => {
    const dir = await tmp();
    await writeFile(join(dir, "carrusel.json"), JSON.stringify({ handle: "yo", avatar: "no-esta.png", topicMaxChars: 22 }));
    expect((await loadRenderConfig(dir)).avatar).toBeNull();
  });

  it("rejects an avatar that is not a PNG or JPG", async () => {
    const dir = await tmp();
    await writeFile(join(dir, "carrusel.json"), JSON.stringify({ handle: "yo", avatar: "yo.gif", topicMaxChars: 22 }));
    await expect(loadRenderConfig(dir)).rejects.toThrow(/carrusel\.json/);
  });
});

describe("hashtags and offerByPillar", () => {
  it("are optional and validated", () => {
    expect(CarouselConfigSchema.parse({}).hashtags).toBeUndefined();
    expect(CarouselConfigSchema.parse({ hashtags: { default: ["#ia"] }, offerByPillar: { a: "b" } }).hashtags).toEqual({ default: ["#ia"] });
    expect(CarouselConfigSchema.safeParse({ hashtags: { default: ["ia"] } }).success).toBe(false);
    expect(CarouselConfigSchema.safeParse({ hashtags: { default: ["#a b"] } }).success).toBe(false);
  });
});

describe("mascot and name", () => {
  const tmp2 = useTempDirs();
  it("the 3D robot is the default mascot, with no name", async () => {
    const dir = await tmp2();
    const cfg = await loadRenderConfig(dir);
    expect(cfg.mascot).toBe("robot");
    expect(cfg.name).toBeNull();
  });

  it("null disables the mascot; another 3D icon name is accepted; the name is read", async () => {
    const dir = await tmp2();
    await writeFile(join(dir, "carrusel.json"), JSON.stringify({ mascot: null, name: "Juan" }));
    expect(await loadRenderConfig(dir)).toMatchObject({ mascot: null, name: "Juan" });
    await writeFile(join(dir, "carrusel.json"), JSON.stringify({ mascot: "rocket" }));
    expect((await loadRenderConfig(dir)).mascot).toBe("rocket");
  });

  it("rejects a mascot that is not one of the 3D icons", async () => {
    const dir = await tmp2();
    await writeFile(join(dir, "carrusel.json"), JSON.stringify({ mascot: "unicornio" }));
    await expect(loadCarouselConfig(dir)).rejects.toThrow(/mascot/);
  });
});

describe("animado (carruseles animados)", () => {
  const tmpDir = useTempDirs();
  it("un carrusel.json sin animado queda apagado", async () => {
    const dir = await tmpDir();
    await writeFile(join(dir, "carrusel.json"), JSON.stringify({ handle: "x" }));
    expect((await loadCarouselConfig(dir)).animado).toEqual({ activo: false, limiteMin: 15 });
    expect(DEFAULT_CAROUSEL_CONFIG.animado).toEqual({ activo: false, limiteMin: 15 });
  });
  it("con animado activo y un estilo", async () => {
    const dir = await tmpDir();
    await writeFile(join(dir, "carrusel.json"), JSON.stringify({ animado: { activo: true, estilo: "calma" } }));
    expect((await loadCarouselConfig(dir)).animado).toEqual({ activo: true, estilo: "calma", limiteMin: 15 });
  });
  it("el tope de tiempo de la corrida diaria se puede cambiar, entre 1 y 120 minutos (hallazgo 6)", async () => {
    const dir = await tmpDir();
    await writeFile(join(dir, "carrusel.json"), JSON.stringify({ animado: { activo: true, limiteMin: 5 } }));
    expect((await loadCarouselConfig(dir)).animado.limiteMin).toBe(5);
    await writeFile(join(dir, "carrusel.json"), JSON.stringify({ animado: { activo: true, limiteMin: 0 } }));
    await expect(loadCarouselConfig(dir)).rejects.toThrow();
  });
  it("el carrusel.json del repo sigue funcionando y no anima", async () => {
    const c = await loadCarouselConfig("brand");
    expect(c.animado.activo).toBe(false);
    expect(c.handle).toBe(JSON.parse(await readFile("brand/carrusel.json", "utf8")).handle);
  });
});
