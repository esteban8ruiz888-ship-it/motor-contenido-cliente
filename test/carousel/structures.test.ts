import { describe, expect, it } from "vitest";
import {
  carouselSchemaFor,
  STRUCTURES,
  STYLES,
  structureProblems,
  type Carousel,
  type Slide,
  type Structure,
} from "../../src/carousel/schema.ts";
import { carouselValidationContext, validateCarousel } from "../../src/carousel/validate.ts";
import { completeKit, slides, stepN, validCarouselFor, visuals } from "./helpers.ts";

const problemsOf = (c: Carousel, structure: Structure = c.structure ?? "problema_solucion") =>
  structureProblems(c.slides, { giftRequired: false, structure });

async function validate(c: Carousel, over: Record<string, unknown> = {}) {
  return validateCarousel(c, { ...carouselValidationContext(await completeKit()), offerKeywords: ["CURSO"], gifts: {}, ...over });
}

describe("narrative structures and styles", () => {
  it("lists the seven structures and the six styles", () => {
    expect([...STRUCTURES]).toEqual(["problema_solucion", "paso_a_paso", "historia", "errores", "antes_despues", "venta", "infografia"]);
    expect([...STYLES]).toEqual(["claro", "noche", "poster", "nota", "premium", "foto"]);
  });

  for (const structure of STRUCTURES) {
    it(`a valid ${structure} carousel has no structure problems and passes the validator`, async () => {
      const c = validCarouselFor(structure);
      expect(problemsOf(c)).toEqual([]);
      expect(await validate(c)).toEqual({ ok: true, errors: [] });
    });
  }

  it("old carousels without structure keep the problema_solucion rules", () => {
    const c = validCarouselFor("problema_solucion");
    const { structure: _s, ...old } = c;
    expect(carouselSchemaFor({}).safeParse(old).success).toBe(true);
    const paso = validCarouselFor("paso_a_paso");
    const { structure: _p, ...noStructure } = paso;
    expect(carouselSchemaFor({}).safeParse(noStructure).success).toBe(false);
  });

  it("carouselSchemaFor(gifts, structure) checks the requested structure even when the answer has none", () => {
    const paso = validCarouselFor("paso_a_paso");
    const { structure: _p, ...answer } = paso;
    expect(carouselSchemaFor({}, "paso_a_paso").safeParse(answer).success).toBe(true);
    expect(carouselSchemaFor({}, "errores").safeParse(answer).success).toBe(false);
  });

  it("accepts and stores the style", () => {
    const c = validCarouselFor("errores", { style: "nota" });
    expect(carouselSchemaFor({}).parse(c).style).toBe("nota");
    expect(carouselSchemaFor({}).safeParse({ ...c, style: "neon" }).success).toBe(false);
  });

  describe("every structure", () => {
    it("starts with a cover and ends with a cta", () => {
      for (const structure of STRUCTURES.filter((x) => x !== "infografia")) {
        const c = validCarouselFor(structure);
        const swapped = [...c.slides.slice(1, -1), c.slides[0]!, c.slides.at(-1)!];
        expect(problemsOf({ ...c, slides: swapped }).join(" ")).toMatch(/first slide must have kind "cover"/);
        expect(problemsOf({ ...c, slides: c.slides.slice(0, -1).concat(slides.solution()) }).join(" ")).toMatch(/last slide must have kind "cta"/);
      }
    });
  });

  describe("paso_a_paso", () => {
    const base = validCarouselFor("paso_a_paso");
    it("needs 3 to 5 step slides", () => {
      const two = { ...base, slides: [base.slides[0]!, stepN(1), stepN(2), slides.proof(), base.slides.at(-1)!] };
      expect(problemsOf(two).join(" ")).toMatch(/3 to 5 step slides/);
      const five = { ...base, slides: [base.slides[0]!, stepN(1), stepN(2), stepN(3), stepN(4), stepN(5), base.slides.at(-1)!] };
      expect(problemsOf(five)).toEqual([]);
    });
    it("numbers the steps 1, 2, 3 in order", () => {
      const c = { ...base, slides: [base.slides[0]!, stepN(1), stepN(3), stepN(2), base.slides.at(-1)!] };
      expect(problemsOf(c).join(" ")).toMatch(/stepNumber/);
      const missing = { ...base, slides: [base.slides[0]!, stepN(1), slides.step({ stepNumber: undefined }), stepN(3), base.slides.at(-1)!] };
      expect(problemsOf(missing).join(" ")).toMatch(/stepNumber/);
    });
    it("gives every step a visual", () => {
      const { visual: _v, ...bare } = stepN(2);
      const c = { ...base, slides: [base.slides[0]!, stepN(1), bare as Slide, stepN(3), base.slides.at(-1)!] };
      expect(problemsOf(c).join(" ")).toMatch(/step needs a visual/);
    });
    it("does not allow problem or mistake slides", () => {
      const c = { ...base, slides: [base.slides[0]!, slides.problem(), stepN(1), stepN(2), stepN(3), base.slides.at(-1)!] };
      expect(problemsOf(c).join(" ")).toMatch(/"problem", which is not used in a paso_a_paso/);
    });
  });

  describe("historia", () => {
    it("needs a problem second, a solution and a before/after compare", () => {
      const c = validCarouselFor("historia");
      const noCompare = { ...c, slides: c.slides.filter((s) => s.kind !== "compare").concat() };
      noCompare.slides.splice(-1, 0, slides.solution());
      expect(problemsOf(noCompare).join(" ")).toMatch(/compare/);
      const noProblem = { ...c, slides: [c.slides[0]!, slides.solution(), ...c.slides.slice(2)] };
      expect(problemsOf(noProblem).join(" ")).toMatch(/second slide must have kind "problem"/);
    });
  });

  describe("errores", () => {
    const base = validCarouselFor("errores");
    it("needs 3 to 5 mistakes, each with a fix", () => {
      const two = { ...base, slides: [base.slides[0]!, slides.mistake(), slides.mistake(), slides.proof(), base.slides.at(-1)!] };
      expect(problemsOf(two).join(" ")).toMatch(/3 to 5 mistake slides/);
      const { fix: _f, ...noFix } = slides.mistake();
      const c = { ...base, slides: [base.slides[0]!, slides.mistake(), noFix as Slide, slides.mistake(), base.slides.at(-1)!] };
      expect(problemsOf(c).join(" ")).toMatch(/needs a fix/);
    });
    it("does not allow step slides", () => {
      const c = { ...base, slides: [...base.slides.slice(0, -1), stepN(1), base.slides.at(-1)!] };
      expect(problemsOf(c).join(" ")).toMatch(/"step", which is not used in a errores/);
    });
  });

  describe("antes_despues", () => {
    it("needs 2 to 4 compare slides, each with both sides", () => {
      const base = validCarouselFor("antes_despues");
      const one = { ...base, slides: [base.slides[0]!, slides.problem(), slides.compare(), slides.proof(), base.slides.at(-1)!] };
      expect(problemsOf(one).join(" ")).toMatch(/2 to 4 compare slides/);
      const { compare: _c, ...bare } = slides.compare();
      const c = { ...base, slides: [base.slides[0]!, slides.compare(), bare as Slide, slides.compare(), base.slides.at(-1)!] };
      expect(problemsOf(c).join(" ")).toMatch(/needs compare/);
    });
  });

  it("problema_solucion still rejects the new kinds", () => {
    const c = validCarouselFor("problema_solucion");
    const withStep = { ...c, slides: [...c.slides.slice(0, -1), stepN(1), c.slides.at(-1)!] };
    expect(problemsOf(withStep).join(" ")).toMatch(/"step", which is not used in a problema_solucion/);
  });

  describe("new visuals", () => {
    const withVisual = (visual: Slide["visual"]) => {
      const c = validCarouselFor("paso_a_paso");
      const list = [...c.slides];
      list[1] = stepN(1, { visual });
      return { ...c, slides: list };
    };
    it("flow needs 3 to 4 nodes", () => {
      expect(problemsOf(withVisual(visuals.flow()))).toEqual([]);
      expect(problemsOf(withVisual(visuals.flow({ nodes: [{ label: "A" }, { label: "B" }] }))).join(" ")).toMatch(/3 to 4 nodes/);
    });
    it("sheet needs 2 to 3 columns and 2 to 5 rows of that width", () => {
      expect(problemsOf(withVisual(visuals.sheet()))).toEqual([]);
      expect(problemsOf(withVisual(visuals.sheet({ rows: [["a", "b", "c"]] }))).join(" ")).toMatch(/2 to 5 rows/);
      expect(problemsOf(withVisual(visuals.sheet({ rows: [["a", "b"], ["c", "d", "e"]] }))).join(" ")).toMatch(/cells/);
    });
    it("a screenshot must name an available capture file", async () => {
      const c = withVisual(visuals.screenshot({ file: "panel.png" }));
      expect(await validate(c, { captures: ["panel.png"] })).toEqual({ ok: true, errors: [] });
      const none = await validate(c, { captures: [] });
      expect(none.errors.map((e) => e.code)).toContain("bad_structure");
      expect(none.errors.map((e) => e.message).join(" ")).toMatch(/no captures/i);
      const other = await validate(c, { captures: ["otra.png"] });
      expect(other.errors.map((e) => e.message).join(" ")).toMatch(/otra\.png/);
    });
    it("numbers inside the new visuals follow the proof rule", async () => {
      const c = withVisual(visuals.sheet({ rows: [["Proveedor A", "$ 987", "Igual"], ["Proveedor B", "Mejor", "Igual"]] }));
      expect((await validate(c)).errors.map((e) => e.code)).toContain("unbacked_number");
      const fixC = validCarouselFor("errores");
      fixC.slides[1] = slides.mistake({ fix: "Ahorra 987 horas" });
      expect((await validate(fixC)).errors.map((e) => e.code)).toContain("unbacked_number");
    });
    it("too long compare sides, fixes and node labels are too_dense", async () => {
      const long = "x".repeat(120);
      const c = validCarouselFor("antes_despues");
      c.slides[1] = slides.compare({ compare: { before: long, after: "Corto" } });
      expect((await validate(c)).errors.map((e) => e.code)).toContain("too_dense");
      const e = validCarouselFor("errores");
      e.slides[1] = slides.mistake({ fix: long });
      expect((await validate(e)).errors.map((x) => x.code)).toContain("too_dense");
      expect((await validate(withVisual(visuals.flow({ nodes: [{ label: long }, { label: "B" }, { label: "C" }] })))).errors.map((x) => x.code)).toContain("too_dense");
    });
  });
});
