import { describe, expect, it } from "vitest";
import type { Carousel, Slide } from "../../src/carousel/schema.ts";
import { carouselValidationContext, validateCarousel } from "../../src/carousel/validate.ts";
import { completeKit, lesson, patchSlide, slides, validCarousel, visuals, withSlides } from "./helpers.ts";

async function ctx(over: Record<string, unknown> = {}) {
  return { ...carouselValidationContext(await completeKit()), ...over };
}
const codes = (r: { errors: { code: string }[] }) => r.errors.map((e) => e.code);
const run = async (c: Carousel, over: Record<string, unknown> = {}) => validateCarousel(c, await ctx(over));
const structure = async (c: Carousel) => (await run(c)).errors.filter((e) => e.code === "bad_structure").map((e) => e.message);

/** Builds a carousel from a kind list using the default slide of each kind. */
function ofKinds(kinds: Slide["kind"][]): Carousel {
  return withSlides(kinds.map((k) => slides[k]()));
}

describe("validateCarousel", () => {
  it("passes a clean carousel", async () => {
    expect(await run(validCarousel())).toEqual({ ok: true, errors: [] });
  });

  describe("unbacked_number", () => {
    it("flags numbers that are not in proof.md", async () => {
      expect(codes(await run(patchSlide(2, slides.solution({ heading: "Aumenta 300 % tus ventas" }))))).toContain("unbacked_number");
    });
    it("allows numbers from proof and flags numbers in the caption", async () => {
      expect(codes(await run(patchSlide(2, slides.solution({ heading: "Ahorra 5 horas semanales" }))))).not.toContain("unbacked_number");
      expect(codes(await run(validCarousel({ caption: "Resultado de 987 clientes" })))).toContain("unbacked_number");
    });
    it("flags an unbacked number inside stat.value", async () => {
      const c = patchSlide(4, slides.proof({ stat: { value: "73 %", label: "más ventas" } }));
      expect(codes(await run(c))).toContain("unbacked_number");
      expect(codes(await run(patchSlide(4, slides.proof({ stat: { value: "40", label: "personas" } }))))).not.toContain("unbacked_number");
    });
    it("flags an unbacked number inside stat.label", async () => {
      const c = patchSlide(4, slides.proof({ stat: { value: "5 horas", label: "en 987 casos" } }));
      expect(codes(await run(c))).toContain("unbacked_number");
    });
    it("flags an unbacked number inside list items", async () => {
      const c = patchSlide(3, slides.list({ items: ["Uno simple", "Ahorra 888 pesos", "Tres simple"] }));
      expect(codes(await run(c))).toContain("unbacked_number");
      expect(codes(await run(patchSlide(3, slides.list({ items: ["Uno simple", "Ahorra 5 horas", "Tres simple"] }))))).not.toContain("unbacked_number");
    });
    it("flags an unbacked number inside the teaser", async () => {
      expect(codes(await run(patchSlide(1, slides.problem({ teaser: "Pierdes 999 horas" }))))).toContain("unbacked_number");
      expect(codes(await run(patchSlide(1, slides.problem({ teaser: "Pierdes 5 horas" }))))).not.toContain("unbacked_number");
    });
  });

  it("breaks_lesson flags a forbidden phrase in any slide, also in items and teaser", async () => {
    const lessons = [lesson('Nunca decir "revolucionario"')];
    expect(codes(await run(patchSlide(2, slides.solution({ heading: "Un método revolucionario" })), { lessons }))).toContain("breaks_lesson");
    expect(
      codes(await run(patchSlide(3, slides.list({ items: ["Uno", "Algo revolucionario", "Tres"] })), { lessons })),
    ).toContain("breaks_lesson");
    expect(codes(await run(validCarousel(), { lessons }))).not.toContain("breaks_lesson");
  });

  it("copied_source flags slides that reuse the source wording", async () => {
    const carousel = validCarousel();
    const sourceText = carousel.slides.map((s) => `${s.heading}. ${s.body ?? ""}`).join(" ");
    expect(codes(await run(carousel, { sourceText }))).toContain("copied_source");
    expect(codes(await run(carousel, { sourceText: "Otro tema totalmente distinto sobre cocina." }))).not.toContain("copied_source");
  });

  it("unknown_pillar flags a pillar outside the kit", async () => {
    expect(codes(await run(validCarousel({ pillar: "inventado" })))).toContain("unknown_pillar");
  });

  describe("bad_structure", () => {
    it("slide count: 5 to 8", async () => {
      const four = ofKinds(["cover", "problem", "proof", "cta"]);
      expect((await structure(four)).join(" ")).toMatch(/4 slides/);
      const nine = ofKinds(["cover", "problem", "solution", "solution", "solution", "list", "solution", "proof", "cta"]);
      expect((await structure(nine)).join(" ")).toMatch(/9 slides/);
      expect(await structure(ofKinds(["cover", "problem", "solution", "proof", "cta"]))).toEqual([]);
      expect(await structure(ofKinds(["cover", "problem", "solution", "solution", "solution", "list", "proof", "cta"]))).toEqual([]);
    });

    it("slide 1 must be a cover", async () => {
      const bad = ofKinds(["problem", "problem", "solution", "list", "proof", "cta"]);
      expect((await structure(bad)).join(" ")).toMatch(/first slide/);
      expect(await structure(validCarousel())).toEqual([]);
    });

    it("slide 2 must be a problem", async () => {
      const bad = ofKinds(["cover", "solution", "solution", "list", "proof", "cta"]);
      expect((await structure(bad)).join(" ")).toMatch(/second slide/);
    });

    it("the last slide must be a cta", async () => {
      const bad = ofKinds(["cover", "problem", "solution", "list", "proof", "solution"]);
      expect((await structure(bad)).join(" ")).toMatch(/last slide/);
    });

    it("needs at least one solution", async () => {
      const bad = ofKinds(["cover", "problem", "list", "list", "proof", "cta"]);
      expect((await structure(bad)).join(" ")).toMatch(/solution/);
    });

    it("needs at least one proof", async () => {
      const bad = ofKinds(["cover", "problem", "solution", "list", "solution", "cta"]);
      expect((await structure(bad)).join(" ")).toMatch(/proof/);
    });

    it("every slide except the cta needs a teaser", async () => {
      const bad = patchSlide(2, slides.solution({ teaser: undefined }));
      expect((await structure(bad)).join(" ")).toMatch(/slide 3.*teaser/i);
      expect(await structure(validCarousel())).toEqual([]);
    });

    it("the cta may omit the teaser", async () => {
      expect(await structure(patchSlide(6, slides.cta({ teaser: undefined })))).toEqual([]);
    });

    it("a list needs items, between 3 and 6", async () => {
      expect((await structure(patchSlide(3, slides.list({ items: undefined })))).join(" ")).toMatch(/list/);
      expect((await structure(patchSlide(3, slides.list({ items: ["a", "b"] })))).join(" ")).toMatch(/3 to 6/);
      expect((await structure(patchSlide(3, slides.list({ items: ["a", "b", "c", "d", "e", "f", "g"] })))).join(" ")).toMatch(/3 to 6/);
      expect(await structure(patchSlide(3, slides.list({ items: ["a", "b", "c", "d", "e", "f"] })))).toEqual([]);
    });

    it("a heading may carry at most one accent phrase", async () => {
      expect((await structure(patchSlide(1, slides.problem({ heading: "*Uno* y *dos*" })))).join(" ")).toMatch(/accent/);
      expect(await structure(patchSlide(1, slides.problem({ heading: "Sin ninguno" })))).toEqual([]);
      expect(await structure(patchSlide(1, slides.problem({ heading: "Solo *uno* aquí" })))).toEqual([]);
    });

    describe("proof without stat", () => {
      const noStat = (body?: string) => patchSlide(4, slides.proof({ stat: undefined, body }));
      it("is rejected when the body does not reference a proof fact", async () => {
        expect((await structure(noStat("Funciona muy bien para todo el mundo siempre."))).join(" ")).toMatch(/proof\.md/);
        expect((await structure(noStat(undefined))).join(" ")).toMatch(/proof\.md/);
      });
      it("passes when the body references a fact from proof.md", async () => {
        expect(await structure(noStat("Una automatización que ahorra tiempo cada semana: caso real."))).toEqual([]);
      });
    });
  });

  describe("keyword", () => {
    it("must equal one of the offer keywords, case-insensitively", async () => {
      expect(codes(await run(validCarousel({ keyword: "curso" })))).not.toContain("bad_structure");
      expect(codes(await run(validCarousel({ keyword: "APP" })))).not.toContain("bad_structure");
    });
    it("is rejected when it is not an offer keyword", async () => {
      const r = await run(validCarousel({ keyword: "GRATIS" }));
      expect(codes(r)).toContain("bad_structure");
      expect(r.errors.map((e) => e.message).join(" ")).toMatch(/GRATIS.*CURSO/);
    });
  });

  describe("too_dense", () => {
    const dense = async (s: Slide, index = 1) => codes(await run(patchSlide(index, s)));
    it("flags a heading over 70 characters, accepts exactly 70", async () => {
      expect(await dense(slides.problem({ heading: "a".repeat(71) }))).toContain("too_dense");
      expect(await dense(slides.problem({ heading: "a".repeat(70) }))).not.toContain("too_dense");
    });
    it("counts the heading without its asterisks", async () => {
      expect(await dense(slides.problem({ heading: `*${"a".repeat(68)}*` }))).not.toContain("too_dense");
    });
    it("flags a body over 220 characters, accepts exactly 220", async () => {
      expect(await dense(slides.problem({ body: "b".repeat(221) }))).toContain("too_dense");
      expect(await dense(slides.problem({ body: "b".repeat(220) }))).not.toContain("too_dense");
    });
    it("flags a chip over 18 characters, accepts exactly 18", async () => {
      expect(await dense(slides.cover({ chip: "c".repeat(19) }), 0)).toContain("too_dense");
      expect(await dense(slides.cover({ chip: "c".repeat(18) }), 0)).not.toContain("too_dense");
    });
    it("flags an item over 48 characters, accepts exactly 48", async () => {
      expect(await dense(slides.list({ items: ["a", "b", "i".repeat(49)] }), 3)).toContain("too_dense");
      expect(await dense(slides.list({ items: ["a", "b", "i".repeat(48)] }), 3)).not.toContain("too_dense");
    });
    it("flags a stat value over 12 and a label over 40", async () => {
      expect(await dense(slides.proof({ stat: { value: "v".repeat(13), label: "ok" } }), 4)).toContain("too_dense");
      expect(await dense(slides.proof({ stat: { value: "v".repeat(12), label: "l".repeat(41) } }), 4)).toContain("too_dense");
      expect(await dense(slides.proof({ stat: { value: "v".repeat(12), label: "l".repeat(40) } }), 4)).not.toContain("too_dense");
    });
    it("flags a teaser over 40 characters, accepts exactly 40", async () => {
      expect(await dense(slides.problem({ teaser: "t".repeat(41) }))).toContain("too_dense");
      expect(await dense(slides.problem({ teaser: "t".repeat(40) }))).not.toContain("too_dense");
    });
  });

  describe("visuals", () => {
    const chatWith = (text: string) =>
      visuals.chat({ messages: [{ from: "in", text: "Hola, una pregunta" }, { from: "out", text }] });
    const withChat = (v: ReturnType<typeof visuals.chat>) => patchSlide(0, slides.cover({ visual: v }));

    it("passes a clean chat and a clean cards visual", async () => {
      expect(await run(withChat(visuals.chat()))).toEqual({ ok: true, errors: [] });
      expect(await run(patchSlide(2, slides.solution({ visual: visuals.cards() })))).toEqual({ ok: true, errors: [] });
    });

    it("unbacked_number rejects a time such as 6:00 inside a chat message", async () => {
      const r = await run(withChat(chatWith("Hoy está abierta hasta las 6:00 p. m.")));
      expect(codes(r)).toContain("unbacked_number");
      expect(r.errors.find((e) => e.code === "unbacked_number")?.message).toContain("6");
    });

    it("accepts a time when it is written in proof.md", async () => {
      const c = withChat(chatWith("Hoy está abierta hasta las 6:00 p. m."));
      const r = await run(c, { proof: ["Atiende hasta las 6:00 p. m. todos los días", "Construí una automatización que ahorra 5 horas semanales"] });
      expect(codes(r)).not.toContain("unbacked_number");
    });

    it("unbacked_number rejects prices and numbers in the chat title and in cards", async () => {
      expect(codes(await run(withChat(visuals.chat({ title: "Agente 24 horas" }))))).toContain("unbacked_number");
      expect(codes(await run(withChat(chatWith("Cuesta $50.000 al mes"))))).toContain("unbacked_number");
      const label = patchSlide(2, slides.solution({ visual: visuals.cards({ cards: [{ label: "Stock: 120" }, { label: "Otro" }] }) }));
      expect(codes(await run(label))).toContain("unbacked_number");
      const detail = patchSlide(2, slides.solution({ visual: visuals.cards({ cards: [{ label: "A", detail: "Pedido de 77" }, { label: "B" }] }) }));
      expect(codes(await run(detail))).toContain("unbacked_number");
      const subtitle = patchSlide(2, slides.solution({ visual: visuals.cards({ subtitle: "Comparado entre 15 propuestas" }) }));
      expect(codes(await run(subtitle))).toContain("unbacked_number");
      const title = patchSlide(2, slides.solution({ visual: visuals.cards({ title: "Ahorra 999 horas" }) }));
      expect(codes(await run(title))).toContain("unbacked_number");
    });

    it("unbacked_number also covers the giftTitle", async () => {
      expect(codes(await run(patchSlide(6, slides.cta({ giftTitle: "Guía de 321 tareas" }))))).toContain("unbacked_number");
    });

    it("breaks_lesson and copied_source see the visual text", async () => {
      const lessons = [lesson('Nunca decir "revolucionario"')];
      expect(codes(await run(withChat(chatWith("Algo revolucionario para ti")), { lessons }))).toContain("breaks_lesson");
      const sourceText = "La piscina del conjunto abre temprano y cierra tarde para todos los residentes del edificio";
      const copied = withChat(chatWith("La piscina del conjunto abre temprano y cierra tarde para todos los residentes del edificio"));
      expect(codes(await run(copied, { sourceText }))).toContain("copied_source");
    });

    it("too_dense flags visual texts over their limits and accepts exactly the limit", async () => {
      const dense = async (v: Parameters<typeof withChat>[0]) => codes(await run(withChat(v)));
      expect(await dense(visuals.chat({ title: "t".repeat(31) }))).toContain("too_dense");
      expect(await dense(visuals.chat({ title: "t".repeat(30) }))).not.toContain("too_dense");
      expect(await dense(chatWith("m".repeat(81)))).toContain("too_dense");
      expect(await dense(chatWith("m".repeat(80)))).not.toContain("too_dense");
      const cards = async (v: ReturnType<typeof visuals.cards>) => codes(await run(patchSlide(2, slides.solution({ visual: v }))));
      expect(await cards(visuals.cards({ title: "t".repeat(35) }))).toContain("too_dense");
      expect(await cards(visuals.cards({ title: "t".repeat(34) }))).not.toContain("too_dense");
      expect(await cards(visuals.cards({ subtitle: "s".repeat(45) }))).toContain("too_dense");
      expect(await cards(visuals.cards({ subtitle: "s".repeat(44) }))).not.toContain("too_dense");
      expect(await cards(visuals.cards({ cards: [{ label: "l".repeat(25) }, { label: "ok" }] }))).toContain("too_dense");
      expect(await cards(visuals.cards({ cards: [{ label: "l".repeat(24), detail: "d".repeat(28) }, { label: "ok" }] }))).not.toContain("too_dense");
      expect(await cards(visuals.cards({ cards: [{ label: "ok", detail: "d".repeat(29) }, { label: "ok" }] }))).toContain("too_dense");
    });

    it("too_dense flags a giftTitle over 40 characters", async () => {
      expect(codes(await run(patchSlide(6, slides.cta({ giftTitle: "g".repeat(41) }))))).toContain("too_dense");
      expect(codes(await run(patchSlide(6, slides.cta({ giftTitle: "g".repeat(40) }))))).not.toContain("too_dense");
    });

    it("bad_structure flags a cta without giftTitle", async () => {
      const bare = slides.cta();
      delete bare.giftTitle;
      expect((await structure(patchSlide(6, bare))).join(" ")).toMatch(/giftTitle/);
    });
  });

  describe("wrong_gift", () => {
    const GIFTS = { CURSO: { title: "Guía para automatizar", receive: "La guía en PDF." } };
    const withGift = (giftTitle: string | undefined) => {
      const cta = slides.cta();
      if (giftTitle === undefined) delete cta.giftTitle;
      else cta.giftTitle = giftTitle;
      return patchSlide(6, cta);
    };

    it("flags a giftTitle that differs from the configured gift", async () => {
      const r = await run(withGift("Guía: tareas que un agente te quita"), { gifts: GIFTS });
      expect(codes(r)).toContain("wrong_gift");
      expect(r.errors.find((e) => e.code === "wrong_gift")?.message).toContain("Guía para automatizar");
    });

    it("passes the exact title, ignoring case, accents and surrounding spaces", async () => {
      expect(codes(await run(withGift("Guía para automatizar"), { gifts: GIFTS }))).not.toContain("wrong_gift");
      expect(codes(await run(withGift("  GUIA PARA AUTOMATIZAR  "), { gifts: GIFTS }))).not.toContain("wrong_gift");
    });

    it("finds the gift of the keyword ignoring case", async () => {
      const c = validCarousel({ keyword: "curso" });
      expect(codes(await run(c, { gifts: GIFTS }))).not.toContain("wrong_gift");
    });

    it("flags a giftTitle when the keyword has no gift", async () => {
      expect(codes(await run(withGift("Guía para automatizar"), { gifts: {} }))).toContain("wrong_gift");
      expect(codes(await run(withGift("Guía para automatizar"), { gifts: { PH: GIFTS.CURSO } }))).toContain("wrong_gift");
    });

    it("passes a cta without giftTitle when the keyword has no gift", async () => {
      expect(await run(withGift(undefined), { gifts: {} })).toEqual({ ok: true, errors: [] });
    });

    it("still requires the giftTitle when the keyword has a gift", async () => {
      const r = await run(withGift(undefined), { gifts: GIFTS });
      expect(codes(r)).toContain("bad_structure");
      expect(r.errors.map((e) => e.message).join(" ")).toMatch(/giftTitle/);
    });

    it("does not apply the 40 character limit to the exact configured title", async () => {
      const title = "Tareas que un agente de IA le quita a un administrador";
      const gifts = { CURSO: { title, receive: "La guía." } };
      expect(await run(withGift(title), { gifts })).toEqual({ ok: true, errors: [] });
      expect(codes(await run(withGift(`${title} y más cosas`), { gifts }))).toEqual(expect.arrayContaining(["wrong_gift", "too_dense"]));
    });

    it("is not checked when the context carries no gifts configuration", async () => {
      expect(codes(await run(withGift("Cualquier cosa")))).not.toContain("wrong_gift");
    });
  });

  describe("repeated_cta", () => {
    const cta = (over: Partial<Slide>) => patchSlide(6, slides.cta(over));

    it("flags the keyword in the cta heading", async () => {
      expect(codes(await run(cta({ heading: "Comenta *CURSO* y te lo envío" })))).toContain("repeated_cta");
    });

    it("flags the keyword in the cta body, case-insensitively", async () => {
      expect(codes(await run(cta({ body: "Escribe curso aquí abajo y te escribo" })))).toContain("repeated_cta");
    });

    it("passes when the keyword is only a part of another word or absent", async () => {
      expect(codes(await run(cta({ heading: "¿Quieres más *cursos* como este?" })))).not.toContain("repeated_cta");
      expect(codes(await run(cta({ body: "Te envío la guía con los pasos" })))).not.toContain("repeated_cta");
    });

    it("does not look at other slides", async () => {
      const c = patchSlide(2, slides.solution({ body: "El curso de ayer lo cambió todo para mí." }));
      expect(codes(await run(c))).not.toContain("repeated_cta");
    });
  });

  describe("unverified_claim", () => {
    const flagged = async (index: number, slide: Slide) => codes(await run(patchSlide(index, slide))).includes("unverified_claim");

    it("flags real, reales, verificado and comprobado in a heading", async () => {
      expect(await flagged(2, slides.solution({ heading: "Un agente con *datos reales*" }))).toBe(true);
      expect(await flagged(2, slides.solution({ heading: "Un caso real de tu día" }))).toBe(true);
      expect(await flagged(2, slides.solution({ heading: "Un método verificado" }))).toBe(true);
      expect(await flagged(2, slides.solution({ heading: "Un método comprobado" }))).toBe(true);
    });

    it("flags the words in a chip or a teaser, ignoring case and accents", async () => {
      expect(await flagged(2, slides.solution({ chip: "VERIFICADO" }))).toBe(true);
      expect(await flagged(3, slides.list({ teaser: "Ahora, el caso REAL" }))).toBe(true);
      expect(await flagged(1, slides.problem({ teaser: "Ejemplos reales" }))).toBe(true);
      expect(await flagged(2, slides.solution({ chip: "Comprobádo" }))).toBe(true);
    });

    it("flags a list slide titled with real examples", async () => {
      expect(await flagged(3, slides.list({ heading: "Ejemplos *reales*" }))).toBe(true);
    });

    it("lets proof slides say it, because their content comes from proof.md", async () => {
      expect(await flagged(4, slides.proof({ chip: "Caso real", heading: "Un resultado verificado", teaser: "Un caso real más" }))).toBe(false);
    });

    it("only matches whole words and ignores the body", async () => {
      expect(await flagged(2, slides.solution({ heading: "La realidad de tu día" }))).toBe(false);
      expect(await flagged(2, slides.solution({ heading: "Lo hace realmente rápido" }))).toBe(false);
      expect(await flagged(2, slides.solution({ body: "Con datos reales de tu conjunto." }))).toBe(false);
    });

    it("does not flag the phrase \"tiempo real\" (it is in the brand's own proof), but still flags real elsewhere", async () => {
      expect(await flagged(2, slides.solution({ heading: "Cotizaciones en *tiempo real*" }))).toBe(false);
      expect(await flagged(2, slides.solution({ chip: "Tiempo real" }))).toBe(false);
      expect(await flagged(2, slides.solution({ heading: "Un caso real en tiempo real" }))).toBe(true);
    });

    it("passes a clean carousel with a proof slide that says real", async () => {
      expect(codes(await run(validCarousel()))).not.toContain("unverified_claim");
    });
  });

  it("does not apply the spoken-duration or hook rules", async () => {
    const r = await run(validCarousel());
    expect(codes(r)).not.toContain("too_short");
    expect(codes(r)).not.toContain("weak_hook");
  });
});
