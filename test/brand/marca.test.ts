import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { aplicarMarca, parseMarca } from "../../src/brand/marca-estilo.ts";
import { cierreDeFormulario, FUENTES_MARCA, guardarLogo, logoComoDatos, guardarMarca, nombresDeTexto, normalizarInstagram, tipoDeLogo } from "../../src/brand/marca.ts";
import { DEFAULT_ESTILO, loadEstilo } from "../../src/edit/style.ts";

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
const marca = { version: 1 as const, colores: ["#112233", "#445566", "#778899", "#AABBCC"], fuente: { familia: "Sora", archivo: "Sora-Variable.ttf", peso: 700 }, logo: null };

describe("aplicarMarca", () => {
  it("los colores y la letra de la marca mandan sobre el estilo; lo demás queda igual", () => {
    const e = aplicarMarca(DEFAULT_ESTILO, marca);
    expect(e.graficos.acento).toEqual({ principal: "#112233", lujo: "#445566" });
    expect(e.graficos.texto).toBe("#778899");
    expect(e.subtitulos.color).toBe("#778899");
    expect(e.subtitulos.tipografia).toMatchObject({ familia: "Sora", archivo: "Sora-Variable.ttf", peso: 700, tamanoPx: DEFAULT_ESTILO.subtitulos.tipografia.tamanoPx });
    expect(e.graficos.gancho.pesada).toEqual({ familia: "Sora", archivo: "Sora-Variable.ttf", peso: 800, cursiva: false });
    expect(e.graficos.cifra.pesada.archivo).toBe("Sora-Variable.ttf");
    expect(e.graficos.gancho.chica).toEqual(DEFAULT_ESTILO.graficos.gancho.chica);
    expect(e.lienzo).toEqual(DEFAULT_ESTILO.lienzo);
    // pure: the original is not touched
    expect(DEFAULT_ESTILO.graficos.acento.principal).not.toBe("#112233");
  });
  it("una letra de un solo peso no se engorda", () => {
    const e = aplicarMarca(DEFAULT_ESTILO, { ...marca, fuente: { familia: "Poppins", archivo: "Poppins-SemiBold.ttf", peso: 600 } });
    expect(e.graficos.gancho.pesada.peso).toBe(600);
  });
  it("con solo dos colores no toca el texto; sin colores ni letra no cambia nada", () => {
    const e = aplicarMarca(DEFAULT_ESTILO, { ...marca, colores: ["#112233", "#445566"], fuente: null });
    expect(e.graficos.texto).toBe(DEFAULT_ESTILO.graficos.texto);
    expect(aplicarMarca(DEFAULT_ESTILO, { version: 1, colores: [], fuente: null, logo: null })).toEqual(DEFAULT_ESTILO);
  });
  it("solo vale con 0 o con 2 a 4 colores bien escritos", () => {
    expect(() => parseMarca({ ...marca, colores: ["#112233"] })).toThrow();
    expect(() => parseMarca({ ...marca, colores: ["azul", "#112233"] })).toThrow();
    expect(() => parseMarca({ ...marca, logo: "../x.png" })).toThrow();
  });
});

describe("el estilo del editor sale de la marca", () => {
  it("brand/estilo-video.json lleva la marca; un estilo guardado (otro archivo) no", async () => {
    const dir = await mkdtemp(join(tmpdir(), "marca-estilo-"));
    await writeFile(join(dir, "estilo-video.json"), JSON.stringify(DEFAULT_ESTILO));
    await mkdir(join(dir, "estilos"));
    await writeFile(join(dir, "estilos", "calma.json"), JSON.stringify(DEFAULT_ESTILO));
    expect((await loadEstilo(join(dir, "estilo-video.json"))).estilo.graficos.acento.principal).toBe(DEFAULT_ESTILO.graficos.acento.principal);
    await guardarMarca(dir, marca);
    const l = await loadEstilo(join(dir, "estilo-video.json"));
    expect(l.estilo.graficos.acento.principal).toBe("#112233");
    expect(l.huella).not.toBe((await loadEstilo(join(dir, "estilos", "calma.json"))).huella);
    expect((await loadEstilo(join(dir, "estilos", "calma.json"))).estilo.graficos.acento.principal).toBe(DEFAULT_ESTILO.graficos.acento.principal);
  });
  it("sin archivo de estilo, el estilo por defecto también lleva la marca; una marca rota no frena nada", async () => {
    const dir = await mkdtemp(join(tmpdir(), "marca-estilo-"));
    await guardarMarca(dir, marca);
    expect((await loadEstilo(join(dir, "estilo-video.json"))).estilo.graficos.acento.lujo).toBe("#445566");
    await writeFile(join(dir, "marca.json"), "{ roto");
    expect((await loadEstilo(join(dir, "estilo-video.json"))).estilo).toEqual(DEFAULT_ESTILO);
  });
});

describe("logo, nombres y tarjeta", () => {
  it("conoce el tipo por los bytes, no por el nombre", async () => {
    expect(tipoDeLogo(PNG)).toBe("png");
    expect(tipoDeLogo(Buffer.from("GIF89a....."))).toBeNull();
    const dir = await mkdtemp(join(tmpdir(), "marca-logo-"));
    expect((await guardarLogo(dir, Buffer.from("texto"))).ok).toBe(false);
    expect(await guardarLogo(dir, PNG)).toEqual({ ok: true, archivo: "logo.png" });
    await guardarMarca(dir, { version: 1, colores: [], fuente: null, logo: "logo.png" });
    expect(await logoComoDatos(dir)).toBe(`data:image/png;base64,${PNG.toString("base64")}`);
    expect((await readFile(join(dir, "recursos", "logo.png"))).equals(PNG)).toBe(true);
  });
  it("nombres: uno por línea, sin vacíos ni repetidos", () => {
    expect(nombresDeTexto("Casa\n\n casa \r\nCalle  Uno\n")).toEqual(["Casa", "Calle Uno"]);
  });
  it("instagram siempre con @ y sin enlace", () => {
    expect(normalizarInstagram("lapradera")).toBe("@lapradera");
    expect(normalizarInstagram("@@lapradera")).toBe("@lapradera");
    expect(normalizarInstagram("https://www.instagram.com/lapradera/?hl=es")).toBe("@lapradera");
    expect(normalizarInstagram("  ")).toBe("");
    expect(cierreDeFormulario({ activo: null, nombre: " A ", telefono: null, instagram: "x", lema: "" })).toMatchObject({ activo: false, nombre: "A", telefono: "", instagram: "@x" });
  });
  it("las letras que ofrece son las de la biblioteca de subtítulos, una vez cada una", () => {
    const archivos = FUENTES_MARCA.map((f) => f.archivo);
    expect(new Set(archivos).size).toBe(archivos.length);
    expect(archivos).toContain("Poppins-SemiBold.ttf");
  });
});
