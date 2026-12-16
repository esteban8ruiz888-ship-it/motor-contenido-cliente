import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { findImages, imageSize, loadCaptures, readImage } from "../../src/carousel/assets.ts";
import { TINY_PNG, useTempDirs } from "./helpers.ts";

const tmp = useTempDirs();
const png = Buffer.from(TINY_PNG, "base64");
/** The smallest JPEG header the size reader needs: SOI, an APP0 segment and a SOF0 of 400x300. */
const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x01, 0x2c, 0x01, 0x90, 0x03]);

describe("carousel assets", () => {
  it("reads the pixel size of PNG and JPEG files", () => {
    expect(imageSize(png)).toEqual({ width: 1, height: 1 });
    expect(imageSize(jpeg)).toEqual({ width: 400, height: 300 });
    expect(imageSize(Buffer.from("no es imagen"))).toBeNull();
  });

  it("findImages lists png, jpg and jpeg files sorted, and a missing folder is empty", async () => {
    const dir = await tmp();
    for (const f of ["b.JPG", "a.png", "c.jpeg", "notas.txt", "d.gif"]) await writeFile(join(dir, f), png);
    expect(await findImages(dir)).toEqual(["a.png", "b.JPG", "c.jpeg"].map((f) => join(dir, f)));
    expect(await findImages(join(dir, "no-existe"))).toEqual([]);
  });

  it("readImage gives a data URI with the right mime type and the size", async () => {
    const dir = await tmp();
    await writeFile(join(dir, "x.png"), png);
    await writeFile(join(dir, "y.jpg"), jpeg);
    const p = await readImage(join(dir, "x.png"));
    expect(p?.uri.startsWith("data:image/png;base64,")).toBe(true);
    expect(p).toMatchObject({ width: 1, height: 1 });
    expect((await readImage(join(dir, "y.jpg")))?.uri.startsWith("data:image/jpeg;base64,")).toBe(true);
    expect(await readImage(join(dir, "nada.png"))).toBeNull();
  });

  it("loadCaptures lists the captures with their descriptions; no folder means none", async () => {
    const brand = await tmp();
    expect(await loadCaptures(brand)).toEqual([]);
    await mkdir(join(brand, "capturas"));
    await writeFile(join(brand, "capturas", "panel.png"), png);
    await writeFile(join(brand, "capturas", "chat.jpg"), jpeg);
    await writeFile(join(brand, "capturas", "descripciones.json"), JSON.stringify({ "panel.png": "Panel del agente", "otra.png": "no existe" }));
    expect(await loadCaptures(brand)).toEqual([{ file: "chat.jpg" }, { file: "panel.png", description: "Panel del agente" }]);
  });

  it("loadCaptures ignores a broken descripciones.json instead of failing the carousel", async () => {
    const brand = await tmp();
    await mkdir(join(brand, "capturas"));
    await writeFile(join(brand, "capturas", "panel.png"), png);
    await writeFile(join(brand, "capturas", "descripciones.json"), "{ roto");
    expect(await loadCaptures(brand)).toEqual([{ file: "panel.png" }]);
  });
});
