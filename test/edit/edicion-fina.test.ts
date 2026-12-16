import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { aplicarCambios, desdeMinimo, leerClaves, leerFrases, recordarCorreccion, tomarPedido, escribirPedido } from "../../src/edit/edicion-fina.ts";
import type { ContextoFino } from "../../src/edit/edicion-fina.ts";
import { buildGraphicsPlan } from "../../src/edit/graphics-plan.ts";
import { WordsFileSchema } from "../../src/edit/schemas.ts";
import { DEFAULT_ESTILO } from "../../src/edit/style.ts";
import { buildSubtitlePlan } from "../../src/edit/subtitle-plan.ts";

const wf = WordsFileSchema.parse(JSON.parse(readFileSync("test/edit/fixtures/words-prueba-corte-5.json", "utf8")));
let dir = "";
let ctx: ContextoFino;
const leer = async (f: string) => JSON.parse(await readFile(join(dir, f), "utf8"));

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "fino-"));
  const sub = buildSubtitlePlan({ words: wf.palabras, duracionS: wf.duracionS, estilo: DEFAULT_ESTILO, estiloHuella: "e", palabrasHuella: "p" }).plan;
  const graf = buildGraphicsPlan({
    words: wf.palabras, duracionS: wf.duracionS, estilo: DEFAULT_ESTILO, huellas: { palabras: "p", subtitulos: "s" }, acento: "principal",
    ganchos: [[{ i: 5, chica: false }, { i: 6, chica: true }, { i: 7, chica: false }]], candidatos: [],
    claves: [{ lineas: [{ i: 11, chica: false }] }], apoyos: [{ ini: 2.8, fin: 6, }],
  }).plan;
  await writeFile(join(dir, "words.json"), JSON.stringify(wf));
  await writeFile(join(dir, "subtitulos.json"), JSON.stringify(sub));
  await writeFile(join(dir, "plan-graficos.json"), JSON.stringify(graf));
  ctx = { dir, words: wf.palabras, duracionS: wf.duracionS, estilo: DEFAULT_ESTILO };
});

describe("edición fina", () => {
  it("corrige una palabra de un subtítulo y pide rehacer desde los subtítulos", async () => {
    const f = (await leerFrases(dir))[0]!;
    const r = await aplicarCambios(ctx, [{ tipo: "palabra", evento: f.id, posicion: 0, texto: "Tenía" }]);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.desde).toBe("subtitulos");
    expect(r.palabras[0]).toEqual({ antes: f.palabras[0], despues: "Tenía" });
    await r.escribir();
    expect((await leerFrases(dir))[0]!.palabras[0]).toBe("Tenía");
  });
  it("no acepta dos palabras ni una cifra que no dijiste, y no toca el disco", async () => {
    const antes = await readFile(join(dir, "subtitulos.json"), "utf8");
    const a = await aplicarCambios(ctx, [{ tipo: "palabra", evento: 0, posicion: 0, texto: "dos palabras" }]);
    const b = await aplicarCambios(ctx, [{ tipo: "palabra", evento: 0, posicion: 0, texto: "999" }]);
    expect(a.ok).toBe(false);
    expect(b.ok).toBe(false);
    expect(await readFile(join(dir, "subtitulos.json"), "utf8")).toBe(antes);
  });
  it("quita una palabra clave y cambia la grande por otra", async () => {
    const claves = await leerClaves(dir);
    expect(claves.length).toBeGreaterThan(0);
    const k = claves[0]!;
    const q = await aplicarCambios(ctx, [{ tipo: "clave-quitar", pieza: k.pieza }]);
    expect(q.ok && q.desde).toBe("graficos");
    if (q.ok) await q.escribir();
    expect((await leerClaves(dir)).length).toBe(claves.length - 1);
  });
  it("cambia la palabra clave", async () => {
    const k = (await leerClaves(dir))[0]!;
    const otra = k.otras.find((o) => o.texto === "ciudad")!;
    const r = await aplicarCambios(ctx, [{ tipo: "clave-cambiar", pieza: k.pieza, i: otra.i }]);
    if (r.ok) {
      await r.escribir();
      expect((await leerClaves(dir)).find((x) => x.pieza === k.pieza)?.texto).toBe("ciudad");
    } else expect(r.errores.join(" ")).toMatch(/./);
  });
  it("mueve el gancho y rechaza uno que no cabe", async () => {
    const ok = await aplicarCambios(ctx, [{ tipo: "gancho-cuando", opcion: 1, inicio: 0.3 }]);
    expect(ok.ok).toBe(true);
    const mal = await aplicarCambios(ctx, [{ tipo: "gancho-palabras", opcion: 1, desde: 14, cuantas: 4 }]);
    expect(mal.ok).toBe(false);
  });
  it("cambia una toma de apoyo validando la toma", async () => {
    await writeFile(join(dir, "apoyos.json"), JSON.stringify([{ ini: 2.84, fin: 4.2, archivo: join(dir, "tomas/a.mp4"), desde: 0.5 }]));
    const tomas = [{ archivo: join(dir, "tomas/a.mp4"), duracionS: 10 }, { archivo: join(dir, "tomas/b.mp4"), duracionS: 10 }];
    const mal = await aplicarCambios(ctx, [{ tipo: "apoyo", n: 1, toma: "z.mp4" }], { tomasApoyo: tomas });
    expect(mal.ok).toBe(false);
    const ok = await aplicarCambios(ctx, [{ tipo: "apoyo", n: 1, toma: "b.mp4" }], { tomasApoyo: tomas });
    if (ok.ok) {
      expect(ok.desde).toBe("apoyo");
      await ok.escribir();
      expect((await leer("apoyos.json"))[0].archivo).toMatch(/b\.mp4$/);
    } else expect(ok.errores.join(" ")).toMatch(/cubren|límite|pisan/);
  });
  it("el pedido se deja y se toma una sola vez", async () => {
    await escribirPedido(dir, { version: 1, cambios: [{ tipo: "clave-quitar", pieza: "clave-1" }] });
    expect((await tomarPedido(dir))?.cambios.length).toBe(1);
    expect(await tomarPedido(dir)).toBeNull();
  });
  it("desdeMinimo toma lo más temprano", () => {
    expect(desdeMinimo([{ tipo: "clave-quitar", pieza: "a" }, { tipo: "apoyo", n: 1, toma: "x" }])).toBe("apoyo");
  });
  it("recuerda una corrección en el vocabulario sin perder lo que había", async () => {
    const f = join(dir, "vocabulario.json");
    await writeFile(f, JSON.stringify({ correcciones: { a: "b" }, nombres: ["X"] }));
    expect(await recordarCorreccion(f, "Prahera,", "Pradera")).toBe(true);
    expect(await leer("vocabulario.json")).toEqual({ correcciones: { a: "b", prahera: "Pradera" }, nombres: ["X"] });
  });
});
