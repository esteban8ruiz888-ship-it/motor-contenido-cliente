import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { resolveCamaraDeLado, resolveTake, resolveTomasTipos } from "../../src/edit/take.ts";

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((r) => rm(r, { recursive: true, force: true })));
});

async function setup(manifest?: string) {
  const root = await mkdtemp(join(tmpdir(), "take-"));
  roots.push(root);
  const outRoot = join(root, "out");
  await mkdir(join(outRoot, "g1"), { recursive: true });
  if (manifest !== undefined) await writeFile(join(outRoot, "g1", "manifest.json"), manifest);
  return { root, outRoot };
}

describe("resolveTake", () => {
  it("usa --toma cuando el archivo existe", async () => {
    const { root, outRoot } = await setup();
    const file = join(root, "toma.mov");
    await writeFile(file, "x");
    expect(await resolveTake({ scriptId: "g1", outRoot, tomaArg: file })).toEqual([file]);
  });
  it("avisa si --toma no existe", async () => {
    const { root, outRoot } = await setup();
    await expect(resolveTake({ scriptId: "g1", outRoot, tomaArg: join(root, "nada.mov") })).rejects.toThrow(/No encuentro la toma/);
  });
  it("toma la única toma del manifiesto", async () => {
    const { outRoot } = await setup(JSON.stringify({ takes: [{ path: "t/a.mp4", sizeBytes: 1 }] }));
    expect(await resolveTake({ scriptId: "g1", outRoot })).toEqual(["t/a.mp4"]);
  });
  it("sin tomas en el manifiesto pide --toma", async () => {
    const { outRoot } = await setup(JSON.stringify({ takes: [] }));
    await expect(resolveTake({ scriptId: "g1", outRoot })).rejects.toThrow(/No hay una toma/);
  });
  it("sin manifiesto pide --toma", async () => {
    const { outRoot } = await setup();
    await expect(resolveTake({ scriptId: "g1", outRoot })).rejects.toThrow(/No hay una toma/);
  });
  it("con varias tomas las devuelve en el orden del manifiesto", async () => {
    const { outRoot } = await setup(JSON.stringify({ takes: [{ path: "b.mp4" }, { path: "a.mp4" }, { path: "c.mp4" }] }));
    expect(await resolveTake({ scriptId: "g1", outRoot })).toEqual(["b.mp4", "a.mp4", "c.mp4"]);
  });
  it("--toma manda sobre el manifiesto aunque tenga varias tomas", async () => {
    const { root, outRoot } = await setup(JSON.stringify({ takes: [{ path: "a.mp4" }, { path: "b.mp4" }] }));
    const file = join(root, "toma.mov");
    await writeFile(file, "x");
    expect(await resolveTake({ scriptId: "g1", outRoot, tomaArg: file })).toEqual([file]);
  });
  it("un manifiesto que no es JSON da un mensaje en español", async () => {
    const { outRoot } = await setup("{ no es json");
    const err = await resolveTake({ scriptId: "g1", outRoot }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
    expect(err).not.toBeInstanceOf(SyntaxError);
    expect((err as Error).message).toMatch(/manifest/i);
  });
});

describe("resolveTomasTipos", () => {
  it("lee el tipo que el manifiesto fuerza para cada toma", async () => {
    const { outRoot } = await setup(JSON.stringify({ takes: [{ path: "t/a.mp4" }, { path: "t/b.mp4", tipo: "apoyo" }, { path: "t/c.mp4", tipo: "hablando" }] }));
    expect(await resolveTomasTipos({ scriptId: "g1", outRoot })).toEqual({ "t/b.mp4": "apoyo", "t/c.mp4": "hablando" });
  });
  it("sin manifiesto, o con --toma, no fuerza nada", async () => {
    const { outRoot } = await setup();
    expect(await resolveTomasTipos({ scriptId: "g1", outRoot })).toEqual({});
  });
  it("un tipo que no existe se rechaza con un mensaje claro", async () => {
    const { outRoot } = await setup(JSON.stringify({ takes: [{ path: "t/a.mp4", tipo: "otra" }] }));
    await expect(resolveTomasTipos({ scriptId: "g1", outRoot })).rejects.toThrow(/«hablando» o «apoyo»/);
  });
});

describe("resolveCamaraDeLado", () => {
  it("lee el ajuste del proyecto y el de cada toma (por nombre de archivo)", async () => {
    const { outRoot } = await setup(JSON.stringify({ camaraDeLado: "si", takes: [{ path: "/x/t/a.mp4" }, { path: "t\\b.mp4", camaraDeLado: "no" }] }));
    expect(await resolveCamaraDeLado({ scriptId: "g1", outRoot })).toEqual({ defecto: "si", porToma: { "b.mp4": "no" } });
  });
  it("«encajar» vale para el proyecto y para cada toma; los valores de antes siguen igual", async () => {
    const { outRoot } = await setup(JSON.stringify({ camaraDeLado: "encajar", takes: [{ path: "t/a.mp4", camaraDeLado: "si" }, { path: "t/b.mp4", camaraDeLado: "encajar" }, { path: "t/c.mp4", camaraDeLado: "auto" }] }));
    expect(await resolveCamaraDeLado({ scriptId: "g1", outRoot })).toEqual({ defecto: "encajar", porToma: { "a.mp4": "si", "b.mp4": "encajar" } });
  });
  it("sin manifiesto o sin ajuste es auto", async () => {
    const a = await setup();
    expect(await resolveCamaraDeLado({ scriptId: "g1", outRoot: a.outRoot })).toEqual({ defecto: "auto", porToma: {} });
    const b = await setup(JSON.stringify({ takes: [{ path: "t/a.mp4" }] }));
    expect(await resolveCamaraDeLado({ scriptId: "g1", outRoot: b.outRoot })).toEqual({ defecto: "auto", porToma: {} });
  });
  it("un valor que no existe se rechaza con un mensaje claro", async () => {
    const { outRoot } = await setup(JSON.stringify({ camaraDeLado: "quizás", takes: [] }));
    await expect(resolveCamaraDeLado({ scriptId: "g1", outRoot })).rejects.toThrow(/camaraDeLado.*«auto», «si», «no» o «encajar»/);
  });
});

describe("resolveTake: un proyecto restaurado con otro nombre", () => {
  it("una ruta que apunta a la carpeta de OTRO proyecto de out/edit se lee de la carpeta de este", async () => {
    const { outRoot } = await setup(JSON.stringify({ takes: [{ path: "PLACEHOLDER" }] }));
    await mkdir(join(outRoot, "g1", "tomas"), { recursive: true });
    await mkdir(join(outRoot, "otro", "tomas"), { recursive: true });
    await writeFile(join(outRoot, "g1", "tomas", "toma-1.mp4"), "x");
    await writeFile(join(outRoot, "otro", "tomas", "toma-1.mp4"), "y");
    await writeFile(join(outRoot, "g1", "manifest.json"), JSON.stringify({ takes: [{ path: join(outRoot, "otro", "tomas", "toma-1.mp4") }] }));
    expect(await resolveTake({ scriptId: "g1", outRoot })).toEqual([join(outRoot, "g1", "tomas", "toma-1.mp4")]);
  });
  it("una ruta fuera de out/edit (por ejemplo una carpeta del usuario) se deja como está", async () => {
    const { root, outRoot } = await setup();
    const fuera = join(root, "mis-videos", "a.mp4");
    await writeFile(join(outRoot, "g1", "manifest.json"), JSON.stringify({ takes: [{ path: fuera }] }));
    expect(await resolveTake({ scriptId: "g1", outRoot })).toEqual([fuera]);
  });
});
