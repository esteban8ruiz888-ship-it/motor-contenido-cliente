import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { ENTRADAS_CORTE_JSON, cambiosDeEntradas, entradasDeCorte, enumerar, escribirEntradasDeCorte, leerEntradasDeCorte } from "../../src/edit/huella-entradas.ts";

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((r) => rm(r, { recursive: true, force: true })));
});

async function proyecto(manifest: unknown = { takes: [] }) {
  const outRoot = await mkdtemp(join(tmpdir(), "huella-"));
  roots.push(outRoot);
  const dir = join(outRoot, "casa");
  await mkdir(join(dir, "tomas"), { recursive: true });
  const a = join(dir, "tomas", "toma-1-aa.mp4");
  const b = join(dir, "tomas", "toma-2-bb.mp4");
  await writeFile(a, "aaaa");
  await writeFile(b, "bb");
  const manifiesto = async (m: unknown) => writeFile(join(dir, "manifest.json"), JSON.stringify(m));
  await manifiesto(manifest);
  const huella = (extra: Partial<Parameters<typeof entradasDeCorte>[0]> = {}) => entradasDeCorte({ dir, scriptId: "casa", outRoot, tomas: [a, b], idioma: "es", modelo: "ggml-small.bin", ...extra });
  return { outRoot, dir, a, b, manifiesto, huella };
}

describe("entradasDeCorte", () => {
  it("las mismas entradas dan la misma huella, y se guarda y se lee junto al plan", async () => {
    const p = await proyecto();
    const e = await p.huella();
    expect(await p.huella()).toEqual(e);
    expect(await leerEntradasDeCorte(p.dir)).toBeNull();
    await escribirEntradasDeCorte(p.dir, e);
    expect(ENTRADAS_CORTE_JSON).toBe("plan-cortes.entradas.json");
    expect(await leerEntradasDeCorte(p.dir)).toEqual(e);
    expect(cambiosDeEntradas(await leerEntradasDeCorte(p.dir), await p.huella())).toEqual([]);
  });

  it("marcar una toma como «Casa» cambia la huella y dice que cambiaron las marcas, nada más", async () => {
    const p = await proyecto({ takes: [] });
    const antes = await p.huella();
    await p.manifiesto({ takes: [{ path: p.a, tipo: "hablando" }, { path: p.b, tipo: "apoyo" }] });
    expect(cambiosDeEntradas(antes, await p.huella())).toEqual(["lo que marcaste como «Hablando» o «Casa»"]);
  });

  it("cada entrada se nota por separado: tomas, cámara de lado, nombres, idioma, modelo y lienzo", async () => {
    const p = await proyecto({ takes: [{ path: "x" }] });
    const antes = await p.huella();
    expect(cambiosDeEntradas(antes, await p.huella({ tomas: [p.a] }))).toEqual(["las tomas"]);
    expect(cambiosDeEntradas(antes, await p.huella({ tomas: [p.b, p.a] }))).toEqual(["las tomas"]);
    expect(cambiosDeEntradas(antes, await p.huella({ idioma: "en" }))).toEqual(["el idioma de la voz"]);
    expect(cambiosDeEntradas(antes, await p.huella({ modelo: "ggml-base.bin" }))).toEqual(["el idioma de la voz"]);
    expect(cambiosDeEntradas(antes, await p.huella({ lienzo: { ancho: 1080, alto: 1920, fps: 30 } }))).toEqual(["el tamaño del video del estilo"]);
    await writeFile(join(p.dir, "vocabulario.json"), JSON.stringify({ nombres: ["La Pradera", "Ruitoque"] }));
    expect(cambiosDeEntradas(antes, await p.huella())).toEqual(["los nombres propios"]);
    await p.manifiesto({ takes: [{ path: p.a, camaraDeLado: "si" }] });
    expect(cambiosDeEntradas(antes, await p.huella())).toEqual(["la respuesta a «¿grabaste con la cámara de lado?»", "los nombres propios"]);
  });

  it("una toma reemplazada por otro archivo con el mismo nombre (otro tamaño) cuenta como cambio", async () => {
    const p = await proyecto();
    const antes = await p.huella();
    await writeFile(p.a, "otro contenido más largo");
    expect(cambiosDeEntradas(antes, await p.huella())).toEqual(["las tomas"]);
  });

  it("el mismo proyecto en otra carpeta (restaurado con otro nombre) conserva la huella", async () => {
    const p = await proyecto({ takes: [] });
    const q = await proyecto({ takes: [] });
    expect((await p.huella()).huella).toBe((await q.huella()).huella);
  });

  it("sin huella guardada no hay cambios que decir; un archivo dañado se lee como que no hay", async () => {
    const p = await proyecto();
    expect(cambiosDeEntradas(null, await p.huella())).toEqual([]);
    await writeFile(join(p.dir, ENTRADAS_CORTE_JSON), "{ roto");
    expect(await leerEntradasDeCorte(p.dir)).toBeNull();
  });

  it("enumerar junta en español", () => {
    expect(enumerar([])).toBe("");
    expect(enumerar(["a"])).toBe("a");
    expect(enumerar(["a", "b"])).toBe("a y b");
    expect(enumerar(["a", "b", "c"])).toBe("a, b y c");
  });
});
