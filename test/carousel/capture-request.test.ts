import { describe, expect, it } from "vitest";
import { captureRequestLine, captureRequestOf } from "../../src/carousel/capture-request.ts";
import { buildCarouselSystemPrompt } from "../../src/carousel/prompt.ts";
import { carouselSchemaFor, MAX_CAPTURE_REQUEST_CHARS, STRUCTURES } from "../../src/carousel/schema.ts";
import { carouselValidationContext, validateCarousel } from "../../src/carousel/validate.ts";
import { writeCarousel } from "../../src/carousel/write.ts";
import { listCarousels } from "../../src/db/repo.ts";
import { createFakeEngine } from "../../src/runner/fake-engine.ts";
import { createRunner } from "../../src/runner/runner.ts";
import { memDb } from "../runner/helpers.ts";
import { completeKit, NOW, useTempDirs, validCarousel as validCarouselWithGift, validCarouselNoGift as validCarousel } from "./helpers.ts";

const ASK = "Captura del WhatsApp del agente de la pañalera mostrando el mejor precio";

describe("captureRequest in the prompt", () => {
  it("is an optional field in the JSON shape, in every structure", () => {
    for (const s of STRUCTURES) expect(buildCarouselSystemPrompt(s)).toContain("captureRequest?: string");
  });

  it("states when to fill it: only for the owner's real systems, with no listed capture covering it, in Spanish, concrete and short", () => {
    const p = buildCarouselSystemPrompt();
    expect(p).toContain(String(MAX_CAPTURE_REQUEST_CHARS));
    expect(p).toMatch(/leave it out in almost every carousel/i);
    expect(p).toMatch(/real systems/i);
    expect(p).toMatch(/brand proof list/i);
    expect(p).toMatch(/none of the available captures/i);
    expect(p).toMatch(/Spanish/);
    expect(p).toContain(ASK);
    expect(p).toMatch(/never .*client names or phone numbers/i);
  });

  it("tells the model which captures exist when there are some, so it does not ask for one it already has", () => {
    const withCaptures = buildCarouselSystemPrompt("problema_solucion", { captures: [{ file: "agente.png", description: "El agente respondiendo" }] });
    expect(withCaptures).toContain("agente.png: El agente respondiendo");
    expect(withCaptures).toMatch(/none of the available captures/i);
  });
});

describe("captureRequest validation", () => {
  const ctx = async () => carouselValidationContext(await completeKit());

  it("is optional: absent passes, an empty string becomes absent", () => {
    const schema = carouselSchemaFor(undefined, "problema_solucion");
    const base = JSON.parse(JSON.stringify(validCarouselWithGift()));
    expect(schema.safeParse(base).success).toBe(true);
    const empty = schema.safeParse({ ...base, captureRequest: "   " });
    expect(empty.success && empty.data.captureRequest).toBeUndefined();
    const given = schema.safeParse({ ...base, captureRequest: `  ${ASK} ` });
    expect(given.success && given.data.captureRequest).toBe(ASK);
  });

  it("accepts up to 140 characters and flags 141 as too_dense so the retry rules apply", async () => {
    const ok = await validateCarousel(validCarousel({ captureRequest: "c".repeat(MAX_CAPTURE_REQUEST_CHARS) }), await ctx());
    expect(ok.errors.map((e) => e.code)).not.toContain("too_dense");
    const long = await validateCarousel(validCarousel({ captureRequest: "c".repeat(MAX_CAPTURE_REQUEST_CHARS + 1) }), await ctx());
    expect(long.ok).toBe(false);
    expect(long.errors.find((e) => e.code === "too_dense")?.message).toContain("captureRequest has 141 chars (max 140)");
  });
});

describe("captureRequest storage", () => {
  const tmp = useTempDirs();
  async function run(answer: unknown) {
    const db = await memDb();
    const engine = createFakeEngine(() => ({ text: JSON.stringify(answer), turns: 1 }));
    const runner = createRunner({ db, engine, now: () => NOW, timeZone: "UTC" });
    const res = await writeCarousel({ db, runner, brand: await completeKit(), outRoot: await tmp(), now: NOW, pillar: "herramientas-ia" });
    expect(res.ok).toBe(true);
    return JSON.parse((await listCarousels(db))[0]!.slidesJson) as Record<string, unknown>;
  }

  it("is saved in slidesJson when the model asks for a capture", async () => {
    const stored = await run(validCarousel({ captureRequest: ASK }));
    expect(stored.captureRequest).toBe(ASK);
    expect(captureRequestOf(JSON.stringify(stored))).toBe(ASK);
  });

  it("is left out of slidesJson when there is none", async () => {
    const stored = await run(validCarousel());
    expect(stored).not.toHaveProperty("captureRequest");
  });
});

describe("captureRequestOf and captureRequestLine", () => {
  it("reads it defensively from the stored JSON", () => {
    expect(captureRequestOf(JSON.stringify({ slides: [], captureRequest: `  ${ASK} ` }))).toBe(ASK);
    expect(captureRequestOf("[]")).toBeNull();
    expect(captureRequestOf("not json")).toBeNull();
    expect(captureRequestOf(JSON.stringify({ captureRequest: "" }))).toBeNull();
    expect(captureRequestOf(JSON.stringify({ captureRequest: 7 }))).toBeNull();
    expect(captureRequestOf(JSON.stringify({ captureRequest: "x".repeat(500) }))?.length).toBe(MAX_CAPTURE_REQUEST_CHARS);
  });

  it("builds the one Spanish line, without doubling the final period", () => {
    const line = "Para que este carrusel quede mejor, mándame: " + ASK + ". Tapa nombres y teléfonos de tus clientes.";
    expect(captureRequestLine(ASK)).toBe(line);
    expect(captureRequestLine(`${ASK}.`)).toBe(line);
  });
});
