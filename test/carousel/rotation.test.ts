import { describe, expect, it } from "vitest";
import { pickFormat, storedFormat, STYLE_AFFINITY } from "../../src/carousel/rotation.ts";
import { ROTATION_STRUCTURES as STRUCTURES, STYLES, type Structure, type Style } from "../../src/carousel/schema.ts";

/** Every date of 2027 as YYYY-MM-DD. */
const YEAR = Array.from({ length: 365 }, (_, i) => new Date(Date.UTC(2027, 0, 1 + i)).toISOString().slice(0, 10));

describe("carousel rotation", () => {
  it("is deterministic for a date and a previous format", () => {
    const prev = { structure: "errores", style: "nota" } as const;
    expect(pickFormat("2026-11-21", prev)).toEqual(pickFormat("2026-11-21", prev));
  });

  it("never repeats yesterday's structure nor yesterday's style", () => {
    for (const date of YEAR) {
      for (const structure of STRUCTURES) {
        for (const style of STYLES) {
          const f = pickFormat(date, { structure, style }, { hasPhotos: true });
          expect(f.structure).not.toBe(structure);
          expect(f.style).not.toBe(style);
        }
      }
    }
  });

  it("only picks styles that suit the structure", () => {
    for (const date of YEAR) {
      const f = pickFormat(date, null, { hasPhotos: true });
      expect(STYLE_AFFINITY[f.structure][f.style] ?? 0).toBeGreaterThan(0);
    }
  });

  it("chained day by day over a year, it uses every structure and every style", () => {
    let prev: { structure: Structure; style: Style } | null = null;
    const structures = new Map<Structure, number>();
    const styles = new Map<Style, number>();
    const pairs = new Map<string, number>();
    for (const date of YEAR) {
      const f = pickFormat(date, prev, { hasPhotos: true });
      structures.set(f.structure, (structures.get(f.structure) ?? 0) + 1);
      styles.set(f.style, (styles.get(f.style) ?? 0) + 1);
      pairs.set(`${f.structure}/${f.style}`, (pairs.get(`${f.structure}/${f.style}`) ?? 0) + 1);
      prev = f;
    }
    for (const s of STRUCTURES) expect(structures.get(s) ?? 0).toBeGreaterThan(35);
    for (const s of STYLES) expect(styles.get(s) ?? 0, s).toBeGreaterThan(20);
    // The biases: paso_a_paso with claro/noche, errores with nota/poster, historia mostly noche.
    expect(pairs.get("paso_a_paso/poster") ?? 0).toBe(0);
    expect((pairs.get("errores/nota") ?? 0) + (pairs.get("errores/poster") ?? 0)).toBeGreaterThan(pairs.get("errores/noche") ?? 0);
    expect(pairs.get("historia/noche") ?? 0).toBeGreaterThan(pairs.get("historia/claro") ?? 0);
  });

  it("premium (the owner's favourite) comes roughly every other day, never twice in a row, never with errores", () => {
    let prev: { structure: Structure; style: Style } | null = null;
    let premium = 0;
    for (const date of YEAR) {
      const f = pickFormat(date, prev);
      if (f.style === "premium") {
        premium++;
        expect(prev?.style).not.toBe("premium");
        expect(["paso_a_paso", "problema_solucion", "historia", "antes_despues", "venta"]).toContain(f.structure);
      }
      prev = f;
    }
    expect(premium).toBeGreaterThan(130);
    expect(premium).toBeLessThanOrEqual(183);
  });

  it("never picks foto when there are no owner photos, and never rotates into infografia", () => {
    let prev: { structure: Structure; style: Style } | null = null;
    for (const date of YEAR) {
      const f = pickFormat(date, prev);
      expect(f.style).not.toBe("foto");
      expect(f.structure).not.toBe("infografia");
      prev = f;
    }
  });

  it("with photos, venta pairs only with premium, noche and foto, and foto shows up", () => {
    let prev: { structure: Structure; style: Style } | null = null;
    let foto = 0;
    for (const date of YEAR) {
      const f = pickFormat(date, prev, { hasPhotos: true });
      if (f.structure === "venta") expect(["premium", "noche", "foto"]).toContain(f.style);
      if (f.style === "foto") foto++;
      prev = f;
    }
    expect(foto).toBeGreaterThan(15);
  });

  it("reads the format stored with a carousel; old carousels are problema_solucion in claro", () => {
    expect(storedFormat(JSON.stringify({ slides: [], structure: "historia", style: "noche" }))).toEqual({ structure: "historia", style: "noche" });
    expect(storedFormat(JSON.stringify({ slides: [], pillar: "x" }))).toEqual({ structure: "problema_solucion", style: "claro" });
    expect(storedFormat(JSON.stringify({ structure: "inventada", style: 3 }))).toEqual({ structure: "problema_solucion", style: "claro" });
    expect(storedFormat("no es json")).toEqual({ structure: "problema_solucion", style: "claro" });
  });
});
