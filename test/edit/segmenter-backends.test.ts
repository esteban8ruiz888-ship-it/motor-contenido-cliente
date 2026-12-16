import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createFakeRunProcess, type FakeCall } from "../../src/edit/fake-proc.ts";
import { ProcessError } from "../../src/edit/proc.ts";
import { recorteCacheDir } from "../../src/edit/segmenter.ts";
import { createOnnxSegmenter, venvPython, type ModeloCatalogo } from "../../src/edit/segmenter-onnx.ts";
import { createVisionSegmenter } from "../../src/edit/segmenter-vision.ts";

let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "backends-"));
});
afterEach(() => rm(root, { recursive: true, force: true }));

describe("createVisionSegmenter", () => {
  const setup = async (o: { platform?: NodeJS.Platform; swiftMissing?: boolean; noAppleTools?: "error" | "gone" } = {}) => {
    const source = join(root, "segmentar-persona.swift");
    await writeFile(source, "// v1");
    const fake = createFakeRunProcess((c: FakeCall) => {
      if (c.cmd === "xcode-select") {
        if (o.noAppleTools === "error") throw new ProcessError("xcode-select: error: unable to get active developer directory", { code: 2 });
        return { stdout: `${o.noAppleTools === "gone" ? join(root, "no-existe") : root}\n`, stderr: "" };
      }
      if (c.args.includes("--version")) {
        if (o.swiftMissing) throw new ProcessError("no se encontró «swiftc»", { notFound: true });
        return { stdout: "Swift version 6.1.2\n", stderr: "" };
      }
      if (c.cmd === "swiftc") writeFileSync(c.args[c.args.indexOf("-o") + 1]!, "binario");
    });
    const seg = createVisionSegmenter({ run: fake.run, platform: o.platform ?? "darwin", cacheDir: join(root, "cache"), swiftBin: "swiftc", sourcePath: source });
    return { fake, seg, source };
  };

  it("fuera de Mac no está, y no llama a nada", async () => {
    const { fake, seg } = await setup({ platform: "win32" });
    expect(await seg.availability()).toEqual({ id: "vision", listo: false, falta: ["el recorte de Apple solo existe en Mac"], preparable: false });
    expect(fake.calls).toEqual([]);
  });
  // In a Mac without the developer tools, /usr/bin/swiftc is a stub that opens Apple's install window: it must never be
  // run to find out. `xcode-select -p` is asked first and says it without opening anything.
  it.each(["error", "gone"] as const)("sin las herramientas de Apple (%s) no toca swiftc y lo dice claro", async (modo) => {
    const { fake, seg } = await setup({ noAppleTools: modo });
    expect(await seg.availability()).toEqual({
      id: "vision",
      listo: false,
      falta: ["hacen falta las herramientas para desarrolladores de Apple, que este Mac no tiene. Si las quieres, instálalas tú con: xcode-select --install (cerca de 1 GB; tu Mac te pide permiso antes)"],
      preparable: false,
    });
    expect(fake.calls.map((c) => c.cmd)).toEqual(["xcode-select"]);
    expect(fake.calls[0]!.args).toEqual(["-p"]);
  });
  it("con las herramientas, pregunta a xcode-select antes que a swiftc", async () => {
    const { fake, seg } = await setup();
    expect((await seg.availability()).listo).toBe(true);
    expect(fake.calls.map((c) => c.cmd)).toEqual(["xcode-select", "swiftc"]);
  });
  it("sin swiftc lo dice claro", async () => {
    const { seg } = await setup({ swiftMissing: true });
    expect(await seg.availability()).toEqual({ id: "vision", listo: false, falta: ["falta el compilador de Apple (swiftc)"] });
  });
  it("compila una vez, y de nuevo solo si cambia el código", async () => {
    const { fake, seg, source } = await setup();
    expect((await seg.availability()).listo).toBe(true);
    await seg.prepare();
    await seg.prepare();
    const compiles = () => fake.calls.filter((c) => c.cmd === "swiftc" && !c.args.includes("--version"));
    expect(compiles()).toHaveLength(1);
    expect(compiles()[0]!.args).toEqual(["-O", source, "-o", join(root, "cache", "segmentar-persona.tmp")]);
    expect(existsSync(join(root, "cache", "segmentar-persona"))).toBe(true);
    await writeFile(source, "// v2");
    await seg.prepare();
    expect(compiles()).toHaveLength(2);
    expect(readFileSync(join(root, "cache", "segmentar-persona.sha256"), "utf8").trim()).toBe(createHash("sha256").update("// v2").digest("hex"));
  });
  it("run llama al programa con las carpetas y la calidad", async () => {
    const { fake, seg } = await setup();
    await seg.run({ framesDir: "/c d/f", masksDir: "/c d/m", calidad: "precisa", total: 3 });
    expect(fake.calls.at(-1)).toEqual({ cmd: join(root, "cache", "segmentar-persona"), args: ["/c d/f", "/c d/m", "precisa"] });
  });
});

describe("createOnnxSegmenter", () => {
  const model = Buffer.from("modelo-falso");
  const sha = createHash("sha256").update(model).digest("hex");
  const catalogo = (o: Partial<ModeloCatalogo["modelos"][number]> = {}): ModeloCatalogo => ({
    modelos: [{ id: "modnet", archivo: "modnet.onnx", url: "https://example.invalid/modnet.onnx", bytes: model.length, sha256: sha, licencia: "Apache-2.0", fuente: "x", ...o }],
  });
  const setup = async (o: { platform?: NodeJS.Platform; venv?: boolean; model?: Buffer | null; cat?: ModeloCatalogo } = {}) => {
    const platform = o.platform ?? "win32";
    const cacheDir = join(root, "cache");
    if (o.venv !== false) {
      const py = venvPython(cacheDir, platform);
      await mkdir(join(py, ".."), { recursive: true });
      await writeFile(py, "");
    }
    if (o.model !== null) {
      await mkdir(join(cacheDir, "modelos"), { recursive: true });
      await writeFile(join(cacheDir, "modelos", "modnet.onnx"), o.model ?? model);
    }
    const fake = createFakeRunProcess(() => undefined);
    const seg = createOnnxSegmenter({ run: fake.run, platform, cacheDir, modelId: "modnet", scriptPath: "/repo/scripts/segmentar_onnx.py", catalogo: o.cat ?? catalogo() });
    return { fake, seg, cacheDir, platform };
  };

  it("listo con Python privado y el modelo correcto", async () => {
    const { seg } = await setup();
    expect(await seg.availability()).toEqual({ id: "onnx", listo: true, falta: [] });
  });
  it("cada cosa que falta, dicha en simple", async () => {
    expect((await (await setup({ venv: false })).seg.availability()).falta).toEqual(["falta preparar Python para el recorte"]);
    await rm(root, { recursive: true, force: true });
    await mkdir(root, { recursive: true });
    expect((await (await setup({ model: null })).seg.availability()).falta).toEqual(["falta el modelo de recorte"]);
  });
  it("un modelo dañado o sin confirmar no sirve", async () => {
    expect((await (await setup({ model: Buffer.from("otro") })).seg.availability()).falta).toEqual([
      "el archivo del modelo está dañado; vuelve a correr pnpm run recorte:preparar",
    ]);
    await rm(root, { recursive: true, force: true });
    await mkdir(root, { recursive: true });
    expect(await (await setup({ cat: catalogo({ sha256: null }) })).seg.availability()).toEqual({ id: "onnx", listo: false, falta: ["falta confirmar el modelo de recorte"], preparable: false });
    expect((await (await setup({ cat: catalogo({ url: null }) })).seg.availability()).preparable).toBe(false);
  });
  it("run llama al script con el Python privado", async () => {
    const { fake, seg, cacheDir, platform } = await setup();
    await seg.run({ framesDir: "F", masksDir: "M", calidad: "equilibrada", total: 1 });
    expect(fake.calls[0]).toEqual({
      cmd: venvPython(cacheDir, platform),
      args: ["/repo/scripts/segmentar_onnx.py", "--modelo", join(cacheDir, "modelos", "modnet.onnx"), "--frames", "F", "--masks", "M", "--lado", "512"],
    });
  });
  it("el Python privado va en Scripts en Windows y en bin en Mac", () => {
    expect(venvPython("/c", "win32")).toBe(join("/c", "recorte-venv", "Scripts", "python.exe"));
    expect(venvPython("/c", "darwin")).toBe(join("/c", "recorte-venv", "bin", "python3"));
  });
});

describe("recorteCacheDir", () => {
  it("Mac en ~/.cache, Windows en LOCALAPPDATA", () => {
    expect(recorteCacheDir("darwin", {}, "/Users/a")).toBe(join("/Users/a", ".cache", "motor-contenido"));
    expect(recorteCacheDir("win32", { LOCALAPPDATA: "C:\\L" }, "C:\\U")).toBe(join("C:\\L", "motor-contenido"));
  });
});
