import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  extenderUltimoApoyo,
  ApoyoPropuestoSchema,
  ajustarALimites,
  buildApoyoPrompt,
  clasificarTomas,
  proposeApoyos,
  validarApoyos,
} from "../../src/edit/apoyo-plan.ts";
import type { Apoyo, TomaApoyo } from "../../src/edit/apoyo-plan.ts";
import type { Word } from "../../src/edit/schemas.ts";
import { DEFAULT_ESTILO } from "../../src/edit/style.ts";
import { BudgetExceededError, InvalidOutputError } from "../../src/runner/errors.ts";
import type { RunJsonArgs } from "../../src/runner/runner.ts";

// 41 words, one every 0.5 s (starts 0, 0.5, … ; ends start + 0.4): a video of 20.5 s.
const DUR = 20.5;
const words: Word[] = Array.from({ length: 41 }, (_, i) => ({ i, texto: `p${i}`, inicio: i * 0.5, fin: i * 0.5 + 0.4 }));
const tomas: TomaApoyo[] = [
  { archivo: "/t/A.MP4", duracionS: 10 },
  { archivo: "/t/B.MP4", duracionS: 3 },
];
const estilo = DEFAULT_ESTILO;
const ap = (ini: number, fin: number, archivo = "/t/A.MP4", desde = 0): Apoyo => ({ ini, fin, archivo, desde });
/** 2.0 + 2.5 + 2.5 + 2.4 = 9.4 s of 20.5 (45.9 %), every edge on a word boundary. */
const BUENO: Apoyo[] = [ap(1.0, 3.0), ap(5.0, 7.5, "/t/A.MP4", 1), ap(9.0, 11.5, "/t/A.MP4", 3), ap(13.0, 15.4, "/t/A.MP4", 5)];
const validar = (apoyos: Apoyo[]) => validarApoyos({ apoyos, palabras: words, duracionS: DUR, tomas, estilo });

describe("clasificarTomas", () => {
  const t = [
    { archivo: "/t/hablada.MP4", ini: 0, fin: 10 },
    { archivo: "/t/apoyo.MP4", ini: 10, fin: 17 },
  ];
  const palabras = (n: number, desde: number, hasta: number): Word[] =>
    Array.from({ length: n }, (_, i) => ({ i, texto: "x", inicio: desde + (i * (hasta - desde)) / n, fin: desde + (i * (hasta - desde)) / n + 0.1 }));

  it("hablando con 1 palabra por segundo o más; apoyo con menos", () => {
    const c = clasificarTomas({ tomas: t, palabras: [...palabras(25, 0, 10), ...palabras(3, 10, 17)] });
    expect(c.map((x) => x.tipo)).toEqual(["hablando", "apoyo"]);
    expect(c[0]!.palabrasPorSegundo).toBeCloseTo(2.5);
  });

  it("exactamente 1 palabra por segundo cuenta como hablando", () => {
    const c = clasificarTomas({ tomas: [t[0]!], palabras: palabras(10, 0, 10) });
    expect(c[0]!.tipo).toBe("hablando");
  });

  it("una toma sin palabras es de apoyo", () => {
    expect(clasificarTomas({ tomas: t, palabras: [] }).map((x) => x.tipo)).toEqual(["apoyo", "apoyo"]);
  });

  it("el manifiesto fuerza el tipo, en los dos sentidos", () => {
    const c = clasificarTomas({
      tomas: t,
      palabras: [...palabras(25, 0, 10), ...palabras(3, 10, 17)],
      forzar: { "/t/hablada.MP4": "apoyo", "/t/apoyo.MP4": "hablando" },
    });
    expect(c.map((x) => x.tipo)).toEqual(["apoyo", "hablando"]);
    expect(c.every((x) => x.forzado)).toBe(true);
    expect(c.some((x) => x.dudosa)).toBe(false);
  });

  it("una frase dicha solo en una punta de la toma es la casa con voz encima, y lo dice como duda", () => {
    // 12 words in the first 4 s of a 10 s take: 1,2 words per second, but the voice covers 40 % of the take.
    const c = clasificarTomas({ tomas: [t[0]!], palabras: palabras(12, 0, 4) });
    expect(c[0]!.tipo).toBe("apoyo");
    expect(c[0]!.dudosa).toBe(true);
    expect(c[0]!.motivo).toContain("solo en una parte");
  });

  it("una toma con mucha habla pero muy por debajo de la voz principal es una conversación de fondo", () => {
    const tres = [
      { archivo: "/t/a.MP4", ini: 0, fin: 10, nivelDb: -20 },
      { archivo: "/t/charla.MP4", ini: 10, fin: 17, nivelDb: -31 },
      { archivo: "/t/b.MP4", ini: 17, fin: 27, nivelDb: -22 },
    ];
    const c = clasificarTomas({ tomas: tres, palabras: [...palabras(20, 0, 10), ...palabras(20, 10, 17), ...palabras(20, 17, 27)] });
    expect(c.map((x) => x.tipo)).toEqual(["hablando", "apoyo", "hablando"]);
    expect(c[1]!.dudosa).toBe(true);
    expect(c[1]!.motivo).toContain("más bajo que la voz principal");
    expect(c[1]!.bajoLaVozDb).toBeCloseTo(9, 1);
    expect(c[0]!.dudosa ?? false).toBe(false);
  });

  it("sin nivel medido (un tomas.json de antes) el nivel no cuenta en contra", () => {
    const c = clasificarTomas({ tomas: t, palabras: [...palabras(25, 0, 10), ...palabras(20, 10, 17)] });
    expect(c.map((x) => x.tipo)).toEqual(["hablando", "hablando"]);
  });

  it("una toma que habla justo en el límite sale como hablando pero con duda", () => {
    const c = clasificarTomas({ tomas: [t[0]!], palabras: palabras(10, 0, 10) });
    expect(c[0]!.tipo).toBe("hablando");
    expect(c[0]!.dudosa).toBe(true);
  });

  describe("las 12 tomas de La Pradera (medidas de verdad)", () => {
    const fx = JSON.parse(readFileSync(new URL("./fixtures/tomas-la-pradera.json", import.meta.url), "utf8")) as {
      tomas: { archivo: string; ini: number; fin: number; nivelDb: number; esperado: "hablando" | "apoyo" }[];
      palabras: Word[];
    };
    const c = clasificarTomas({ tomas: fx.tomas, palabras: fx.palabras });
    const de = (n: string) => c.find((x) => x.archivo.endsWith(`${n}.MP4`))!;

    it("acierta las 12 sin que nadie marque nada", () => {
      expect(c.map((x) => [x.archivo, x.tipo])).toEqual(fx.tomas.map((x) => [x.archivo, x.esperado]));
    });

    it("la charla de fondo (3284) y la casa con voz encima (3135) salen como Casa y con duda, cada una con su motivo", () => {
      expect(de("MVI_3284")).toMatchObject({ tipo: "apoyo", dudosa: true });
      expect(de("MVI_3284").motivo).toContain("conversación de fondo");
      expect(de("MVI_3135")).toMatchObject({ tipo: "apoyo", dudosa: true });
      expect(de("MVI_3135").motivo).toContain("voz encima");
    });

    it("la toma casi muda donde Whisper inventa una frase (3150) es Casa", () => {
      expect(de("MVI_3150").tipo).toBe("apoyo");
      expect(de("MVI_3150").palabrasPorSegundo).toBeGreaterThan(1);
    });

    it("las cinco tomas de la presentadora salen sin duda", () => {
      expect(c.filter((x) => x.tipo === "hablando").map((x) => x.dudosa ?? false)).toEqual([false, false, false, false, false]);
    });

    it("lo que marque la persona manda y deja de ser duda", () => {
      const f = clasificarTomas({ tomas: fx.tomas, palabras: fx.palabras, forzar: { "/t/MVI_3135.MP4": "hablando" } });
      expect(f.find((x) => x.archivo === "/t/MVI_3135.MP4")).toMatchObject({ tipo: "hablando", forzado: true });
      expect(f.find((x) => x.archivo === "/t/MVI_3135.MP4")!.dudosa).toBeUndefined();
    });
  });
});

describe("extenderUltimoApoyo (la cola de la tarjeta de cierre)", () => {
  const tomas: TomaApoyo[] = [{ archivo: "/t/A.MP4", duracionS: 10 }];
  const a = (ini: number, fin: number, desde = 0): Apoyo => ({ ini, fin, archivo: "/t/A.MP4", desde });
  const ext = (apoyos: Apoyo[], vozS = 20, duracionS = 22.5) => extenderUltimoApoyo({ apoyos, vozS, duracionS, tomas, velocidadMax: 1.5 });
  it("el último apoyo que llega al final de lo hablado sigue hasta el final del video", () => {
    expect(ext([a(2, 4), a(17, 19.8)])).toEqual([a(2, 4), a(17, 22.5)]);
  });
  it("si termina antes, o no hay cola, nada cambia", () => {
    expect(ext([a(2, 4), a(15, 18)])).toEqual([a(2, 4), a(15, 18)]);
    expect(ext([a(17, 19.8)], 20, 20)).toEqual([a(17, 19.8)]);
    expect(ext([])).toEqual([]);
  });
  it("si a la toma no le queda material para estirarse sin ir en cámara muy lenta, se deja como está", () => {
    expect(ext([a(17, 19.8, 8)])).toEqual([a(17, 19.8, 8)]);
  });
});

describe("validarApoyos", () => {
  it("un plan bueno pasa", () => {
    expect(validar(BUENO)).toEqual({ ok: true, errores: [] });
  });

  it("un tramo de menos de 0,5 s", () => {
    const r = validar([ap(1.0, 1.4), ...BUENO.slice(1)]);
    expect(r.ok).toBe(false);
    expect(r.errores.join("\n")).toMatch(/entre 0,5 y 3,5 s/);
  });

  it("un tramo de más de 3,5 s", () => {
    const r = validar([ap(1.0, 5.0), ...BUENO.slice(1)].slice(0, 1));
    expect(r.errores.join("\n")).toMatch(/entre 0,5 y 3,5 s/);
  });

  it("no cubre los primeros 0,9 s", () => {
    const r = validar([ap(0.5, 1.5), ...BUENO.slice(1)]);
    expect(r.errores.join("\n")).toMatch(/0,9 s/);
  });

  it("cobertura baja y alta", () => {
    expect(validar([BUENO[0]!]).errores.join("\n")).toMatch(/cubren el 10 %.*entre 35 y 60 %/);
    const mucho = [ap(1.0, 4.0), ap(4.5, 7.5, "/t/A.MP4", 1), ap(8.0, 11.0, "/t/A.MP4", 2), ap(11.5, 14.5, "/t/A.MP4", 3), ap(15.0, 18.0, "/t/A.MP4", 4)];
    expect(validar(mucho).errores.join("\n")).toMatch(/cubren el 73 %/);
  });

  it("tramos que se pisan", () => {
    const r = validar([ap(1.0, 3.0), ap(2.5, 5.0), ...BUENO.slice(2)]);
    expect(r.errores.join("\n")).toMatch(/se pisan/);
  });

  it("el archivo tiene que ser una toma de apoyo conocida", () => {
    const r = validar([ap(1.0, 3.0, "/t/NO.MP4"), ...BUENO.slice(1)]);
    expect(r.errores.join("\n")).toMatch(/NO\.MP4.*no es una toma de apoyo/);
  });

  it("el tramo tiene que caber en el archivo, sin tener que ir muy lento", () => {
    // B dura 3 s: desde 2,5 solo quedan 0,5 s para 2 s de video (velocidad 0,25).
    const r = validar([ap(1.0, 3.0, "/t/B.MP4", 2.5), ...BUENO.slice(1)]);
    expect(r.errores.join("\n")).toMatch(/B\.MP4.*no alcanza/);
    expect(validar([ap(1.0, 3.0, "/t/B.MP4", 0), ...BUENO.slice(1)]).ok).toBe(true);
  });

  it("empieza y termina en el límite de una palabra (±0,1 s)", () => {
    const r = validar([ap(1.2, 3.0), ...BUENO.slice(1)]);
    expect(r.errores.join("\n")).toMatch(/1,2 s, que no cae en el límite de una palabra/);
    expect(validar([ap(1.08, 3.0), ...BUENO.slice(1)]).ok).toBe(true);
  });

  it("no pasa del final del video", () => {
    const r = validar([...BUENO.slice(0, 3), ap(19.5, 21.0)]);
    expect(r.errores.join("\n")).toMatch(/pasa del final/);
  });

  it("una lista vacía es válida (solo la persona)", () => {
    expect(validar([]).ok).toBe(true);
  });
});

describe("ajustarALimites", () => {
  it("lleva cada borde al límite de palabra más cercano si está a 0,1 s o menos", () => {
    const r = ajustarALimites([ap(1.04, 3.07), ap(5.0, 7.34)], words);
    expect(r[0]).toMatchObject({ ini: 1.0, fin: 3.0 });
    // 7,4 is the end of word 14 (7,0 + 0,4)
    expect(r[1]!.fin).toBeCloseTo(7.4);
  });

  it("no lleva un inicio válido a un límite anterior a los primeros 0,9 s", () => {
    const ps: Word[] = [
      { i: 0, texto: "a", inicio: 0, fin: 0.88 },
      { i: 1, texto: "b", inicio: 1.5, fin: 2.0 },
    ];
    expect(ajustarALimites([ap(0.95, 2.0)], ps)[0]!.ini).toBe(0.95);
  });

  it("deja igual lo que no está cerca de ningún límite", () => {
    expect(ajustarALimites([ap(1.2, 3.0)], words)[0]!.ini).toBe(1.2);
  });
});

describe("buildApoyoPrompt", () => {
  const { system, prompt } = buildApoyoPrompt({ palabras: words, duracionS: DUR, tomas, estilo });
  it("lleva la transcripción con tiempos, las tomas con su duración y los números de las reglas", () => {
    expect(prompt).toContain("[5] p5 (2,50 s)");
    expect(prompt).toContain("[1] A.MP4 (10,0 s)");
    expect(prompt).toContain("[2] B.MP4 (3,0 s)");
    for (const n of ["0,5", "3,5", "0,9", "35", "60"]) expect(prompt).toContain(n);
    expect(system).toContain("JSON");
  });
  it("incluye los errores del intento anterior cuando se reintenta", () => {
    const r = buildApoyoPrompt({ palabras: words, duracionS: DUR, tomas, estilo, errores: ["el tramo 1 dura 9 s"] });
    expect(r.prompt).toContain("el tramo 1 dura 9 s");
  });
});

type Respuestas = (unknown | Error)[];
function fakeRunner(respuestas: Respuestas) {
  const calls: RunJsonArgs<unknown>[] = [];
  const runner = {
    async runJson<T>(a: RunJsonArgs<T>): Promise<T> {
      calls.push(a as RunJsonArgs<unknown>);
      const r = respuestas[Math.min(calls.length - 1, respuestas.length - 1)];
      if (r instanceof Error) throw r;
      return a.schema.parse(r) as T;
    },
  };
  return { runner, calls };
}
const aRespuesta = (apoyos: Apoyo[]) => ({ apoyos: apoyos.map((a) => ({ ini: a.ini, fin: a.fin, toma: a.archivo === "/t/A.MP4" ? 1 : 2, desde: a.desde })) });
const propone = (f: ReturnType<typeof fakeRunner>) =>
  proposeApoyos({ runner: f.runner, palabras: words, duracionS: DUR, tomas, estilo, huellaPalabras: "hp" });

describe("proposeApoyos", () => {
  it("el esquema solo deja elegir tomas por número, tiempos y desde", () => {
    expect(ApoyoPropuestoSchema.parse(aRespuesta(BUENO)).apoyos).toHaveLength(4);
    expect(() => ApoyoPropuestoSchema.parse({ apoyos: [{ ini: 1, fin: 2, toma: 0, desde: 0 }] })).toThrow();
  });

  it("devuelve el plan de Claude traducido a archivos, ajustado y validado", async () => {
    const f = fakeRunner([aRespuesta(BUENO.map((a) => ({ ...a, ini: a.ini + 0.04 })))]);
    const r = await propone(f);
    expect(r.claude).toBe(true);
    expect(r.apoyos).toEqual(BUENO);
    expect(f.calls).toHaveLength(1);
    expect(f.calls[0]!.task).toBe("plan_apoyos");
  });

  it("reintenta una vez diciéndole los errores", async () => {
    const f = fakeRunner([aRespuesta([BUENO[0]!]), aRespuesta(BUENO)]);
    const r = await propone(f);
    expect(f.calls).toHaveLength(2);
    expect(f.calls[1]!.prompt).toMatch(/cubren el 10 %/);
    expect(r.apoyos).toEqual(BUENO);
  });

  it("si sigue inválido deja el plan vacío con un aviso, sin bloquear", async () => {
    const f = fakeRunner([aRespuesta([BUENO[0]!])]);
    const r = await propone(f);
    expect(r.apoyos).toEqual([]);
    expect(r.claude).toBe(false);
    expect(r.avisos.join(" ")).toMatch(/apoyos\.json/);
  });

  it("si Claude falla, plan vacío con aviso; el presupuesto agotado sí se propaga", async () => {
    const r = await propone(fakeRunner([new InvalidOutputError("no json")]));
    expect(r.apoyos).toEqual([]);
    expect(r.avisos.length).toBeGreaterThan(0);
    await expect(propone(fakeRunner([new BudgetExceededError(1, 1)]))).rejects.toBeInstanceOf(BudgetExceededError);
  });
});
