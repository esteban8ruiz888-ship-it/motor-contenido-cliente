import { describe, expect, it } from "vitest";
import { unbackedNumbers, validateScript, validationContext, type ValidationContext } from "../../src/scripting/validate.ts";
import { completeKit, lesson, spokenOf, validScript, withSection } from "./helpers.ts";

const codes = (r: { errors: { code: string }[] }) => r.errors.map((e) => e.code);

async function ctx(over: Partial<ValidationContext> = {}): Promise<ValidationContext> {
  return { ...validationContext(await completeKit(), null), ...over };
}

describe("validateScript", () => {
  it("passes a clean script", async () => {
    expect(validateScript(validScript(), await ctx())).toEqual({ ok: true, errors: [] });
  });

  describe("too_long / too_short", () => {
    it("rejects a script that runs past the maximum", async () => {
      const long = withSection("solucion", Array(200).fill("palabra").join(" "));
      expect(codes(validateScript(long, await ctx()))).toContain("too_long");
    });
    it("rejects a script shorter than the minimum", async () => {
      const short = validScript({
        hook: "Hola",
        sections: { problema: "Uno", solucion: "Dos", prueba: "Tres" },
        cta: "Fin",
      });
      expect(codes(validateScript(short, await ctx()))).toContain("too_short");
    });
    it("honours a custom range", async () => {
      const r = validateScript(validScript(), await ctx({ minDurationS: 5, maxDurationS: 10 }));
      expect(codes(r)).toContain("too_long");
    });
  });

  describe("copied_source", () => {
    it("rejects a script that copies the source text", async () => {
      const source = spokenOf(validScript()).replace("Construí", "Armé");
      const r = validateScript(validScript(), await ctx({ sourceText: source }));
      expect(codes(r)).toContain("copied_source");
    });
    it("rejects a long verbatim run even when overall similarity is low", async () => {
      const filler = Array.from({ length: 80 }, (_, i) => `termino${i}x`).join(" ");
      const source = `${validScript().sections.solucion} ${filler}`;
      const r = validateScript(validScript(), await ctx({ sourceText: source }));
      expect(codes(r)).toContain("copied_source");
    });
    it("accepts a script that only reuses the structure", async () => {
      const source =
        "Cuántas veces repetiste la misma tarea sin pensarlo. Yo lo viví hasta que armé un flujo distinto. Primero mido el desperdicio, luego lo ataco. Si te sirvió, sígueme para más.";
      expect(validateScript(validScript(), await ctx({ sourceText: source })).ok).toBe(true);
    });
    it("is skipped when there is no source", async () => {
      expect(codes(validateScript(validScript(), await ctx({ sourceText: null })))).not.toContain("copied_source");
    });
  });

  describe("unbacked_number", () => {
    it("rejects a number absent from proof.md", async () => {
      const s = withSection("prueba", "Construí una automatización que ahorra 12 horas semanales.");
      expect(codes(validateScript(s, await ctx()))).toContain("unbacked_number");
    });
    it("accepts a number present in proof.md", async () => {
      const s = withSection("prueba", "Dicté un taller de IA para 40 personas el año pasado con mucho éxito.");
      expect(codes(validateScript(s, await ctx()))).not.toContain("unbacked_number");
    });
    it("accepts a list count such as '3 pasos'", async () => {
      const s = withSection("solucion", "Te lo explico en 3 pasos simples: anota, elige y automatiza la tarea que más repites.");
      expect(codes(validateScript(s, await ctx()))).not.toContain("unbacked_number");
    });
    it("rejects a multiplier and an unbacked amount of time", async () => {
      expect(codes(validateScript(withSection("solucion", "Rinde 3x más."), await ctx()))).toContain("unbacked_number");
      expect(codes(validateScript(withSection("solucion", "Ahorra 7 horas."), await ctx()))).toContain("unbacked_number");
    });
    it("rejects percentages and money not in proof.md", async () => {
      expect(codes(validateScript(withSection("solucion", "Sube un 80% las ventas."), await ctx()))).toContain("unbacked_number");
      expect(codes(validateScript(withSection("solucion", "Cobré $1.500 al mes."), await ctx()))).toContain("unbacked_number");
    });
    it("also checks on-screen text and the title", async () => {
      expect(codes(validateScript(validScript({ onScreenText: ["+300 % ventas"] }), await ctx()))).toContain("unbacked_number");
    });
  });

  describe("breaks_lesson", () => {
    const lessons = [lesson('Nunca decir "revolucionario"'), lesson('No usar "increíble"')];
    it("rejects a script containing a forbidden phrase", async () => {
      const s = withSection("solucion", "Esto es revolucionario para tu negocio.");
      expect(codes(validateScript(s, await ctx({ lessons })))).toContain("breaks_lesson");
    });
    it("ignores case and accents", async () => {
      const s = withSection("solucion", "Es INCREIBLE lo que pasa.");
      expect(codes(validateScript(s, await ctx({ lessons })))).toContain("breaks_lesson");
    });
    it("passes when no forbidden phrase appears, or the rule has another shape", async () => {
      const other = [...lessons, lesson("Pedir una sola acción por video")];
      expect(codes(validateScript(validScript(), await ctx({ lessons: other })))).not.toContain("breaks_lesson");
    });
  });

  describe("unknown_pillar", () => {
    it("rejects a pillar that is not in the kit", async () => {
      expect(codes(validateScript(validScript({ pillar: "inventado" }), await ctx()))).toContain("unknown_pillar");
    });
    it("accepts a pillar from the kit", async () => {
      expect(codes(validateScript(validScript({ pillar: "negocio-ia" }), await ctx()))).not.toContain("unknown_pillar");
    });
  });

  describe("weak_hook", () => {
    it("rejects a hook longer than 10 words", async () => {
      const hook = Array(11).fill("palabra").join(" ");
      expect(codes(validateScript(validScript({ hook }), await ctx()))).toContain("weak_hook");
    });
    it("accepts a hook of exactly 10 words", async () => {
      const hook = Array(10).fill("palabra").join(" ");
      expect(codes(validateScript(validScript({ hook }), await ctx()))).not.toContain("weak_hook");
    });
  });

  it("reports every failure with a message", async () => {
    const r = validateScript(validScript({ pillar: "x", hook: Array(25).fill("a").join(" ") }), await ctx());
    expect(r.ok).toBe(false);
    expect(codes(r)).toEqual(expect.arrayContaining(["unknown_pillar", "weak_hook"]));
    expect(r.errors.every((e) => e.message.length > 0)).toBe(true);
  });
});

describe("unbackedNumbers", () => {
  it("acepta un número que está en las pruebas", () => {
    expect(unbackedNumbers(["8 años como odontóloga"], ["8 años como odontóloga (a enero de 2027)"])).toEqual([]);
  });
  it("devuelve el número que no está en las pruebas, tal como se escribió", () => {
    expect(unbackedNumbers(["350 millones"], ["8 años"])).toEqual(["350"]);
  });
  it("no marca la cuenta de una lista, igual que validateScript", () => {
    expect(unbackedNumbers(["Los 3 pasos para empezar"], [])).toEqual([]);
    expect(unbackedNumbers(["3 clientes nuevos"], [])).toEqual(["3"]);
  });
  it("lee los textos como uno solo", () => {
    expect(unbackedNumbers(["Ahorra 5", "horas"], ["5 horas"])).toEqual([]);
  });
});
