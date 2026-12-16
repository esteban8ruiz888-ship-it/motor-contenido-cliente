import { describe, expect, it } from "vitest";
import { CIERRE, conArroba, leerOpcionesAnimar, lineasResultado } from "../../../src/carousel/animado/cli.ts";
import type { AnimadoResultado } from "../../../src/carousel/animado/animar.ts";

const lamina = (n: number, over: Partial<AnimadoResultado["laminas"][number]> = {}): AnimadoResultado["laminas"][number] => ({
  n,
  diseno: "lista",
  motivoFija: null,
  archivo: `slide-0${n}.mp4`,
  fijo: `slide-0${n}-fijo.png`,
  huella: "h",
  bytes: 63_000,
  duracionS: 4,
  error: null,
  medicion: null,
  ...over,
});

describe("leerOpcionesAnimar", () => {
  it("lee el id y las opciones", () => {
    expect(leerOpcionesAnimar({ animar: "abc", estilo: "calma", "con-sonido": true })).toEqual({ ok: true, opciones: { id: "abc", estilo: "calma", sonido: true, rehacer: false } });
    expect(leerOpcionesAnimar({ animar: "abc", "sin-sonido": true, rehacer: true })).toEqual({ ok: true, opciones: { id: "abc", estilo: undefined, sonido: false, rehacer: true } });
  });
  it("errores claros", () => {
    expect(leerOpcionesAnimar({ animar: "" })).toMatchObject({ ok: false, error: expect.stringMatching(/Falta el id/) });
    expect(leerOpcionesAnimar({ animar: "x", "con-sonido": true, "sin-sonido": true })).toMatchObject({ ok: false, error: expect.stringMatching(/no los dos/) });
  });
});

describe("lineasResultado", () => {
  it("una línea por lámina, la carpeta y el cierre", () => {
    const r: AnimadoResultado = {
      estado: "parcial",
      carpeta: "out/carousels/x/animado",
      hechasAhora: 2,
      pendientes: 0,
      avisos: [],
      laminas: [lamina(3), lamina(5, { diseno: "fija", motivoFija: "el título no cabe en la zona" }), lamina(6, { error: "No pude armar la lámina 6: boom", archivo: null })],
    };
    const l = lineasResultado(r);
    expect(l[0]).toBe("Lámina 3 (lista): listo, 4 s, 62 KB");
    expect(l[1]).toMatch(/^Lámina 5: se queda como imagen fija \(el título no cabe en la zona\)/);
    expect(l[2]).toMatch(/^Lámina 6: no se pudo animar/);
    expect(l.at(-1)).toBe(CIERRE);
    expect(CIERRE).toMatch(/Esto no publica nada\.$/);
  });
  it("rechazado: solo el motivo", () => {
    expect(lineasResultado({ estado: "rechazado", carpeta: "x", laminas: [], hechasAhora: 0, pendientes: 0, avisos: [], motivo: "El carrusel muestra «350»" })).toEqual(["El carrusel muestra «350»"]);
  });
  it("conArroba", () => {
    expect(conArroba("tu.marca")).toBe("@tu.marca");
    expect(conArroba("@tu.marca")).toBe("@tu.marca");
  });
});

describe("resumenDiario", () => {
  it("cuenta las láminas y las fijas, o dice por qué no", async () => {
    const { resumenDiario } = await import("../../../src/carousel/animado/cli.ts");
    const base = { carpeta: "x", hechasAhora: 0, pendientes: 0, avisos: [] };
    expect(resumenDiario({ ...base, estado: "hecho", laminas: [lamina(1), lamina(2, { diseno: "fija" })] })).toEqual({ hechas: 2, fijas: 1 });
    expect(resumenDiario({ ...base, estado: "sin-herramientas", laminas: [], motivo: "Falta HyperFrames" })).toEqual({ hechas: 0, fijas: 0, error: "Falta HyperFrames" });
    expect(resumenDiario({ ...base, estado: "parcial", pendientes: 2, laminas: [lamina(1), lamina(2, { archivo: null, error: "se acabó el tiempo" }), lamina(3, { archivo: null, error: "se acabó el tiempo" })] })).toEqual({ hechas: 1, fijas: 0, pendientes: 2 });
  });
});
