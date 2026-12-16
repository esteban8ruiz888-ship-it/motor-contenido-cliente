import { describe, expect, it } from "vitest";
import { buildEditManifest, EditManifestSchema } from "../../src/export/manifest.ts";
import { estimateDurationS } from "../../src/scripting/text.ts";
import { NOW, validScript } from "../scripting/helpers.ts";

describe("buildEditManifest", () => {
  const script = validScript();
  const takes = [{ path: "/tmp/a.mp4", sizeBytes: 10 }];
  const m = buildEditManifest({ script, scriptId: "s1", takes, now: NOW });

  it("lists the five segments in order with cumulative start times", () => {
    expect(m.segments.map((s) => s.id)).toEqual(["hook", "problema", "solucion", "prueba", "cta"]);
    let acc = 0;
    for (const seg of m.segments) {
      expect(seg.estimatedStartS).toBeCloseTo(acc, 1);
      expect(seg.estimatedDurationS).toBeCloseTo(estimateDurationS(seg.text), 1);
      acc += estimateDurationS(seg.text);
    }
    expect(m.segments[0]?.estimatedStartS).toBe(0);
    expect(m.segments[0]?.text).toBe(script.hook);
    expect(m.segments[4]?.text).toBe(script.cta);
  });

  it("validates against its schema and carries the fixed metadata", () => {
    expect(EditManifestSchema.parse(m)).toEqual(m);
    expect(m).toMatchObject({
      version: 1,
      scriptId: "s1",
      title: script.title,
      createdAt: NOW.toISOString(),
      language: "es",
      target: { platform: "instagram", aspectRatio: "9:16", maxDurationS: 90 },
      hook: script.hook,
      onScreenText: script.onScreenText,
      cta: { type: script.ctaType, text: script.cta },
      takes,
    });
  });

  it("states in Spanish that timings are estimates", () => {
    expect(m.notes.join(" ")).toMatch(/estimad/i);
    expect(m.notes.join(" ")).toMatch(/palabras/i);
  });
});

describe("buildEditManifest with the script's extra fields", () => {
  const base = validScript();

  it("carries the fixed top title, the b-roll shots and the dialogue when the script has them", () => {
    const m = buildEditManifest({
      script: {
        ...base,
        topTitle: "Tu conjunto en piloto automático",
        shots: [{ line: "Respondes lo mismo", image: "Celular lleno de chats" }],
        dialogue: [
          { speaker: "A", text: "¿Otra vez el horario de la piscina?" },
          { speaker: "B", text: "Eso ya lo responde el agente." },
        ],
      },
      scriptId: "s2",
      takes: [],
      now: NOW,
    });
    expect(EditManifestSchema.parse(m)).toEqual(m);
    expect(m.topTitle).toBe("Tu conjunto en piloto automático");
    expect(m.shots).toEqual([{ line: "Respondes lo mismo", image: "Celular lleno de chats" }]);
    expect(m.dialogue).toEqual([
      { speaker: "A", text: "¿Otra vez el horario de la piscina?" },
      { speaker: "B", text: "Eso ya lo responde el agente." },
    ]);
  });

  it("leaves the fields out when the script has none", () => {
    const m = buildEditManifest({ script: base, scriptId: "s3", takes: [], now: NOW });
    expect(m).not.toHaveProperty("topTitle");
    expect(m).not.toHaveProperty("shots");
    expect(m).not.toHaveProperty("dialogue");
  });
});
