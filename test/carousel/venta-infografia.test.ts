import { describe, expect, it } from "vitest";
import { carouselSchemaFor, ROTATION_STRUCTURES, structureProblems, type Carousel, type Slide } from "../../src/carousel/schema.ts";
import { carouselValidationContext, validateCarousel } from "../../src/carousel/validate.ts";
import { completeKit, slides, validCarouselFor } from "./helpers.ts";

const problemsOf = (c: Carousel) => structureProblems(c.slides, { giftRequired: false, structure: c.structure ?? "problema_solucion" });

async function validate(c: Carousel) {
  return validateCarousel(c, { ...carouselValidationContext(await completeKit()), offerKeywords: ["CURSO"], gifts: {} });
}

describe("venta (sales carousel for the buyer)", () => {
  const base = validCarouselFor("venta");

  it("the reference carousel passes", async () => {
    expect(problemsOf(base)).toEqual([]);
    expect(await validate(base)).toEqual({ ok: true, errors: [] });
  });

  it("needs 7 to 8 slides", () => {
    const six = { ...base, slides: [...base.slides.slice(0, 2), ...base.slides.slice(3)] };
    expect(problemsOf(six).join(" ")).toMatch(/7 to 8/);
    const eight = { ...base, slides: [...base.slides.slice(0, -1), slides.solution(), base.slides.at(-1)!] };
    expect(problemsOf(eight)).toEqual([]);
  });

  it("puts the Antes / Hoy comparison second", () => {
    const c = { ...base, slides: [base.slides[0]!, base.slides[2]!, base.slides[1]!, ...base.slides.slice(3)] };
    expect(problemsOf(c).join(" ")).toMatch(/second slide must have kind "compare"/);
  });

  it("needs the cost (problem), a real case (proof), one mistake and the 3-step list, in that order", () => {
    const noProof = { ...base, slides: base.slides.map((s) => (s.kind === "proof" ? slides.solution() : s)) };
    expect(problemsOf(noProof).join(" ")).toMatch(/"proof"/);
    const twoSteps = { ...base, slides: base.slides.map((s) => (s.kind === "list" ? { ...s, items: s.items!.slice(0, 2) } : s)) };
    expect(problemsOf(twoSteps).join(" ")).toMatch(/exactly 3 items/);
    const swapped = [...base.slides];
    [swapped[2], swapped[4]] = [swapped[4]!, swapped[2]!];
    expect(problemsOf({ ...base, slides: swapped }).join(" ")).toMatch(/in this order/);
  });

  it("does not allow step slides", () => {
    const c = { ...base, slides: [...base.slides.slice(0, -1), slides.step(), base.slides.at(-1)!] };
    expect(problemsOf(c).join(" ")).toMatch(/"step", which is not used in a venta/);
  });

  it("is part of the daily rotation; infografia is not", () => {
    expect(ROTATION_STRUCTURES).toContain("venta");
    expect(ROTATION_STRUCTURES).not.toContain("infografia");
  });
});

describe("infografia (a single-image post)", () => {
  const base = validCarouselFor("infografia");

  it("the reference infographic passes: one slide, no cover, no cta, no teaser", async () => {
    expect(base.slides).toHaveLength(1);
    expect(problemsOf(base)).toEqual([]);
    expect(await validate(base)).toEqual({ ok: true, errors: [] });
    expect(carouselSchemaFor({}, "infografia").safeParse(base).success).toBe(true);
  });

  it("has exactly one infographic slide", () => {
    expect(problemsOf({ ...base, slides: [slides.infographic(), slides.infographic()] }).join(" ")).toMatch(/exactly 1 slide/);
    expect(problemsOf({ ...base, slides: [slides.list()] }).join(" ")).toMatch(/kind "infographic"/);
  });

  it("needs 4 to 7 short rows", () => {
    const three = slides.infographic({ items: ["Uno", "Dos", "Tres"] });
    expect(problemsOf({ ...base, slides: [three] }).join(" ")).toMatch(/4 to 7 rows/);
    const eight = slides.infographic({ items: Array.from({ length: 8 }, (_, i) => `Fila ${i}`) });
    expect(problemsOf({ ...base, slides: [eight] }).join(" ")).toMatch(/4 to 7 rows/);
  });

  it("checks the row icons: known 3D names, one per row", () => {
    const wrongCount = slides.infographic({ itemIcons: ["robot", "gear"] });
    expect(problemsOf({ ...base, slides: [wrongCount] }).join(" ")).toMatch(/one icon per row/);
    const unknown = slides.infographic({ itemIcons: ["robot", "gear", "rocket", "unicornio", "key"] });
    expect(problemsOf({ ...base, slides: [unknown] }).join(" ")).toMatch(/unknown icons \(unicornio\)/);
    const ok = slides.infographic({ itemIcons: ["speech_balloon", "calendar", "page_facing_up", "package", "chart_increasing"] });
    expect(problemsOf({ ...base, slides: [ok] })).toEqual([]);
  });

  it("carries the keyword in the caption (there is no cta slide)", async () => {
    const res = await validate({ ...base, caption: "Guárdala para después." });
    expect(res.ok).toBe(false);
    expect(res.errors.map((e) => e.message).join(" ")).toMatch(/caption must invite the reader to comment the keyword "CURSO"/);
  });

  it("keeps each row short", async () => {
    const long = slides.infographic({ items: ["Claude: una fila demasiado larga que no cabe en la infografía de ninguna forma posible", "Dos", "Tres", "Cuatro"] });
    const res = await validate({ ...base, slides: [long] });
    expect(res.errors.map((e) => e.code)).toContain("too_dense");
  });
});

describe("cta that asks for an answer", () => {
  const withAsk = (commentPrompt: string): Carousel => {
    const c = validCarouselFor("problema_solucion");
    const cta: Slide = { ...c.slides.at(-1)!, commentPrompt };
    return { ...c, slides: [...c.slides.slice(0, -1), cta] };
  };

  it("accepts a question in addition to the keyword pill", async () => {
    expect(await validate(withAsk("Comenta cuántos mensajes respondes al día"))).toEqual({ ok: true, errors: [] });
  });

  it("never repeats the keyword in the question", async () => {
    const res = await validate(withAsk("Comenta CURSO y cuántos mensajes respondes"));
    expect(res.errors.map((e) => e.code)).toContain("repeated_cta");
  });

  it("only the cta may ask for an answer, and briefly", async () => {
    const c = validCarouselFor("problema_solucion");
    const onCover = { ...c, slides: [{ ...c.slides[0]!, commentPrompt: "¿Cuántos?" }, ...c.slides.slice(1)] };
    expect(problemsOf(onCover).join(" ")).toMatch(/only the cta may have a commentPrompt/);
    const res = await validate(withAsk(`Comenta ${"muchas palabras ".repeat(8)}`));
    expect(res.errors.map((e) => e.code)).toContain("too_dense");
  });
});

describe("foto style keeps text short", () => {
  it("allows at most 3 points in a list and a short body", async () => {
    const c = validCarouselFor("problema_solucion", { style: "foto" });
    const four = { ...c, slides: c.slides.map((s, i) => (i === 2 ? slides.list({ items: ["Uno uno", "Dos dos", "Tres tres", "Cuatro cuatro"] }) : s)) };
    const res = await validate(four);
    expect(res.errors.map((e) => e.message).join(" ")).toMatch(/foto style shows at most 3 points/);
    const longBody = { ...c, slides: c.slides.map((s, i) => (i === 1 ? { ...s, body: "Texto largo. ".repeat(14) } : s)) };
    expect((await validate(longBody)).errors.map((e) => e.code)).toContain("too_dense");
    expect(await validate(c)).toEqual({ ok: true, errors: [] });
  });
});
