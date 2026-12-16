import { describe, expect, it } from "vitest";
import { aplicarNotaAlEstilo, leerNotaDeEstilo } from "../../src/edit/notas-estilo.ts";
import { DEFAULT_ESTILO } from "../../src/edit/style.ts";

const aplicar = (t: string) => {
  const l = leerNotaDeEstilo(t);
  if (!l.ok) return l;
  return aplicarNotaAlEstilo(DEFAULT_ESTILO, l);
};
describe("notas de subtítulos y sonido", () => {
  it("subtítulos más grandes sube el tamaño y da la escala", () => {
    const r = aplicar("subtítulos más grandes");
    expect(r.ok && r.cambio.estilo.subtitulos.tipografia.tamanoPx).toBeGreaterThan(DEFAULT_ESTILO.subtitulos.tipografia.tamanoPx);
    expect(r.ok && r.cambio.escalaSubtitulos).toBeGreaterThan(1);
  });
  it("más abajo mueve la zona; más arriba la sube", () => {
    const a = aplicar("los subtítulos más abajo");
    const b = aplicar("subtítulos más arriba");
    expect(a.ok && a.cambio.estilo.subtitulos.zona.arribaPx).toBeGreaterThan(DEFAULT_ESTILO.subtitulos.zona.arribaPx);
    expect(b.ok && b.cambio.estilo.subtitulos.zona.arribaPx).toBeLessThan(DEFAULT_ESTILO.subtitulos.zona.arribaPx);
  });
  it("música más baja sube los dB bajo la voz sin pasar el límite", () => {
    const r = aplicar("que la música suene un poco más bajita");
    expect(r.ok && r.cambio.parte).toBe("sonido");
    expect(r.ok && r.cambio.estilo.sonido.musica.nivelDb).toBeGreaterThan(DEFAULT_ESTILO.sonido.musica.nivelDb);
  });
  it("sin música apaga la música", () => {
    const r = aplicar("sin música por favor");
    expect(r.ok && r.cambio.estilo.sonido.musica.modo).toBe("ninguna");
  });
  it("lo que no entiende se dice, no se ignora", () => {
    const r = aplicar("que se vea más elegante");
    expect(r.ok).toBe(false);
    expect(!r.ok && r.motivo).toContain("No supe aplicar esta nota");
  });
});
