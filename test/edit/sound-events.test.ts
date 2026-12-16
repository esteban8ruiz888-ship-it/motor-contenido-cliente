import { describe, expect, it } from "vitest";
import type { PiezaConcreta } from "../../src/edit/graphics-plan.ts";
import { PIEZAS } from "../../src/edit/piezas/registro.ts";
import type { CifraPieza } from "../../src/edit/piezas/cifra-gigante.ts";
import type { GanchoPieza } from "../../src/edit/piezas/gancho-apilado.ts";
import type { Word } from "../../src/edit/schemas.ts";
import { MAX_EVENTOS, PRIORIDAD, cutJoinEvents, inicioDeEfecto, planSoundEvents, sonidoDe, validateSoundPlan } from "../../src/edit/sound-events.ts";
import type { SoundPlan } from "../../src/edit/sound-events.ts";
import { DEFAULT_ESTILO } from "../../src/edit/style.ts";
import type { EstiloVideo } from "../../src/edit/style.ts";

const estilo = (patch?: (e: EstiloVideo) => void): EstiloVideo => {
  const e = structuredClone(DEFAULT_ESTILO);
  patch?.(e);
  return e;
};
const word = (i: number, texto: string, inicio: number, fin: number, oi: number, oInicio: number, oFin: number): Word => ({
  i,
  texto,
  inicio,
  fin,
  origen: { i: oi, inicio: oInicio, fin: oFin },
});
const gancho = (opciones: { fin: number; salida: "barrido" | "destello" }[]): GanchoPieza => ({
  id: "g1",
  tipo: "gancho-apilado",
  capa: "delante",
  opciones: opciones.map((o) => ({ lineas: [{ i: 0, texto: "TENGO", chica: false, px: 150 }], inicio: 0, fin: o.fin, salida: o.salida })),
});
const cifra = (id: string, inicio: number): CifraPieza => ({
  id,
  tipo: "cifra-gigante",
  capa: "delante",
  palabras: [0],
  valor: "350",
  unidad: { texto: "millones", palabras: [1] },
  px: 300,
  unidadPx: 60,
  inicio,
  fin: inicio + 1.2,
});
const concreta = (pieza: GanchoPieza | CifraPieza, opcion = 0): PiezaConcreta => ({ pieza, opcion, ventana: { inicio: 0, fin: 1 }, cubre: [] });

// The spike take (out/edit/prueba-graficos-1/words.json): texto, inicio, fin, origen.i, origen.inicio, origen.fin.
const SPIKE: [string, number, number, number, number, number][] = [
  ["Tengo", 0.03, 0.45, 0, 0.03, 0.45], ["a", 0.45, 0.51, 1, 0.45, 0.51], ["la", 0.51, 0.6, 2, 0.51, 0.6], ["venta", 0.6, 0.942, 3, 0.6, 0.942],
  ["una", 0.942, 1.22, 4, 0.942, 1.22], ["casa", 1.22, 1.567, 5, 1.22, 1.567], ["de", 1.567, 1.72, 6, 1.567, 1.72], ["tres", 1.72, 2.02, 7, 1.72, 2.02],
  ["habitaciones", 2.02, 2.85, 8, 2.02, 2.85], ["en", 2.85, 3.08, 9, 2.85, 3.08], ["el", 3.08, 3.21, 10, 3.08, 3.21], ["norte", 3.21, 3.527, 11, 3.21, 3.527],
  ["de", 3.527, 3.62, 12, 3.527, 3.62], ["la", 3.62, 3.81, 13, 3.62, 3.81], ["ciudad.", 3.81, 4.2, 14, 3.81, 4.23], ["La", 4.25, 4.44, 26, 11.75, 11.94],
  ["casa", 4.44, 4.83, 27, 11.94, 12.33], ["tiene", 4.83, 5.17, 28, 12.33, 12.67], ["un", 5.17, 5.36, 29, 12.67, 12.86], ["jardín", 5.36, 5.85, 30, 12.86, 13.35],
  ["enorme", 5.85, 6.235, 31, 13.35, 13.735], ["y", 6.235, 6.362, 32, 13.735, 13.862], ["una", 6.362, 6.61, 33, 13.862, 14.11], ["cocina", 6.61, 7.29, 34, 14.11, 14.79],
  ["recién", 7.29, 7.5, 35, 14.79, 15], ["remodelada.", 7.5, 8.21, 36, 15, 15.71], ["El", 8.29325, 8.50325, 37, 16.94, 17.15], ["precio", 8.50325, 8.89325, 38, 17.15, 17.54],
  ["es", 8.89325, 9.082, 39, 17.54, 17.729], ["de", 9.082, 9.45325, 40, 17.729, 18.1], ["350", 9.45325, 10.37325, 41, 18.1, 19.02],
  ["millones", 10.37325, 10.87325, 42, 19.02, 19.52], ["de", 10.87325, 11.03325, 43, 19.52, 19.68], ["pesos.", 11.03325, 11.56325, 44, 19.68, 20.21],
];
const spikeWords = SPIKE.map(([t, a, b, oi, oa, ob], i) => word(i, t, a, b, oi, oa, ob));

// Four words: joins that removed 7.52 s, 1.23 s, then 0.5 s and 0.1 s.
const four: Word[] = [
  word(0, "uno", 1.0, 1.5, 0, 1.0, 1.5),
  word(1, "dos", 1.6, 2.0, 1, 9.12, 9.52),
  word(2, "tres", 2.1, 2.5, 2, 10.85, 11.25),
  word(3, "cuatro", 2.6, 3.0, 3, 11.85, 12.25),
  word(4, "cinco", 3.1, 3.5, 4, 12.45, 12.85),
];

describe("cutJoinEvents", () => {
  it("un efecto en cada unión grande, en el medio del hueco", () => {
    const ev = cutJoinEvents(four, { modo: "grandes", quitadoMinS: 1 });
    expect(ev.map((e) => e.id)).toEqual(["corte-1", "corte-2"]);
    expect(ev[0]!.t).toBeCloseTo(1.55, 6);
    expect(ev[0]!.quitadoS).toBeCloseTo(7.52, 6);
    expect(ev[1]!.t).toBeCloseTo(2.05, 6);
    expect(ev[1]!.quitadoS).toBeCloseTo(1.23, 6);
    expect(ev.every((e) => e.tipo === "corte")).toBe(true);
  });
  it("quitadoMinS, «todos» y «ninguno»", () => {
    expect(cutJoinEvents(four, { modo: "grandes", quitadoMinS: 2 }).map((e) => e.t)).toEqual([1.55]);
    const todos = cutJoinEvents(four, { modo: "todos", quitadoMinS: 1 });
    expect(todos.map((e) => Number(e.quitadoS.toFixed(2)))).toEqual([7.52, 1.23, 0.5]);
    expect(cutJoinEvents(four, { modo: "ninguno", quitadoMinS: 1 })).toEqual([]);
  });
  it("las palabras sin origen no dan efectos", () => {
    const sin = four.map(({ origen: _o, ...w }) => w);
    expect(cutJoinEvents(sin, { modo: "todos", quitadoMinS: 1 })).toEqual([]);
  });
});

describe("eventosSonido en el registro", () => {
  it("la salida del gancho: barrido al empezar el barrido, destello al empezar a subir", () => {
    expect(PIEZAS["gancho-apilado"].eventosSonido(gancho([{ fin: 2.737, salida: "barrido" }]), 0, estilo())).toEqual([
      { t: expect.closeTo(2.487, 6), tipo: "salida-gancho" },
    ]);
    expect(PIEZAS["gancho-apilado"].eventosSonido(gancho([{ fin: 2.737, salida: "destello" }]), 0, estilo())[0]!.t).toBeCloseTo(2.612, 6);
  });
  it("solo pregunta por la opción elegida", () => {
    const g = gancho([
      { fin: 2.0, salida: "barrido" },
      { fin: 2.5, salida: "barrido" },
      { fin: 3.0, salida: "barrido" },
    ]);
    const ev = PIEZAS["gancho-apilado"].eventosSonido(g, 2, estilo());
    expect(ev).toHaveLength(1);
    expect(ev[0]!.t).toBeCloseTo(2.75, 6);
  });
  it("la cifra suena cuando entra", () => {
    expect(PIEZAS["cifra-gigante"].eventosSonido(cifra("c1", 9.423), 0, estilo())).toEqual([{ t: 9.423, tipo: "entrada-cifra" }]);
  });
});

describe("planSoundEvents", () => {
  it("sonidoDe y PRIORIDAD", () => {
    expect([sonidoDe("salida-gancho"), sonidoDe("entrada-cifra"), sonidoDe("corte"), sonidoDe("transicion")]).toEqual(["whoosh", "golpe", "whoosh", "whoosh"]);
    expect(PRIORIDAD).toEqual({ "salida-gancho": 4, "entrada-cifra": 3, transicion: 2, corte: 1 });
  });
  it("las transiciones de las tomas de apoyo suenan como whoosh y entran al plan", () => {
    const r = planSoundEvents({ words: [], concretas: [], estilo: estilo(), duracionS: 10, transiciones: [{ id: "transicion-1", t: 3 }, { id: "transicion-2", t: 6.5 }] });
    expect(r.eventos).toEqual([
      { id: "transicion-1", t: 3, tipo: "transicion", sonido: "whoosh" },
      { id: "transicion-2", t: 6.5, tipo: "transicion", sonido: "whoosh" },
    ]);
    expect(validateSoundPlan({ version: 1, entradaHuella: "x", duracionS: 10, musica: { fuente: "ninguna", archivo: null, bpm: null }, eventos: r.eventos }, { duracionS: 10, estilo: estilo() })).toEqual({ ok: true, avisos: [] });
  });
  it("una transición a menos de la separación mínima de otra o de un corte pierde frente al de más prioridad", () => {
    // a cut at 5.30 s (join between words ending 5.25 and starting 5.35) and a transition at 5.0 s: the transition wins
    const words = [word(0, "a", 4.8, 5.25, 0, 4.8, 5.25), word(1, "b", 5.35, 5.8, 1, 8.0, 8.45)];
    const r = planSoundEvents({ words, concretas: [], estilo: estilo(), duracionS: 10, transiciones: [{ id: "transicion-1", t: 5.0 }, { id: "transicion-2", t: 5.2 }] });
    expect(r.eventos.map((e) => e.id)).toEqual(["transicion-1"]);
    expect(r.avisos).toHaveLength(2);
  });
  it("la toma del spike: gancho, dos cortes y la cifra, sin avisos", () => {
    const r = planSoundEvents({
      words: spikeWords,
      concretas: [concreta(gancho([{ fin: 2.737, salida: "barrido" }])), concreta(cifra("cifra-1", 9.423))],
      estilo: estilo(),
      duracionS: 11.6,
    });
    expect(r.avisos).toEqual([]);
    expect(r.eventos).toEqual([
      { id: "gancho", t: 2.487, tipo: "salida-gancho", sonido: "whoosh" },
      { id: "corte-1", t: 4.225, tipo: "corte", sonido: "whoosh" },
      { id: "corte-2", t: 8.252, tipo: "corte", sonido: "whoosh" },
      { id: "cifra-cifra-1", t: 9.423, tipo: "entrada-cifra", sonido: "golpe" },
    ]);
  });
  it("dos eventos muy juntos: queda el de más prioridad y el aviso dice cuál se fue", () => {
    // A figure at 5.00 s and a cut at 5.30 s (join between words ending 5.25 and starting 5.35).
    const words = [word(0, "a", 4.8, 5.25, 0, 4.8, 5.25), word(1, "b", 5.35, 5.8, 1, 8.0, 8.45)];
    const r = planSoundEvents({ words, concretas: [concreta(cifra("c", 5.0))], estilo: estilo(), duracionS: 10 });
    expect(r.eventos.map((e) => e.id)).toEqual(["cifra-c"]);
    expect(r.avisos).toHaveLength(1);
    expect(r.avisos[0]).toMatch(/corte.*5\.3 s/);
    expect(r.avisos[0]).toMatch(/cifra/);
  });
  it("dos cortes a 0.5 s: queda el primero; a 0.7 s justos quedan los dos", () => {
    const w = (gap2: number) => [
      word(0, "a", 1.0, 1.95, 0, 1.0, 1.95),
      word(1, "b", 2.05, 2.0 + gap2 - 0.05, 1, 5.05, 5.0 + gap2 - 0.05),
      word(2, "c", 2.0 + gap2 + 0.05, 3.5, 2, 9.0 + gap2 + 0.05, 10.5 + gap2),
    ];
    const cerca = planSoundEvents({ words: w(0.5), concretas: [], estilo: estilo(), duracionS: 10 });
    expect(cerca.eventos.map((e) => e.t)).toEqual([2.0]);
    expect(cerca.avisos).toHaveLength(1);
    const justo = planSoundEvents({ words: w(0.7), concretas: [], estilo: estilo(), duracionS: 10 });
    expect(justo.eventos.map((e) => e.t)).toEqual([2.0, 2.7]);
  });
  it("la salida del gancho le gana a una cifra 0.2 s después", () => {
    const r = planSoundEvents({
      words: [],
      concretas: [concreta(gancho([{ fin: 2.737, salida: "barrido" }])), concreta(cifra("c", 2.687))],
      estilo: estilo(),
      duracionS: 10,
    });
    expect(r.eventos.map((e) => e.id)).toEqual(["gancho"]);
    expect(r.avisos[0]).toMatch(/cifra/);
  });
  it("bordes: 0.03 s queda, 0.029 s no; casi al final tampoco", () => {
    const at = (t: number, duracionS = 10) => planSoundEvents({ words: [], concretas: [concreta(cifra("c", t))], estilo: estilo(), duracionS });
    expect(at(0.03).eventos).toHaveLength(1);
    const pronto = at(0.029);
    expect(pronto.eventos).toHaveLength(0);
    expect(pronto.avisos[0]).toMatch(/0\.029 s/);
    const tarde = at(9.99);
    expect(tarde.eventos).toHaveLength(0);
    expect(tarde.avisos).toHaveLength(1);
    expect(inicioDeEfecto(0.15, { adelantoMs: 30, ataqueS: 0.223 })).toBeCloseTo(-0.103, 6);
  });
  it("el planificador y el validador usan el mismo borde del final: lo que se planifica siempre valida", () => {
    for (let k = 0; k <= 80; k++) {
      const t = 9.92 + k * 0.001;
      const r = planSoundEvents({ words: [], concretas: [concreta(cifra("c", t))], estilo: estilo(), duracionS: 10 });
      const plan = { version: 1, entradaHuella: "x", duracionS: 10, musica: { fuente: "sintetizada", archivo: null, bpm: 122 }, eventos: r.eventos };
      expect(validateSoundPlan(plan, { duracionS: 10, estilo: estilo() }), `t = ${t}`).toEqual({ ok: true, avisos: [] });
      if (r.eventos.length === 0) expect(r.avisos, `t = ${t}`).toHaveLength(1);
    }
    // The case of the review: a join at 9.96 s in a 10 s video.
    expect(planSoundEvents({ words: [], concretas: [concreta(cifra("c", 9.96))], estilo: estilo(), duracionS: 10 }).eventos).toHaveLength(0);
    expect(planSoundEvents({ words: [], concretas: [concreta(cifra("c", 9.949))], estilo: estilo(), duracionS: 10 }).eventos).toHaveLength(1);
  });
  it("efectos.gancho y efectos.cifra apagan sus efectos", () => {
    const concretas = [concreta(gancho([{ fin: 2.737, salida: "barrido" }])), concreta(cifra("c", 6))];
    const sinGancho = planSoundEvents({ words: [], concretas, estilo: estilo((e) => (e.sonido.efectos.gancho = false)), duracionS: 10 });
    expect(sinGancho.eventos.map((e) => e.id)).toEqual(["cifra-c"]);
    const sinCifra = planSoundEvents({ words: [], concretas, estilo: estilo((e) => (e.sonido.efectos.cifra = false)), duracionS: 10 });
    expect(sinCifra.eventos.map((e) => e.id)).toEqual(["gancho"]);
  });
});

describe("planSoundEvents: tope de efectos", () => {
  // A 75 s take with a join every second; join k removed 2.5 + (k % 9) · 0.25 s.
  const largo: Word[] = [];
  let origen = 0;
  for (let k = 0; k < 75; k++) {
    if (k > 0) origen += 0.5 + 3 + (k % 9) * 0.25;
    largo.push(word(k, `p${k}`, k, k + 0.5, k, origen, origen + 0.5));
  }
  const r = planSoundEvents({ words: largo, concretas: [concreta(gancho([{ fin: 2.737, salida: "barrido" }])), concreta(cifra("c", 40.3))], estilo: estilo(), duracionS: 75.2 });

  it("nunca pasa de MAX_EVENTOS y el plan que sale siempre valida", () => {
    expect(r.eventos.length).toBe(MAX_EVENTOS);
    const plan = { version: 1, entradaHuella: "x", duracionS: 75.2, musica: { fuente: "sintetizada", archivo: null, bpm: 122 }, eventos: r.eventos };
    expect(validateSoundPlan(plan, { duracionS: 75.2, estilo: estilo() })).toEqual({ ok: true, avisos: [] });
  });
  it("se quedan el gancho, la cifra y los cortes que quitaron más", () => {
    const ids = r.eventos.map((e) => e.id);
    expect(ids).toContain("gancho");
    expect(ids).toContain("cifra-c");
    const quitado = new Map(cutJoinEvents(largo, estilo().sonido.efectos.cortes).map((e) => [e.t, e.quitadoS]));
    const cortes = r.eventos.filter((e) => e.tipo === "corte").map((e) => quitado.get(e.t)!);
    const otros = r.eventos.filter((e) => e.tipo !== "corte").map((e) => e.t);
    // Cuts dropped by the cap (not the ones too close to the hook or the figure).
    const fuera = [...quitado.entries()].filter(([t]) => !r.eventos.some((e) => e.t === t) && otros.every((o) => Math.abs(o - t) >= 0.7)).map(([, q]) => q);
    expect(fuera.length).toBeGreaterThan(0);
    expect(Math.min(...cortes)).toBeGreaterThanOrEqual(Math.max(...fuera) - 1e-9);
  });
  it("un aviso en palabras simples dice cuántos se quitaron y por qué", () => {
    const aviso = r.avisos.find((a) => a.includes(String(MAX_EVENTOS)));
    expect(aviso).toBeDefined();
    expect(aviso).toMatch(/^Quité \d+ efectos de corte/);
    expect(aviso).toMatch(/más cortos/);
  });
});

describe("validateSoundPlan", () => {
  const plan = (eventos: unknown[]): SoundPlan =>
    ({ version: 1, entradaHuella: "x", duracionS: 10, musica: { fuente: "sintetizada", archivo: null, bpm: 122 }, eventos }) as SoundPlan;
  const ok = [
    { id: "gancho", t: 2.487, tipo: "salida-gancho", sonido: "whoosh" },
    { id: "corte-1", t: 4.225, tipo: "corte", sonido: "golpe" },
  ];
  const check = (p: unknown) => validateSoundPlan(p, { duracionS: 10, estilo: estilo() });
  const errores = (p: unknown) => {
    const r = check(p);
    expect(r.ok).toBe(false);
    return r.ok ? [] : r.errores;
  };

  it("un plan válido pasa (cualquier sonido para cualquier tipo)", () => {
    expect(check(plan(ok))).toEqual({ ok: true, avisos: [] });
  });
  it("cada problema da un mensaje claro", () => {
    const juntos = errores(plan([ok[0], { ...ok[1], t: 2.787 }]));
    expect(juntos).toHaveLength(1);
    expect(juntos[0]).toMatch(/2\.487 s.*2\.787 s.*suenan encima: separa al menos 0\.7 s/);
    expect(errores(plan([ok[0], { ...ok[1], id: "gancho" }]))[0]).toMatch(/«gancho» se repite/);
    expect(errores(plan([{ ...ok[0], t: 10.5 }]))[0]).toMatch(/10\.5 s/);
    expect(errores(plan([{ ...ok[0], t: 0.02 }]))[0]).toMatch(/0\.02 s/);
    const tipo = errores(plan([{ ...ok[0], tipo: "explosion" }]));
    expect(tipo).toHaveLength(1);
    expect(tipo[0]).toMatch(/plan-sonido\.json/);
    const muchos = errores(plan(Array.from({ length: 61 }, (_, k) => ({ id: `c${k}`, t: 0.1 + k * 0.1, tipo: "corte", sonido: "whoosh" }))));
    expect(muchos.join(" ")).toMatch(/como máximo 60 efectos/);
    expect(muchos.join(" ")).not.toMatch(/Too|expected|Invalid/);
    const raros = errores({ version: 2, entradaHuella: 3, duracionS: -1, musica: { fuente: "x", archivo: 1, bpm: "a" }, eventos: [{ id: "", t: -1, tipo: "corte", sonido: "pum" }] });
    expect(raros).toHaveLength(1);
    expect(raros[0]).not.toMatch(/Too|expected|Invalid|received/i);
    expect(errores("hola")).toHaveLength(1);
    expect(errores(null)).toHaveLength(1);
  });
});
