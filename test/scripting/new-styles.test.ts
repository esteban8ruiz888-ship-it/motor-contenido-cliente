import { describe, expect, it } from "vitest";
import { parseScriptMd, stripExtraSections } from "../../src/export/parse.ts";
import { renderScriptMd, ScriptSchema, allText, spokenText } from "../../src/scripting/schema.ts";
import { validateScript, validationContext, type ValidationContext } from "../../src/scripting/validate.ts";
import { completeKit, validScript } from "./helpers.ts";

const L = "abcdefghijklmnopqrstuvwxyz";
const shots = (n: number) => Array.from({ length: n }, (_, i) => ({ line: `Línea ${L[i]} del narrado`, image: `tu celular con WhatsApp ${L[i]}` }));
const dialogue = (n: number, lastSpeaker: "A" | "B" = "A") =>
  Array.from({ length: n }, (_, i) => ({ speaker: (i === n - 1 ? lastSpeaker : i % 2 === 0 ? "A" : "B") as "A" | "B", text: `Frase ${L[i]} de la charla entre los dos` }));
const codes = (r: { errors: { code: string }[] }) => r.errors.map((e) => e.code);
async function ctx(over: Partial<ValidationContext> = {}): Promise<ValidationContext> {
  return { ...validationContext(await completeKit(), null), minDurationS: 1, maxDurationS: 200, ...over };
}

describe("schema additions", () => {
  it("accepts optional topTitle, shots and dialogue", () => {
    const s = validScript({ topTitle: "Tu agente de WhatsApp 24/7", shots: shots(5), dialogue: dialogue(6) });
    expect(ScriptSchema.safeParse(s).success).toBe(true);
    expect(ScriptSchema.safeParse(validScript()).success).toBe(true);
  });
  it("rejects bad speakers and empty shot strings", () => {
    expect(ScriptSchema.safeParse(validScript({ dialogue: [{ speaker: "C" as never, text: "x" }] })).success).toBe(false);
    expect(ScriptSchema.safeParse(validScript({ shots: [{ line: "", image: "x" }] })).success).toBe(false);
  });
  it("spokenText: dialogo counts dialogue + cta; otherwise hook + sections + cta", () => {
    const d = validScript({ dialogue: dialogue(6) });
    const spoken = spokenText(d);
    expect(spoken).toContain("Frase c");
    expect(spoken).toContain(d.cta);
    expect(spoken).not.toContain(d.sections.problema);
    const n = validScript({ shots: shots(5) });
    expect(spokenText(n)).toContain(n.sections.problema);
    expect(spokenText(n)).not.toContain("Línea b del narrado");
  });
  it("allText includes topTitle, shots and dialogue (so numbers are checked)", () => {
    const t = allText(validScript({ topTitle: "Titulo fijo", shots: shots(5), dialogue: dialogue(6) }));
    expect(t).toContain("Titulo fijo");
    expect(t).toContain("tu celular con WhatsApp b");
    expect(t).toContain("Frase b");
  });
});

describe("render + parse round trip", () => {
  it("keeps old scripts byte-identical (no extra sections)", () => {
    const md = renderScriptMd(validScript());
    expect(md).not.toMatch(/## (Top title|Shots|Dialogue)/);
  });
  it("round-trips topTitle, shots and dialogue through body_md", () => {
    const s = validScript({ topTitle: "Tu agente de WhatsApp 24/7", shots: shots(5), dialogue: dialogue(6) });
    const parsed = parseScriptMd(renderScriptMd(s))!;
    expect(parsed.topTitle).toBe("Tu agente de WhatsApp 24/7");
    expect(parsed.shots).toEqual(s.shots);
    expect(parsed.dialogue).toEqual(s.dialogue);
    expect(parsed.hook).toBe(s.hook);
  });
  it("old markdown parses with no extras", () => {
    const parsed = parseScriptMd(renderScriptMd(validScript()))!;
    expect(parsed.shots).toBeUndefined();
    expect(parsed.dialogue).toBeUndefined();
    expect(parsed.topTitle).toBeUndefined();
  });
  it("stripExtraSections removes only the new sections", () => {
    const md = renderScriptMd(validScript({ topTitle: "T fijo", shots: shots(5), dialogue: dialogue(6) }));
    const out = stripExtraSections(md);
    expect(out).not.toContain("Línea b del narrado");
    expect(out).not.toContain("T fijo");
    expect(out).toContain("## CTA");
    expect(out).toContain("## On-screen text");
  });
});

describe("validator: topTitle, shots, dialogue", () => {
  it("topTitle over 42 chars is rejected, 42 is fine", async () => {
    expect(codes(validateScript(validScript({ topTitle: "x".repeat(43) }), await ctx()))).toContain("bad_top_title");
    expect(validateScript(validScript({ topTitle: "x".repeat(42) }), await ctx()).ok).toBe(true);
  });
  it("narrado requires 5 to 10 shots with text", async () => {
    const c = await ctx({ videoStyle: "narrado" });
    expect(codes(validateScript(validScript(), c))).toContain("bad_shots");
    expect(codes(validateScript(validScript({ shots: shots(4) }), c))).toContain("bad_shots");
    expect(codes(validateScript(validScript({ shots: shots(11) }), c))).toContain("bad_shots");
    expect(codes(validateScript(validScript({ shots: [...shots(4), { line: "ok", image: "  " }] }), c))).toContain("bad_shots");
    expect(validateScript(validScript({ shots: shots(5) }), c).ok).toBe(true);
    expect(validateScript(validScript({ shots: shots(10) }), c).ok).toBe(true);
  });
  it("dialogo requires 6 to 14 lines, both speakers, and A closing", async () => {
    const c = await ctx({ videoStyle: "dialogo" });
    expect(codes(validateScript(validScript(), c))).toContain("bad_dialogue");
    expect(codes(validateScript(validScript({ dialogue: dialogue(5) }), c))).toContain("bad_dialogue");
    expect(codes(validateScript(validScript({ dialogue: dialogue(15) }), c))).toContain("bad_dialogue");
    expect(codes(validateScript(validScript({ dialogue: dialogue(6, "B") }), c))).toContain("bad_dialogue");
    expect(codes(validateScript(validScript({ dialogue: dialogue(6).map((d) => ({ ...d, speaker: "A" as const })) }), c))).toContain("bad_dialogue");
    expect(validateScript(validScript({ dialogue: dialogue(6) }), c).ok).toBe(true);
    expect(validateScript(validScript({ dialogue: dialogue(14) }), c).ok).toBe(true);
  });
  it("styles without these fields are not affected", async () => {
    expect(validateScript(validScript(), await ctx({ videoStyle: "quick" })).ok).toBe(true);
  });
  it("dialogo duration counts the dialogue, not the 4C summaries", async () => {
    const long = validScript({ dialogue: dialogue(6) });
    const r = validateScript(long, await ctx({ videoStyle: "dialogo", minDurationS: 30, maxDurationS: 60 }));
    expect(codes(r)).toContain("too_short");
  });
  it("numbers in shots or dialogue must be backed by the proof", async () => {
    const bad = validScript({ dialogue: dialogue(6).map((d, i) => (i === 1 ? { ...d, text: "Me costó 777 dólares" } : d)) });
    expect(codes(validateScript(bad, await ctx({ videoStyle: "dialogo" })))).toContain("unbacked_number");
  });
});
