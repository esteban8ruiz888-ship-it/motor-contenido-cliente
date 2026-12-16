import { describe, expect, it } from "vitest";
import { TAXONOMY, LabelsSchema } from "../../src/classify/taxonomy.ts";

describe("taxonomy", () => {
  it("has an 'other' value and a description for every value", () => {
    for (const [field, def] of Object.entries(TAXONOMY)) {
      expect(def.values, field).toContain("other");
      for (const v of def.values) expect(def.descriptions[v as never], `${field}.${v}`).toMatch(/\S/);
    }
  });

  it("rejects values outside the vocabulary", () => {
    expect(LabelsSchema.safeParse({ hook_pattern: "x", format: "meme", angle: "news", cta_type: "none" }).success).toBe(false);
    expect(LabelsSchema.safeParse({ hook_pattern: "other", format: "other", angle: "other", cta_type: "other" }).success).toBe(true);
  });
});

describe("new hook patterns", () => {
  it("adds stop_doing, known_reference and friend_question without removing the old values", () => {
    const v = TAXONOMY.hook_pattern.values as readonly string[];
    for (const n of ["stop_doing", "known_reference", "friend_question"]) expect(v).toContain(n);
    for (const old of ["number_first", "contrarian", "question", "how_to", "mistake", "story", "before_after", "list", "curiosity_gap", "callout_audience", "other"]) {
      expect(v).toContain(old);
    }
    for (const n of ["stop_doing", "known_reference", "friend_question"]) {
      expect(LabelsSchema.safeParse({ hook_pattern: n, format: "meme", angle: "news", cta_type: "none" }).success).toBe(true);
    }
  });
  it("the classifier prompt lists them", async () => {
    const { buildSystemPrompt } = await import("../../src/classify/prompt.ts");
    const p = buildSystemPrompt();
    expect(p).toContain("- stop_doing:");
    expect(p).toContain("- known_reference:");
    expect(p).toContain("- friend_question:");
  });
});
