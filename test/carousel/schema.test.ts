import { describe, expect, it } from "vitest";
import {
  CarouselSchema,
  carouselSchemaFor,
  MAX_CARD_DETAIL_CHARS,
  MAX_CARD_LABEL_CHARS,
  MAX_CARDS_SUBTITLE_CHARS,
  MAX_CARDS_TITLE_CHARS,
  MAX_CHAT_TITLE_CHARS,
  MAX_GIFT_TITLE_CHARS,
  MAX_MESSAGE_CHARS,
  parseAccent,
  plainHeading,
  structureProblems,
} from "../../src/carousel/schema.ts";
import { patchSlide, slides, validCarousel, visuals, withSlides } from "./helpers.ts";

describe("CarouselSchema", () => {
  it("accepts a valid carousel", () => {
    expect(CarouselSchema.safeParse(validCarousel()).success).toBe(true);
  });

  it("requires the keyword field", () => {
    const { keyword: _omit, ...rest } = validCarousel();
    expect(CarouselSchema.safeParse(rest).success).toBe(false);
  });

  it("rejects empty headings and unknown kinds", () => {
    expect(CarouselSchema.safeParse(patchSlide(0, slides.cover({ heading: "  " }))).success).toBe(false);
    const bad = JSON.parse(JSON.stringify(validCarousel())) as { slides: { kind: string }[] };
    bad.slides[2]!.kind = "content";
    expect(CarouselSchema.safeParse(bad).success).toBe(false);
  });

  it("accepts a proof slide with a stat and a list slide with items", () => {
    const parsed = CarouselSchema.parse(validCarousel());
    expect(parsed.slides[4]?.stat).toEqual({ value: "5 horas", label: "ahorradas por semana" });
    expect(parsed.slides[3]?.items).toHaveLength(3);
  });

  it("rejects structurally broken slide lists", () => {
    expect(CarouselSchema.safeParse(withSlides(validCarousel().slides.slice(0, 4))).success).toBe(false);
  });
});

describe("visual field", () => {
  const chat = (n: number) => visuals.chat({ messages: Array.from({ length: n }, (_, i) => ({ from: i % 2 ? ("out" as const) : ("in" as const), text: `Mensaje ${i}` })) });
  const cards = (n: number) => visuals.cards({ cards: Array.from({ length: n }, (_, i) => ({ label: `Tarjeta ${i}` })) });
  const withVisual = (v: unknown, index = 0) => {
    const c = validCarousel();
    const list = [...c.slides];
    list[index] = { ...list[index]!, visual: v } as never;
    return withSlides(list, c);
  };

  it("accepts a chat and a cards visual on cover, problem and solution slides", () => {
    expect(CarouselSchema.safeParse(withVisual(visuals.chat(), 0)).success).toBe(true);
    expect(CarouselSchema.safeParse(withVisual(visuals.cards(), 2)).success).toBe(true);
    expect(CarouselSchema.safeParse(withVisual(visuals.chat(), 1)).success).toBe(true);
  });

  it("keeps the chat title optional but the cards title required", () => {
    expect(CarouselSchema.safeParse(withVisual(visuals.chat({ title: undefined }))).success).toBe(true);
    const { title: _t, ...noTitle } = visuals.cards();
    expect(CarouselSchema.safeParse(withVisual(noTitle, 2)).success).toBe(false);
    expect(CarouselSchema.safeParse(withVisual(visuals.cards({ subtitle: undefined }), 2)).success).toBe(true);
  });

  it("limits a chat to 2 to 4 messages", () => {
    expect(CarouselSchema.safeParse(withVisual(chat(1))).success).toBe(false);
    expect(CarouselSchema.safeParse(withVisual(chat(2))).success).toBe(true);
    expect(CarouselSchema.safeParse(withVisual(chat(4))).success).toBe(true);
    expect(CarouselSchema.safeParse(withVisual(chat(5))).success).toBe(false);
    expect(structureProblems(withVisual(chat(5)).slides).join(" ")).toMatch(/messages/);
  });

  it("limits cards to 2 to 4", () => {
    expect(CarouselSchema.safeParse(withVisual(cards(1), 2)).success).toBe(false);
    expect(CarouselSchema.safeParse(withVisual(cards(2), 2)).success).toBe(true);
    expect(CarouselSchema.safeParse(withVisual(cards(4), 2)).success).toBe(true);
    expect(CarouselSchema.safeParse(withVisual(cards(5), 2)).success).toBe(false);
  });

  it("rejects an unknown visual type and an unknown sender", () => {
    expect(CarouselSchema.safeParse(withVisual({ type: "video", url: "x" })).success).toBe(false);
    expect(CarouselSchema.safeParse(withVisual(visuals.chat({ messages: [{ from: "bot" as never, text: "a" }, { from: "in", text: "b" }] }))).success).toBe(false);
  });

  it("allows a visual only on cover, problem and solution slides", () => {
    for (const index of [3, 4, 6]) {
      expect(structureProblems(withVisual(visuals.chat(), index).slides).join(" ")).toMatch(/visual/i);
    }
  });

  it("exposes the text limits", () => {
    expect(MAX_CHAT_TITLE_CHARS).toBe(30);
    expect(MAX_MESSAGE_CHARS).toBe(80);
    expect(MAX_CARDS_TITLE_CHARS).toBe(34);
    expect(MAX_CARDS_SUBTITLE_CHARS).toBe(44);
    expect(MAX_CARD_LABEL_CHARS).toBe(24);
    expect(MAX_CARD_DETAIL_CHARS).toBe(28);
    expect(MAX_GIFT_TITLE_CHARS).toBe(40);
  });
});

describe("giftTitle", () => {
  it("is required on the cta slide", () => {
    const { giftTitle: _g, ...bare } = slides.cta();
    const c = patchSlide(6, bare as never);
    expect(CarouselSchema.safeParse(c).success).toBe(false);
    expect(structureProblems(c.slides).join(" ")).toMatch(/giftTitle/);
    expect(CarouselSchema.safeParse(patchSlide(6, slides.cta({ giftTitle: "  " }))).success).toBe(false);
  });

  it("is accepted on a valid cta", () => {
    expect(CarouselSchema.parse(validCarousel()).slides[6]?.giftTitle).toBe("Guía para automatizar");
  });

  describe("optional only when the keyword has no gift", () => {
    const gifts = { PH: { title: "Tareas que un agente de IA le quita a un administrador", receive: "La guía." } };
    const bare = () => {
      const { giftTitle: _g, ...rest } = slides.cta();
      return patchSlide(6, rest as never, validCarousel({ keyword: "SOFTWARE" }));
    };

    it("is optional when the keyword has no gift", () => {
      expect(carouselSchemaFor(gifts).safeParse(bare()).success).toBe(true);
      expect(carouselSchemaFor({}).safeParse(bare()).success).toBe(true);
      expect(structureProblems(bare().slides, { giftRequired: false })).toEqual([]);
    });

    it("is required when the keyword has a gift", () => {
      const withGift = { ...bare(), keyword: "ph" };
      expect(carouselSchemaFor(gifts).safeParse(withGift).success).toBe(false);
    });

    it("is required when no gifts configuration is given, like before", () => {
      expect(carouselSchemaFor().safeParse(bare()).success).toBe(false);
    });
  });
});

describe("parseAccent", () => {
  it("finds one accent phrase", () => {
    const r = parseAccent("El error que *te cuesta horas* cada semana");
    expect(r.count).toBe(1);
    expect(r.balanced).toBe(true);
    expect(r.parts).toEqual([
      { text: "El error que ", accent: false },
      { text: "te cuesta horas", accent: true },
      { text: " cada semana", accent: false },
    ]);
  });

  it("finds none when there are no asterisks", () => {
    const r = parseAccent("Sin acento");
    expect(r.count).toBe(0);
    expect(r.parts).toEqual([{ text: "Sin acento", accent: false }]);
  });

  it("counts two phrases", () => {
    expect(parseAccent("*Uno* y *dos*").count).toBe(2);
  });

  it("reports a dangling asterisk as unbalanced", () => {
    expect(parseAccent("Algo *roto").balanced).toBe(false);
  });

  it("plainHeading strips the asterisks", () => {
    expect(plainHeading("El error que *te cuesta horas* cada semana")).toBe("El error que te cuesta horas cada semana");
  });
});

describe("structureProblems", () => {
  const ok = validCarousel().slides;

  it("passes a valid list", () => {
    expect(structureProblems(ok)).toEqual([]);
  });

  it("rejects two accent phrases in one heading", () => {
    expect(structureProblems(patchSlide(1, slides.problem({ heading: "*Uno* y *dos*" })).slides).join(" ")).toMatch(/accent/i);
  });

  it("accepts a heading with no accent", () => {
    expect(structureProblems(patchSlide(1, slides.problem({ heading: "Sin acento" })).slides)).toEqual([]);
  });
});
