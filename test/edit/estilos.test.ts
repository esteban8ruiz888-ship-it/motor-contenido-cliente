import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  EstiloNoExisteError, EstiloNombreError, EstiloUsadoDanadoError, EstiloYaExisteError, chequearCambioDeEstilo, describeEstilosLista, estiloUsadoDe, guardarEstilo, huellasDe, listarEstilos,
  pasadasAfectadas, readEstiloUsado, resolverEstilo, slugEstilo, writeEstiloUsado,
} from "../../src/edit/estilos.ts";
import { newState } from "../../src/edit/state.ts";
import type { EditState } from "../../src/edit/schemas.ts";
import { DEFAULT_ESTILO, huellaOf, loadEstilo, parseEstilo } from "../../src/edit/style.ts";
import type { EstiloVideo } from "../../src/edit/style.ts";

const NOW = new Date("2026-12-09T10:00:00.000Z");
const HUELLA_PRIMER_CLIENTE = "73669ebfe84eb20247ea9e0a58bf042616fb00455349709322a36e637f253a54";
const clone = (): EstiloVideo => structuredClone(DEFAULT_ESTILO);

function estado(estados: Partial<Record<number, EditState["pasadas"][number]["estado"]>>): EditState {
  const s = newState({ scriptId: "v1", toma: { archivo: "t.mp4", duracionS: 10, ancho: 1080, alto: 1920, tieneAudio: true }, now: NOW });
  return { ...s, pasadas: s.pasadas.map((p) => ({ ...p, estado: estados[p.numero] ?? p.estado })) };
}

describe("slugEstilo", () => {
  it("limpia el nombre", () => {
    expect(slugEstilo("Calma Dorada")).toBe("calma-dorada");
    expect(slugEstilo("  Ñandú_Rápido  ")).toBe("nandu-rapido");
  });
  it.each(["", "..", "../x", "a/b", "C:\\x", "..\\x", "actual", "a".repeat(41), "!!!"])("rechaza «%s»", (n) => {
    expect(() => slugEstilo(n)).toThrow(EstiloNombreError);
  });
  it.each(["con", "CON", "nul", "aux", "prn", "Com1", "com9", "lpt1", "lpt9"])("rechaza el nombre reservado de Windows «%s» en todos los sistemas", (n) => {
    expect(() => slugEstilo(n)).toThrow(/Windows/);
  });
  it("acepta nombres que solo se parecen a los reservados", () => {
    expect(slugEstilo("consola")).toBe("consola");
    expect(slugEstilo("com10")).toBe("com10");
    expect(slugEstilo("aux-2")).toBe("aux-2");
  });
});

describe("pasadasAfectadas", () => {
  it("nada cambió: ninguna", () => {
    expect(pasadasAfectadas(DEFAULT_ESTILO, clone())).toEqual([]);
  });
  it("color de subtítulos → 3, 4, 5; zoom → 4, 5; bpm → 5; fps → 3, 4, 5", () => {
    const a = clone();
    a.subtitulos.color = "#FF0000";
    expect(pasadasAfectadas(DEFAULT_ESTILO, a)).toEqual([3, 4, 5]);
    const b = clone();
    b.graficos.zoomMaxPct = 3;
    expect(pasadasAfectadas(DEFAULT_ESTILO, b)).toEqual([4, 5]);
    const c = clone();
    c.sonido.musica.bpm = 128;
    expect(pasadasAfectadas(DEFAULT_ESTILO, c)).toEqual([5]);
    const d = clone();
    d.lienzo.fps = 60;
    expect(pasadasAfectadas(DEFAULT_ESTILO, d)).toEqual([3, 4, 5]);
  });
  it("el recorte: encenderlo o cambiar cómo se hace reabre desde la 2; apagado, sus números no importan", () => {
    const on = clone();
    on.recorte.activo = true;
    expect(pasadasAfectadas(DEFAULT_ESTILO, on)).toEqual([2, 3, 4, 5]);
    const off = clone();
    off.recorte.erosionPx = 3;
    expect(pasadasAfectadas(DEFAULT_ESTILO, off)).toEqual([]);
    const visible = structuredClone(on);
    visible.recorte.visibleMinimo = 0.5;
    expect(pasadasAfectadas(on, visible)).toEqual([4, 5]);
  });
});

describe("chequearCambioDeEstilo", () => {
  const usado = estiloUsadoDe("actual", DEFAULT_ESTILO, NOW);
  const rojo = clone();
  rojo.subtitulos.color = "#FF0000";
  const base = { usado, nombre: "calma", estilo: rojo, scriptId: "v1", pasadaPedida: undefined };

  it("subtítulos aprobados y otro estilo que los cambia: se detiene y dice qué se reabre", () => {
    const r = chequearCambioDeEstilo({ ...base, state: estado({ 1: "aprobada", 2: "omitida", 3: "aprobada", 4: "validada" }) });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.primera).toBe(3);
    expect(r.reabre).toEqual([3, 4]);
    expect(r.mensaje).toContain("--estilo calma --pasada 3");
    expect(r.mensaje).toContain("«actual»");
    expect(r.mensaje).toContain("--estilo actual");
    expect(r.mensaje).toContain("subtitulos.json");
  });
  it("--pasada igual o antes de la primera afectada es el sí de la persona; después, no", () => {
    const state = estado({ 1: "aprobada", 2: "omitida", 3: "aprobada", 4: "validada" });
    expect(chequearCambioDeEstilo({ ...base, state, pasadaPedida: 3 }).ok).toBe(true);
    expect(chequearCambioDeEstilo({ ...base, state, pasadaPedida: 1 }).ok).toBe(true);
    expect(chequearCambioDeEstilo({ ...base, state, pasadaPedida: 4 }).ok).toBe(false);
  });
  it("un cambio solo de sonido con la 5 pendiente pasa libre", () => {
    const e = clone();
    e.sonido.musica.bpm = 128;
    expect(chequearCambioDeEstilo({ ...base, estilo: e, state: estado({ 1: "aprobada", 3: "aprobada", 4: "aprobada" }) }).ok).toBe(true);
  });
  it("el mismo nombre con otros números (editado a mano) pasa: lo cuidan las pasadas", () => {
    expect(chequearCambioDeEstilo({ ...base, nombre: "actual", state: estado({ 1: "aprobada", 3: "aprobada" }) }).ok).toBe(true);
  });
  it("sin registro o sin estado pasa", () => {
    expect(chequearCambioDeEstilo({ ...base, usado: null, state: estado({ 3: "aprobada" }) }).ok).toBe(true);
    expect(chequearCambioDeEstilo({ ...base, state: null }).ok).toBe(true);
  });
  it("encender el recorte con la 2 omitida y la 3 aprobada se detiene en la 2", () => {
    const on = clone();
    on.recorte.activo = true;
    const r = chequearCambioDeEstilo({ ...base, estilo: on, state: estado({ 1: "aprobada", 2: "omitida", 3: "aprobada" }) });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.mensaje).toContain("--pasada 2");
  });
});

describe("archivos de estilos", () => {
  let root: string;
  let dir: string;
  let actual: string;
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "estilos-"));
    dir = join(root, "brand", "estilos");
    actual = join(root, "brand", "estilo-video.json");
    await mkdir(join(root, "brand"), { recursive: true });
    await writeFile(actual, `${JSON.stringify({ ...DEFAULT_ESTILO, mio: "clave extra" }, null, 2)}\n`);
  });
  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it("guardarEstilo crea la carpeta con los mismos bytes, no reescribe uno igual y no pisa uno distinto", async () => {
    const r1 = await guardarEstilo({ nombre: "Calma", desde: actual, dir, now: NOW, reemplazar: false });
    expect(r1).toEqual({ ruta: join(dir, "calma.json"), respaldo: null, igual: false });
    expect(await readFile(r1.ruta, "utf8")).toBe(await readFile(actual, "utf8"));
    expect((await guardarEstilo({ nombre: "calma", desde: actual, dir, now: NOW, reemplazar: false })).igual).toBe(true);
    const otro = join(root, "otro.json");
    const e = clone();
    e.subtitulos.color = "#FF0000";
    await writeFile(otro, JSON.stringify(e));
    await expect(guardarEstilo({ nombre: "calma", desde: otro, dir, now: NOW, reemplazar: false })).rejects.toThrow(EstiloYaExisteError);
    const r3 = await guardarEstilo({ nombre: "calma", desde: otro, dir, now: NOW, reemplazar: true });
    expect(r3.respaldo).toMatch(/calma\.anterior-.*\.json$/);
    expect(await readFile(r3.respaldo ?? "", "utf8")).toBe(await readFile(actual, "utf8"));
    expect(await readFile(r3.ruta, "utf8")).toBe(JSON.stringify(e));
  });

  it("un estilo inválido no se guarda", async () => {
    const malo = join(root, "malo.json");
    await writeFile(malo, JSON.stringify({ version: 1 }));
    await expect(guardarEstilo({ nombre: "malo", desde: malo, dir, now: NOW, reemplazar: false })).rejects.toThrow(/no es válido/);
    await expect(readdir(dir)).rejects.toThrow();
  });

  it("listarEstilos ignora copias y otros archivos, y muestra uno roto con su error", async () => {
    expect(await listarEstilos(dir)).toEqual([]);
    await guardarEstilo({ nombre: "calma", desde: actual, dir, now: NOW, reemplazar: false });
    await writeFile(join(dir, "calma.anterior-2026-12-09T10-00-00.json"), "{}");
    await writeFile(join(dir, "notas.txt"), "x");
    await writeFile(join(dir, "roto.json"), "{ no");
    const l = await listarEstilos(dir);
    expect(l.map((x) => [x.nombre, x.error === null])).toEqual([
      ["calma", true],
      ["roto", false],
    ]);
  });

  it("guardar un estilo y pasarse a él desde actual con lo mismo no reabre nada", async () => {
    const r = await guardarEstilo({ nombre: "prueba-uno", desde: actual, dir, now: NOW, reemplazar: false });
    const a = (await loadEstilo(actual)).estilo;
    const b = (await loadEstilo(r.ruta)).estilo;
    expect(pasadasAfectadas(a, b)).toEqual([]);
    const usado = estiloUsadoDe("actual", a, NOW);
    expect(chequearCambioDeEstilo({ usado, nombre: "prueba-uno", estilo: b, state: estado({ 1: "aprobada", 3: "aprobada", 4: "aprobada", 5: "aprobada" }), pasadaPedida: undefined, scriptId: "v1" }).ok).toBe(true);
  });

  describe("resolverEstilo", () => {
    const deps = () => ({ dir, actual, isFile: (p: string) => p === join(root, "suelto.json"), list: () => listarEstilos(dir) });
    beforeEach(async () => {
      await guardarEstilo({ nombre: "calma", desde: actual, dir, now: NOW, reemplazar: false });
    });
    it("una ruta, un nombre, actual y nada", async () => {
      expect(await resolverEstilo({ ...deps(), arg: "calma", recordado: null })).toEqual({ nombre: "calma", ruta: join(dir, "calma.json"), origen: "argumento" });
      expect(await resolverEstilo({ ...deps(), arg: "actual", recordado: "calma" })).toEqual({ nombre: "actual", ruta: actual, origen: "argumento" });
      expect(await resolverEstilo({ ...deps(), arg: undefined, recordado: null })).toEqual({ nombre: "actual", ruta: actual, origen: "actual" });
      expect(await resolverEstilo({ ...deps(), arg: undefined, recordado: "calma" })).toEqual({ nombre: "calma", ruta: join(dir, "calma.json"), origen: "recordado" });
      expect(await resolverEstilo({ ...deps(), arg: actual, recordado: null })).toMatchObject({ nombre: "actual", ruta: actual });
    });
    it("un nombre que no existe da un error con los nombres que hay, también si era el recordado", async () => {
      await expect(resolverEstilo({ ...deps(), arg: "nope", recordado: null })).rejects.toThrow(EstiloNoExisteError);
      await expect(resolverEstilo({ ...deps(), arg: "nope", recordado: null })).rejects.toThrow(/calma/);
      await expect(resolverEstilo({ ...deps(), arg: "nope", recordado: null })).rejects.toThrow(/estilo:guardar/);
      await expect(resolverEstilo({ ...deps(), arg: undefined, recordado: "borrado" })).rejects.toThrow(EstiloNoExisteError);
    });
    it("../x no se convierte en una ruta fuera de brand/estilos", async () => {
      await expect(resolverEstilo({ ...deps(), arg: "..", recordado: null })).rejects.toThrow();
    });
    it("una ruta que no existe es un error, nunca el estilo por defecto en silencio", async () => {
      await expect(resolverEstilo({ ...deps(), arg: "../x", recordado: null })).rejects.toThrow(/Revisa la ruta/);
      await expect(resolverEstilo({ ...deps(), arg: "C:\\x", recordado: null })).rejects.toThrow(EstiloNoExisteError);
      await expect(resolverEstilo({ ...deps(), arg: undefined, recordado: "../x" })).rejects.toThrow(/Revisa la ruta/);
      expect(await resolverEstilo({ ...deps(), arg: join(root, "suelto.json"), recordado: null })).toMatchObject({ nombre: "suelto" });
    });
  });

  it("estilo-usado.json: se escribe y se lee; ausente es null; dañado es un error simple", async () => {
    const v = join(root, "video");
    expect(await readEstiloUsado(v)).toBeNull();
    const u = estiloUsadoDe("calma", DEFAULT_ESTILO, NOW);
    await writeEstiloUsado(v, u);
    expect(await readEstiloUsado(v)).toEqual(u);
    expect(u.huellas).toEqual(huellasDe(DEFAULT_ESTILO));
    await writeFile(join(v, "estilo-usado.json"), "{");
    await expect(readEstiloUsado(v)).rejects.toThrow(EstiloUsadoDanadoError);
    await writeFile(join(v, "estilo-usado.json"), JSON.stringify({ version: 1 }));
    await expect(readEstiloUsado(v)).rejects.toThrow(/estilo-usado\.json está dañado/);
  });
});

describe("golden", () => {
  it("la huella de subtítulos del estilo de la marca no se movió", async () => {
    const parsed = parseEstilo(JSON.parse(await readFile("brand/estilo-video.json", "utf8")));
    expect(huellaOf(parsed)).toBe(HUELLA_PRIMER_CLIENTE);
  });
});

describe("los comandos de estilos (texto para la persona)", () => {
  it("--listar muestra actual, los guardados y uno roto con su motivo", () => {
    const l = describeEstilosLista([
      { nombre: "calma", ruta: "brand/estilos/calma.json", error: null },
      { nombre: "roto", ruta: "brand/estilos/roto.json", error: "no es un JSON válido" },
    ]);
    expect(l).toEqual([
      "- actual (brand/estilo-video.json, el de siempre)",
      "- calma",
      "- roto: no se puede usar (no es un JSON válido)",
      "Para usar uno en un video: pnpm run edit <id> --estilo <nombre>",
    ]);
  });
  it("los dos comandos nuevos existen y no hablan con Claude", async () => {
    const pkg = JSON.parse(await readFile("package.json", "utf8"));
    expect(pkg.scripts["estilo:guardar"]).toContain("src/cli/estilo-guardar.ts");
    expect(pkg.scripts["estilo:reglas"]).toContain("src/cli/estilo-reglas.ts");
    for (const f of ["src/cli/estilo-guardar.ts", "src/cli/estilo-reglas.ts"]) expect(await readFile(f, "utf8")).not.toMatch(/runner/i);
  });
});
