import { describe, expect, it } from "vitest";
import { chequearCierreEnPlan, chequearConteo, chequearNombres, chequearSonido, chequearSubtitulosFueraDelCierre, chequearTomas, chequearVideo, diferenciaMedia, lineaDe, tiemposDeHoja } from "../../src/edit/e2e-chequeos.ts";

describe("chequeos del arnés de punta a punta", () => {
  it("el video: 1080x1920 y entre 20 y 90 s", () => {
    expect(chequearVideo({ ancho: 1080, alto: 1920, duracionS: 40.2 }).map((c) => c.ok)).toEqual([true, true]);
    expect(chequearVideo({ ancho: 1920, alto: 1080, duracionS: 40 })[0]!.ok).toBe(false);
    expect(chequearVideo({ ancho: 1080, alto: 1920, duracionS: 12 })[1]!.ok).toBe(false);
    expect(chequearVideo({ ancho: 1080, alto: 1920, duracionS: 95 })[1]!.ok).toBe(false);
  });
  it("el sonido: −14 ± 1 LUFS y pico real hasta −1 dB", () => {
    expect(chequearSonido({ i: -14.3, tp: -1.9 }).map((c) => c.ok)).toEqual([true, true]);
    expect(chequearSonido({ i: -15.5, tp: -1.9 })[0]!.ok).toBe(false);
    expect(chequearSonido({ i: -14, tp: -0.4 })[1]!.ok).toBe(false);
  });
  it("las tomas: las esperadas como «Hablando» y el resto «Casa», por nombre de archivo", () => {
    const tipos = [{ archivo: "/x/MVI_1.MP4", tipo: "hablando" as const }, { archivo: "/x/MVI_2.MP4", tipo: "apoyo" as const }, { archivo: "/x/MVI_3.MP4", tipo: "hablando" as const }];
    expect(chequearTomas(tipos, ["MVI_1", "MVI_3"]).ok).toBe(true);
    const mal = chequearTomas(tipos, ["MVI_1"]);
    expect(mal.ok).toBe(false);
    expect(mal.detalle).toContain("MVI_3");
    // a take that is missing from the classification is a failure too
    expect(chequearTomas(tipos, ["MVI_1", "MVI_3", "MVI_9"]).ok).toBe(false);
  });
  it("conteos: «1, 2, 3» o «uno, dos» seguidos fallan; las cifras de la casa no", () => {
    expect(chequearConteo(["esta casa tiene", "3 habitaciones y", "2 baños"]).ok).toBe(true);
    expect(chequearConteo(["350 metros", "en 2 pisos"]).ok).toBe(true);
    expect(chequearConteo(["listo", "1, 2, 3", "hola"]).ok).toBe(false);
    expect(chequearConteo(["bueno 2,", "3 esta casa"]).ok).toBe(false);
    expect(chequearConteo(["uno dos tres probando"]).ok).toBe(false);
    expect(chequearConteo(["tres, dos, uno"]).ok).toBe(false);
  });
  it("nombres: el que se dice tiene que estar escrito exacto; el que no se dice no cuenta", () => {
    const nombres = ["La Pradera", "Ruitoque", "Piedecuesta", "KitchenAid"];
    const bien = chequearNombres(nombres, "esta casa en la pradera queda en ruitoque cerca de Piedecuesta".split(" "));
    expect(bien.ok).toBe(true);
    expect(bien.detalle).toContain("no se dice: KitchenAid");
    const mal = chequearNombres(nombres, "esta casa en la prahera queda en ruitoke".split(" "));
    expect(mal.ok).toBe(false);
    expect(mal.detalle).toContain("prahera");
    expect(mal.detalle).toContain("ruitoke");
    // accents count: «Piedecuésta» is not exact
    expect(chequearNombres(["Piedecuesta"], ["piedecuésta"]).ok).toBe(false);
    expect(chequearNombres(["Ariston"], ["hornos", "ariston,"]).ok).toBe(true);
    // real words that only look like a name are not misspellings
    expect(chequearNombres(["La Pradera", "condominio"], "es la primera casa de dos condominios".split(" ")).ok).toBe(true);
  });
  it("la tarjeta en el plan: una pieza de cierre que ocupa el final (hasta 2,5 s) cuando la marca la tiene; ninguna cuando no", () => {
    const cierre = { tipo: "cierre", inicio: 38.1, fin: 40.5 };
    expect(chequearCierreEnPlan({ piezas: [{ tipo: "gancho-apilado" }, cierre], duracionS: 40.5, esperado: true }).ok).toBe(true);
    expect(chequearCierreEnPlan({ piezas: [{ tipo: "gancho-apilado" }], duracionS: 40.5, esperado: true }).ok).toBe(false);
    expect(chequearCierreEnPlan({ piezas: [{ tipo: "cierre", inicio: 30, fin: 32.5 }], duracionS: 40.5, esperado: true }).ok).toBe(false);
    expect(chequearCierreEnPlan({ piezas: [cierre], duracionS: 40.5, esperado: false }).ok).toBe(false);
    expect(chequearCierreEnPlan({ piezas: [], duracionS: 40.5, esperado: false }).ok).toBe(true);
  });
  it("ningún subtítulo debajo de la tarjeta", () => {
    expect(chequearSubtitulosFueraDelCierre([{ inicio: 36, fin: 37.9 }], 38).ok).toBe(true);
    expect(chequearSubtitulosFueraDelCierre([{ inicio: 37.5, fin: 38.6 }], 38).ok).toBe(false);
  });
  it("diferencia entre dos cuadros y líneas PASS / FAIL", () => {
    expect(diferenciaMedia(new Uint8Array([10, 20, 30]), new Uint8Array([10, 20, 30]))).toBe(0);
    expect(diferenciaMedia(new Uint8Array([0, 0]), new Uint8Array([100, 50]))).toBe(75);
    expect(lineaDe({ nombre: "tamaño", ok: true, detalle: "1080x1920" })).toBe("PASS  tamaño: 1080x1920");
    expect(lineaDe({ nombre: "tamaño", ok: false, detalle: "1920x1080" })).toBe("FAIL  tamaño: 1920x1080");
  });
  it("la hoja de contacto reparte los cuadros por todo el video, sin tocar los bordes", () => {
    const t = tiemposDeHoja(40, 12);
    expect(t).toHaveLength(12);
    expect(t[0]!).toBeGreaterThan(0);
    expect(t[11]!).toBeLessThan(40);
    expect(t.every((x, k) => k === 0 || x > t[k - 1]!)).toBe(true);
  });
});
