import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { loadBrandKit } from "../../src/brand/load.ts";
import { giftFor, loadCarouselConfig } from "../../src/carousel/config.ts";
import { buildCarouselPrompt } from "../../src/carousel/prompt.ts";
import { buildLeadReply, MISSING_LINK_TEXT } from "../../src/leads/reply.ts";

const NEW_GIFTS = [
  { keyword: "AGENTE", html: "regalos/guia-agente/guia-agente.html" },
  { keyword: "SOFTWARE", html: "regalos/guia-software/guia-software.html" },
] as const;

describe.skip("AGENTE and SOFTWARE gifts in the real brand/carrusel.json", () => {
  for (const { keyword, html } of NEW_GIFTS) {
    it(`${keyword} has a gift whose title is the title of its guide and no link yet`, async () => {
      const config = await loadCarouselConfig(resolve("brand"));
      const gift = giftFor(config.gifts, keyword);
      expect(gift).toBeDefined();
      expect(gift?.url).toBeUndefined();
      expect(gift!.title.length).toBeLessThanOrEqual(60);
      // One sentence: a single final period and no other sentence break.
      expect(gift!.receive).toMatch(/^[^.]+\.$/);
      const page = await readFile(resolve(html), "utf8");
      expect(page).toContain(`<title>Guía · ${gift!.title}</title>`);
    });

    it(`a ${keyword} lead gets the gift reply with the visible missing-link placeholder`, async () => {
      const config = await loadCarouselConfig(resolve("brand"));
      const gift = giftFor(config.gifts, keyword);
      const r = buildLeadReply({ lead: { username: "ana.perez", keyword }, gift });
      expect(r.missingLink).toBe(true);
      expect(r.text).toContain(`«${gift!.title}»: ${MISSING_LINK_TEXT}`);
      expect(r.text).not.toContain("http");
    });
  }

  it("the carousel prompt promises exactly the receive sentence of each gift", async () => {
    const [brand, config] = await Promise.all([loadBrandKit(resolve("brand")), loadCarouselConfig(resolve("brand"))]);
    const prompt = buildCarouselPrompt(brand, brand.pillars[0]!, null, config.gifts);
    for (const { keyword } of NEW_GIFTS) {
      const gift = giftFor(config.gifts, keyword)!;
      expect(prompt).toContain(`- ${keyword}: gift. Use exactly this title as giftTitle: "${gift.title}". What the reader receives: ${gift.receive}`);
    }
    expect(prompt).not.toMatch(/- (AGENTE|SOFTWARE): no gift/);
  });
});
