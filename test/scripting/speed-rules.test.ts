import { describe, expect, it } from "vitest";
import { STYLE_DURATION_S } from "../../src/planner/brief.ts";
import { durationBounds } from "../../src/scripting/prompt.ts";
import { DEFAULTS, sentencesIn, validateScript, validationContext, type ValidationContext } from "../../src/scripting/validate.ts";
import { completeKit, validScript, withSection } from "./helpers.ts";

const codes = (r: { errors: { code: string }[] }) => r.errors.map((e) => e.code);
const msgs = (r: { errors: { message: string }[] }) => r.errors.map((e) => e.message).join("\n");
async function ctx(over: Partial<ValidationContext> = {}): Promise<ValidationContext> {
  return { ...validationContext(await completeKit(), null), ...over };
}
const words = (n: number, w = "palabra") => Array.from({ length: n }, () => w).join(" ");

describe("speed defaults", () => {
  it("170 words per minute, 20 to 50 seconds by default, hook of at most 10 words", () => {
    expect(DEFAULTS.wordsPerMinute).toBe(170);
    expect(DEFAULTS.minDurationS).toBe(20);
    expect(DEFAULTS.maxDurationS).toBe(50);
    expect(DEFAULTS.maxHookWords).toBe(10);
  });
  it("style durations are short", () => {
    expect(STYLE_DURATION_S).toEqual({
      quick: { minS: 15, maxS: 30 },
      opinion: { minS: 20, maxS: 40 },
      demo: { minS: 25, maxS: 45 },
      story: { minS: 30, maxS: 50 },
      narrado: { minS: 30, maxS: 50 },
      dialogo: { minS: 25, maxS: 45 },
    });
  });
  it("a mentalidad piece uses the opinion bounds unless it is narrado or dialogo", () => {
    const base = { hookPattern: "x", format: "y", angle: "z" };
    expect(durationBounds({ ...base, videoStyle: "story", contentType: "mentalidad" })).toEqual({ minS: 20, maxS: 40 });
    expect(durationBounds({ ...base, contentType: "mentalidad" })).toEqual({ minS: 20, maxS: 40 });
    expect(durationBounds({ ...base, videoStyle: "dialogo", contentType: "mentalidad" })).toEqual({ minS: 25, maxS: 45 });
    expect(durationBounds({ ...base, videoStyle: "story", contentType: "problema" })).toEqual({ minS: 30, maxS: 50 });
    expect(durationBounds(null)).toEqual({ minS: 20, maxS: 50 });
  });
});

describe("sentencesIn", () => {
  it("splits on . ! ? and keeps decimals and thousands together", () => {
    expect(sentencesIn("Uno dos. ¿Tres cuatro? ¡Cinco! Cobra 1.500 al mes")).toEqual(["Uno dos.", "¿Tres cuatro?", "¡Cinco!", "Cobra 1.500 al mes"]);
    expect(sentencesIn("  ")).toEqual([]);
  });
});

describe("hook rules", () => {
  it("rejects a hook longer than 10 words and accepts exactly 10", async () => {
    expect(codes(validateScript(validScript({ hook: words(11) }), await ctx()))).toContain("weak_hook");
    expect(codes(validateScript(validScript({ hook: words(10) }), await ctx()))).not.toContain("weak_hook");
  });
  it.each(["Hola, te cuento algo de tu negocio.", "En este video te muestro tres cosas.", "Hoy te voy a enseñar un truco.", "¿Sabías que pierdes clientes de noche?", "hola equipo"])(
    "rejects the weak opening %s",
    async (hook) => {
      const r = validateScript(validScript({ hook }), await ctx());
      expect(codes(r)).toContain("weak_hook");
      expect(msgs(r)).toMatch(/tension|tensión/i);
    },
  );
  it("accepts a hook with tension", async () => {
    expect(codes(validateScript(validScript({ hook: "Deja de responder WhatsApp a las once de la noche." }), await ctx()))).not.toContain("weak_hook");
  });
});

describe("pace rules (each is retryable with a corrective message)", () => {
  it("passes the clean fixture", async () => {
    expect(validateScript(validScript(), await ctx())).toEqual({ ok: true, errors: [] });
  });
  it("problema: at most 2 sentences", async () => {
    const r = validateScript(withSection("problema", "Uno dos. Tres cuatro. Cinco seis."), await ctx());
    expect(codes(r)).toContain("slow_pace");
    expect(msgs(r)).toContain("problema");
  });
  it("problema: at most 35 words", async () => {
    const r = validateScript(withSection("problema", `${words(13)}, ${words(12)}, ${words(12)}.`), await ctx());
    expect(codes(r)).toContain("slow_pace");
  });
  it("solucion: at most 3 sentences; prueba: at most 2", async () => {
    expect(codes(validateScript(withSection("solucion", "Uno. Dos. Tres. Cuatro."), await ctx()))).toContain("slow_pace");
    expect(codes(validateScript(withSection("prueba", "Uno. Dos. Tres."), await ctx()))).toContain("slow_pace");
  });
  it("every spoken sentence has at most 14 words", async () => {
    const r = validateScript(withSection("solucion", `${words(15)}.`), await ctx());
    expect(codes(r)).toContain("long_sentence");
    expect(codes(validateScript(withSection("solucion", `${words(14)}.`), await ctx()))).not.toContain("long_sentence");
    expect(codes(validateScript(validScript({ cta: `${words(15)}.` }), await ctx()))).toContain("long_sentence");
  });
  it("dialogo lines are checked as spoken sentences too", async () => {
    const dialogue = ["A", "B", "A", "B", "A", "A"].map((speaker, i) => ({ speaker: speaker as "A" | "B", text: i === 2 ? words(15) : words(8) }));
    const r = validateScript(validScript({ dialogue }), await ctx({ minDurationS: 1 }));
    expect(codes(r)).toContain("long_sentence");
  });
});

describe("banned filler", () => {
  it('rejects "vamos al grano" anywhere in the script', async () => {
    const r = validateScript(withSection("problema", "Vamos al grano: pierdes clientes de noche."), await ctx());
    expect(codes(r)).toContain("filler_phrase");
    expect(msgs(r)).toMatch(/vamos al grano/i);
    expect(codes(validateScript(validScript({ onScreenText: ["VAMOS AL GRANO"] }), await ctx()))).toContain("filler_phrase");
  });
});
