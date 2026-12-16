import { describe, expect, it } from "vitest";
import { AJUSTES, analizarNota, aplicarAjuste, buildNotaPrompt, proponerAjuste } from "../../src/edit/nota-analisis.ts";
import { DEFAULT_ESTILO, EstiloVideoSchema } from "../../src/edit/style.ts";
import type { EstiloVideo } from "../../src/edit/style.ts";
import { BudgetExceededError } from "../../src/runner/errors.ts";
import type { RunJsonArgs } from "../../src/runner/runner.ts";

function fakeRunner(answer: unknown | (() => never)) {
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

const clone = (e: EstiloVideo): EstiloVideo => structuredClone(e);

describe("proponerAjuste", () => {
  it("sube los subtítulos un paso: de 56 a 64 px", () => {
    const r = proponerAjuste(DEFAULT_ESTILO, { ruta: "subtitulos.tipografia.tamanoPx", sentido: 1, pasos: 1 });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.nuevo.subtitulos.tipografia.tamanoPx).toBe(64);
    expect(r.ajuste).toEqual({ ruta: "subtitulos.tipografia.tamanoPx", delta: 8, de: 56, a: 64, decision: "propuesto" });
    expect(r.texto).toContain("de 56 a 64 px");
  });
  it("música más fuerte es un número más chico (está al revés)", () => {
    const r = proponerAjuste(DEFAULT_ESTILO, { ruta: "sonido.musica.nivelDb", sentido: 1, pasos: 1 });
    expect(r.ok && r.nuevo.sonido.musica.nivelDb).toBe(11);
  });
  it("una zona mueve sus dos bordes lo mismo", () => {
    const r = proponerAjuste(DEFAULT_ESTILO, { ruta: "graficos.gancho.zona", sentido: 1, pasos: 1 });
    expect(r.ok && r.nuevo.graficos.gancho.zona).toEqual({ arribaPx: 232, abajoPx: 712 });
  });
  it("fuera de los límites del estilo dice el motivo en simple", () => {
    const r = proponerAjuste(DEFAULT_ESTILO, { ruta: "sonido.musica.nivelDb", sentido: -1, pasos: 3 });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.motivo).toMatch(/límite/);
    expect(r.motivo).toMatch(/14/);
  });
  it("no cambia el estilo que recibe", () => {
    const antes = JSON.stringify(DEFAULT_ESTILO);
    proponerAjuste(DEFAULT_ESTILO, { ruta: "subtitulos.zona", sentido: 1, pasos: 2 });
    expect(JSON.stringify(DEFAULT_ESTILO)).toBe(antes);
  });
  it("un cambio que rompe una regla cruzada del estilo devuelve el mensaje del estilo", () => {
    const e = clone(DEFAULT_ESTILO);
    e.subtitulos.zona = { arribaPx: 1300, abajoPx: 1500 };
    const r = proponerAjuste(e, { ruta: "subtitulos.zona", sentido: 1, pasos: 1 });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.motivo).toMatch(/zona segura de abajo/);
  });
});

describe("aplicarAjuste", () => {
  it("se niega si el estilo cambió desde la propuesta", () => {
    const p = proponerAjuste(DEFAULT_ESTILO, { ruta: "subtitulos.tipografia.tamanoPx", sentido: 1, pasos: 1 });
    if (!p.ok) throw new Error("debía poder");
    const json = clone(DEFAULT_ESTILO);
    json.subtitulos.tipografia.tamanoPx = 60;
    const r = aplicarAjuste(json, p.ajuste);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.motivo).toMatch(/el estilo cambió desde que lo propuse/);
  });
  it("dos notas contrarias: +1 aplicado y después −1 desde el estilo nuevo vuelve al valor original", () => {
    const p1 = proponerAjuste(DEFAULT_ESTILO, { ruta: "subtitulos.zona", sentido: 1, pasos: 1 });
    if (!p1.ok) throw new Error("debía poder");
    const r1 = aplicarAjuste(clone(DEFAULT_ESTILO), p1.ajuste);
    if (!r1.ok) throw new Error(r1.motivo);
    const p2 = proponerAjuste(r1.estilo, { ruta: "subtitulos.zona", sentido: -1, pasos: 1 });
    if (!p2.ok) throw new Error("debía poder");
    const r2 = aplicarAjuste(r1.json, p2.ajuste);
    if (!r2.ok) throw new Error(r2.motivo);
    expect(r2.estilo.subtitulos.zona).toEqual(DEFAULT_ESTILO.subtitulos.zona);
  });
  it("conserva las claves que el esquema no conoce y lo que ya estaba", () => {
    const json = { ...clone(DEFAULT_ESTILO), extra: { nota: "mía" } };
    const p = proponerAjuste(DEFAULT_ESTILO, { ruta: "graficos.zoomMaxPct", sentido: 1, pasos: 1 });
    if (!p.ok) throw new Error("debía poder");
    const r = aplicarAjuste(json, p.ajuste);
    expect(r.ok && (r.json as { extra: unknown }).extra).toEqual({ nota: "mía" });
    expect(r.ok && EstiloVideoSchema.parse(r.json).graficos.zoomMaxPct).toBe(7);
  });
});

describe("analizarNota", () => {
  it("con la pasada dada no pregunta la pasada", async () => {
    const f = fakeRunner({ pasada: 4, ajuste: null });
    const r = await analizarNota({ runner: f.runner, texto: "el gancho más corto", pasadaForzada: 4 });
    expect(r).toEqual({ pasada: 4, ajuste: null, motivo: null, claude: true });
    expect(f.calls[0]?.prompt).toContain("La persona ya dijo que esta nota es de la pasada 4");
  });
  it("la pasada 1 dada no necesita a Claude (no tiene números del estilo)", async () => {
    const f = fakeRunner(() => {
      throw new Error("no debía llamar");
    });
    const r = await analizarNota({ runner: f.runner, texto: "quita el este", pasadaForzada: 1 });
    expect(r.pasada).toBe(1);
    expect(f.calls).toHaveLength(0);
  });
  it("un ajuste decide la pasada por la tabla, no por lo que diga Claude", async () => {
    const f = fakeRunner({ pasada: 4, ajuste: { ruta: "subtitulos.zona", sentido: 1, pasos: 1 } });
    const r = await analizarNota({ runner: f.runner, texto: "los subtítulos más abajo" });
    expect(r.pasada).toBe(3);
    expect(r.ajuste).toEqual({ ruta: "subtitulos.zona", sentido: 1, pasos: 1 });
  });
  it("pasada dada 4 y un ajuste de la 3: el ajuste se descarta con su motivo", async () => {
    const f = fakeRunner({ pasada: 3, ajuste: { ruta: "subtitulos.zona", sentido: 1, pasos: 1 } });
    const r = await analizarNota({ runner: f.runner, texto: "x", pasadaForzada: 4 });
    expect(r.pasada).toBe(4);
    expect(r.ajuste).toBeNull();
    expect(r.motivo).toMatch(/subtítulos/);
  });
  it("si Claude no encuentra pasada queda null con un motivo simple", async () => {
    const r = await analizarNota({ runner: fakeRunner({ pasada: null, ajuste: null }).runner, texto: "me gusta" });
    expect(r.pasada).toBeNull();
    expect(r.motivo).toMatch(/no encontró/);
    expect(r.claude).toBe(true);
  });
  it("la pasada 2 (recorte) la decide el estilo: queda sin pasada", async () => {
    const r = await analizarNota({ runner: fakeRunner({ pasada: 2, ajuste: null }).runner, texto: "el recorte más suave" });
    expect(r.pasada).toBeNull();
    expect(r.motivo).toMatch(/recorte/);
  });
  it("Claude caído: sin pasada, salvo la dada, y claude false", async () => {
    const boom = () => {
      throw new Error("red caída");
    };
    const r1 = await analizarNota({ runner: fakeRunner(boom).runner, texto: "x" });
    expect(r1).toMatchObject({ pasada: null, ajuste: null, claude: false });
    expect(r1.motivo).toMatch(/No pude pedirle a Claude/);
    const r2 = await analizarNota({ runner: fakeRunner(boom).runner, texto: "x", pasadaForzada: 4 });
    expect(r2.pasada).toBe(4);
  });
  it("una ruta que no está en la tabla falla el esquema (la lista es cerrada)", async () => {
    const r = await analizarNota({ runner: fakeRunner({ pasada: 3, ajuste: { ruta: "lienzo.fps", sentido: 1, pasos: 1 } }).runner, texto: "x" });
    expect(r.claude).toBe(false);
    expect(r.ajuste).toBeNull();
  });
  it("el presupuesto agotado se propaga", async () => {
    const r = analizarNota({
      runner: fakeRunner(() => {
        throw new BudgetExceededError(5, 5);
      }).runner,
      texto: "x",
    });
    await expect(r).rejects.toThrow(BudgetExceededError);
  });
  it("el prompt lista todas las filas de la tabla y ningún número del estilo", () => {
    const { prompt, system } = buildNotaPrompt({ texto: "subtítulos más grandes" });
    for (const def of Object.values(AJUSTES)) expect(prompt).toContain(def.etiqueta);
    expect(`${system}\n${prompt}`).not.toMatch(/\b56\b|\b1056\b|\b122\b/);
    expect(prompt).toContain("nunca inventes una");
  });
});
