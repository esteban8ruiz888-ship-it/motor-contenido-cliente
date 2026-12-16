import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildCierre, cargarCierreTexto, cierreHtml, CIERRE_DURACION_S, validateCierre } from "../../src/edit/piezas/cierre.ts";
import { DEFAULT_ESTILO } from "../../src/edit/style.ts";

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");

function raiz(cierre?: unknown, marca?: unknown, logo = false): string {
  const dir = mkdtempSync(join(tmpdir(), "cierre-marca-"));
  mkdirSync(join(dir, "brand", "recursos"), { recursive: true });
  if (cierre !== undefined) writeFileSync(join(dir, "brand", "cierre.json"), JSON.stringify(cierre));
  if (marca !== undefined) writeFileSync(join(dir, "brand", "marca.json"), JSON.stringify(marca));
  if (logo) writeFileSync(join(dir, "brand", "recursos", "logo.png"), PNG);
  return dir;
}

describe("tarjeta de cierre desde «Mi marca»", () => {
  it("con datos reales: el lema grande, luego el nombre y el contacto; nada inventado", () => {
    const t = cargarCierreTexto(raiz({ activo: true, nombre: "Casa La Pradera", telefono: "+57 300 000 0000", instagram: "@lapradera", lema: "Vive en calma" }));
    expect(t).toEqual({ llamado: "Vive en calma", detalle: "Casa La Pradera", contacto: "+57 300 000 0000  ·  @lapradera" });
  });
  it("los campos vacíos no se muestran", () => {
    expect(cargarCierreTexto(raiz({ activo: true, nombre: "Casa La Pradera", instagram: "@lapradera" }))).toEqual({ llamado: "Casa La Pradera", detalle: "@lapradera" });
    expect(cargarCierreTexto(raiz({ activo: true, telefono: "+57 300 000 0000" }))).toEqual({ llamado: "+57 300 000 0000" });
  });
  it("apagado, o activo sin ningún dato: no hay tarjeta", () => {
    expect(cargarCierreTexto(raiz({ activo: false, nombre: "Casa La Pradera" }))).toBeNull();
    expect(cargarCierreTexto(raiz({ activo: true }))).toBeNull();
    expect(cargarCierreTexto(raiz({ activo: true, nombre: "  ", lema: "" }))).toBeNull();
  });
  it("el formato de antes (llamado, detalle, contacto) sigue valiendo", () => {
    expect(cargarCierreTexto(raiz({ llamado: "visítanos", contacto: "@x" }))).toEqual({ llamado: "visítanos", contacto: "@x" });
  });
  it("con logo guardado en marca.json, el texto lo lleva como imagen incrustada", () => {
    const t = cargarCierreTexto(raiz({ activo: true, nombre: "Casa" }, { version: 1, colores: ["#112233", "#445566"], fuente: null, logo: "logo.png" }, true));
    expect(t?.logo).toMatch(/^data:image\/png;base64,/);
  });
  it("sin tarjeta no hay logo suelto", () => {
    expect(cargarCierreTexto(raiz({ activo: false }, { version: 1, colores: ["#112233", "#445566"], fuente: null, logo: "logo.png" }, true))).toBeNull();
  });
});

describe("tarjeta con logo", () => {
  const logo = `data:image/png;base64,${PNG.toString("base64")}`;
  it("dura como mucho 2,5 s", () => {
    expect(CIERRE_DURACION_S.max).toBe(2.5);
    const r = buildCierre({ texto: { llamado: "Casa", logo }, estilo: DEFAULT_ESTILO, duracionS: 20, inicio: 10, id: "cierre" });
    if (!r.ok) throw new Error(r.motivo);
    expect(r.pieza.fin - r.pieza.inicio).toBeCloseTo(2.5, 3);
  });
  it("el logo va en la tarjeta y la tarjeta valida", () => {
    const r = buildCierre({ texto: { llamado: "Casa", detalle: "Vive en calma", logo }, estilo: DEFAULT_ESTILO, duracionS: 20, inicio: 10, id: "cierre" });
    if (!r.ok) throw new Error(r.motivo);
    expect(r.pieza.logo).toBe(logo);
    expect(validateCierre(r.pieza, 20, DEFAULT_ESTILO).errores).toEqual([]);
    const h = cierreHtml(r.pieza, { estilo: DEFAULT_ESTILO, acento: "principal", words: [] });
    expect(h.clips).toContain(`<img class="cr-logo" src="${logo}"`);
  });
  it("sin logo no hay imagen", () => {
    const r = buildCierre({ texto: { llamado: "Casa" }, estilo: DEFAULT_ESTILO, duracionS: 20, inicio: 10, id: "cierre" });
    if (!r.ok) throw new Error(r.motivo);
    expect(r.pieza.logo).toBeUndefined();
    expect(cierreHtml(r.pieza, { estilo: DEFAULT_ESTILO, acento: "principal", words: [] }).clips).not.toContain("<img");
  });
  it("un teléfono y un Instagram que no caben juntos van en dos líneas: no se pierde ninguno", () => {
    const texto = { llamado: "Lema de prueba", detalle: "Marca de Prueba", contacto: "+00 000 000 0000  ·  @marcadeprueba", logo };
    const r = buildCierre({ texto, estilo: DEFAULT_ESTILO, duracionS: 20, inicio: 10, id: "cierre" });
    if (!r.ok) throw new Error(r.motivo);
    expect(r.pieza.lineas.map((l) => l.texto)).toEqual(["Lema de prueba", "Marca de Prueba", "+00 000 000 0000", "@marcadeprueba"]);
    expect(validateCierre(r.pieza, 20, DEFAULT_ESTILO)).toEqual({ errores: [], avisos: [] });
  });
  it("lo que no cabe ni así: sin tarjeta y con el motivo, nunca un texto recortado", () => {
    const r = buildCierre({ texto: { llamado: "x".repeat(40) }, estilo: DEFAULT_ESTILO, duracionS: 20, inicio: 10, id: "cierre" });
    expect(r.ok).toBe(false);
  });
});
