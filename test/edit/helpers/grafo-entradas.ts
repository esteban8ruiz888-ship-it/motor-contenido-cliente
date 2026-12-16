import { expect } from "vitest";

/** Every `[N:a]` an ffmpeg filter graph reads, in order. */
export function entradasDelGrafo(graph: string): number[] {
  return [...graph.matchAll(/\[(\d+):a\]/g)].map((m) => Number(m[1]));
}

/**
 * The guard against the doubled voice: the voice input is read exactly once, and every other stem (each effect, the
 * music) reads its own input, none equal to the voice's and none shared. Reusable by any test or harness that builds a mix graph.
 */
export function expectVozUnaVez(graph: string, a: { voz: number; otros: number[] }): void {
  const lee = entradasDelGrafo(graph);
  expect(lee.filter((i) => i === a.voz), "la voz entra al grafo exactamente una vez").toHaveLength(1);
  expect(a.otros, "ningún efecto ni la música usa el índice de la voz").not.toContain(a.voz);
  expect(new Set(a.otros).size, "cada efecto tiene su propia entrada").toBe(a.otros.length);
  for (const i of a.otros) expect(lee.filter((x) => x === i), `la entrada ${i} se lee una vez`).toHaveLength(1);
  expect([...lee].sort(), "el grafo no lee entradas de más").toEqual([a.voz, ...a.otros].sort());
}
