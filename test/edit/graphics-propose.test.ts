import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildGraphicsPrompt, GraficosPropuestosSchema, proposeGraphics } from "../../src/edit/graphics-propose.ts";
import { validateGraphicsPlan } from "../../src/edit/graphics-plan.ts";
import type { CifraPieza } from "../../src/edit/piezas/cifra-gigante.ts";
import type { GanchoPieza } from "../../src/edit/piezas/gancho-apilado.ts";
import { WordsFileSchema } from "../../src/edit/schemas.ts";
import { findFigures } from "../../src/edit/spoken-numbers.ts";
import { DEFAULT_ESTILO, huellaGraficos } from "../../src/edit/style.ts";
import type { EstiloVideo } from "../../src/edit/style.ts";
import { BudgetExceededError } from "../../src/runner/errors.ts";
import type { RunJsonArgs } from "../../src/runner/runner.ts";

const words = WordsFileSchema.parse(JSON.parse(readFileSync("test/edit/fixtures/words-prueba-corte-5.json", "utf8"))).palabras;
const DUR = 11.58;
const huellas = { palabras: "hp", subtitulos: "hs" };
const HOOK = [
  { i: 4, chica: true },
  { i: 5, chica: false },
  { i: 6, chica: true },
  { i: 7, chica: false },
];

type Answer = unknown | (() => never);
function fakeRunner(answer: Answer) {
  const calls: RunJsonArgs<unknown>[] = [];
  const runner = {
    async runJson<T>(a: RunJsonArgs<T>): Promise<T> {
      calls.push(a as RunJsonArgs<unknown>);
      if (typeof answer === "function") (answer as () => never)();
      return a.schema.parse(answer) as T;
    },
  };
  return { runner, calls };
}
const propose = (answer: Answer, estilo: EstiloVideo = DEFAULT_ESTILO) => {
  const f = fakeRunner(answer);
  return { f, res: proposeGraphics({ runner: f.runner, words, duracionS: DUR, estilo, huellas }) };
};
const gancho = (piezas: { tipo: string }[]) => piezas.find((p) => p.tipo === "gancho-apilado") as GanchoPieza | undefined;
const cifras = (piezas: { tipo: string }[]) => piezas.filter((p) => p.tipo === "cifra-gigante") as CifraPieza[];

describe("buildGraphicsPrompt", () => {
  const { system, prompt } = buildGraphicsPrompt({ words, estilo: DEFAULT_ESTILO, candidatos: findFigures(words) });

  it("lleva las palabras numeradas, las cifras candidatas y los números del estilo", () => {
    expect(prompt).toContain("[5] casa (1,22 s)");
    expect(prompt).toContain("[30] 350 (9,45 s)");
    expect(prompt).toMatch(/^\[2\] 350 MILLONES/m);
    expect(prompt).toMatch(/^\[1\] 3 HABITACIONES/m);
    for (const n of ["115", "190", "primeros 3 s", "entre 3 y 5 palabras", "2 o 3", "1,2", "1,5"]) expect(prompt).toContain(n);
    expect(prompt).toContain("lujo");
    expect(system).toContain("JSON");
  });

  it("pide palabras seguidas, dichas a tiempo y sin conectores en las puntas", () => {
    expect(prompt).toContain("SEGUIDAS");
    expect(prompt).toContain("antes de que el gancho se vaya");
    expect(prompt).toMatch(/Nunca empieces ni termines con un conector \(el, la, .*de, del.*\)/);
  });

  it("los números salen del estilo", () => {
    const e = structuredClone(DEFAULT_ESTILO);
    e.graficos.gancho.empiezaAntesDeS = 4;
    expect(buildGraphicsPrompt({ words, estilo: e, candidatos: [] }).prompt).toContain("primeros 4 s");
  });

  it("nunca pide inventar: cada mención es para prohibirlo", () => {
    const all = `${system}\n${prompt}`;
    const menciones = [...all.matchAll(/invent/gi)];
    expect(menciones.length).toBeGreaterThan(0);
    for (const m of menciones) expect(all.slice(Math.max(0, (m.index ?? 0) - 3), m.index)).toBe("no ");
  });

  it("las notas de la persona van en sus propias líneas", () => {
    const p = buildGraphicsPrompt({ words, estilo: DEFAULT_ESTILO, candidatos: [], notas: "- el gancho más corto\nSon preferencias" }).prompt;
    expect(p).toContain("\nNotas de la persona:\n- el gancho más corto\nSon preferencias\n");
  });
  it("las notas de la persona se agregan", () => {
    expect(buildGraphicsPrompt({ words, estilo: DEFAULT_ESTILO, candidatos: [], notas: "que diga casa" }).prompt).toContain("que diga casa");
  });
});

describe("GraficosPropuestosSchema", () => {
  it("no tiene lugar para un número escrito por Claude", () => {
    const r = GraficosPropuestosSchema.parse({ acento: "principal", ganchos: [], cifras: [{ candidato: 2, valor: "999" }] });
    expect(r.cifras[0]).toEqual({ candidato: 2 });
    expect(() => GraficosPropuestosSchema.parse({ acento: "principal", ganchos: [], cifras: [{ candidato: 0 }] })).toThrow();
  });
});

describe("proposeGraphics", () => {
  it("le pide el plan a Claude con su tarea y su clave de caché", async () => {
    const { f, res } = propose({ acento: "principal", ganchos: [{ lineas: HOOK }], cifras: [{ candidato: 2 }] });
    const r = await res;
    expect(f.calls).toHaveLength(1);
    expect(f.calls[0]?.task).toBe("plan_graficos");
    expect(f.calls[0]?.cacheKeyParts).toEqual(["hp", huellaGraficos(DEFAULT_ESTILO)]);
    expect(f.calls[0]?.prompt).toContain("[2] 350 MILLONES");
    expect(r.claude).toBe(true);
    expect(validateGraphicsPlan(r.plan, words, DUR, DEFAULT_ESTILO)).toMatchObject({ ok: true });
  });

  it("foco 2: una cifra que no existe se descarta y se avisa; la que existe usa lo dicho", async () => {
    const r = await propose({ acento: "principal", ganchos: [], cifras: [{ candidato: 9 }, { candidato: 2 }] }).res;
    expect(r.avisos.join(" ")).toContain("cifra 9");
    expect(cifras(r.plan.piezas).map((c) => [c.valor, c.unidad.texto, c.palabras])).toEqual([["350", "MILLONES", [30]]]);
  });

  it("foco 1: un gancho con una palabra que no existe se descarta y el otro queda", async () => {
    const r = await propose({
      acento: "principal",
      ganchos: [{ lineas: [{ i: 99, chica: false }, { i: 5, chica: false }, { i: 7, chica: false }] }, { lineas: HOOK }],
      cifras: [],
    }).res;
    expect(gancho(r.plan.piezas)?.opciones).toHaveLength(1);
    expect(r.avisos).toContain("Solo pude armar 1 opción de gancho.");
  });

  it("foco 1: palabras desordenadas no arman gancho", async () => {
    const r = await propose({ acento: "principal", ganchos: [{ lineas: [...HOOK].reverse() }], cifras: [] }).res;
    expect(gancho(r.plan.piezas)).toBeUndefined();
    expect(r.avisos.join(" ")).toContain("orden");
  });

  it("guarda el acento de lujo", async () => {
    const r = await propose({ acento: "lujo", ganchos: [], cifras: [] }).res;
    expect(r.plan.acento).toBe("lujo");
  });

  it("si Claude falla, arma solo las cifras y avisa", async () => {
    const r = await propose(() => {
      throw new Error("claude CLI failed");
    }).res;
    expect(r.claude).toBe(false);
    expect(gancho(r.plan.piezas)).toBeUndefined();
    expect(cifras(r.plan.piezas).map((c) => c.valor).sort()).toEqual(["3", "350"]);
    expect(r.plan.acento).toBe("principal");
    expect(r.avisos).toContain("No pude pedirle el gancho a Claude; armé solo las cifras. Puedes escribir el gancho en plan-graficos.json.");
  });

  it("sin cupo del día, el error sigue de largo", async () => {
    await expect(
      propose(() => {
        throw new BudgetExceededError(10, 10);
      }).res,
    ).rejects.toBeInstanceOf(BudgetExceededError);
  });
});

describe("texto detrás de la cabeza en la propuesta", () => {
  const ON = { ...structuredClone(DEFAULT_ESTILO), recorte: { ...DEFAULT_ESTILO.recorte, activo: true } };
  const base = buildGraphicsPrompt({ words, estilo: DEFAULT_ESTILO, candidatos: findFigures(words) });

  it("sin permiso el prompt es el de siempre, byte a byte", () => {
    expect(buildGraphicsPrompt({ words, estilo: ON, candidatos: findFigures(words), detras: false })).toEqual(base);
    expect(base.prompt).not.toMatch(/detrás/);
  });
  it("con permiso pide como mucho una palabra de la transcripción", () => {
    const { prompt } = buildGraphicsPrompt({ words, estilo: ON, candidatos: findFigures(words), detras: true });
    expect(prompt).toContain("texto detrás: opcional, máximo uno");
    expect(prompt).toContain('"detras":[{"palabras":[n]}]');
  });
  it("con permiso arma la pieza con lo dicho; sin permiso ignora lo que proponga", async () => {
    const answer = { acento: "principal", ganchos: [{ lineas: HOOK }], cifras: [], detras: [{ palabras: [19] }] };
    const mate = { disponible: true, cabezas: [] };
    const f = fakeRunner(answer);
    const r = await proposeGraphics({ runner: f.runner, words, duracionS: DUR, estilo: ON, huellas, detras: { mate } });
    const d = r.plan.piezas.find((p) => p.tipo === "palabra-detras");
    expect(d).toMatchObject({ capa: "detras", palabras: [19], texto: "JARDÍN" });
    expect(validateGraphicsPlan(r.plan, words, DUR, ON, { mate })).toMatchObject({ ok: true });
    expect(f.calls[0]?.cacheKeyParts).toEqual(["hp", huellaGraficos(ON), "detras"]);
    const g = fakeRunner(answer);
    const sin = await proposeGraphics({ runner: g.runner, words, duracionS: DUR, estilo: ON, huellas });
    expect(sin.plan.piezas.some((p) => p.tipo === "palabra-detras")).toBe(false);
  });
});
