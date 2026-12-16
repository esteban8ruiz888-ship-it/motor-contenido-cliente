import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createFakeRunProcess } from "../../src/edit/fake-proc.ts";
import { describeSetup, runSetup, type SetupDeps } from "../../src/edit/model-setup.ts";
import { ModeloCatalogoSchema, venvPython, type ModeloEntry } from "../../src/edit/segmenter-onnx.ts";

const bytes = Buffer.from("modelo");
const sha = createHash("sha256").update(bytes).digest("hex");
const modnet: ModeloEntry = { id: "modnet", archivo: "modnet.onnx", url: "https://example.invalid/modnet.onnx", bytes: 25_000_000, sha256: sha, licencia: "Apache-2.0", fuente: "repo" };
const mediapipe: ModeloEntry = { id: "mediapipe", archivo: "selfie.tflite", url: "https://example.invalid/selfie.tflite", bytes: 300_000, sha256: sha, licencia: "Apache-2.0", fuente: "card" };

describe("describeSetup", () => {
  it("Mac con swiftc: no hay nada que descargar", () => {
    const t = describeSetup({ platform: "darwin", swiftcPresent: true, pythonPresent: true, entry: modnet });
    expect(t).toMatch(/No hay nada que descargar/);
    expect(t).not.toMatch(/¿Lo descargo\?/);
  });
  it("Mac sin swiftc: las herramientas de Apple o el camino ONNX, con tamaños y licencias", () => {
    const t = describeSetup({ platform: "darwin", swiftcPresent: false, pythonPresent: true, entry: modnet });
    for (const s of ["xcode-select --install", "1 GB", "Apache-2.0", "25 MB", "¿Lo descargo?"]) expect(t).toContain(s);
  });
  it("Windows: Python si falta, los paquetes y el modelo, con el total", () => {
    const t = describeSetup({ platform: "win32", swiftcPresent: false, pythonPresent: false, entry: modnet });
    for (const s of ["Python 3.12", "25 MB", "onnxruntime", "MIT", "60–70 MB", "Apache-2.0", "https://example.invalid/modnet.onnx", "100 MB", "¿Lo descargo?"]) expect(t).toContain(s);
  });
  it("MediaPipe: el paquete grande y el modelo pequeño", () => {
    const t = describeSetup({ platform: "win32", swiftcPresent: false, pythonPresent: true, entry: mediapipe });
    for (const s of ["mediapipe", "100 MB", "0,3 MB", "Apache-2.0", "¿Lo descargo?", "más tosco"]) expect(t).toContain(s);
  });
});

describe("runSetup", () => {
  let cache: string;
  beforeEach(async () => {
    cache = await mkdtemp(join(tmpdir(), "setup-"));
  });
  afterEach(() => rm(cache, { recursive: true, force: true }));

  const deps = (o: Partial<SetupDeps> & { answer?: boolean; payload?: Buffer } = {}) => {
    const steps: string[] = [];
    const fake = createFakeRunProcess((c) => {
      steps.push(c.args.includes("venv") ? "venv" : c.args.includes("pip") ? "pip" : "run");
    });
    const lines: string[] = [];
    const d: SetupDeps = {
      platform: "win32",
      swiftcPresent: false,
      pythonPresent: true,
      pythonBin: "py",
      cacheDir: cache,
      catalogo: { modelos: [modnet, mediapipe] },
      run: fake.run,
      ask: async () => (steps.push("ask"), o.answer ?? true),
      download: async (_url, dest) => {
        steps.push("download");
        await writeFile(dest, o.payload ?? bytes);
      },
      prepareVision: async () => (steps.push("compile"), "bin"),
      log: (l) => lines.push(l),
      ...o,
    };
    return { d, steps, lines, fake };
  };

  it("si la persona dice que no, no corre nada", async () => {
    const t = deps({ answer: false });
    expect((await runSetup(t.d)).estado).toBe("cancelado");
    expect(t.steps).toEqual(["ask"]);
    expect(t.fake.calls).toEqual([]);
  });
  it("si dice que sí: entorno privado, paquetes y descarga, en ese orden, y el modelo queda verificado", async () => {
    const t = deps();
    expect((await runSetup(t.d)).estado).toBe("listo");
    expect(t.steps).toEqual(["ask", "venv", "pip", "download"]);
    expect(t.fake.calls[0]).toEqual({ cmd: "py", args: ["-m", "venv", join(cache, "recorte-venv")] });
    expect(t.fake.calls[1]).toEqual({ cmd: venvPython(cache, "win32"), args: ["-m", "pip", "install", "onnxruntime==1.32.0", "numpy==2.5.5", "pillow==13.0.0"] });
    expect(readFileSync(join(cache, "modelos", "modnet.onnx"))).toEqual(bytes);
    expect(t.lines.join("\n")).toContain("¿Lo descargo?");
  });
  it("MediaPipe también instala versiones fijas", async () => {
    const t = deps({ modelo: "mediapipe" });
    expect((await runSetup(t.d)).estado).toBe("listo");
    expect(t.fake.calls[1]!.args).toEqual(["-m", "pip", "install", "mediapipe==1.3.0", "numpy==2.5.5", "pillow==13.0.0"]);
    // Every package carries its exact version: the same install on every computer.
    expect(t.fake.calls[1]!.args.slice(3).every((p) => /^[a-z]+==\d+(\.\d+)+$/.test(p))).toBe(true);
  });
  it("si el archivo no coincide, lo borra y lo dice", async () => {
    const t = deps({ payload: Buffer.from("otra cosa") });
    await expect(runSetup(t.d)).rejects.toThrow(/no coincide/);
    expect(existsSync(join(cache, "modelos", "modnet.onnx"))).toBe(false);
    expect(readdirSync(join(cache, "modelos"))).toEqual([]);
  });
  it("un modelo sin confirmar no se descarga ni se pregunta", async () => {
    const t = deps({ catalogo: { modelos: [{ ...modnet, sha256: null }] } });
    const r = await runSetup(t.d);
    expect(r.estado).toBe("sin-confirmar");
    expect(t.steps).toEqual([]);
    expect(t.lines.join(" ")).toMatch(/falta confirmar el modelo/);
  });
  it("sin Python no descarga nada: dice cómo instalarlo", async () => {
    const t = deps({ pythonPresent: false });
    expect((await runSetup(t.d)).estado).toBe("falta-python");
    expect(t.steps).toEqual([]);
  });
  it("en un Mac con swiftc solo compila, sin preguntar ni descargar", async () => {
    const t = deps({ platform: "darwin", swiftcPresent: true });
    expect((await runSetup(t.d)).estado).toBe("listo");
    expect(t.steps).toEqual(["compile"]);
  });
});

describe("límites", () => {
  it("el catálogo del repo vale y no trae ningún modelo confirmado todavía", () => {
    const cat = ModeloCatalogoSchema.parse(JSON.parse(readFileSync("recorte-modelos.json", "utf8")));
    expect(cat.modelos.map((m) => m.id).sort()).toEqual(["mediapipe", "modnet"]);
    for (const m of cat.modelos) expect(m.sha256).toBeNull();
  });
  it("pnpm run edit nunca llega al código que descarga", () => {
    const files = [...readdirSync("src/edit").filter((f) => f.endsWith("-pass.ts")).map((f) => join("src/edit", f)), "src/cli/edit.ts"];
    for (const f of files) {
      const src = readFileSync(f, "utf8");
      expect(src, f).not.toMatch(/model-setup|recorte-preparar/);
    }
  });
  it("el único script nuevo es recorte:preparar", () => {
    const pkg = JSON.parse(readFileSync("package.json", "utf8"));
    expect(pkg.scripts["recorte:preparar"]).toBe("node --env-file-if-exists=.env src/cli/recorte-preparar.ts");
  });
  it("ningún archivo de recorte nombra a RVM ni a las skills de terceros", () => {
    for (const f of ["src/edit/segmenter-vision.ts", "src/edit/segmenter-onnx.ts", "src/edit/model-setup.ts", "native/macos/segmentar-persona.swift", "scripts/segmentar_onnx.py", "src/cli/recorte-preparar.ts"]) {
      expect(readFileSync(f, "utf8"), f).not.toMatch(/rvm|robustvideomatting|\.claude\/skills/i);
    }
  });
});
