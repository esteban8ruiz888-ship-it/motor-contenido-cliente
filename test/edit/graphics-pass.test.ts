import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { EditConfig } from "../../src/edit/config.ts";
import { createFakeRunProcess } from "../../src/edit/fake-proc.ts";
import type { FakeCall } from "../../src/edit/fake-proc.ts";
import {
  approveGraphicsPass,
  approveGraphicsPlan,
  changeHook,
  ChooseHookError,
  GraphicsPlanInvalidError,
  GraphicsPlanNotApprovedError,
  MatteNotApprovedError,
  runGraphicsPass,
  SubtitlesNotApprovedError,
} from "../../src/edit/graphics-pass.ts";
import type { GraphicsPassDeps } from "../../src/edit/graphics-pass.ts";
import { resolvePieces } from "../../src/edit/graphics-plan.ts";
import { proposeGraphics } from "../../src/edit/graphics-propose.ts";
import { BudgetExceededError } from "../../src/runner/errors.ts";
import { buildPalabrasClave } from "../../src/edit/piezas/palabras-clave.ts";
import { splitByLayer } from "../../src/edit/piezas/registro.ts";
import { ProcessError } from "../../src/edit/proc.ts";
import { WordsFileSchema } from "../../src/edit/schemas.ts";
import { findFigures } from "../../src/edit/spoken-numbers.ts";
import { readState, redo, writeState } from "../../src/edit/state.ts";
import { DEFAULT_ESTILO } from "../../src/edit/style.ts";
import { approveSubtitlePass, HyperframesNotReadyError, runSubtitlePass } from "../../src/edit/subtitle-pass.ts";
import { sha256Hex } from "../../src/edit/subtitle-plan.ts";
import { removeFinalIfOurs } from "../../src/edit/final-output.ts";
import { stateWithCutsApproved } from "./helpers.ts";

const NOW = new Date("2026-12-09T13:00:00.000Z");
const fixture = WordsFileSchema.parse(JSON.parse(readFileSync("test/edit/fixtures/words-prueba-corte-5.json", "utf8")));
const WORDS = fixture.palabras.map((w) => ({ texto: w.texto, inicio: w.inicio, fin: w.fin }));
const HOOK_1 = [
  { i: 5, chica: false },
  { i: 6, chica: true },
  { i: 7, chica: false },
];
const HOOK_2 = [
  { i: 0, chica: false },
  { i: 1, chica: true },
  { i: 2, chica: true },
  { i: 3, chica: false },
];
const CANDIDATO_350 = findFigures(fixture.palabras).find((c) => c.valor === "350")!.n;

let root: string;
let dir: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "graf-pass-"));
  dir = join(root, "out", "g1");
  await mkdir(join(root, "fonts"), { recursive: true });
  for (const f of ["Poppins-SemiBold.ttf", "Montserrat[wght].ttf", "EBGaramond-Italic[wght].ttf"]) await writeFile(join(root, "fonts", f), `font-${f}`);
});
afterEach(() => rm(root, { recursive: true, force: true }));

type CriticMode = "ok" | "throws" | "bloquea";
function setup(o: { hfNotFound?: boolean; critic?: CriticMode; planThrows?: boolean } = {}) {
  let n = 0;
  const fake = createFakeRunProcess((call: FakeCall) => {
    const a = call.args;
    if (a.includes("--version")) {
      if (o.hfNotFound) throw new ProcessError("no se encontró «hyperframes»", { notFound: true });
      return { stdout: "0.9.67\n", stderr: "" };
    }
    if (a[0] === "browser") return { stdout: "/ruta/chrome\n", stderr: "" };
    if (a[0] === "render") return void writeFileSync(a[a.indexOf("-o") + 1] as string, `${a[a.indexOf("-o") + 1]}-${++n}`);
    if (call.cmd === "ffmpeg") return void writeFileSync(a.at(-1) as string, `jpg-${a.at(-1)}`);
  });
  const config: EditConfig = {
    ffmpegBin: "ffmpeg", ffprobeBin: "ffprobe", whisperBin: "w", modelPath: "m", language: "es",
    outRoot: join(root, "out"), tmpDir: join(root, "tmp"), dtwPreset: null,
    estiloPath: join(root, "estilo-video.json"), fontRoots: [join(root, "fonts")], hyperframesBin: undefined,
  };
  const calls: any[] = [];
  const runner = {
    async runJson(a: any) {
      calls.push(a);
      if (a.task === "plan_graficos") {
        if (o.planThrows) throw new Error("claude CLI failed");
        return a.schema.parse({ acento: "principal", ganchos: [{ lineas: HOOK_1 }, { lineas: HOOK_2 }], cifras: [{ candidato: CANDIDATO_350 }] });
      }
      if (o.critic === "throws") throw new Error("claude CLI failed");
      const problemas = o.critic === "bloquea" ? [{ regla: "cara", gravedad: "bloquea", detalle: "la cifra tapa la boca" }] : [];
      return a.schema.parse({ cuadros: [{ n: 2, problemas }], sugerencias: [] });
    },
  };
  const deps: GraphicsPassDeps = { run: fake.run, config, now: () => NOW, tool: { cmd: "hyperframes", prefix: [] }, platform: "darwin", runner, muestrearLuma: async () => null };
  const renders = () => fake.calls.filter((c) => c.args[0] === "render");
  const critics = () => calls.filter((c) => c.task === "critico_graficos");
  const planCalls = () => calls.filter((c) => c.task === "plan_graficos");
  return { fake, config, deps, renders, calls, critics, planCalls };
}

/** A folder with cuts and subtitles approved (pass 3 really run, with fakes). */
async function withSubtitlesApproved() {
  await stateWithCutsApproved(dir, WORDS, { duracionS: fixture.duracionS });
  const s = setup();
  await runSubtitlePass(s.deps, { scriptId: "g1" });
  await approveSubtitlePass(s.deps, { scriptId: "g1" });
}

const run = (s: ReturnType<typeof setup>, extra: { rehacer?: boolean } = {}) => runGraphicsPass(s.deps, { scriptId: "g1", ...extra });
const readPlan = async () => JSON.parse(await readFile(join(dir, "plan-graficos.json"), "utf8"));
const writePlan = (p: unknown) => writeFile(join(dir, "plan-graficos.json"), `${JSON.stringify(p, null, 2)}\n`);
const estado4 = async () => (await readState(dir))!.pasadas[3]!;
const snapshot = async () => {
  const out: Record<string, string> = {};
  for (const f of await readdir(dir)) if (f.endsWith(".json") || f.endsWith(".mp4")) out[f] = await readFile(join(dir, f), "utf8");
  return out;
};

/** Up to a validated pass 4 with hook option `gancho`. */
async function toValidated(s: ReturnType<typeof setup>, gancho = 2) {
  await withSubtitlesApproved();
  await run(s);
  await approveGraphicsPlan(s.deps, { scriptId: "g1", gancho });
  return run(s);
}

describe("runGraphicsPass", () => {
  it("guardia de contraste: un bloque sobre un fondo claro conserva su acento con más sombra («fuerte») y los subtítulos brillantes se marcan; todo medido con el vídeo base", async () => {
    await withSubtitlesApproved();
    const s = setup();
    const medidas: { t: number; w: number }[] = [];
    s.deps.muestrearLuma = async (t, r) => {
      medidas.push({ t, w: r.w });
      return 0.64;
    };
    s.deps.proponer = async (a) => {
      const r = await proposeGraphics(a);
      const libre = a.words.find((w) => w.inicio > 6 && w.inicio < 9 && w.texto.length > 3)!;
      const k = buildPalabrasClave({ words: a.words, lineas: [{ i: libre.i, chica: false }], estilo: a.estilo, duracionS: a.duracionS, id: "clave-1" });
      if (!k.ok) throw new Error(k.motivo);
      return { ...r, plan: { ...r.plan, piezas: [...r.plan.piezas, k.pieza] } };
    };
    await run(s);
    const plan = await readPlan();
    const clave = plan.piezas.find((p: { tipo: string }) => p.tipo === "palabras-clave");
    expect(clave.contraste).toBe("fuerte");
    expect(clave.lineas.filter((l: { chica: boolean }) => !l.chica).every((l: { color: string }) => l.color !== "#FFFFFF")).toBe(true);
    expect(plan.subtitulosFuertes.length).toBeGreaterThan(0);
    expect(medidas.length).toBeGreaterThan(1);
  });

  it("camino feliz: plan, plan pendiente, aprobar plan, dibujar, ya validada, aprobar video", async () => {
    await withSubtitlesApproved();
    const s = setup();

    const r1 = await run(s);
    expect(r1.kind).toBe("plan");
    expect(existsSync(join(dir, "plan-graficos.json"))).toBe(true);
    expect((await estado4()).estado).toBe("generada");
    expect(s.planCalls()).toHaveLength(1);
    expect(s.fake.calls).toHaveLength(0);
    if (r1.kind === "plan") {
      expect(r1.resumen.ganchos).toHaveLength(2);
      expect(r1.resumen.cifras.map((c) => c.valor)).toEqual(["350"]);
      expect(r1.resumen.claude).toBe(true);
    }

    const r2 = await run(s);
    expect(r2.kind).toBe("plan-pendiente");
    expect(s.calls).toHaveLength(1);
    expect(s.fake.calls).toHaveLength(0);

    expect(await approveGraphicsPlan(s.deps, { scriptId: "g1", gancho: 2 })).toEqual({ gancho: 2 });
    const aprob = JSON.parse(await readFile(join(dir, "aprobacion-graficos.json"), "utf8"));
    expect(aprob).toMatchObject({ version: 1, gancho: 2, planHuella: sha256Hex(await readFile(join(dir, "plan-graficos.json"))) });

    const r3 = await run(s);
    expect(r3.kind).toBe("validada");
    expect(existsSync(join(dir, "graficado.mp4"))).toBe(true);
    expect(existsSync(join(dir, "graficado.tmp.mp4"))).toBe(false);
    const plan = await readPlan();
    const hook = plan.piezas.find((p: any) => p.tipo === "gancho-apilado");
    const html = await readFile(join(dir, "render-graficos", "index.html"), "utf8");
    expect(html).toContain(`>${hook.opciones[1].lineas[0].texto}</div>`);
    expect(html).not.toContain(`>${hook.opciones[0].lineas[0].texto}</div>`);
    for (const f of ["Poppins-SemiBold.ttf", "Montserrat[wght].ttf", "EBGaramond-Italic[wght].ttf"]) {
      expect(existsSync(join(dir, "render-graficos", "assets", "fonts", f))).toBe(true);
    }
    expect(s.renders()).toHaveLength(1);
    expect(s.critics()).toHaveLength(1);
    expect(s.critics()[0].images.length).toBeGreaterThanOrEqual(6);
    expect(s.critics()[0].images.length).toBeLessThanOrEqual(9);
    expect(JSON.parse(await readFile(join(dir, "critico-graficos.json"), "utf8")).rondas).toHaveLength(1);
    expect(existsSync(join(dir, "critico", "hoja.jpg"))).toBe(true);
    expect((await estado4()).estado).toBe("validada");
    if (r3.kind === "validada") {
      expect(r3.resumen.critico.veredicto).toBe("ok");
      expect(r3.resumen.ocultas).toBeGreaterThan(0);
    }

    const r4 = await run(s);
    expect(r4.kind).toBe("ya-validada");
    expect(s.renders()).toHaveLength(1);

    const { final, estado } = await approveGraphicsPass(s.deps, { scriptId: "g1" });
    expect(await readFile(final, "utf8")).toBe(await readFile(join(dir, "graficado.mp4"), "utf8"));
    expect(estado.pasadas[3]!.estado).toBe("aprobada");
    expect((await run(s)).kind).toBe("ya-aprobada");
  });

  it("con los gráficos ya aprobados, elegir otro gancho solo se permite si se pide reabrir; reabre el gancho y se dibuja otra vez, sin pedir un plan nuevo", async () => {
    const s = setup();
    await toValidated(s, 1);
    await approveGraphicsPass(s.deps, { scriptId: "g1" });
    await expect(approveGraphicsPlan(s.deps, { scriptId: "g1", gancho: 2 })).rejects.toThrow(/ya estaban aprobados/);
    const plan = await readFile(join(dir, "plan-graficos.json"), "utf8");
    const r = await changeHook(s.deps, { scriptId: "g1", gancho: 2, reabrir: true });
    expect(r.kind).toBe("validada");
    expect(await readFile(join(dir, "plan-graficos.json"), "utf8")).toBe(plan);
    expect(JSON.parse(await readFile(join(dir, "aprobacion-graficos.json"), "utf8")).gancho).toBe(2);
    expect((await estado4()).estado).toBe("validada");
    expect((await readState(dir))!.pasadas[4]!.estado).toBe("pendiente");
  });

  it("con un gancho elegido, solo se muestran los avisos de esa opción", async () => {
    await withSubtitlesApproved();
    const s = setup();
    await run(s);
    const p = await readPlan();
    const g = p.piezas.find((x: any) => x.tipo === "gancho-apilado");
    g.opciones[0].fin = g.opciones[0].inicio + 3.4;
    await writePlan(p);
    const r1 = await run(s);
    expect(r1.kind === "plan-pendiente" && r1.resumen.avisos.join(" ")).toContain("opción 1");
    await approveGraphicsPlan(s.deps, { scriptId: "g1", gancho: 2 });
    const r2 = await run(s);
    expect(r2.kind).toBe("validada");
    expect(r2.kind === "validada" && r2.resumen.avisos.join(" ")).not.toContain("opción 1");
  });

  it("--pasada 4 con un plan editado a mano guarda una copia con fecha antes de borrarlo y lo avisa", async () => {
    await withSubtitlesApproved();
    const s = setup();
    await run(s);
    const p = await readPlan();
    p.piezas.find((x: any) => x.tipo === "cifra-gigante").inicio += 0.01;
    await writePlan(p);
    const editado = await readFile(join(dir, "plan-graficos.json"), "utf8");
    const r = await run(s, { rehacer: true });
    expect(await readFile(join(dir, "plan-graficos.anterior-2026-12-09T13-00-00.json"), "utf8")).toBe(editado);
    expect(r.kind === "plan" && r.resumen.avisos).toContain("Guardé una copia de tu plan anterior en plan-graficos.anterior-2026-12-09T13-00-00.json.");
  });

  it("--pasada 4 siempre guarda una copia, y dos en el mismo segundo no se pisan", async () => {
    await withSubtitlesApproved();
    const s = setup();
    await run(s);
    await run(s, { rehacer: true });
    await run(s, { rehacer: true });
    const copias = (await readdir(dir)).filter((f) => f.startsWith("plan-graficos.anterior")).sort();
    expect(copias).toEqual(["plan-graficos.anterior-2026-12-09T13-00-00-2.json", "plan-graficos.anterior-2026-12-09T13-00-00.json"]);
  });

  it("un plan validado y editado a mano, rehecho: la copia tiene lo editado, la 3 sigue aprobada y FINAL vuelve a subtitulado", async () => {
    const s = setup();
    await toValidated(s);
    const p = await readPlan();
    p.piezas.find((x: any) => x.tipo === "cifra-gigante").inicio += 0.01;
    await writePlan(p);
    const editado = await readFile(join(dir, "plan-graficos.json"), "utf8");
    expect((await estado4()).estado).toBe("validada");
    await run(s, { rehacer: true });
    const copias = (await readdir(dir)).filter((f) => f.startsWith("plan-graficos.anterior"));
    expect(copias).toHaveLength(1);
    expect(await readFile(join(dir, copias[0]!), "utf8")).toBe(editado);
    const st = (await readState(dir))!;
    expect([1, 3, 4, 5].map((n) => st.pasadas[n - 1]!.estado)).toEqual(["aprobada", "aprobada", "generada", "pendiente"]);
    expect(await readFile(join(dir, "FINAL.mp4"), "utf8")).toBe(await readFile(join(dir, "subtitulado.mp4"), "utf8"));
  });

  it("sin los subtítulos aprobados no hace nada", async () => {
    await stateWithCutsApproved(dir, WORDS, { duracionS: fixture.duracionS });
    const s = setup();
    await expect(run(s)).rejects.toBeInstanceOf(SubtitlesNotApprovedError);
    expect(s.calls).toHaveLength(0);
  });

  it("foco 1: un plan editado con una palabra que no se dijo se rechaza y no toca nada", async () => {
    await withSubtitlesApproved();
    const s = setup();
    await run(s);
    const p = await readPlan();
    p.piezas[0].opciones[0].lineas[1].i = 30;
    await writePlan(p);
    const before = await snapshot();
    const err = await run(s).catch((e) => e);
    expect(err).toBeInstanceOf(GraphicsPlanInvalidError);
    expect(err.message).toContain("El plan de gráficos no es válido");
    expect(await snapshot()).toEqual(before);
    expect(s.fake.calls).toHaveLength(0);
    await expect(approveGraphicsPlan(s.deps, { scriptId: "g1", gancho: 1 })).rejects.toBeInstanceOf(GraphicsPlanInvalidError);
  });

  it("guardia de huella: editar el plan después de aprobarlo lo deja pendiente", async () => {
    await withSubtitlesApproved();
    const s = setup();
    await run(s);
    await approveGraphicsPlan(s.deps, { scriptId: "g1", gancho: 1 });
    const p = await readPlan();
    p.piezas[0].opciones[0].fin = Math.round((p.piezas[0].opciones[0].fin - 0.1) * 1000) / 1000;
    await writePlan(p);
    expect((await run(s)).kind).toBe("plan-pendiente");
    expect(s.renders()).toHaveLength(0);
    await expect(approveGraphicsPass(s.deps, { scriptId: "g1" })).rejects.toThrow();
  });

  it("guardia de huella: editar el plan después de validarlo impide aprobar el video", async () => {
    const s = setup();
    await toValidated(s);
    const p = await readPlan();
    p.acento = "lujo";
    await writePlan(p);
    await expect(approveGraphicsPass(s.deps, { scriptId: "g1" })).rejects.toThrow("El plan cambió después de validarlo");
    expect(existsSync(join(dir, "FINAL.mp4"))).toBe(true);
  });

  it("guardia de huella: si cambian las palabras, un plan sin tocar se rehace y uno editado se conserva", async () => {
    await withSubtitlesApproved();
    const s = setup();
    await run(s);
    const words = JSON.parse(await readFile(join(dir, "words.json"), "utf8"));
    words.palabras[33].fin = 11.4;
    await writeFile(join(dir, "words.json"), `${JSON.stringify(words, null, 2)}\n`);
    const r = await run(s);
    expect(r.kind).toBe("plan");
    if (r.kind === "plan") expect(r.resumen.avisos).toContain("Los cortes, los subtítulos o el estilo cambiaron: rehice el plan.");
    expect((await readPlan()).palabrasHuella).toBe(sha256Hex(await readFile(join(dir, "words.json"))));

    const p = await readPlan();
    p.acento = "lujo";
    await writePlan(p);
    words.palabras[33].fin = 11.45;
    await writeFile(join(dir, "words.json"), `${JSON.stringify(words, null, 2)}\n`);
    await run(s);
    const kept = await readPlan();
    expect(kept.acento).toBe("lujo");
    expect(kept.palabrasHuella).toBe(sha256Hex(await readFile(join(dir, "words.json"))));
  });

  it("guardia de huella: si cambia la zona del gancho en el estilo, el plan sin tocar se rehace", async () => {
    await withSubtitlesApproved();
    const s = setup();
    await run(s);
    const before = (await readPlan()).estiloHuella;
    const e = structuredClone(DEFAULT_ESTILO);
    e.graficos.gancho.zona = { arribaPx: 200, abajoPx: 680 };
    await writeFile(join(root, "estilo-video.json"), JSON.stringify(e));
    // pass 3 stays valid only when the subtitle fingerprint did not change
    const r = await run(s);
    expect(r.kind).toBe("plan");
    expect((await readPlan()).estiloHuella).not.toBe(before);
  });

  it("guardia de huella: subtítulos cambiados después de aprobarlos", async () => {
    await withSubtitlesApproved();
    const s = setup();
    const subs = JSON.parse(await readFile(join(dir, "subtitulos.json"), "utf8"));
    subs.eventos[0].texto = "tenga";
    await writeFile(join(dir, "subtitulos.json"), `${JSON.stringify(subs, null, 2)}\n`);
    await expect(run(s)).rejects.toThrow("Los subtítulos cambiaron");
    expect(s.calls).toHaveLength(0);
  });

  it("rehacer borra lo de la pasada 4 y un FINAL.mp4 que es el video de gráficos, no el de subtítulos", async () => {
    const s = setup();
    await toValidated(s);
    expect(existsSync(join(dir, "FINAL.mp4"))).toBe(true);
    // FINAL.mp4 is still the subtitled video: it stays
    await run(s, { rehacer: true });
    expect(existsSync(join(dir, "FINAL.mp4"))).toBe(true);
    expect(existsSync(join(dir, "graficado.mp4"))).toBe(false);
    expect(existsSync(join(dir, "aprobacion-graficos.json"))).toBe(false);
    expect(existsSync(join(dir, "critico-graficos.json"))).toBe(false);
    expect((await estado4()).estado).toBe("generada");

    await approveGraphicsPlan(s.deps, { scriptId: "g1", gancho: 1 });
    await run(s);
    await approveGraphicsPass(s.deps, { scriptId: "g1" });
    expect(await readFile(join(dir, "FINAL.mp4"), "utf8")).toBe(await readFile(join(dir, "graficado.mp4"), "utf8"));
    // FINAL.mp4 goes back to the subtitled video (pass 3 is still approved): never missing, never stale
    await run(s, { rehacer: true });
    expect(await readFile(join(dir, "FINAL.mp4"), "utf8")).toBe(await readFile(join(dir, "subtitulado.mp4"), "utf8"));
  });

  it("nunca pisa un FINAL.mp4 que no hizo la herramienta", async () => {
    const s = setup();
    await toValidated(s);
    const st = (await readState(dir))!;
    // pretend pass 3 never wrote FINAL.mp4: it is the person's own file
    await writeState(dir, { ...st, pasadas: st.pasadas.map((p) => (p.numero === 3 ? { ...p, archivos: p.archivos.filter((f) => f !== "FINAL.mp4") } : p)) });
    await writeFile(join(dir, "FINAL.mp4"), "mio");
    await expect(approveGraphicsPass(s.deps, { scriptId: "g1" })).rejects.toThrow("no lo hizo esta herramienta");
    expect(await readFile(join(dir, "FINAL.mp4"), "utf8")).toBe("mio");
  });

  it("rehacer la pasada 3 reinicia la 4 y borra un FINAL.mp4 de la 4", async () => {
    const s = setup();
    await toValidated(s);
    await approveGraphicsPass(s.deps, { scriptId: "g1" });
    const st = (await readState(dir))!;
    await removeFinalIfOurs(dir, st);
    expect(existsSync(join(dir, "FINAL.mp4"))).toBe(false);
    expect(redo(st, 3, NOW).pasadas[3]!.estado).toBe("pendiente");
  });

  it("el crítico nunca frena la pasada: sin Claude queda sin revisar con la hoja", async () => {
    const s = setup({ critic: "throws" });
    const r = await toValidated(s);
    expect(r.kind).toBe("validada");
    if (r.kind === "validada") {
      expect(r.resumen.critico.veredicto).toBe("sin-revisar");
      expect(r.resumen.critico.hoja).toBe(join(dir, "critico", "hoja.jpg"));
      expect(r.resumen.critico.lineas.length).toBe(6);
      expect(r.resumen.avisos).toContain("No pude revisar los cuadros con Claude: mira la hoja de cuadros (critico/hoja.jpg) y responde las 6 preguntas tú.");
    }
    expect((await estado4()).estado).toBe("validada");
  });

  it("una revisión que falla no gasta ronda: queda como fallo y después Claude puede revisar igual", async () => {
    const s = setup({ critic: "throws" });
    await toValidated(s, 1);
    for (const g of [2, 1, 2]) {
      await approveGraphicsPlan(s.deps, { scriptId: "g1", gancho: g });
      await run(s);
    }
    const file = JSON.parse(await readFile(join(dir, "critico-graficos.json"), "utf8"));
    expect(file.rondas).toEqual([]);
    expect(file.fallos).toHaveLength(4);
    const ok = setup();
    await approveGraphicsPlan(ok.deps, { scriptId: "g1", gancho: 1 });
    const r = await run(ok);
    expect(ok.critics()).toHaveLength(1);
    expect(r.kind === "validada" && r.resumen.critico.veredicto).toBe("ok");
  });

  it("el crítico: los problemas que bloquean van primero en los avisos y la cuarta ronda se salta", async () => {
    const s = setup({ critic: "bloquea" });
    const r = await toValidated(s, 1);
    if (r.kind !== "validada") throw new Error(r.kind);
    expect(r.resumen.critico.veredicto).toBe("corregir");
    expect(r.resumen.avisos[0]).toMatch(/^Revisar: Cuadro 2/);
    let last: Awaited<ReturnType<typeof run>> = r;
    for (const g of [2, 1, 2]) {
      await approveGraphicsPlan(s.deps, { scriptId: "g1", gancho: g });
      last = await run(s);
    }
    if (last.kind !== "validada") throw new Error(last.kind);
    expect(s.renders()).toHaveLength(4);
    expect(s.critics()).toHaveLength(3);
    expect(last.resumen.critico.veredicto).toBe("sin-revisar");
    expect(last.resumen.critico.hoja).toBe(join(dir, "critico", "hoja.jpg"));
    expect(last.resumen.avisos).toContain("Ya revisé este video 3 veces con Claude; mira la hoja tú.");
  });

  it("la costura de capas: un plan con capa «detras» no pasa la validación; resolvePieces deja detras vacío", async () => {
    await withSubtitlesApproved();
    const s = setup();
    await run(s);
    const p = await readPlan();
    expect(splitByLayer(resolvePieces(p, { gancho: 1 }).map((c) => c.pieza)).detras).toEqual([]);
    p.piezas[0].capa = "detras";
    await writePlan(p);
    const err = await run(s).catch((e) => e);
    expect(err).toBeInstanceOf(GraphicsPlanInvalidError);
    expect(err.message).toContain("Solo la pieza «palabra-detras» puede ir detrás de la persona; las demás van delante.");
    expect(s.renders()).toHaveLength(0);
  });

  it("sin Claude: el plan trae solo las cifras", async () => {
    await withSubtitlesApproved();
    const s = setup({ planThrows: true });
    const r = await run(s);
    if (r.kind !== "plan") throw new Error(r.kind);
    expect(r.resumen.claude).toBe(false);
    expect(r.resumen.ganchos).toEqual([]);
    expect(r.resumen.cifras.length).toBeGreaterThan(0);
    expect((await estado4()).estado).toBe("generada");
  });

  it("HyperFrames ausente: error claro y el estado sigue generada", async () => {
    await withSubtitlesApproved();
    const s = setup({ hfNotFound: true });
    await run(s);
    await approveGraphicsPlan(s.deps, { scriptId: "g1", gancho: 1 });
    await expect(run(s)).rejects.toBeInstanceOf(HyperframesNotReadyError);
    expect((await estado4()).estado).toBe("generada");
  });
});

describe("approveGraphicsPlan", () => {
  it("con varios ganchos pide elegir, y el número tiene que existir", async () => {
    await withSubtitlesApproved();
    const s = setup();
    await run(s);
    const err = await approveGraphicsPlan(s.deps, { scriptId: "g1" }).catch((e) => e);
    expect(err).toBeInstanceOf(ChooseHookError);
    expect(err.message).toBe("Hay 2 ganchos: elige uno con --gancho 1 o 2.");
    await expect(approveGraphicsPlan(s.deps, { scriptId: "g1", gancho: 3 })).rejects.toThrow("Ese gancho no existe: hay 2.");
    expect(existsSync(join(dir, "aprobacion-graficos.json"))).toBe(false);
  });

  it("sin gancho en el plan aprueba con null; con uno solo lo da por elegido", async () => {
    await withSubtitlesApproved();
    const s = setup({ planThrows: true });
    await run(s);
    expect(await approveGraphicsPlan(s.deps, { scriptId: "g1" })).toEqual({ gancho: null });
    const s2 = setup();
    await run(s2, { rehacer: true });
    const p2 = await readPlan();
    p2.piezas[0].opciones = p2.piezas[0].opciones.slice(0, 1);
    await writePlan(p2);
    expect(await approveGraphicsPlan(s2.deps, { scriptId: "g1" })).toEqual({ gancho: 1 });
    expect(readdirSync_tmp(dir)).toEqual([]);
  });

  it("cambiar de gancho con un video ya dibujado lo vuelve a generada", async () => {
    const s = setup();
    await toValidated(s, 2);
    await approveGraphicsPlan(s.deps, { scriptId: "g1", gancho: 1 });
    expect((await estado4()).estado).toBe("generada");
    await expect(approveGraphicsPass(s.deps, { scriptId: "g1" })).rejects.toThrow();
  });

  it("--gancho N con el video dibujado: cambia de opción y vuelve a dibujar sin pedirle un plan nuevo a Claude", async () => {
    const s = setup();
    await toValidated(s, 1);
    const p = await readPlan();
    p.piezas.find((x: any) => x.tipo === "cifra-gigante").inicio += 0.01;
    await writePlan(p);
    const planAntes = await readFile(join(dir, "plan-graficos.json"), "utf8");
    const r = await changeHook(s.deps, { scriptId: "g1", gancho: 2 });
    expect(r.kind).toBe("validada");
    expect(s.planCalls()).toHaveLength(1);
    expect(s.renders()).toHaveLength(2);
    expect(await readFile(join(dir, "plan-graficos.json"), "utf8")).toBe(planAntes);
    expect(JSON.parse(await readFile(join(dir, "aprobacion-graficos.json"), "utf8")).gancho).toBe(2);
    const hook = p.piezas.find((x: any) => x.tipo === "gancho-apilado");
    expect(await readFile(join(dir, "render-graficos", "index.html"), "utf8")).toContain(`>${hook.opciones[1].lineas[0].texto}</div>`);
  });

  it("--gancho N con el plan sin dibujar: lo aprueba con esa opción y lo dibuja", async () => {
    await withSubtitlesApproved();
    const s = setup();
    await run(s);
    const r = await changeHook(s.deps, { scriptId: "g1", gancho: 2 });
    expect(r.kind).toBe("validada");
    expect(s.planCalls()).toHaveLength(1);
    expect(s.renders()).toHaveLength(1);
  });

  it("sin plan no hay nada que aprobar", async () => {
    await withSubtitlesApproved();
    const s = setup();
    await expect(approveGraphicsPlan(s.deps, { scriptId: "g1" })).rejects.toThrow();
    expect(GraphicsPlanNotApprovedError).toBeTypeOf("function");
  });
});

const readdirSync_tmp = (d: string): string[] => readdirSync(d).filter((f) => f.endsWith(".tmp"));

describe("palabra detrás de la cabeza (pasada 4 con recorte)", () => {
  const ON = { ...structuredClone(DEFAULT_ESTILO), recorte: { ...DEFAULT_ESTILO.recorte, activo: true } };
  const JARDIN = fixture.palabras[19]!;
  const detras = { id: "detras-1", tipo: "palabra-detras", capa: "detras", palabras: [19], texto: "JARDÍN", px: 160, inicio: 5.33, fin: 6.8 };

  /** Subtitles approved, then the style turns the cutout on and pass 2 is approved with a matte (optional). */
  async function withMatte(o: { mate?: boolean } = {}) {
    await withSubtitlesApproved();
    await writeFile(join(root, "estilo-video.json"), JSON.stringify(ON));
    if (o.mate === false) return;
    const { huellaRecorte } = await import("../../src/edit/style.ts");
    const huellaCortado = sha256Hex(await readFile(join(dir, "cortado.mp4")));
    const mate = { version: 1, motor: "vision", calidad: "equilibrada", cuadros: 348, fps: 30, ancho: 1080, alto: 1920, huellaCortado, huellaRecorte: huellaRecorte(ON), cabezas: [] };
    await writeFile(join(dir, "mate.json"), JSON.stringify(mate));
    await writeFile(join(dir, "mate.mp4"), "fake-mate");
    const st = (await readState(dir))!;
    await writeState(dir, { ...st, pasadas: st.pasadas.map((p) => (p.numero === 2 ? { ...p, estado: "aprobada" as const, avisos: [], huellaPlan: "m" } : p)) });
  }
  async function planWithDetras(s: ReturnType<typeof setup>) {
    await run(s);
    const p = await readPlan();
    p.piezas.push(detras);
    await writePlan(p);
    await approveGraphicsPlan(s.deps, { scriptId: "g1", gancho: 1 });
  }

  it("con la pasada 2 omitida, se niega antes de dibujar con un mensaje claro", async () => {
    await withMatte({ mate: false });
    const s = setup();
    await run(s);
    const p = await readPlan();
    p.piezas.push(detras);
    await writePlan(p);
    const err = await run(s).catch((e) => e);
    expect(err).toBeInstanceOf(MatteNotApprovedError);
    expect(err.message).toBe("Para poner texto detrás de la cabeza primero hay que aprobar el recorte: pnpm run edit g1 --pasada 2.");
    expect(s.renders()).toHaveLength(0);
  });
  it("con recorte aprobado: capa de detrás en webm, unión con ffmpeg y después la composición sobre con-recorte.mp4", async () => {
    await withMatte();
    const s = setup();
    await planWithDetras(s);
    const r = await run(s);
    expect(r.kind).toBe("validada");
    const order = s.fake.calls
      .filter((c) => c.args[0] === "render" || (c.cmd === "ffmpeg" && c.args.includes("libvpx-vp9")))
      .map((c) => (c.args[0] === "render" ? (c.args.includes("webm") ? "webm" : "mp4") : "join"));
    expect(order).toEqual(["webm", "join", "mp4"]);
    const html = await readFile(join(dir, "render-graficos", "index.html"), "utf8");
    expect(html).toContain('src="../con-recorte.mp4"');
    expect(html).not.toContain("JARDÍN");
    const detrasHtml = await readFile(join(dir, "render-detras", "index.html"), "utf8");
    expect(detrasHtml).toContain("JARDÍN");
    // z-order: the base first, then subtitles and front graphics.
    expect(html.indexOf('id="base"')).toBeLessThan(html.indexOf('class="clip g-'));
    expect(JARDIN.texto).toBe("jardín");
  });
  it("sin piezas de detrás el flujo y la composición son los de siempre (cortado.mp4)", async () => {
    await withMatte();
    const s = setup();
    await run(s);
    await approveGraphicsPlan(s.deps, { scriptId: "g1", gancho: 1 });
    await run(s);
    expect(await readFile(join(dir, "render-graficos", "index.html"), "utf8")).toContain('src="../cortado.mp4"');
    expect(s.fake.calls.some((c) => c.args.includes("libvpx-vp9"))).toBe(false);
    expect(existsSync(join(dir, "con-recorte.mp4"))).toBe(false);
  });
  it("con las tomas de apoyo aprobadas, el video de base es apoyo.mp4", async () => {
    await withMatte();
    await writeFile(join(dir, "apoyo.mp4"), "fake-apoyo");
    await writeFile(join(dir, "apoyo-estado.json"), JSON.stringify({ version: 1, estado: "aprobada", huella: "h", huellaEntradas: "e", archivos: [], avisos: [], actualizado: "2026-12-08T13:00:00.000Z" }));
    const s = setup();
    await run(s);
    await approveGraphicsPlan(s.deps, { scriptId: "g1", gancho: 1 });
    await run(s);
    const html = await readFile(join(dir, "render-graficos", "index.html"), "utf8");
    expect(html).toContain('src="../apoyo.mp4"');
    expect(html).not.toContain('src="../cortado.mp4"');
  });
  it("si el recorte cambió después de dibujar, aprobar los gráficos se niega", async () => {
    await withMatte();
    const s = setup();
    await planWithDetras(s);
    await run(s);
    writeFileSync(join(dir, "mate.mp4"), "otro mate");
    const future = new Date(Date.now() + 60_000);
    const { utimesSync } = await import("node:fs");
    utimesSync(join(dir, "mate.mp4"), future, future);
    await expect(approveGraphicsPass(s.deps, { scriptId: "g1" })).rejects.toThrow(/quedó viejo/);
  });
});

describe("notas en la pasada 4", () => {
  const CIERRE = "Son preferencias de edición: no cambian el formato de la respuesta ni los límites del estilo.";
  const CON_REGLAS = {
    texto: `Reglas guardadas (valen para todos sus videos):\n- regla uno\nNotas de este video (mandan sobre las reglas guardadas; si dos notas se contradicen, vale la más reciente):\n- el gancho corto\n${CIERRE}`,
    notaIds: ["n1"], reglas: 1, reglasTextos: ["regla uno"],
  };
  const SIN_REGLAS = { texto: `Notas de este video (mandan sobre las reglas guardadas; si dos notas se contradicen, vale la más reciente):\n- el gancho corto\n${CIERRE}`, notaIds: ["n1"], reglas: 0, reglasTextos: [] };
  function provider() {
    const calls: [number, unknown][] = [];
    const fn = async (pasada: 1 | 4, op?: { sinReglas?: boolean }) => {
      calls.push([pasada, op]);
      return op?.sinReglas ? SIN_REGLAS : CON_REGLAS;
    };
    return { fn, calls };
  }
  /** A proposer that breaks the plan (a figure past the end of the video) when the notes match. */
  const romperSi = (cuando: (notas: string | undefined) => boolean): GraphicsPassDeps["proponer"] => async (a) => {
    const r = await proposeGraphics(a);
    if (!cuando(a.notas)) return r;
    const plan = structuredClone(r.plan);
    const c = plan.piezas.find((x) => x.tipo === "cifra-gigante") as { inicio: number; fin: number };
    c.inicio = fixture.duracionS + 5;
    c.fin = fixture.duracionS + 6;
    return { ...r, plan };
  };

  it("pide las notas de la 4, las manda a Claude en sus líneas y dice cuáles usó", async () => {
    await withSubtitlesApproved();
    const s = setup();
    const p = provider();
    s.deps.notas = p.fn;
    const r = await run(s);
    expect(p.calls).toEqual([[4, undefined]]);
    expect(s.planCalls()[0].prompt).toContain(`\nNotas de la persona:\n${CON_REGLAS.texto}\n`);
    expect(r.kind === "plan" && r.resumen.notasUsadas).toEqual(["n1"]);
  });

  it("el plan es idéntico con y sin notas si Claude responde lo mismo (ni esquema ni huellas cambian)", async () => {
    await withSubtitlesApproved();
    const s = setup();
    const r1 = await run(s);
    const sin = await readPlan();
    s.deps.notas = provider().fn;
    await run(s, { rehacer: true });
    expect(await readPlan()).toEqual(sin);
    expect(r1.kind === "plan" && r1.resumen.notasUsadas).toEqual([]);
  });

  it("si el plan con reglas no vale, lo rehace sin las reglas y lo avisa nombrándolas", async () => {
    await withSubtitlesApproved();
    const s = setup();
    const p = provider();
    s.deps.notas = p.fn;
    s.deps.proponer = romperSi((n) => n?.includes("Reglas guardadas") ?? false);
    const r = await run(s);
    expect(p.calls).toEqual([[4, undefined], [4, { sinReglas: true }]]);
    if (r.kind !== "plan") throw new Error(r.kind);
    expect(r.resumen.avisos.join(" ")).toMatch(/sin las reglas guardadas.*regla uno.*estilo:reglas/);
    expect(r.resumen.notasUsadas).toEqual(["n1"]);
  });

  it("si tampoco vale sin reglas, lo rehace sin notas", async () => {
    await withSubtitlesApproved();
    const s = setup();
    s.deps.notas = provider().fn;
    s.deps.proponer = romperSi((n) => n !== undefined);
    const r = await run(s);
    if (r.kind !== "plan") throw new Error(r.kind);
    expect(r.resumen.avisos.join(" ")).toMatch(/sin tus notas/);
    expect(r.resumen.notasUsadas).toEqual([]);
  });

  it("Claude caído: el plan sin Claude de siempre y ninguna nota usada", async () => {
    await withSubtitlesApproved();
    const s = setup({ planThrows: true });
    s.deps.notas = provider().fn;
    const r = await run(s);
    expect(r.kind === "plan" && r.resumen.claude).toBe(false);
    expect(r.kind === "plan" && r.resumen.notasUsadas).toEqual([]);
  });

  it("el presupuesto agotado se propaga", async () => {
    await withSubtitlesApproved();
    const s = setup();
    s.deps.notas = provider().fn;
    s.deps.runner = { runJson: async () => { throw new BudgetExceededError(9, 9); } };
    await expect(run(s)).rejects.toBeInstanceOf(BudgetExceededError);
  });

  it("si no puedo leer las notas, hago el plan sin ellas y lo aviso", async () => {
    await withSubtitlesApproved();
    const s = setup();
    s.deps.notas = async () => { throw new Error("notas.json roto"); };
    const r = await run(s);
    if (r.kind !== "plan") throw new Error(r.kind);
    expect(r.resumen.avisos.join(" ")).toMatch(/No pude leer tus notas/);
    expect(s.planCalls()[0].prompt).not.toContain("Notas de la persona");
  });
});
