import { existsSync, readFileSync } from "node:fs";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { prepareRenderProject } from "../../src/edit/render-project.ts";

describe("prepareRenderProject", () => {
  let root: string;
  let dir: string;
  let fontSource: string;
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "render-proj-"));
    dir = join(root, "render-subtitulos");
    fontSource = join(root, "Poppins-SemiBold.ttf");
    await writeFile(fontSource, "fake-font");
  });
  afterEach(() => rm(root, { recursive: true, force: true }));

  it("escribe index.html y copia la letra", async () => {
    const r = await prepareRenderProject({ dir, html: "<html/>", fontSource, fontFileName: "Poppins-SemiBold.ttf" });
    expect(r.files).toEqual(["index.html", "assets/fonts/Poppins-SemiBold.ttf"]);
    expect(await readFile(join(dir, "index.html"), "utf8")).toBe("<html/>");
    expect(await readFile(join(dir, "assets/fonts/Poppins-SemiBold.ttf"), "utf8")).toBe("fake-font");
  });

  it("es idempotente y no borra lo que no es suyo", async () => {
    await prepareRenderProject({ dir, html: "<a/>", fontSource, fontFileName: "Poppins-SemiBold.ttf" });
    await writeFile(join(dir, "mio.txt"), "no me borres");
    const r = await prepareRenderProject({ dir, html: "<b/>", fontSource, fontFileName: "Poppins-SemiBold.ttf" });
    expect(r.files).toEqual(["index.html", "assets/fonts/Poppins-SemiBold.ttf"]);
    expect(await readFile(join(dir, "index.html"), "utf8")).toBe("<b/>");
    expect(await readFile(join(dir, "mio.txt"), "utf8")).toBe("no me borres");
  });

  it("si falta la letra falla antes de escribir nada", async () => {
    await expect(prepareRenderProject({ dir, html: "<html/>", fontSource: join(root, "nada.ttf"), fontFileName: "Poppins-SemiBold.ttf" })).rejects.toThrow(/No encuentro/);
    expect(existsSync(join(dir, "index.html"))).toBe(false);
    expect(existsSync(dir) ? await readdir(dir) : []).toEqual([]);
  });

  it("rechaza nombres de letra con rutas", async () => {
    for (const fontFileName of ["../x.ttf", "a/x.ttf", "a\\x.ttf"]) {
      await expect(prepareRenderProject({ dir, html: "<html/>", fontSource, fontFileName })).rejects.toThrow();
    }
  });
});

describe("prepareRenderProject con varias letras", () => {
  let root: string;
  let dir: string;
  let a: string;
  let b: string;
  let c: string;
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "render-proj-extra-"));
    dir = join(root, "render-graficos");
    a = join(root, "Poppins-SemiBold.ttf");
    b = join(root, "m.ttf");
    c = join(root, "g.ttf");
    for (const f of [a, b, c]) await writeFile(f, f);
  });
  afterEach(() => rm(root, { recursive: true, force: true }));

  it("copia todas las letras a assets/fonts/", async () => {
    const r = await prepareRenderProject({
      dir,
      html: "<html/>",
      fontSource: a,
      fontFileName: "Poppins-SemiBold.ttf",
      extraFonts: [
        { source: b, fileName: "Montserrat[wght].ttf" },
        { source: c, fileName: "EBGaramond-Italic[wght].ttf" },
      ],
    });
    expect(r.files).toEqual(["index.html", "assets/fonts/Poppins-SemiBold.ttf", "assets/fonts/Montserrat[wght].ttf", "assets/fonts/EBGaramond-Italic[wght].ttf"]);
    expect(await readFile(join(dir, "assets/fonts/Montserrat[wght].ttf"), "utf8")).toBe(b);
    expect(await readFile(join(dir, "assets/fonts/EBGaramond-Italic[wght].ttf"), "utf8")).toBe(c);
  });

  it("un nombre con rutas en las letras extra no escribe nada", async () => {
    await expect(
      prepareRenderProject({ dir, html: "<html/>", fontSource: a, fontFileName: "Poppins-SemiBold.ttf", extraFonts: [{ source: b, fileName: "../x.ttf" }] }),
    ).rejects.toThrow("El nombre de la letra no puede tener rutas.");
    expect(existsSync(dir)).toBe(false);
  });

  it("una letra extra que falta tampoco escribe nada", async () => {
    await expect(
      prepareRenderProject({ dir, html: "<html/>", fontSource: a, fontFileName: "Poppins-SemiBold.ttf", extraFonts: [{ source: join(root, "nada.ttf"), fileName: "nada.ttf" }] }),
    ).rejects.toThrow(/No encuentro nada\.ttf/);
    expect(existsSync(dir)).toBe(false);
  });
});

describe("archivos del repositorio", () => {
  it("Poppins SemiBold viene con su licencia", () => {
    expect(readFileSync("brand/recursos/fuentes/OFL-Poppins.txt", "utf8")).toContain("SIL OPEN FONT LICENSE");
    expect([...readFileSync("brand/recursos/fuentes/Poppins-SemiBold.ttf").subarray(0, 4)]).toEqual([0x00, 0x01, 0x00, 0x00]);
  });
  it("no se incluye GSAP en este paso", () => {
    expect(existsSync("assets/vendor/gsap")).toBe(false);
  });
});
