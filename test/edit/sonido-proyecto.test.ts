import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { aplicarSonidoAlEstilo, entradaDeSonido, esNombreDeMusica, leerSonidoDelProyecto, listarMusicaDelCliente, NIVEL_DB_POR_VOLUMEN, sonidoDeManifest } from "../../src/edit/sonido-proyecto.ts";
import { DEFAULT_ESTILO } from "../../src/edit/style.ts";

describe("sonidoDeManifest", () => {
  it("sin el bloque «sonido» no hay elección (el editor sigue como siempre)", () => {
    expect(sonidoDeManifest({ takes: [] })).toBeNull();
    expect(sonidoDeManifest(null)).toBeNull();
    expect(sonidoDeManifest({ sonido: 3 })).toBeNull();
  });
  it("lee música, volumen y efectos; lo que no entiende se ignora", () => {
    expect(sonidoDeManifest({ sonido: { musica: { modo: "archivo", archivo: "tema.mp3" }, volumen: "alta", efectos: false } })).toEqual({ musica: { modo: "archivo", archivo: "tema.mp3" }, volumen: "alta", efectos: false });
    expect(sonidoDeManifest({ sonido: { musica: { modo: "ninguna" } } })).toEqual({ musica: { modo: "ninguna" }, volumen: null, efectos: true });
    expect(sonidoDeManifest({ sonido: { musica: { modo: "rara" }, volumen: "ultra" } })).toEqual({ musica: { modo: "estilo" }, volumen: null, efectos: true });
  });
  it("un archivo con ruta o con extensión que no es de audio no vale", () => {
    expect(sonidoDeManifest({ sonido: { musica: { modo: "archivo", archivo: "../x.mp3" } } })?.musica).toEqual({ modo: "estilo" });
    expect(sonidoDeManifest({ sonido: { musica: { modo: "archivo", archivo: "a/b.mp3" } } })?.musica).toEqual({ modo: "estilo" });
    expect(sonidoDeManifest({ sonido: { musica: { modo: "archivo", archivo: "notas.txt" } } })?.musica).toEqual({ modo: "estilo" });
  });
});

describe("esNombreDeMusica", () => {
  it("solo nombres simples con extensión de audio", () => {
    expect(esNombreDeMusica("Tema 1.MP3")).toBe(true);
    for (const malo of ["../a.mp3", "a/b.mp3", "a\\b.mp3", "..", ".oculto.mp3", "a.txt", "", "a\0.mp3"]) expect(esNombreDeMusica(malo)).toBe(false);
  });
});

describe("entradaDeSonido (lo que recibe la pasada de sonido)", () => {
  const carpeta = "/marca/recursos/musica";
  it("sin música: --sin-musica", () => expect(entradaDeSonido({ musica: { modo: "ninguna" }, volumen: null, efectos: true }, carpeta)).toEqual({ sinMusica: true }));
  it("un archivo del cliente: su ruta dentro de la carpeta", () =>
    expect(entradaDeSonido({ musica: { modo: "archivo", archivo: "tema.mp3" }, volumen: null, efectos: true }, carpeta)).toEqual({ musica: join(carpeta, "tema.mp3") }));
  it("la sintetizada y la del estilo olvidan una música elegida antes", () => {
    expect(entradaDeSonido({ musica: { modo: "sintetizada" }, volumen: null, efectos: true }, carpeta)).toEqual({ musica: "estilo" });
    expect(entradaDeSonido({ musica: { modo: "estilo" }, volumen: null, efectos: true }, carpeta)).toEqual({ musica: "estilo" });
  });
});

describe("aplicarSonidoAlEstilo", () => {
  const base = () => structuredClone(DEFAULT_ESTILO);
  it("Baja, Media y Alta caen dentro de lo permitido (10 a 14 dB bajo la voz)", () => {
    expect(NIVEL_DB_POR_VOLUMEN).toEqual({ baja: 14, media: 12, alta: 10 });
    for (const v of ["baja", "media", "alta"] as const) {
      const nivel = aplicarSonidoAlEstilo(base(), { musica: { modo: "estilo" }, volumen: v, efectos: true }).sonido.musica.nivelDb;
      expect(nivel).toBe(NIVEL_DB_POR_VOLUMEN[v]);
      expect(nivel).toBeGreaterThanOrEqual(10);
      expect(nivel).toBeLessThanOrEqual(14);
    }
  });
  it("sin volumen elegido deja el del estilo; no toca el estilo original", () => {
    const e = base();
    e.sonido.musica.nivelDb = 11;
    const r = aplicarSonidoAlEstilo(e, { musica: { modo: "estilo" }, volumen: null, efectos: true });
    expect(r.sonido.musica.nivelDb).toBe(11);
    aplicarSonidoAlEstilo(e, { musica: { modo: "estilo" }, volumen: "baja", efectos: true });
    expect(e.sonido.musica.nivelDb).toBe(11);
  });
  it("la sintetizada fuerza ese modo; los efectos apagados quitan cortes, gancho y cifra", () => {
    const r = aplicarSonidoAlEstilo(base(), { musica: { modo: "sintetizada" }, volumen: null, efectos: false });
    expect(r.sonido.musica.modo).toBe("sintetizada");
    expect(r.sonido.efectos.cortes.modo).toBe("ninguno");
    expect(r.sonido.efectos.gancho).toBe(false);
    expect(r.sonido.efectos.cifra).toBe(false);
  });
});

describe("carpeta de música del cliente", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "musica-"));
  });
  afterEach(() => rm(dir, { recursive: true, force: true }));

  it("lista solo audio, por orden de nombre; sin carpeta, lista vacía", async () => {
    await writeFile(join(dir, "b.mp3"), "x");
    await writeFile(join(dir, "A.wav"), "x");
    await writeFile(join(dir, "notas.txt"), "x");
    expect(await listarMusicaDelCliente(dir)).toEqual(["A.wav", "b.mp3"]);
    expect(await listarMusicaDelCliente(join(dir, "no-existe"))).toEqual([]);
  });

  it("lee la elección del manifest.json de un proyecto", async () => {
    await writeFile(join(dir, "manifest.json"), JSON.stringify({ takes: [], sonido: { musica: { modo: "ninguna" } } }));
    expect(await leerSonidoDelProyecto(dir)).toEqual({ musica: { modo: "ninguna" }, volumen: null, efectos: true });
    expect(await leerSonidoDelProyecto(join(dir, "nada"))).toBeNull();
  });
});
