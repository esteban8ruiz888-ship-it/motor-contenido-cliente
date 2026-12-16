import { describe, expect, it } from "vitest";
import { buildCarouselPrompt, buildCarouselRequest, buildCarouselRetryPrompt, buildCarouselSystemPrompt } from "../../src/carousel/prompt.ts";
import { completeKit } from "./helpers.ts";

describe("carousel prompt", () => {
  const system = buildCarouselSystemPrompt();

  it("asks for Latin American Spanish with 'tú'", () => {
    expect(system).toContain("Latin American Spanish");
    expect(system).toMatch(/"tú"/);
  });

  it("describes the five-part structure in order", () => {
    const order = ["1. Cover", "2. Problem", "3. Solution", "4. Proof", "5. CTA"].map((h) => system.indexOf(h));
    for (const i of order) expect(i).toBeGreaterThanOrEqual(0);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  it("offers the four hook shapes as inspiration, not to copy literally", () => {
    for (const shape of [
      "El error que [problema] en ___ es ___",
      "Si pasas [tiempo] haciendo X y no pasa nada, es por esto",
      "Nadie te cuenta esto sobre ___",
      "Lo que separa a [A] de [B] no es lo que crees",
    ]) {
      expect(system).toContain(shape);
    }
    expect(system).toMatch(/adapt/i);
    expect(system).toMatch(/never copy/i);
  });

  it("asks for a precise, emotional problem and concrete lists", () => {
    expect(system).toMatch(/esto me está pasando a mí/);
    expect(system).toMatch(/never generic/i);
    expect(system).toMatch(/concrete and specific/i);
  });

  it("asks the cta to invite a keyword comment and name what the reader receives", () => {
    expect(system).toMatch(/comment the offer keyword/i);
    expect(system).toMatch(/what (they|the reader) receives?/i);
  });

  it("states the hard rules with the real limits", () => {
    expect(system).toContain("5 to 8 slides");
    for (const limit of ["18", "70", "220", "48", "12", "40"]) expect(system).toContain(limit);
    expect(system).toContain("*asterisks*");
    expect(system).toMatch(/at most one accent/i);
    expect(system).toMatch(/teaser/);
    expect(system).toMatch(/keyword/);
  });

  it("describes the JSON shape with every slide field and the keyword", () => {
    for (const field of ["kind", "chip", "heading", "body", "items", "stat", "teaser", "keyword", "ctaType", "caption", "title", "pillar"]) {
      expect(system).toContain(field);
    }
    expect(system).toContain("cover | problem | solution | list | proof | cta");
  });

  it("asks for a chat visual on the cover and a visual on at least one solution slide", () => {
    expect(system).toContain("visual");
    expect(system).toMatch(/cover.{0,80}(chat|visual)/is);
    expect(system).toMatch(/at least one solution/i);
    expect(system).toContain('type: "chat"');
    expect(system).toContain('type: "cards"');
  });

  it("states the visual limits", () => {
    for (const limit of ["30", "80", "34", "44", "24", "28"]) expect(system).toContain(limit);
    expect(system).toMatch(/2 to 4 messages/);
    expect(system).toMatch(/2 to 4 cards/);
  });

  it("keeps claims about the owner's own agents to the brand kit, while third-party tools may be named", () => {
    expect(system).toMatch(/owner's own clients, agents and results/i);
    expect(system).toMatch(/brand (kit|proof)/i);
  });

  it("forbids invented numbers in visuals, including times and prices", () => {
    expect(system).toMatch(/never invent/i);
    expect(system).toMatch(/times?/i);
    expect(system).toMatch(/prices?/i);
    expect(system).toMatch(/inside (the )?(visual|chat|cards)|visuals? (text|too)|every text in a visual/i);
  });

  it("asks for a giftTitle on the cta with its limit", () => {
    expect(system).toContain("giftTitle");
    expect(system).toMatch(/giftTitle[^.\n]*40|40[^.\n]*giftTitle/);
  });

  it("describes the visual field in the JSON shape", () => {
    expect(system).toMatch(/visual\?: \{ type: "chat"/);
    expect(system).toMatch(/messages: \{ from: "in \| out"/);
  });

  it("keeps the untrusted-source handling", () => {
    expect(system).toContain("<caption>");
    expect(system).toContain("untrusted");
  });

  it("lists the offer keywords and the proof list in the user prompt", async () => {
    const brand = await completeKit();
    const prompt = buildCarouselPrompt(brand, brand.pillars[0]!);
    for (const o of brand.offers) expect(prompt).toContain(`keyword ${o.keyword}`);
    expect(prompt).toContain("Only these numbers may be cited");
    expect(prompt).toContain("Dicté un taller de IA para 40 personas");
  });

  describe("gifts", () => {
    const GIFTS = {
      PH: {
        title: "Tareas que un agente de IA le quita a un administrador",
        receive: "La guía en PDF con las tareas que puedes delegar, lo que no, y cómo empezar en 3 pasos.",
      },
    };
    const kitWith = async (keywords: string[]) => {
      const brand = await completeKit();
      return { ...brand, offers: keywords.map((keyword, i) => ({ ...brand.offers[i % brand.offers.length]!, keyword })) };
    };

    it("gives the real gift title and description of a keyword that has a gift", async () => {
      const brand = await kitWith(["PH", "SOFTWARE"]);
      const prompt = buildCarouselPrompt(brand, brand.pillars[0]!, null, GIFTS);
      expect(prompt).toContain(GIFTS.PH.title);
      expect(prompt).toContain(GIFTS.PH.receive);
      expect(prompt).toMatch(/PH[^\n]*giftTitle/);
    });

    it("tells the model to copy the title exactly, describe only that gift and never invent another", () => {
      expect(system).toMatch(/exactly that title/i);
      expect(system).toMatch(/only what (that|the) gift contains/i);
      expect(system).toMatch(/never invent (another|a) gift/i);
    });

    it("tells the model to invite a direct message, without giftTitle, when the keyword has no gift", async () => {
      const brand = await kitWith(["PH", "SOFTWARE"]);
      const prompt = buildCarouselPrompt(brand, brand.pillars[0]!, null, GIFTS);
      expect(prompt).toMatch(/SOFTWARE[^\n]*no gift[^\n]*direct message[^\n]*no giftTitle/i);
      expect(system).toMatch(/no gift[^.\n]*direct message/i);
      expect(system).toMatch(/promise(s)? (a|any) document/i);
    });

    it("treats every keyword as having no gift when no gifts are configured", async () => {
      const brand = await kitWith(["PH"]);
      const prompt = buildCarouselPrompt(brand, brand.pillars[0]!);
      expect(prompt).toMatch(/PH[^\n]*no gift[^\n]*direct message/i);
      expect(prompt).not.toContain("Tareas que un agente");
    });

    it("says giftTitle is required only when the keyword has a gift", () => {
      expect(system).toMatch(/giftTitle\?: string \(required on the cta only when the keyword has a gift/);
    });

    it("carries the gifts into the request", async () => {
      const brand = await kitWith(["PH"]);
      const req = buildCarouselRequest(brand, brand.pillars[0]!, null, GIFTS);
      expect(req.prompt).toContain(GIFTS.PH.title);
    });
  });

  it("states the three content rules in plain words", () => {
    expect(system).toMatch(/never repeat the keyword in the heading or the body of the cta/i);
    expect(system).toMatch(/pill/i);
    expect(system).toMatch(/real(es)?[^\n]*verificado[^\n]*comprobado/i);
    expect(system).toMatch(/proof slide/i);
    expect(system).toMatch(/typical examples/i);
  });

  it("retry prompt carries the failed rule codes", () => {
    const retry = buildCarouselRetryPrompt("original", [{ code: "bad_structure", message: "no teaser" }]);
    expect(retry).toContain("original");
    expect(retry).toContain("bad_structure: no teaser");
  });
});
