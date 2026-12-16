import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SegmenterUnavailableError, chooseSegmenter, type SegmenterAvailability } from "../../src/edit/segmenter.ts";
import { createFakeSegmenter, grayPng } from "../../src/edit/segmenter-fake.ts";

const ready = (id: SegmenterAvailability["id"]): SegmenterAvailability => ({ id, listo: true, falta: [] });
const missing = (id: SegmenterAvailability["id"], falta: string): SegmenterAvailability => ({ id, listo: false, falta: [falta] });
const ALL = [ready("vision"), ready("onnx"), ready("mediapipe")];

describe("chooseSegmenter", () => {
  it("en Mac usa Vision primero", () => {
    expect(chooseSegmenter({ platform: "darwin", motor: "auto", available: ALL })).toEqual({ elegido: "vision" });
  });
  it("en Mac sin Vision pasa a ONNX, y después a MediaPipe", () => {
    expect(chooseSegmenter({ platform: "darwin", motor: "auto", available: [missing("vision", "falta swiftc"), ready("onnx"), ready("mediapipe")] })).toEqual({ elegido: "onnx" });
    expect(chooseSegmenter({ platform: "darwin", motor: "auto", available: [missing("vision", "x"), missing("onnx", "y"), ready("mediapipe")] })).toEqual({ elegido: "mediapipe" });
  });
  it("en Windows nunca usa Vision aunque diga que está listo", () => {
    expect(chooseSegmenter({ platform: "win32", motor: "auto", available: ALL })).toEqual({ elegido: "onnx" });
    expect(chooseSegmenter({ platform: "win32", motor: "auto", available: [ready("vision"), missing("onnx", "x"), missing("mediapipe", "y")] }).elegido).toBeNull();
    expect(chooseSegmenter({ platform: "linux", motor: "auto", available: [ready("vision"), ready("mediapipe")] })).toEqual({ elegido: "mediapipe" });
  });
  it("si no hay ninguno listo, da el mensaje claro y el comando", () => {
    const r = chooseSegmenter({ platform: "darwin", motor: "auto", available: [missing("vision", "falta el compilador de Apple (swiftc)"), missing("onnx", "falta el modelo de recorte")] });
    expect(r).toEqual({
      elegido: null,
      mensaje:
        "Para poner texto detrás de la cabeza necesito un programa que recorte a la persona. Aún no está listo: falta el compilador de Apple (swiftc); falta el modelo de recorte. Apruébalo corriendo: pnpm run recorte:preparar. Mientras tanto, el video sigue sin texto detrás.",
      comando: "pnpm run recorte:preparar",
    });
  });
  it("sin información de disponibilidad también dice que falta algo", () => {
    const r = chooseSegmenter({ platform: "win32", motor: "auto", available: [{ id: "onnx", listo: false, falta: [] }] });
    expect(r.elegido).toBeNull();
    if (r.elegido === null) expect(r.mensaje).toMatch(/Aún no está listo: falta el programa de recorte\./);
  });
  it("motor fijo: onnx en Mac se salta Vision; vision en Windows no existe", () => {
    expect(chooseSegmenter({ platform: "darwin", motor: "onnx", available: ALL })).toEqual({ elegido: "onnx" });
    expect(chooseSegmenter({ platform: "darwin", motor: "onnx", available: [ready("vision"), missing("onnx", "falta el modelo de recorte")] }).elegido).toBeNull();
    const w = chooseSegmenter({ platform: "win32", motor: "vision", available: ALL });
    expect(w.elegido).toBeNull();
    if (w.elegido === null) expect(w.mensaje).toMatch(/solo existe en Mac/);
  });
  it("si nada se puede preparar con el comando, no manda a correrlo (no hay vuelta en círculo)", () => {
    const noPrep = (id: SegmenterAvailability["id"], falta: string): SegmenterAvailability => ({ id, listo: false, falta: [falta], preparable: false });
    const w = chooseSegmenter({ platform: "win32", motor: "auto", available: [noPrep("onnx", "falta confirmar el modelo de recorte"), noPrep("mediapipe", "falta confirmar el modelo de recorte")] });
    expect(w).toEqual({ elegido: null, mensaje: "En Windows todavía no está disponible el recorte de la persona, así que el video sigue sin texto detrás de la cabeza." });
    const l = chooseSegmenter({ platform: "linux", motor: "auto", available: [] });
    expect(l).toEqual({ elegido: null, mensaje: "En este computador todavía no está disponible el recorte de la persona, así que el video sigue sin texto detrás de la cabeza." });
    // Vision on Windows is never preparable either.
    const v = chooseSegmenter({ platform: "win32", motor: "vision", available: ALL });
    expect(v.elegido === null && v.comando).toBeFalsy();
    // In a Mac, what is missing is said as it is, without the command.
    const m = chooseSegmenter({ platform: "darwin", motor: "auto", available: [noPrep("vision", "hacen falta las herramientas de Apple"), noPrep("onnx", "falta confirmar el modelo de recorte")] });
    expect(m).toEqual({
      elegido: null,
      mensaje: "Para poner texto detrás de la cabeza hacen falta las herramientas de Apple. Mientras tanto, el video sigue sin texto detrás.",
    });
    // As soon as one can be prepared, the command is offered again.
    const p = chooseSegmenter({ platform: "win32", motor: "auto", available: [missing("onnx", "falta el modelo de recorte"), noPrep("mediapipe", "x")] });
    expect(p.elegido === null && p.comando).toBe("pnpm run recorte:preparar");
  });
  it("el error lleva el mensaje y el comando", () => {
    const e = new SegmenterUnavailableError("m", "pnpm run recorte:preparar");
    expect(e).toBeInstanceOf(Error);
    expect(e.mensaje).toBe("m");
    expect(e.comando).toBe("pnpm run recorte:preparar");
    expect(e.message).toBe("m");
  });
  it("el módulo no nombra a RVM en ninguna forma", () => {
    for (const f of ["src/edit/segmenter.ts", "src/edit/segmenter-fake.ts"]) {
      const src = readFileSync(f, "utf8");
      expect(src).not.toMatch(/rvm|robustvideomatting/i);
    }
  });
});

describe("createFakeSegmenter", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "seg-"));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("escribe una máscara gris por cuadro con el nombre m-000001.png", async () => {
    const seg = createFakeSegmenter({});
    await seg.run({ framesDir: join(dir, "f"), masksDir: join(dir, "m"), calidad: "equilibrada", total: 3 });
    expect((await readdir(join(dir, "m"))).sort()).toEqual(["m-000001.png", "m-000002.png", "m-000003.png"]);
    const png = await readFile(join(dir, "m", "m-000001.png"));
    expect([...png.subarray(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
    expect(png.readUInt32BE(16)).toBe(8);
    expect(png[25]).toBe(0); // colour type 0 = gray
    expect(seg.calls).toHaveLength(1);
  });
  it("puede escribir menos máscaras, fallar o decir que no está listo", async () => {
    const pocas = createFakeSegmenter({ total: 1 });
    await pocas.run({ framesDir: dir, masksDir: join(dir, "m"), calidad: "rapida", total: 4 });
    expect(await readdir(join(dir, "m"))).toEqual(["m-000001.png"]);
    await expect(createFakeSegmenter({ fail: true }).run({ framesDir: dir, masksDir: join(dir, "x"), calidad: "rapida", total: 1 })).rejects.toThrow();
    expect(await createFakeSegmenter({ id: "onnx", listo: false, falta: ["falta el modelo"] }).availability()).toEqual({ id: "onnx", listo: false, falta: ["falta el modelo"] });
  });
  it("grayPng hace un PNG válido del tamaño pedido", () => {
    const png = grayPng(4, 2, 255);
    expect(png.readUInt32BE(16)).toBe(4);
    expect(png.readUInt32BE(20)).toBe(2);
  });
});
