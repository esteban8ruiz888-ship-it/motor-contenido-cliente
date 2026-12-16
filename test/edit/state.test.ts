import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  IMPLEMENTED_PASSES, InvalidTransitionError, approve, markGenerated, markValidated, newState, nextPass, passToApprove, planToApprove, readState, redo, skip, writeState,
} from "../../src/edit/state.ts";
import { removeFinalIfEquals, removeFinalIfOurs, wroteFinalVideo } from "../../src/edit/final-output.ts";

const NOW = new Date("2026-12-06T10:00:00.000Z");
const LATER = new Date("2026-12-06T11:00:00.000Z");
const toma = { archivo: "toma.mp4", duracionS: 10, ancho: 1080, alto: 1920, tieneAudio: true };
const gen = { now: NOW, archivos: ["cortado.mp4"], huellaPlan: null };
const val = { now: NOW, archivos: ["cortado.mp4"], huellaPlan: "abc", avisos: [] };
const fresh = () => newState({ scriptId: "s1", toma, now: NOW });
const states = (s: ReturnType<typeof fresh>) => s.pasadas.map((p) => p.estado);

describe("transiciones", () => {
  it("newState deja cinco pasadas pendientes", () => {
    expect(states(fresh())).toEqual(Array(5).fill("pendiente"));
    expect(fresh().pasadas[0]?.actualizado).toBeNull();
  });
  it("markGenerated marca la 1 y exige la anterior aprobada para las demás", () => {
    expect(markGenerated(fresh(), 1, gen).pasadas[0]?.estado).toBe("generada");
    expect(() => markGenerated(fresh(), 2, gen)).toThrow(InvalidTransitionError);
    const approved1 = approve(markValidated(markGenerated(fresh(), 1, gen), 1, val), 1, { now: NOW, huellaPlan: "abc" });
    expect(markGenerated(approved1, 2, gen).pasadas[1]?.estado).toBe("generada");
  });
  it("redo devuelve la pasada y las siguientes a pendiente", () => {
    let s = approve(markValidated(markGenerated(fresh(), 1, gen), 1, val), 1, { now: NOW, huellaPlan: "abc" });
    s = markValidated(markGenerated(s, 2, gen), 2, val);
    expect(states(redo(s, 1, LATER))).toEqual(Array(5).fill("pendiente"));
  });
  it("markGenerated reinicia las pasadas posteriores", () => {
    let s = approve(markValidated(markGenerated(fresh(), 1, gen), 1, val), 1, { now: NOW, huellaPlan: "abc" });
    s = markGenerated(s, 2, { ...gen, huellaPlan: "x", avisos: ["a"] });
    const again = markGenerated(redo(s, 1, NOW), 1, gen);
    expect(states(again).slice(1)).toEqual(Array(4).fill("pendiente"));
    expect(again.pasadas[1]?.archivos).toEqual([]);
  });
  it("markValidated exige generada", () => {
    expect(() => markValidated(fresh(), 1, val)).toThrow(InvalidTransitionError);
    const v = markValidated(markGenerated(fresh(), 1, gen), 1, val);
    expect(markValidated(v, 1, val).pasadas[0]?.estado).toBe("validada");
  });
  it("approve exige validada y la misma huella", () => {
    expect(() => approve(markGenerated(fresh(), 1, gen), 1, { now: NOW, huellaPlan: "abc" })).toThrow(/validada/);
    const v = markValidated(markGenerated(fresh(), 1, gen), 1, val);
    expect(() => approve(v, 1, { now: NOW, huellaPlan: "otra" })).toThrow(/plan cambió/);
    expect(approve(v, 1, { now: NOW, huellaPlan: "abc" }).pasadas[0]?.estado).toBe("aprobada");
  });
  it("no muta el estado recibido y fecha lo tocado", () => {
    const s = fresh();
    const before = structuredClone(s);
    const out = markGenerated(s, 1, { ...gen, now: LATER });
    expect(s).toEqual(before);
    expect(out.actualizado).toBe(LATER.toISOString());
    expect(out.pasadas[0]?.actualizado).toBe(LATER.toISOString());
  });
});

describe("estado.json", () => {
  let dir: string;
  beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), "estado-")); });
  afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

  it("escribe y lee lo mismo, sin dejar .tmp", async () => {
    const s = markGenerated(fresh(), 1, gen);
    await writeState(join(dir, "sub"), s);
    expect(await readState(join(dir, "sub"))).toEqual(s);
    expect((await readdir(join(dir, "sub"))).filter((f) => f.endsWith(".tmp"))).toEqual([]);
  });
  it("sin archivo devuelve null", async () => expect(await readState(dir)).toBeNull());
  it("un archivo dañado da un error claro", async () => {
    await writeFile(join(dir, "estado.json"), "{ no es json");
    await expect(readState(dir)).rejects.toThrow(/dañado/);
    await writeFile(join(dir, "estado.json"), JSON.stringify({ version: 1 }));
    await expect(readState(dir)).rejects.toThrow(/dañado/);
  });
});

describe("pasada omitida", () => {
  const approved1 = () => approve(markValidated(markGenerated(fresh(), 1, gen), 1, val), 1, { now: NOW, huellaPlan: "abc" });
  const aviso = "La pasada 2 todavía no existe.";
  const skipped2 = () => skip(approved1(), 2, { now: LATER, aviso });
  const with3Validated = () => markValidated(markGenerated(skipped2(), 3, gen), 3, val);

  it("skip deja la pasada en omitida con su aviso y no toca las demás", () => {
    const s = skipped2();
    expect(s.pasadas[1]?.estado).toBe("omitida");
    expect(s.pasadas[1]?.avisos).toEqual([aviso]);
    expect(s.pasadas[1]?.actualizado).toBe(LATER.toISOString());
    expect(states(s)).toEqual(["aprobada", "omitida", "pendiente", "pendiente", "pendiente"]);
  });
  it("no se puede omitir sin la anterior aprobada ni la primera pasada", () => {
    expect(() => skip(fresh(), 2, { now: NOW, aviso })).toThrow(InvalidTransitionError);
    expect(() => skip(approved1(), 1, { now: NOW, aviso })).toThrow(InvalidTransitionError);
    expect(() => skip(markGenerated(approved1(), 2, gen), 2, { now: NOW, aviso })).toThrow(InvalidTransitionError);
  });
  it("skip no muta el estado recibido", () => {
    const s = approved1();
    const copy = JSON.stringify(s);
    skip(s, 2, { now: LATER, aviso });
    expect(JSON.stringify(s)).toBe(copy);
  });
  it("la pasada 3 se puede generar con la 2 omitida, pero no con la 2 pendiente", () => {
    expect(with3Validated().pasadas[2]?.estado).toBe("validada");
    expect(() => markGenerated(approved1(), 3, gen)).toThrow(/pasada 2/);
  });
  it("redo de la 1 lo vuelve todo pendiente; redo de la 3 deja la 2 omitida", () => {
    expect(states(redo(with3Validated(), 1, LATER))).toEqual(Array(5).fill("pendiente"));
    expect(states(redo(with3Validated(), 3, LATER))).toEqual(["aprobada", "omitida", "pendiente", "pendiente", "pendiente"]);
  });
  it("nextPass y passToApprove miran las pasadas que existen; una omitida no se vuelve a pedir", () => {
    expect(IMPLEMENTED_PASSES).toEqual([1, 2, 3, 4, 5]);
    expect(nextPass(fresh())).toBe(1);
    expect(nextPass(approved1())).toBe(2);
    expect(nextPass(skipped2())).toBe(3);
    const done = approve(with3Validated(), 3, { now: NOW, huellaPlan: "abc" });
    expect(nextPass(done)).toBe(4);
    const all4 = approve(markValidated(markGenerated(done, 4, gen), 4, val), 4, { now: NOW, huellaPlan: "abc" });
    expect(nextPass(all4)).toBe(5);
    const val5 = markValidated(markGenerated(all4, 5, gen), 5, val);
    expect(passToApprove(val5)).toBe(5);
    const all = approve(val5, 5, { now: NOW, huellaPlan: "abc" });
    expect(nextPass(all)).toBeNull();
    expect(states(redo(all, 4, LATER)).slice(3)).toEqual(["pendiente", "pendiente"]);
    const val4 = markValidated(markGenerated(done, 4, gen), 4, val);
    expect(() => markGenerated(val4, 5, gen)).toThrow(InvalidTransitionError);
    expect(() => markGenerated(val4, 5, gen)).toThrow("Primero aprueba la pasada 4");
    expect(passToApprove(fresh())).toBeNull();
    expect(passToApprove(markValidated(markGenerated(fresh(), 1, gen), 1, val))).toBe(1);
    expect(passToApprove(with3Validated())).toBe(3);
    expect(passToApprove(done)).toBeNull();
  });
  it("planToApprove es 4 solo con el plan de gráficos generado y los subtítulos aprobados", () => {
    const done3 = approve(with3Validated(), 3, { now: NOW, huellaPlan: "abc" });
    const plan4 = markGenerated(done3, 4, gen);
    expect(planToApprove(plan4)).toBe(4);
    expect(passToApprove(plan4)).toBeNull();
    expect(planToApprove(done3)).toBeNull();
    expect(planToApprove(with3Validated())).toBeNull();
    const val4 = markValidated(plan4, 4, val);
    expect(planToApprove(val4)).toBeNull();
    expect(passToApprove(val4)).toBe(4);
  });
  it("wroteFinalVideo mira las pasadas 3 y 4", () => {
    const done3 = approve(with3Validated(), 3, { now: NOW, huellaPlan: "abc" });
    expect(wroteFinalVideo(done3)).toBe(false);
    const val4 = markValidated(markGenerated(done3, 4, gen), 4, val);
    const ap4 = approve(val4, 4, { now: NOW, huellaPlan: "abc", archivos: ["graficado.mp4", "FINAL.mp4"] });
    expect(wroteFinalVideo(ap4)).toBe(true);
  });
});

describe("FINAL.mp4 de la herramienta", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "final-"));
  });
  afterEach(() => rm(dir, { recursive: true, force: true }));
  const fresh5 = () => newState({ scriptId: "s1", toma, now: NOW });
  const withFinal = (n: number) => {
    const s = fresh5();
    return { ...s, pasadas: s.pasadas.map((p) => (p.numero === n ? { ...p, estado: "aprobada" as const, archivos: ["FINAL.mp4"] } : p)) };
  };

  it("removeFinalIfEquals borra FINAL.mp4 solo si es igual al video", async () => {
    await writeFile(join(dir, "graficado.mp4"), "g");
    await writeFile(join(dir, "subtitulado.mp4"), "s");
    await writeFile(join(dir, "FINAL.mp4"), "s");
    await removeFinalIfEquals(dir, join(dir, "graficado.mp4"));
    expect(await readdir(dir)).toContain("FINAL.mp4");
    await writeFile(join(dir, "FINAL.mp4"), "g");
    await removeFinalIfEquals(dir, join(dir, "graficado.mp4"));
    expect(await readdir(dir)).not.toContain("FINAL.mp4");
    await removeFinalIfEquals(dir, join(dir, "graficado.mp4"));
  });

  it("removeFinalIfOurs borra un FINAL.mp4 de la pasada 4 y respeta uno ajeno", async () => {
    await writeFile(join(dir, "FINAL.mp4"), "x");
    await removeFinalIfOurs(dir, fresh5());
    expect(await readdir(dir)).toContain("FINAL.mp4");
    await removeFinalIfOurs(dir, withFinal(4));
    expect(await readdir(dir)).not.toContain("FINAL.mp4");
  });
});
