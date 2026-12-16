import { copyFile, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { EditConfig } from "../../src/edit/config.ts";
import { estiloUsadoDe, readEstiloUsado, writeEstiloUsado } from "../../src/edit/estilos.ts";
import {
  CambioDeEstiloError, comandoNota, crearNotasProvider, describeAjusteAceptado, describeNotaResultado, decidirAjusteDeNota, describeNotas, elegirEstilo, planNotaReopen, quitarNota, registrarEstiloUsado, registrarNota,
  reemplazarNumeros,
} from "../../src/edit/nota-flow.ts";
import { addNota, notasParaPasada, readNotas, writeNotas, NotaNoExisteError } from "../../src/edit/notas.ts";
import type { EditState, Pass } from "../../src/edit/schemas.ts";
import { newState, writeState } from "../../src/edit/state.ts";
import { DEFAULT_ESTILO, parseEstilo } from "../../src/edit/style.ts";
import { sha256Hex } from "../../src/edit/subtitle-plan.ts";
import type { RunJsonArgs } from "../../src/runner/runner.ts";

const NOW = new Date("2026-12-09T15:00:00.000Z");
const PLAN = `${JSON.stringify({ version: 1, piezas: [] }, null, 2)}\n`;

let root: string;
let dir: string;
let config: EditConfig;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "nota-flow-"));
  dir = join(root, "out", "v1");
  await mkdir(join(root, "brand"), { recursive: true });
  await copyFile("brand/estilo-video.json", join(root, "brand", "estilo-video.json"));
  config = {
    ffmpegBin: "ffmpeg", ffprobeBin: "ffprobe", whisperBin: "w", modelPath: "m", language: "es", outRoot: join(root, "out"), tmpDir: join(root, "tmp"),
    dtwPreset: null, estiloPath: join(root, "brand", "estilo-video.json"), fontRoots: [], hyperframesBin: undefined,
  };
});
afterEach(() => rm(root, { recursive: true, force: true }));

type Estado = Pass["estado"];
async function conEstado(estados: Estado[], plan: string | null = PLAN, huella: string | null = plan ? sha256Hex(plan) : null): Promise<EditState> {
  const s = newState({ scriptId: "v1", toma: { archivo: "t.mp4", duracionS: 10, ancho: 1080, alto: 1920, tieneAudio: true }, now: NOW });
  const state: EditState = { ...s, pasadas: s.pasadas.map((p, k) => ({ ...p, estado: estados[k] ?? "pendiente", huellaPlan: k === 3 ? huella : p.huellaPlan })) };
  await writeState(dir, state);
  if (plan !== null) await writeFile(join(dir, "plan-graficos.json"), plan);
  return state;
}

function fakeRunner(answer: unknown | (() => never)) {
  const calls: RunJsonArgs<unknown>[] = [];
  const runner = {
    async runJson<T>(a: RunJsonArgs<T>): Promise<T> {
      calls.push(a as RunJsonArgs<unknown>);
      if (typeof answer === "function") (answer as () => never)();
      return a.schema.parse(answer) as T;
    },
  };
  return { runner, calls };
}
const deps = (answer: unknown) => ({ runner: fakeRunner(answer).runner, config, now: () => NOW });
const bytes = (p: string) => readFile(p, "utf8");

describe("planNotaReopen", () => {
  const st = (estados: Estado[], huella: string | null = sha256Hex(PLAN)) => {
    const s = newState({ scriptId: "v1", toma: { archivo: "t.mp4", duracionS: 10, ancho: 1080, alto: 1920, tieneAudio: true }, now: NOW });
    return { ...s, pasadas: s.pasadas.map((p, k) => ({ ...p, estado: estados[k] ?? "pendiente", huellaPlan: k === 3 ? huella : p.huellaPlan })) };
  };
  it("pendiente: después; generada sin tocar: ahora; con un byte cambiado: pide --pasada", () => {
    expect(planNotaReopen({ state: st(["aprobada", "omitida", "aprobada"]), pasada: 4, planBytes: null }).modo).toBe("despues");
    expect(planNotaReopen({ state: st(["aprobada", "omitida", "aprobada", "generada"]), pasada: 4, planBytes: Buffer.from(PLAN) }).modo).toBe("ahora");
    const r = planNotaReopen({ state: st(["aprobada", "omitida", "aprobada", "generada"]), pasada: 4, planBytes: Buffer.from(`${PLAN} `) });
    expect(r).toEqual({ modo: "pide-pasada", reabre: [4], motivo: "editado" });
  });
  it("validada o aprobada: pide --pasada y nombra lo que reabre (no la 3)", () => {
    expect(planNotaReopen({ state: st(["aprobada", "omitida", "aprobada", "validada"]), pasada: 4, planBytes: Buffer.from(PLAN) })).toEqual({ modo: "pide-pasada", reabre: [4], motivo: "validada" });
    expect(planNotaReopen({ state: st(["aprobada", "omitida", "aprobada", "aprobada", "aprobada"]), pasada: 4, planBytes: Buffer.from(PLAN) })).toEqual({ modo: "pide-pasada", reabre: [4, 5], motivo: "aprobada" });
  });
  it("un plan generado sin tocar pero ya aprobado (gancho elegido) es trabajo tuyo: pide --pasada", () => {
    const r = planNotaReopen({ state: st(["aprobada", "omitida", "aprobada", "generada"]), pasada: 4, planBytes: Buffer.from(PLAN), planAprobado: true });
    expect(r).toEqual({ modo: "pide-pasada", reabre: [4], motivo: "plan-aprobado" });
  });
  it("la pasada 1 siempre pide --pasada y reabre todo lo que no está pendiente", () => {
    expect(planNotaReopen({ state: st(["validada"]), pasada: 1, planBytes: null })).toEqual({ modo: "pide-pasada", reabre: [1], motivo: "pasada-1" });
    expect(planNotaReopen({ state: st(["aprobada", "omitida", "aprobada", "generada"]), pasada: 1, planBytes: null }).reabre).toEqual([1, 3, 4]);
  });
});

describe("registrarNota", () => {
  it("sin video todavía: un error simple", async () => {
    await expect(registrarNota(deps({ pasada: 4, ajuste: null }), { scriptId: "v1", texto: "x" })).rejects.toThrow(/Todavía no hay video/);
  });

  it("sin pasada: queda guardada con su motivo y no toca estado.json", async () => {
    await conEstado(["aprobada", "omitida", "aprobada", "aprobada", "aprobada"]);
    const antes = await bytes(join(dir, "estado.json"));
    const r = await registrarNota(deps({ pasada: null, ajuste: null }), { scriptId: "v1", texto: "me gusta mucho" });
    expect(r.kind).toBe("sin-pasada");
    const f = await readNotas(dir);
    expect(f.notas[0]).toMatchObject({ estado: "sin-pasada", pasada: null });
    expect(f.notas[0]?.motivo).toMatch(/no encontró/);
    expect(await bytes(join(dir, "estado.json"))).toBe(antes);
  });

  it("Claude caído y sin --pasada: sin pasada con el motivo de Claude", async () => {
    await conEstado(["aprobada"]);
    const r = await registrarNota(deps(() => { throw new Error("caído"); }), { scriptId: "v1", texto: "algo" });
    expect(r.kind === "sin-pasada" && r.motivo).toMatch(/No pude pedirle a Claude/);
  });

  it("una nota de subtítulos sin número que mover: la decide el estilo", async () => {
    await conEstado(["aprobada", "omitida", "aprobada"]);
    const r = await registrarNota(deps({ pasada: 3, ajuste: null }), { scriptId: "v1", texto: "subtítulos más bonitos" });
    expect(r.kind === "sin-pasada" && r.motivo).toMatch(/la decide el estilo/);
  });

  it("pasada 4 pendiente: se lee después; generada sin tocar: ahora", async () => {
    await conEstado(["aprobada", "omitida", "aprobada"], null);
    expect((await registrarNota(deps({ pasada: 4, ajuste: null }), { scriptId: "v1", texto: "el gancho corto" })).kind).toBe("despues");
    await conEstado(["aprobada", "omitida", "aprobada", "generada"]);
    expect((await registrarNota(deps({ pasada: 4, ajuste: null }), { scriptId: "v1", texto: "otra nota" })).kind).toBe("ahora");
  });

  it("un plan editado o una pasada aprobada: nada se rehace ni se toca, y da el comando exacto", async () => {
    await conEstado(["aprobada", "omitida", "aprobada", "aprobada", "aprobada"]);
    const antes = { e: await bytes(join(dir, "estado.json")), p: await bytes(join(dir, "plan-graficos.json")) };
    const r = await registrarNota(deps({ pasada: 4, ajuste: null }), { scriptId: "v1", texto: "el gancho tapa mi barbilla" });
    if (r.kind !== "pide-pasada") throw new Error(r.kind);
    expect(r.reabre).toEqual([4, 5]);
    expect(r.comando).toBe(comandoNota("v1", 4, "el gancho tapa mi barbilla"));
    expect(await bytes(join(dir, "estado.json"))).toBe(antes.e);
    expect(await bytes(join(dir, "plan-graficos.json"))).toBe(antes.p);
  });

  it("una nota de cortes siempre pide --pasada 1 y lista lo que reabre", async () => {
    await conEstado(["aprobada", "omitida", "aprobada", "validada"]);
    const r = await registrarNota(deps({ pasada: 1, ajuste: null }), { scriptId: "v1", texto: "quita el este" });
    expect(r.kind === "pide-pasada" && r.reabre).toEqual([1, 3, 4]);
  });

  it("la misma nota dos veces queda una vez y no vuelve a preguntarle a Claude", async () => {
    await conEstado(["aprobada", "omitida", "aprobada", "aprobada", "aprobada"]);
    const f = fakeRunner({ pasada: 4, ajuste: null });
    await registrarNota({ runner: f.runner, config, now: () => NOW }, { scriptId: "v1", texto: "el gancho corto" });
    const r = await registrarNota({ runner: f.runner, config, now: () => NOW }, { scriptId: "v1", texto: "El gancho  corto" });
    expect(r.kind).toBe("repetida");
    expect(f.calls).toHaveLength(1);
    expect((await readNotas(dir)).notas).toHaveLength(1);
  });

  it("el comando que imprime (misma nota con --pasada) rehace aunque la nota ya esté guardada", async () => {
    await conEstado(["aprobada", "omitida", "aprobada", "aprobada", "aprobada"]);
    const f = fakeRunner({ pasada: 4, ajuste: null });
    const d = { runner: f.runner, config, now: () => NOW };
    expect((await registrarNota(d, { scriptId: "v1", texto: "el gancho corto" })).kind).toBe("pide-pasada");
    expect(await registrarNota(d, { scriptId: "v1", texto: "el gancho corto", pasada: 4 })).toMatchObject({ kind: "ahora", pasada: 4, nota: { id: "n1" } });
    expect((await readNotas(dir)).notas).toHaveLength(1);
  });

  it("una nota que quedó sin pasada porque Claude estaba caído se vuelve a analizar al mandarla otra vez", async () => {
    await conEstado(["aprobada", "omitida", "aprobada", "pendiente"], null);
    const caido = { runner: fakeRunner(() => { throw new Error("caído"); }).runner, config, now: () => NOW };
    expect((await registrarNota(caido, { scriptId: "v1", texto: "el gancho tapa mi barbilla" })).kind).toBe("sin-pasada");
    const f = fakeRunner({ pasada: 4, ajuste: null });
    const r = await registrarNota({ runner: f.runner, config, now: () => NOW }, { scriptId: "v1", texto: "el gancho tapa mi barbilla" });
    expect(f.calls).toHaveLength(1);
    expect(r).toMatchObject({ kind: "despues", pasada: 4, nota: { id: "n1" } });
    const notas = (await readNotas(dir)).notas;
    expect(notas).toHaveLength(1);
    expect(notas[0]).toMatchObject({ id: "n1", estado: "pendiente", pasada: 4, motivo: null });
  });

  it("una nota sin pasada mandada otra vez con --pasada 4 queda en esa pasada", async () => {
    await conEstado(["aprobada", "omitida", "aprobada", "aprobada", "aprobada"]);
    const caido = { runner: fakeRunner(() => { throw new Error("caído"); }).runner, config, now: () => NOW };
    await registrarNota(caido, { scriptId: "v1", texto: "el gancho tapa mi barbilla" });
    const r = await registrarNota(caido, { scriptId: "v1", texto: "el gancho tapa mi barbilla", pasada: 4 });
    expect(r).toMatchObject({ kind: "ahora", pasada: 4, nota: { id: "n1" } });
    expect((await readNotas(dir)).notas).toEqual([expect.objectContaining({ id: "n1", estado: "pendiente", pasada: 4 })]);
  });

  it("un plan aprobado con --aprobar --gancho 2: la nota queda esperando y no borra la aprobación", async () => {
    await conEstado(["aprobada", "omitida", "aprobada", "generada"]);
    const aprobacion = JSON.stringify({ version: 1, planHuella: sha256Hex(PLAN), gancho: 2, fecha: NOW.toISOString() });
    await writeFile(join(dir, "aprobacion-graficos.json"), aprobacion);
    const r = await registrarNota(deps({ pasada: 4, ajuste: null }), { scriptId: "v1", texto: "el gancho tapa mi barbilla" });
    if (r.kind !== "pide-pasada") throw new Error(r.kind);
    expect(r.motivo).toBe("plan-aprobado");
    expect(r.comando).toContain("--pasada 4");
    expect((await readNotas(dir)).notas[0]).toMatchObject({ estado: "pendiente", pasada: 4 });
    expect(await bytes(join(dir, "aprobacion-graficos.json"))).toBe(aprobacion);
    expect(describeNotaResultado(r, "v1").join("\n")).toMatch(/Ya aprobaste el plan de gráficos.*nota queda guardada/s);
  });

  it("lo que otro comando escribió en notas.json mientras Claude pensaba no se pierde", async () => {
    await conEstado(["aprobada", "omitida", "aprobada", "aprobada", "aprobada"]);
    await registrarNota(deps({ pasada: 4, ajuste: null }), { scriptId: "v1", texto: "primera" });
    const runner = {
      async runJson<T>(a: RunJsonArgs<T>): Promise<T> {
        // Meanwhile: the person drops note 1 and another note is saved.
        const f = await readNotas(dir);
        const otra = addNota(f, { texto: "otra a la vez", pasada: 4, ajuste: null, motivo: null, now: NOW }).file;
        await writeNotas(dir, { ...otra, notas: otra.notas.map((n) => (n.id === "n1" ? { ...n, estado: "descartada" as const } : n)) });
        return a.schema.parse({ pasada: 4, ajuste: null }) as T;
      },
    };
    const r = await registrarNota({ runner, config, now: () => NOW }, { scriptId: "v1", texto: "segunda" });
    expect(r.nota.id).toBe("n3");
    const notas = (await readNotas(dir)).notas;
    expect(notas.map((n) => `${n.id}:${n.texto}:${n.estado}`)).toEqual(["n1:primera:descartada", "n2:otra a la vez:pendiente", "n3:segunda:pendiente"]);
  });

  it("--pasada 4 dado es el sí: ahora, aunque esté aprobada", async () => {
    await conEstado(["aprobada", "omitida", "aprobada", "aprobada", "aprobada"]);
    const r = await registrarNota(deps({ pasada: 4, ajuste: null }), { scriptId: "v1", texto: "el gancho corto", pasada: 4 });
    expect(r).toMatchObject({ kind: "ahora", pasada: 4 });
  });
});

describe("ajustes de estilo con OK", () => {
  const masGrandes = { pasada: 4, ajuste: { ruta: "subtitulos.tipografia.tamanoPx", sentido: 1, pasos: 1 } };

  it("propone sin tocar el estilo, con la pasada de la tabla", async () => {
    await conEstado(["aprobada", "omitida", "aprobada", "aprobada", "aprobada"]);
    const antes = await bytes(config.estiloPath);
    const r = await registrarNota(deps(masGrandes), { scriptId: "v1", texto: "subtítulos más grandes" });
    if (r.kind !== "ajuste-propuesto") throw new Error(r.kind);
    expect(r.texto).toContain("de 56 a 64 px");
    expect(r.nota.pasada).toBe(3);
    expect(await bytes(config.estiloPath)).toBe(antes);
  });

  it("aceptar cambia solo ese número, deja copia, no toca estado.json y dice qué quedó viejo", async () => {
    await conEstado(["aprobada", "omitida", "aprobada", "validada"]);
    const antes = await bytes(config.estiloPath);
    const estado = await bytes(join(dir, "estado.json"));
    await registrarNota(deps(masGrandes), { scriptId: "v1", texto: "subtítulos más grandes" });
    const r = await decidirAjusteDeNota({ config, now: () => NOW }, { scriptId: "v1", n: 1, decision: "aceptar" });
    const despues = await bytes(config.estiloPath);
    expect(antes.split("\n").filter((l, k) => l !== despues.split("\n")[k])).toHaveLength(1);
    expect(despues).toContain('"tamanoPx": 64');
    expect(parseEstilo(JSON.parse(despues)).subtitulos.tipografia.tamanoPx).toBe(64);
    expect(r.respaldo && (await bytes(r.respaldo))).toBe(antes);
    expect(await bytes(join(dir, "estado.json"))).toBe(estado);
    expect(r.afectadas).toEqual([3, 4, 5]);
    expect(r.aprobadasAfectadas).toEqual([3]);
    expect(r.esPreset).toBe(false);
    expect((await readNotas(dir)).notas[0]).toMatchObject({ estado: "aplicada", ajuste: { decision: "aceptado" } });
  });

  it("aceptar después de que el estilo cambió: se niega y no escribe", async () => {
    await conEstado(["aprobada"]);
    await registrarNota(deps(masGrandes), { scriptId: "v1", texto: "subtítulos más grandes" });
    const e = JSON.parse(await bytes(config.estiloPath));
    e.subtitulos.tipografia.tamanoPx = 60;
    await writeFile(config.estiloPath, JSON.stringify(e));
    const antes = await bytes(config.estiloPath);
    await expect(decidirAjusteDeNota({ config, now: () => NOW }, { scriptId: "v1", n: 1, decision: "aceptar" })).rejects.toThrow(/el estilo cambió/);
    expect(await bytes(config.estiloPath)).toBe(antes);
    expect((await readdir(join(root, "brand"))).filter((f) => f.includes("anterior"))).toEqual([]);
  });

  it("rechazar: el estilo queda igual; en gráficos vuelve a ser texto, en subtítulos queda sin pasada", async () => {
    await conEstado(["aprobada"]);
    const antes = await bytes(config.estiloPath);
    await registrarNota(deps({ pasada: 4, ajuste: { ruta: "graficos.zoomMaxPct", sentido: 1, pasos: 1 } }), { scriptId: "v1", texto: "más zoom" });
    await registrarNota(deps(masGrandes), { scriptId: "v1", texto: "subtítulos más grandes" });
    await decidirAjusteDeNota({ config, now: () => NOW }, { scriptId: "v1", n: 1, decision: "rechazar" });
    await decidirAjusteDeNota({ config, now: () => NOW }, { scriptId: "v1", n: 2, decision: "rechazar" });
    expect(await bytes(config.estiloPath)).toBe(antes);
    const f = await readNotas(dir);
    expect(notasParaPasada(f, 4).map((n) => n.id)).toEqual(["n1"]);
    expect(f.notas[1]?.estado).toBe("sin-pasada");
    expect(describeNotas(f)[1]).toContain("sin pasada. Esa pasada la decide el estilo");
  });

  it("dos propuestas contrarias: la primera queda reemplazada y aceptarla falla en simple", async () => {
    await conEstado(["aprobada"]);
    await registrarNota(deps({ pasada: 3, ajuste: { ruta: "subtitulos.zona", sentido: 1, pasos: 1 } }), { scriptId: "v1", texto: "más abajo" });
    await registrarNota(deps({ pasada: 3, ajuste: { ruta: "subtitulos.zona", sentido: -1, pasos: 1 } }), { scriptId: "v1", texto: "más arriba" });
    expect((await readNotas(dir)).notas[0]?.estado).toBe("reemplazada");
    await expect(decidirAjusteDeNota({ config, now: () => NOW }, { scriptId: "v1", n: 1, decision: "aceptar" })).rejects.toThrow(NotaNoExisteError);
  });

  it("quitarNota la descarta y --notas la lista con su estado", async () => {
    await conEstado(["aprobada"]);
    await registrarNota(deps({ pasada: null, ajuste: null }), { scriptId: "v1", texto: "me gusta" });
    await registrarNota(deps({ pasada: 4, ajuste: null }), { scriptId: "v1", texto: "gancho corto" });
    await quitarNota({ config }, { scriptId: "v1", n: 2 });
    const lineas = describeNotas(await readNotas(dir));
    expect(lineas[0]).toMatch(/^1\. «me gusta» — sin pasada/);
    expect(lineas[0]).toMatch(/sin pasada\. Claude no encontró/);
    expect(lineas.join("\n")).toMatch(/2\. «gancho corto» — gráficos, quitada/);
  });
});

describe("reemplazarNumeros", () => {
  it("cambia solo esos números y respeta el formato", () => {
    const t = '{\n  "a": { "b": 1, "c": [1, 2] },\n  "d": "x\\"y",\n  "e": 3.5\n}\n';
    expect(reemplazarNumeros(t, new Map([["a.b", 9], ["e", 4]]))).toBe('{\n  "a": { "b": 9, "c": [1, 2] },\n  "d": "x\\"y",\n  "e": 4\n}\n');
    expect(reemplazarNumeros(t, new Map([["no.existe", 1]]))).toBeNull();
  });
});

describe("el proveedor de notas", () => {
  it("junta las reglas guardadas de la pasada y del estilo activo con las notas del video", async () => {
    await conEstado(["aprobada"]);
    await registrarNota(deps({ pasada: 4, ajuste: null }), { scriptId: "v1", texto: "gancho corto" });
    const reglas = join(root, "brand", "notas-edicion.md");
    await writeFile(reglas, "# x\n\n## Gráficos\n- regla de todos\n- regla de calma (solo con el estilo: calma)\n\n## Cortes\n- regla de cortes\n");
    const p = crearNotasProvider({ dir, reglasPath: reglas, estilo: "actual" });
    const t = await p(4);
    expect(t?.texto).toContain("- regla de todos");
    expect(t?.texto).not.toContain("calma");
    expect(t?.texto).toContain("- gancho corto");
    expect((await p(4, { sinReglas: true }))?.texto).not.toContain("regla de todos");
    expect(await crearNotasProvider({ dir, reglasPath: join(root, "no.md"), estilo: "actual" })(1)).toBeNull();
  });
});

describe("cambiar de estilo a mitad de un video", () => {
  const estilosDir = () => join(root, "brand", "estilos");
  const isFile = () => false;
  async function calma(cambia: (e: Record<string, any>) => void) {
    const e = JSON.parse(await bytes(config.estiloPath));
    cambia(e);
    await mkdir(estilosDir(), { recursive: true });
    await writeFile(join(estilosDir(), "calma.json"), JSON.stringify(e, null, 2));
  }
  const elegir = (arg: string | undefined, pasadaPedida?: number) => elegirEstilo({ config, scriptId: "v1", arg, pasadaPedida, estilosDir: estilosDir(), isFile });

  it("sin estilo-usado.json y nada aprobado: exactamente como hoy, sin anotar nada", async () => {
    await conEstado(["validada"]);
    const r = await elegir(undefined);
    expect(r.config.estiloPath).toBe(config.estiloPath);
    expect(r.nombre).toBe("actual");
    expect(r.aviso).toBeNull();
    expect(await readEstiloUsado(dir)).toBeNull();
  });

  it("un video de antes, con pasadas aprobadas y sin estilo-usado.json: anota el estilo la primera vez y lo dice", async () => {
    await conEstado(["aprobada", "omitida", "aprobada"]);
    const r = await elegir(undefined, undefined);
    expect(r.nombre).toBe("actual");
    expect(r.aviso).toMatch(/no tenía anotado.*«actual»/s);
    const u = await readEstiloUsado(dir);
    expect(u).toMatchObject({ nombre: "actual" });
    expect(u?.huellas).toEqual(estiloUsadoDe("actual", parseEstilo(JSON.parse(await bytes(config.estiloPath))), NOW).huellas);
    expect((await elegir(undefined)).aviso).toBeNull();
  });

  it("un video de antes, con subtítulos aprobados: cambiar a otro estilo que los cambia se detiene", async () => {
    await conEstado(["aprobada", "omitida", "aprobada"]);
    await calma((e) => (e.subtitulos.color = "#FF0000"));
    await expect(elegir("calma")).rejects.toThrow(CambioDeEstiloError);
    expect(await readEstiloUsado(dir)).toBeNull();
  });

  it("subtítulos aprobados y otro estilo que los cambia: se detiene sin escribir nada; con --pasada 3 pasa y se recuerda", async () => {
    await conEstado(["aprobada", "omitida", "aprobada"]);
    await writeEstiloUsado(dir, estiloUsadoDe("actual", parseEstilo(JSON.parse(await bytes(config.estiloPath))), NOW));
    await calma((e) => (e.subtitulos.color = "#FF0000"));
    const antes = await readdir(dir);
    await expect(elegir("calma")).rejects.toThrow(CambioDeEstiloError);
    await expect(elegir("calma")).rejects.toThrow(/--estilo calma --pasada 3/);
    expect(await readdir(dir)).toEqual(antes);
    const r = await elegir("calma", 3);
    expect(r.config.estiloPath).toBe(join(estilosDir(), "calma.json"));
    await registrarEstiloUsado({ config: r.config, scriptId: "v1", nombre: r.nombre, ruta: r.rutaRecordar, now: NOW });
    expect((await readEstiloUsado(dir))?.nombre).toBe("calma");
    const sin = await elegir(undefined);
    expect(sin.aviso).toBe("Uso el estilo «calma» de este video.");
    expect(sin.config.estiloPath).toBe(join(estilosDir(), "calma.json"));
  });

  it("un estilo recordado que se borró da un error simple", async () => {
    await conEstado(["aprobada"]);
    await writeEstiloUsado(dir, estiloUsadoDe("calma", DEFAULT_ESTILO, NOW));
    await expect(elegir(undefined)).rejects.toThrow(/ya no está/);
  });

  it("estilo-usado.json dañado: no sé con qué estilo se editó, así que me detengo y explico; con --estilo sigue", async () => {
    await conEstado(["aprobada", "omitida", "aprobada"]);
    await writeFile(join(dir, "estilo-usado.json"), "{ roto");
    const m = await elegir(undefined).catch((e: Error) => e.message);
    expect(m).toMatch(/estilo-usado\.json está dañado/);
    expect(m).toContain("pnpm run edit v1 --estilo <nombre>");
    const r = await elegir("actual");
    expect(r.nombre).toBe("actual");
  });

  it("un estilo recordado que se borró no bloquea --notas, --nota-no ni --nota-quitar", async () => {
    await conEstado(["aprobada"]);
    await writeEstiloUsado(dir, estiloUsadoDe("calma", DEFAULT_ESTILO, NOW));
    const r = await elegirEstilo({ config, scriptId: "v1", arg: undefined, pasadaPedida: undefined, estilosDir: estilosDir(), isFile, necesitaEstilo: false });
    expect(r.config).toBe(config);
    expect(r.aviso).toBeNull();
  });

  it("un estilo recordado que se borró: nombra el archivo, cómo recuperarlo y el cambio a actual con lo que reabre", async () => {
    await conEstado(["aprobada", "omitida", "aprobada"]);
    const calmaE = parseEstilo(JSON.parse(await bytes(config.estiloPath)));
    await writeEstiloUsado(dir, estiloUsadoDe("calma", { ...calmaE, subtitulos: { ...calmaE.subtitulos, color: "#FF0000" } }, NOW));
    const err = await elegir(undefined).catch((e: Error) => e);
    expect(err).toBeInstanceOf(Error);
    const m = (err as Error).message;
    expect(m).toContain("«calma»");
    expect(m).toContain("brand/estilos/calma.json");
    expect(m).toContain("pnpm run edit v1 --estilo actual --pasada 3");
    expect(m).toMatch(/reabre.*subtítulos \(pasada 3\)/);
    expect(m).toMatch(/tú decides/i);
  });

  it("un estilo recordado que se borró y actual es igual: cambiar a actual no reabre nada", async () => {
    await conEstado(["aprobada", "omitida", "aprobada"]);
    await writeEstiloUsado(dir, estiloUsadoDe("calma", parseEstilo(JSON.parse(await bytes(config.estiloPath))), NOW));
    const m = await elegir(undefined).catch((e: Error) => e.message);
    expect(m).toContain("pnpm run edit v1 --estilo actual");
    expect(m).not.toContain("--pasada");
  });
});

describe("comandoNota: el comando impreso se puede copiar y pegar tal cual", () => {
  const raro = `el "gancho" tapa $HOME, it's \`date\``;
  it("Mac (zsh/bash): comillas simples; una comilla simple se cierra y se escapa", () => {
    expect(comandoNota("v1", 4, raro, "darwin")).toBe(`pnpm run edit v1 --pasada 4 --nota 'el "gancho" tapa $HOME, it'\\''s \`date\`'`);
    expect(comandoNota("v1", 4, "el gancho corto", "linux")).toBe("pnpm run edit v1 --pasada 4 --nota 'el gancho corto'");
  });
  it("Windows (PowerShell): comillas simples; una comilla simple (también la tipográfica) se duplica", () => {
    expect(comandoNota("v1", 4, raro, "win32")).toBe(`pnpm run edit v1 --pasada 4 --nota 'el "gancho" tapa $HOME, it''s \`date\`'`);
    expect(comandoNota("v1", 1, "it’s", "win32")).toBe("pnpm run edit v1 --pasada 1 --nota 'it’’s'");
  });
  it("registrarNota usa el comando con comillas del sistema", async () => {
    await conEstado(["aprobada", "omitida", "aprobada", "aprobada", "aprobada"]);
    const r = await registrarNota({ ...deps({ pasada: 4, ajuste: null }), platform: "darwin" }, { scriptId: "v1", texto: "tapa $HOME" });
    expect(r.kind === "pide-pasada" && r.comando).toBe("pnpm run edit v1 --pasada 4 --nota 'tapa $HOME'");
  });
});

describe("lo que se le dice a la persona", () => {
  const nota = { id: "n2", texto: "el gancho corto", pasada: 4 as const, fecha: NOW.toISOString(), estado: "pendiente" as const, aplicadaEn: null, ajuste: null, reemplazadaPor: null, motivo: null };
  it("pide-pasada da el comando, lo que reabre, lo que se queda y el aviso del plan", () => {
    const l = describeNotaResultado({ kind: "pide-pasada", nota, pasada: 4, reabre: [4, 5], motivo: "aprobada", comando: 'pnpm run edit v1 --pasada 4 --nota "el gancho corto"' }, "v1");
    expect(l.join("\n")).toContain('pnpm run edit v1 --pasada 4 --nota "el gancho corto"');
    expect(l.join("\n")).toContain("gráficos (pasada 4), sonido (pasada 5)");
    expect(l.join("\n")).toMatch(/cortes, recorte, subtítulos\) se queda/);
    expect(l.join("\n")).toContain("--aprobar --gancho N");
  });
  it("un ajuste propuesto dice que no cambió nada y cómo aceptarlo o no", () => {
    const l = describeNotaResultado({ kind: "ajuste-propuesto", nota, texto: "Subtítulos más grandes: cambiar … de 56 a 64 px" }, "v1");
    expect(l.join(" ")).toMatch(/Todavía no cambié nada.*--nota-ok 2.*--nota-no 2/);
  });
  it("aceptar con pasadas aprobadas: no rehace y da el comando", () => {
    const l = describeAjusteAceptado({ estiloRuta: "e.json", respaldo: "e.anterior.json", texto: "Cambié x.", afectadas: [3, 4, 5], aprobadasAfectadas: [3, 4, 5], esPreset: false }, "v1");
    expect(l.join(" ")).toMatch(/No rehice nada.*--pasada 3/);
  });
});
