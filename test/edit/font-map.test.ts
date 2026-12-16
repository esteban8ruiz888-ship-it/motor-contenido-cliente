import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { chooseFont, listFonts, parseFontFileName, weightName } from "../../src/edit/font-map.ts";
import type { FontFile } from "../../src/edit/font-map.ts";

const font = (archivo: string, folder = "/f"): FontFile => {
  const p = parseFontFileName(archivo);
  if (!p) throw new Error(`no es una letra: ${archivo}`);
  return { archivo, ruta: `${folder}/${archivo}`, carpeta: folder, ...p };
};

describe("parseFontFileName", () => {
  it.each([
    ["Poppins-SemiBold.ttf", "Poppins", 600, false],
    ["Poppins-ExtraBold.ttf", "Poppins", 800, false],
    ["Poppins-Regular.otf", "Poppins", 400, false],
    ["Montserrat[wght].ttf", "Montserrat", null, false],
    ["Inter-Variable.ttf", "Inter", null, false],
    ["InstrumentSerif-Italic.ttf", "Instrument Serif", 400, true],
    ["bricolage-grotesque.woff2", "Bricolage Grotesque", 400, false],
    ["EBGaramond[wght].ttf", "EB Garamond", null, false],
    ["Sora-Variable.ttf", "Sora", null, false],
    ["Roboto-BoldItalic.ttf", "Roboto", 700, true],
    ["Lato-Black.woff", "Lato", 900, false],
  ])("%s", (file, familia, peso, cursiva) => {
    expect(parseFontFileName(file)).toEqual({ familia, peso, cursiva });
  });
  it("lo que no es una letra no cuenta", () => {
    expect(parseFontFileName("OFL-Poppins.txt")).toBeNull();
    expect(parseFontFileName("LEEME.md")).toBeNull();
  });
});

describe("listFonts", () => {
  let a: string;
  let b: string;
  beforeEach(async () => {
    a = await mkdtemp(join(tmpdir(), "fonts-a-"));
    b = await mkdtemp(join(tmpdir(), "fonts-b-"));
  });
  afterEach(() => Promise.all([rm(a, { recursive: true, force: true }), rm(b, { recursive: true, force: true })]));

  it("ordena por nombre, ignora lo que no es una letra y salta las carpetas que no existen", async () => {
    for (const f of ["Sora-Variable.ttf", "Poppins-Bold.ttf", "OFL.txt"]) await writeFile(join(a, f), "x");
    const list = await listFonts([join(a, "no-existe"), a]);
    expect(list.map((f) => f.archivo)).toEqual(["Poppins-Bold.ttf", "Sora-Variable.ttf"]);
    expect(list[0]).toMatchObject({ ruta: join(a, "Poppins-Bold.ttf"), carpeta: a, familia: "Poppins", peso: 700 });
  });
  it("el mismo nombre en dos carpetas: gana la primera", async () => {
    await writeFile(join(a, "Poppins-Bold.ttf"), "x");
    await writeFile(join(b, "Poppins-Bold.ttf"), "y");
    await writeFile(join(b, "Lato-Bold.ttf"), "z");
    const list = await listFonts([a, b]);
    expect(list.map((f) => [f.archivo, f.carpeta])).toEqual([["Poppins-Bold.ttf", a], ["Lato-Bold.ttf", b]]);
  });
});

describe("chooseFont", () => {
  const shipped = [font("Poppins-SemiBold.ttf"), font("Poppins-ExtraBold.ttf"), font("Sora-Variable.ttf"), font("InstrumentSerif-Italic.ttf")];
  const req = (nombre: string, peso: number, categoria: "sans" | "serif" | "condensada" | "mono" | "manuscrita" = "sans") => ({ nombre, peso, categoria });

  it("misma familia y mismo peso: sin avisos", () => {
    const r = chooseFont(req("Poppins", 600), shipped)!;
    expect(r.font.archivo).toBe("Poppins-SemiBold.ttf");
    expect(r.peso).toBe(600);
    expect(r.avisos).toEqual([]);
  });
  it("ignora un peso escrito en el nombre y mayúsculas", () => {
    expect(chooseFont(req("POPPINS semibold", 600), shipped)!.font.archivo).toBe("Poppins-SemiBold.ttf");
  });
  it("el peso más cercano de la misma familia", () => {
    expect(chooseFont(req("Poppins", 700), shipped)!.font.archivo).toBe("Poppins-SemiBold.ttf");
    expect(chooseFont(req("Poppins", 900), shipped)!.font.archivo).toBe("Poppins-ExtraBold.ttf");
  });
  it("un peso muy lejano avisa", () => {
    const r = chooseFont(req("Poppins", 300), [font("Poppins-SemiBold.ttf")])!;
    expect(r.font.archivo).toBe("Poppins-SemiBold.ttf");
    expect(r.avisos.join(" ")).toMatch(/Poppins.*300.*SemiBold/);
  });
  it("una letra variable responde a cualquier peso con el pedido", () => {
    const r = chooseFont(req("Sora", 800), shipped)!;
    expect(r.font.archivo).toBe("Sora-Variable.ttf");
    expect(r.peso).toBe(800);
    expect(r.avisos).toEqual([]);
  });
  it("foco 2: «Montserrat Black» sin Montserrat usa la más parecida y lo dice con las palabras de la herramienta", () => {
    const r = chooseFont(req("Montserrat Black", 900), shipped)!;
    expect(r.font.familia).toBe("Poppins");
    expect(r.font.archivo).toBe("Poppins-ExtraBold.ttf");
    expect(r.avisos).toHaveLength(1);
    expect(r.avisos[0]).toContain("La ficha pide la letra «Montserrat Black» y no la tengo. Usé «Poppins ExtraBold», que se parece.");
    expect(r.avisos[0]).toContain("brand/recursos/fuentes/");
    expect(r.avisos[0]).toContain("--fuentes");
  });
  it("una serifa se busca entre las serifas antes que entre las sans", () => {
    const r = chooseFont(req("EB Garamond", 400, "serif"), shipped)!;
    expect(r.font.familia).toBe("Instrument Serif");
  });
  it("sin nadie de esa categoría usa la primera que haya", () => {
    const r = chooseFont(req("Oswald", 700, "condensada"), shipped)!;
    expect(r.font.familia).toBe("Poppins");
    expect(r.avisos).toHaveLength(1);
  });
  it("prefiere la letra recta a la cursiva de la misma familia", () => {
    const r = chooseFont(req("Roboto", 400), [font("Roboto-Italic.ttf"), font("Roboto-Regular.ttf")])!;
    expect(r.font.archivo).toBe("Roboto-Regular.ttf");
  });
  it("sin letras no hay respuesta", () => {
    expect(chooseFont(req("Poppins", 600), [])).toBeNull();
  });
});

describe("chooseFont: cursivas y nombres de familia", () => {
  const req = (nombre: string, peso: number, categoria: "sans" | "serif" = "sans") => ({ nombre, peso, categoria });
  it("si lo único que hay es una cursiva, la usa pero lo dice", () => {
    const r = chooseFont(req("Instrument Serif", 400, "serif"), [font("InstrumentSerif-Italic.ttf")])!;
    expect(r.font.archivo).toBe("InstrumentSerif-Italic.ttf");
    expect(r.avisos.join(" ")).toMatch(/cursiva/);
  });
  it("una letra recta de otra familia parecida gana a una cursiva ajena si hay con qué elegir", () => {
    const r = chooseFont(req("Garamond Raro", 400, "serif"), [font("PlayfairDisplay-Italic.ttf"), font("InstrumentSerif-Italic.ttf"), font("EBGaramond-Regular.ttf")])!;
    expect(r.font.archivo).toBe("EBGaramond-Regular.ttf");
    expect(r.font.cursiva).toBe(false);
  });
  it("la cursiva de otra familia parecida también avisa que es cursiva", () => {
    const r = chooseFont(req("EB Garamond", 400, "serif"), [font("InstrumentSerif-Italic.ttf")])!;
    expect(r.avisos.join(" ")).toMatch(/cursiva/);
  });
  it("«Inter Tight» y «Interstate» no son «Inter»", () => {
    const fonts = [font("Inter-Variable.ttf"), font("Sora-Variable.ttf")];
    for (const nombre of ["Inter Tight", "Interstate"]) {
      const r = chooseFont(req(nombre, 600), fonts)!;
      expect(r.avisos.join(" ")).toContain(`La ficha pide la letra «${nombre}» y no la tengo`);
    }
  });
  it("«Inter» se reconoce sin importar mayúsculas, tildes ni espacios", () => {
    const fonts = [font("Inter-Variable.ttf"), font("Instrument-Serif-Regular.ttf")];
    expect(chooseFont(req("INTER", 600), fonts)!.avisos).toEqual([]);
    expect(chooseFont(req("instrument  serif", 400, "serif"), fonts)!.font.familia).toBe("Instrument Serif");
    expect(chooseFont(req("Instrumént Sérif", 400, "serif"), fonts)!.avisos).toEqual([]);
  });
});

describe("listFonts: letras variables que el nombre del archivo no delata", () => {
  let a: string;
  beforeEach(async () => {
    a = await mkdtemp(join(tmpdir(), "fonts-var-"));
  });
  afterEach(() => rm(a, { recursive: true, force: true }));
  const sfnt = (tags: string[]) => {
    const head = Buffer.alloc(12 + 16 * tags.length);
    head.writeUInt32BE(0x00010000, 0);
    head.writeUInt16BE(tags.length, 4);
    tags.forEach((t, i) => head.write(t, 12 + 16 * i, "latin1"));
    return head;
  };
  const woff2 = (indices: number[]) => {
    const head = Buffer.alloc(48);
    head.write("wOF2", 0, "latin1");
    head.writeUInt16BE(indices.length, 12);
    return Buffer.concat([head, ...indices.map((i) => Buffer.from([i, 0x10]))]);
  };
  it("un .woff2 con tabla fvar es variable aunque el nombre no lo diga", async () => {
    await writeFile(join(a, "bricolage-grotesque.woff2"), woff2([0, 47]));
    await writeFile(join(a, "Plain-Regular.woff2"), woff2([0, 1]));
    const list = await listFonts([a]);
    expect(list.find((f) => f.archivo === "bricolage-grotesque.woff2")!.peso).toBeNull();
    expect(list.find((f) => f.archivo === "Plain-Regular.woff2")!.peso).toBe(400);
  });
  it("un .ttf con tabla fvar es variable aunque el nombre no lo diga", async () => {
    await writeFile(join(a, "Foo-Regular.ttf"), sfnt(["cmap", "fvar", "glyf"]));
    await writeFile(join(a, "Bar-Regular.ttf"), sfnt(["cmap", "glyf"]));
    const list = await listFonts([a]);
    expect(list.find((f) => f.archivo === "Foo-Regular.ttf")!.peso).toBeNull();
    expect(list.find((f) => f.archivo === "Bar-Regular.ttf")!.peso).toBe(400);
  });
  it("una variable pedida con otro peso no da el falso aviso «no tiene el peso»", async () => {
    await writeFile(join(a, "bricolage-grotesque.woff2"), woff2([47]));
    const r = chooseFont({ nombre: "Bricolage Grotesque", peso: 800, categoria: "sans" }, await listFonts([a]))!;
    expect(r.avisos).toEqual([]);
    expect(r.peso).toBe(800);
  });
});

describe("weightName", () => {
  it("nombres de peso", () => {
    expect([100, 300, 400, 500, 600, 700, 800, 900].map(weightName)).toEqual(["Thin", "Light", "Regular", "Medium", "SemiBold", "Bold", "ExtraBold", "Black"]);
  });
});

describe("chooseFont: pedir la cursiva (letra chica del gancho)", () => {
  const f = (archivo: string, familia: string, peso: number | null, cursiva: boolean): FontFile => ({ archivo, ruta: `/f/${archivo}`, carpeta: "/f", familia, peso, cursiva });
  const fonts = [f("Lora-Regular.ttf", "Lora", 400, false), f("Lora-Italic.ttf", "Lora", 400, true), f("Poppins-SemiBold.ttf", "Poppins", 600, false)];
  it("con cursiva: true prefiere el archivo cursivo y no avisa", () => {
    const c = chooseFont({ nombre: "Lora", peso: 400, categoria: "serif", cursiva: true }, fonts);
    expect(c?.font.archivo).toBe("Lora-Italic.ttf");
    expect(c?.avisos).toEqual([]);
  });
  it("sin cursiva sigue prefiriendo la recta", () => {
    expect(chooseFont({ nombre: "Lora", peso: 400, categoria: "serif" }, fonts)?.font.archivo).toBe("Lora-Regular.ttf");
  });
  it("una familia sin cursiva avisa que usó la recta", () => {
    const c = chooseFont({ nombre: "Poppins", peso: 600, categoria: "sans", cursiva: true }, fonts);
    expect(c?.font.archivo).toBe("Poppins-SemiBold.ttf");
    expect(c?.avisos.join(" ")).toContain("no viene en cursiva");
  });
});
