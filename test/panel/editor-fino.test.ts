import { describe, expect, it } from "vitest";
import { finoView, leerFormFino } from "../../src/panel/editor-fino.ts";

const form = (o: Record<string, string>) => new URLSearchParams(o);

describe("leerFormFino: mover el gancho", () => {
  it("un segundo escrito con coma o con punto se entiende", () => {
    const r = leerFormFino(form({ tipo: "gancho-cuando", opcion: "1", inicio: "2,5" }));
    expect(r.ok && r.cambio).toMatchObject({ tipo: "gancho-cuando", opcion: 1, inicio: 2.5 });
    expect(leerFormFino(form({ tipo: "gancho-cuando", opcion: "1", inicio: "0" })).ok).toBe(true);
    expect(leerFormFino(form({ tipo: "gancho-cuando", opcion: "1", inicio: " 1.25 " })).ok).toBe(true);
  });
  it("el campo vacío se rechaza: antes Number(\"\") daba 0 y el gancho se iba al segundo 0", () => {
    for (const inicio of ["", "   ", "abc", "1,2,3", "-1", "1e3"]) {
      const r = leerFormFino(form({ tipo: "gancho-cuando", opcion: "1", inicio }));
      expect(r.ok).toBe(false);
    }
    expect(leerFormFino(form({ tipo: "gancho-cuando", opcion: "1" })).ok).toBe(false);
  });
});

describe("finoView", () => {
  it("la casilla de recordar una corrección dice claro que vale para todos los videos futuros", () => {
    const h = String(finoView({ frases: [{ id: 0, inicio: 0, fin: 1, palabras: ["hola"] }] as never, claves: [], apoyos: [], tomasCasa: [], gancho: null }, { base: "/editor/x", csrf: "c", ocupado: false }).value);
    expect(h).toContain('name="recordar"');
    expect(h).toContain("todos tus videos futuros");
    expect(h).not.toContain("¿Recordar esta corrección para próximos videos?");
  });
});
