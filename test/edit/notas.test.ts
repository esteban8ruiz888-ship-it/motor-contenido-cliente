import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  NotaNoExisteError, NotasDanadasError, addNota, candidatasAReglas, decidirAjuste, descartar, emptyNotas, markApplied, notasParaPasada, readNotas, writeNotas,
} from "../../src/edit/notas.ts";
import type { AjusteGuardado, NotasFile } from "../../src/edit/notas.ts";

const T1 = new Date("2026-12-09T10:00:00.000Z");
const T2 = new Date("2026-12-09T10:05:00.000Z");
const T3 = new Date("2026-12-09T10:10:00.000Z");

const ajuste = (ruta: string, delta: number): AjusteGuardado => ({ ruta, delta, de: 56, a: 56 + delta, decision: "propuesto" });
const add = (f: NotasFile, texto: string, pasada: 1 | 3 | 4 | 5 | null, aj: AjusteGuardado | null = null, now = T1) =>
  addNota(f, { texto, pasada, ajuste: aj, motivo: pasada === null ? "no encaja" : null, now });

describe("notas de un video", () => {
  it("numera n1, n2… y no reusa un id descartado", () => {
    let f = add(emptyNotas(), "el gancho tapa mi barbilla", 4).file;
    f = add(f, "quita la muletilla este", 1).file;
    expect(f.notas.map((n) => n.id)).toEqual(["n1", "n2"]);
    f = descartar(f, "n2");
    f = add(f, "otra cosa", 4).file;
    expect(f.notas.map((n) => n.id)).toEqual(["n1", "n2", "n3"]);
    expect(f.notas[1]?.estado).toBe("descartada");
  });

  it("la misma nota dos veces (mayúsculas y espacios aparte) se guarda una vez", () => {
    const a = add(emptyNotas(), "El gancho  tapa mi barbilla", 4);
    const b = add(a.file, "  el GANCHO tapa mi barbilla ", 4);
    expect(b.repetida).toBe(true);
    expect(b.nota.id).toBe("n1");
    expect(b.file.notas).toHaveLength(1);
    expect(a.repetida).toBe(false);
  });

  it("dos ajustes sobre la misma ruta se reemplazan y notasParaPasada salta lo que no es texto", () => {
    let f = add(emptyNotas(), "más abajo", 4, ajuste("graficos.gancho.zona", 40)).file;
    f = add(f, "más arriba", 4, ajuste("graficos.gancho.zona", -40), T2).file;
    expect(f.notas[0]?.estado).toBe("reemplazada");
    expect(f.notas[0]?.reemplazadaPor).toBe("n2");
    f = add(f, "nota descartada", 4, null, T2).file;
    f = descartar(f, "n3");
    f = add(f, "nada que ver", null, null, T2).file;
    f = add(f, "el gancho más corto", 4, null, T3).file;
    f = add(f, "aceptado", 4, ajuste("graficos.zoomMaxPct", 1), T3).file;
    f = decidirAjuste(f, "n6", "aceptado", T3);
    expect(notasParaPasada(f, 4).map((n) => n.id)).toEqual(["n5"]);
  });

  it("decidirAjuste: aceptado queda aplicada; rechazado en 4 vuelve a ser texto; rechazado en 3 queda sin pasada", () => {
    let f = add(emptyNotas(), "gancho más abajo", 4, ajuste("graficos.gancho.zona", 40)).file;
    f = add(f, "subtítulos más grandes", 3, ajuste("subtitulos.tipografia.tamanoPx", 8)).file;
    f = add(f, "zoom más fuerte", 4, ajuste("graficos.zoomMaxPct", 1)).file;
    f = decidirAjuste(f, "n3", "aceptado", T2);
    expect(f.notas[2]?.estado).toBe("aplicada");
    expect(f.notas[2]?.ajuste?.decision).toBe("aceptado");
    expect(f.notas[2]?.aplicadaEn).toBe(T2.toISOString());
    f = decidirAjuste(f, "n1", "rechazado", T2);
    expect(f.notas[0]?.estado).toBe("pendiente");
    expect(notasParaPasada(f, 4).map((n) => n.id)).toEqual(["n1"]);
    f = decidirAjuste(f, "n2", "rechazado", T2);
    expect(f.notas[1]?.estado).toBe("sin-pasada");
    expect(f.notas[1]?.motivo).toMatch(/la decide el estilo/);
  });

  it("decidirAjuste sobre una nota que no existe o sin ajuste propuesto da un error simple", () => {
    const f = add(emptyNotas(), "texto", 4).file;
    expect(() => decidirAjuste(f, "n9", "aceptado", T2)).toThrow(NotaNoExisteError);
    expect(() => decidirAjuste(f, "n1", "aceptado", T2)).toThrow(/no tiene un cambio de estilo/);
  });

  it("una nota sin pasada queda sin-pasada y no es candidata a regla", () => {
    let f = add(emptyNotas(), "me gusta mucho", null).file;
    expect(f.notas[0]?.estado).toBe("sin-pasada");
    f = add(f, "gancho corto", 4).file;
    f = markApplied(f, ["n1", "n2"], T2);
    expect(f.notas[0]?.estado).toBe("sin-pasada");
    expect(candidatasAReglas(f).map((n) => n.id)).toEqual(["n2"]);
  });

  it("markApplied no toca una descartada; un ajuste aceptado no es candidato", () => {
    let f = add(emptyNotas(), "uno", 4).file;
    f = descartar(f, "n1");
    f = markApplied(f, ["n1"], T2);
    expect(f.notas[0]?.estado).toBe("descartada");
    f = add(f, "dos", 3, ajuste("subtitulos.tipografia.tamanoPx", 8)).file;
    f = decidirAjuste(f, "n2", "aceptado", T2);
    expect(candidatasAReglas(f)).toEqual([]);
  });

  it("notasParaPasada va de la más vieja a la más nueva y filtra por pasada", () => {
    let f = add(emptyNotas(), "primera", 4).file;
    f = add(f, "de cortes", 1).file;
    f = add(f, "segunda", 4, null, T2).file;
    f = markApplied(f, ["n1"], T2);
    expect(notasParaPasada(f, 4).map((n) => n.texto)).toEqual(["primera", "segunda"]);
    expect(notasParaPasada(f, 1).map((n) => n.texto)).toEqual(["de cortes"]);
  });
});

describe("notas.json en disco", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "notas-"));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("si no existe se lee vacío", async () => {
    expect(await readNotas(dir)).toEqual(emptyNotas());
  });

  it("escribe y vuelve a leer sin dejar .tmp", async () => {
    const f = add(emptyNotas(), "el gancho tapa mi barbilla", 4).file;
    await writeNotas(dir, f);
    expect(await readNotas(dir)).toEqual(f);
    expect((await readdir(dir)).filter((x) => x.endsWith(".tmp"))).toEqual([]);
  });

  it("un notas.json dañado da un error simple y no se toca", async () => {
    await writeFile(join(dir, "notas.json"), "{ esto no es json");
    await expect(readNotas(dir)).rejects.toThrow(NotasDanadasError);
    expect(await readFile(join(dir, "notas.json"), "utf8")).toBe("{ esto no es json");
    await writeFile(join(dir, "notas.json"), JSON.stringify({ version: 2 }));
    await expect(readNotas(dir)).rejects.toThrow(/notas\.json/);
  });
});
