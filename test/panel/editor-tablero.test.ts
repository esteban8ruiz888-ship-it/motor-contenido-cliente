import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { agruparTablero, columnaDe, duplicarProyecto, idDeCopia, type TarjetaTablero } from "../../src/panel/editor-tablero.ts";

describe("columnaDe", () => {
  it("sin nada hecho, el video está por editar", () => {
    expect(columnaDe({ corriendo: false, aprobado: false, tieneFinal: false })).toBe("por-editar");
  });
  it("mientras el editor trabaja, está editando (aunque ya estuviera aprobado)", () => {
    expect(columnaDe({ corriendo: true, aprobado: false, tieneFinal: false })).toBe("editando");
    expect(columnaDe({ corriendo: true, aprobado: true, tieneFinal: true })).toBe("editando");
  });
  it("con video final y sin aprobar, está para revisar", () => {
    expect(columnaDe({ corriendo: false, aprobado: false, tieneFinal: true })).toBe("para-revisar");
  });
  it("aprobado es terminado", () => {
    expect(columnaDe({ corriendo: false, aprobado: true, tieneFinal: true })).toBe("terminados");
  });
});

describe("agruparTablero", () => {
  const t = (id: string, columna: TarjetaTablero["columna"], actualizadoMs: number | null): TarjetaTablero => ({ id, nombre: id, columna, miniatura: null, actualizadoMs });
  it("reparte en las cuatro columnas y deja arriba lo más reciente", () => {
    const g = agruparTablero([t("a", "por-editar", 1), t("b", "por-editar", 5), t("c", "terminados", 2), t("d", "por-editar", null)]);
    expect(g["por-editar"].map((x) => x.id)).toEqual(["b", "a", "d"]);
    expect(g.terminados.map((x) => x.id)).toEqual(["c"]);
    expect(g.editando).toEqual([]);
    expect(g["para-revisar"]).toEqual([]);
  });
});

describe("idDeCopia", () => {
  it("usa el nombre con «copia» y busca uno libre", () => {
    expect(idDeCopia("Casa La Pradera", new Set())).toEqual({ id: "casa-la-pradera-copia", nombre: "Casa La Pradera (copia)" });
    expect(idDeCopia("Casa La Pradera", new Set(["casa-la-pradera-copia"]))).toEqual({ id: "casa-la-pradera-copia-2", nombre: "Casa La Pradera (copia 2)" });
    expect(idDeCopia("Casa La Pradera", new Set(["casa-la-pradera-copia", "casa-la-pradera-copia-2"])).id).toBe("casa-la-pradera-copia-3");
  });
});

describe("duplicarProyecto", () => {
  let raiz: string;
  const NOW = new Date("2026-12-15T10:00:00Z");
  beforeEach(async () => {
    raiz = await mkdtemp(join(tmpdir(), "tablero-"));
    const o = join(raiz, "casa");
    await mkdir(join(o, "tomas"), { recursive: true });
    await writeFile(join(o, "tomas", "toma-1-aaa.mp4"), "VIDEO1");
    await writeFile(join(o, "manifest.json"), JSON.stringify({ takes: [{ path: join(o, "tomas", "toma-1-aaa.mp4"), sizeBytes: 6, tipo: "apoyo" }, { path: "/otro/lado/x.mp4", sizeBytes: 1 }] }));
    await writeFile(join(o, "proyecto.json"), JSON.stringify({ nombre: "Casa", creado: "2026-01-01T00:00:00Z", idioma: "es" }));
    await writeFile(join(o, "estilo-proyecto.json"), '{"x":1}');
    await writeFile(join(o, "vocabulario.json"), '{"nombres":["La Pradera"]}');
    await writeFile(join(o, "FINAL.mp4"), "PESADO");
    await writeFile(join(o, "estado.json"), "{}");
    await writeFile(join(o, "cortado.mp4"), "PESADO");
    await writeFile(join(o, "aprobado.json"), "{}");
  });
  afterEach(() => rm(raiz, { recursive: true, force: true }));

  it("copia la configuración y las tomas, no los renders ni el avance", async () => {
    const r = await duplicarProyecto({ exportRoot: raiz, id: "casa", nombre: "Casa", now: NOW });
    expect(r).toEqual({ ok: true, id: "casa-copia" });
    const n = join(raiz, "casa-copia");
    expect(await readFile(join(n, "tomas", "toma-1-aaa.mp4"), "utf8")).toBe("VIDEO1");
    const manifest = JSON.parse(await readFile(join(n, "manifest.json"), "utf8"));
    expect(manifest.takes[0]).toEqual({ path: join(n, "tomas", "toma-1-aaa.mp4"), sizeBytes: 6, tipo: "apoyo" });
    expect(manifest.takes[1].path).toBe("/otro/lado/x.mp4");
    expect(JSON.parse(await readFile(join(n, "proyecto.json"), "utf8"))).toEqual({ nombre: "Casa (copia)", creado: NOW.toISOString(), idioma: "es" });
    expect(await readFile(join(n, "estilo-proyecto.json"), "utf8")).toBe('{"x":1}');
    expect(await readFile(join(n, "vocabulario.json"), "utf8")).toContain("La Pradera");
    for (const f of ["FINAL.mp4", "estado.json", "cortado.mp4", "aprobado.json"]) expect(await stat(join(n, f)).catch(() => null)).toBeNull();
  });

  it("el original queda intacto", async () => {
    await duplicarProyecto({ exportRoot: raiz, id: "casa", nombre: "Casa", now: NOW });
    expect(await readFile(join(raiz, "casa", "FINAL.mp4"), "utf8")).toBe("PESADO");
    expect(await readFile(join(raiz, "casa", "tomas", "toma-1-aaa.mp4"), "utf8")).toBe("VIDEO1");
  });

  it("una segunda copia no pisa la primera", async () => {
    await duplicarProyecto({ exportRoot: raiz, id: "casa", nombre: "Casa", now: NOW });
    expect(await duplicarProyecto({ exportRoot: raiz, id: "casa", nombre: "Casa", now: NOW })).toEqual({ ok: true, id: "casa-copia-2" });
  });

  it("un proyecto que no existe no se copia", async () => {
    expect(await duplicarProyecto({ exportRoot: raiz, id: "nada", nombre: "Nada", now: NOW })).toEqual({ ok: false });
  });
});
