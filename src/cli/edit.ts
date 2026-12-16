import { readFileSync, statSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { openDb } from "../db/client.ts";
import { migrate } from "../db/migrate.ts";
import { apoyoPendiente, apoyoPorAprobar, approveApoyoPass, runApoyoPass } from "../edit/apoyo-pass.ts";
import { type EditArgs, describeGraphicsResult, describeMateResult, describeNext, describeSoundResult, parseEditArgs, tramoSoloSubtitulos } from "../edit/cli-args.ts";
import { colaDeCierreS } from "../edit/piezas/cierre.ts";
import { editConfigFromEnv } from "../edit/config.ts";
import { ESTILOS_DIR } from "../edit/estilos.ts";
import {
  crearNotasProvider, decidirAjusteDeNota, describeAjusteAceptado, describeNotaResultado, describeNotas, elegirEstilo, marcarAplicadas, quitarNota,
  registrarEstiloUsado, registrarNota,
} from "../edit/nota-flow.ts";
import { candidatasAReglas, readNotas } from "../edit/notas.ts";
import type { PasadaConNotas } from "../edit/notas.ts";
import { REGLAS_PATH, ofertaReglas } from "../edit/reglas.ts";
import { idiomaDelProyecto } from "../edit/idioma.ts";
import { correrFino } from "../edit/edicion-fina-cli.ts";
import { approveCutPass, cambiosDesdeLosCortes, folderOf, runCutPass } from "../edit/cut-pass.ts";
import { enumerar } from "../edit/huella-entradas.ts";
import { describeEditError } from "../edit/friendly-error.ts";
import { approveGraphicsPass, approveGraphicsPlan, changeHook, runGraphicsPass } from "../edit/graphics-pass.ts";
import { resolveHyperframes } from "../edit/hyperframes.ts";
import { createRunProcess } from "../edit/proc.ts";
import { cargarVocabularioProyecto } from "../edit/vocabulario.ts";
import { createWhisperRunTranscriber } from "../edit/run-transcriber.ts";
import { editPreflight } from "../edit/preflight.ts";
import { approveMattePass, runMattePass } from "../edit/matte-pass.ts";
import { recorteCacheDir, type Segmenter } from "../edit/segmenter.ts";
import { createOnnxSegmenter, ModeloCatalogoSchema, type ModeloCatalogo } from "../edit/segmenter-onnx.ts";
import { createVisionSegmenter } from "../edit/segmenter-vision.ts";
import { approveSoundPass, runSoundPass } from "../edit/sound-pass.ts";
import { loadEstilo } from "../edit/style.ts";
import { nextPass, passToApprove, planToApprove, readState } from "../edit/state.ts";
import { approveSubtitlePass, runSubtitlePass } from "../edit/subtitle-pass.ts";
import { resolveTake, resolveTomasTipos } from "../edit/take.ts";
import { createClaudeCliEngine } from "../runner/claude-cli-engine.ts";
import { createRunner } from "../runner/runner.ts";

// El editor tiene su propio tope: la corrida diaria de las 7 am no puede dejarlo sin llamadas antes de editar.
const EDITOR_DAILY_CALLS = 120;

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

let args: EditArgs;
try {
  args = parseEditArgs(process.argv.slice(2));
} catch (err) {
  fail(describeEditError(err));
}
const values = args;
const explicitPass = args.pasada;
const tramo = args.tramo;
const scriptId = args.scriptId;

/** Set once the style is chosen: the notes and kept rules the two planners read. */
let notasProvider: ReturnType<typeof crearNotasProvider> | undefined;

const sec = (n: number) => n.toFixed(1).replace(".", ",");
const isFile = (p: string) => {
  try {
    return statSync(p).isFile();
  } catch {
    return false;
  }
};

const readText = (p: string) => {
  try {
    return readFileSync(p, "utf8");
  } catch {
    return null;
  }
};

async function cutPass(config: ReturnType<typeof editConfigFromEnv>, id: string, rehacer = explicitPass === 1): Promise<void> {
  const pre = editPreflight({ config, platform: process.platform });
  if (!pre.ok) fail(pre.reason);
  const tomas = await resolveTake({ scriptId: id, outRoot: config.outRoot, tomaArg: values.toma });
  const tomaPath = tomas[0] as string;

  const db = openDb();
  try {
    await migrate(db);
    const runner = createRunner({ db, engine: createClaudeCliEngine(), dailyCalls: EDITOR_DAILY_CALLS, now: () => new Date(), timeZone: values.tz });
    const run = createRunProcess();
    const transcriber = createWhisperRunTranscriber({ run, whisperBin: config.whisperBin, modelPath: config.modelPath, dtwPreset: config.dtwPreset, detectarIdioma: true, vocabulario: cargarVocabularioProyecto(folderOf(config, id)) });
    const onStart = () => console.log("Voy a escuchar la toma, detectar las pausas y armar los cortes. Puede tardar unos minutos.");
    const { estilo } = await loadEstilo(config.estiloPath);
    const res = await runCutPass({ run, transcriber, runner, config, now: () => new Date(), onStart, lienzo: estilo.lienzo, colaCierreS: colaDeCierreS("."), ...(notasProvider ? { notas: notasProvider } : {}) }, { scriptId: id, tomaPath, tomasPaths: tomas, rehacer });
    if (res.kind === "validada") await marcarAplicadas(res.dir, res.resumen.notasUsadas, new Date());

    if (res.kind === "ya-aprobada") {
      console.log("Los cortes de este guion ya están aprobados. Para rehacerlos: pnpm run edit <id> --pasada 1");
    } else if (res.kind === "ya-validada") {
      console.log("Los cortes ya están listos y el plan no cambió.");
      console.log(`Video: ${join(res.dir, "cortado.mp4")}`);
      console.log(`Si te gusta: pnpm run edit ${id} --aprobar`);
    } else {
      const words = JSON.parse(await readFile(join(res.dir, "words.json"), "utf8")) as { palabras: { texto: string }[] };
      const plan = JSON.parse(await readFile(join(res.dir, "plan-cortes.json"), "utf8")) as { pausas: { inicio: number; fin: number }[] };
      const pausasS = plan.pausas.reduce((acc, p) => acc + (p.fin - p.inicio), 0);
      const r = res.resumen;
      console.log("\nLo que dijiste:");
      console.log(words.palabras.map((p) => p.texto).join(" "));
      console.log(`\nQuité ${r.pausasQuitadas} pausas (${sec(pausasS)} s) y ${r.palabrasQuitadas} palabras repetidas. Quedó de ${sec(r.duracionOriginalS)} s a ${sec(r.duracionFinalS)} s.`);
      for (const a of r.avisos) console.log(`Aviso: ${a}`);
      console.log(`\nVideo: ${join(res.dir, "cortado.mp4")}`);
      console.log(`Revisa el video y el plan (plan-cortes.json). Si te gusta: pnpm run edit ${id} --aprobar`);
    }
  } finally {
    db.close();
  }
}

/** Support takes (between the cuts and the cutout): footage of the place laid over the voice. Needs the cuts approved. */
async function apoyoPass(config: ReturnType<typeof editConfigFromEnv>, id: string): Promise<void> {
  const db = openDb();
  try {
    await migrate(db);
    const runner = createRunner({ db, engine: createClaudeCliEngine(), dailyCalls: EDITOR_DAILY_CALLS, now: () => new Date(), timeZone: values.tz });
    const run = createRunProcess();
    const { estilo } = await loadEstilo(config.estiloPath);
    const forzar = await resolveTomasTipos({ scriptId: id, outRoot: config.outRoot });
    const onStart = () => console.log("Voy a poner las tomas de apoyo sobre tu voz. Puede tardar un momento.");
    const res = await runApoyoPass({ run, runner, config, now: () => new Date(), estilo, onStart }, { scriptId: id, rehacer: values.rehacer, forzar });
    if (res.kind === "omitida") console.log(`${res.aviso} Sigue: pnpm run edit ${id}.`);
    else if (res.kind === "ya-aprobada") console.log("Las tomas de apoyo ya están aprobadas. Para rehacerlas: pnpm run edit <id> --rehacer.");
    else if (res.kind === "ya-generada") console.log(`Las tomas de apoyo ya están listas y el plan no cambió. Mira apoyo.mp4. Si te gusta: pnpm run edit ${id} --aprobar.`);
    else {
      const r = res.resumen;
      console.log(`\nPuse ${r.apoyos} ${r.apoyos === 1 ? "toma de apoyo" : "tomas de apoyo"} (${r.coberturaPct} % del video).`);
      for (const a of r.avisos) console.log(`Aviso: ${a}`);
      console.log(`\nVideo: ${join(res.dir, "apoyo.mp4")}`);
      console.log(`Revisa el video y el plan (apoyos.json). Si te gusta: pnpm run edit ${id} --aprobar.`);
    }
  } finally {
    db.close();
  }
}

async function subtitlePass(config: ReturnType<typeof editConfigFromEnv>, id: string): Promise<void> {
  const run = createRunProcess();
  const tool = resolveHyperframes({ platform: process.platform, env: process.env, nodeBin: process.execPath, isFile, readText });
  const onStart = () => console.log("Voy a poner los subtítulos palabra por palabra. Puede tardar unos minutos.");
  // A span is only a preview: it never redoes the pass.
  const res = await runSubtitlePass({ run, config, now: () => new Date(), tool, platform: process.platform, onStart }, { scriptId: id, rehacer: explicitPass === 3 && !tramo, tramo });
  if (res.kind === "ya-aprobada") {
    console.log("Los subtítulos de este guion ya están aprobados. Para mirar otro estilo sin cambiar nada: pnpm run edit <id> --pasada 3 --tramo 0:00-0:05 --estilo <archivo>.");
    console.log("Para rehacerlos: pnpm run edit <id> --pasada 3. Ojo: borra tus correcciones en subtitulos.json y el FINAL.mp4 aprobado.");
  } else if (res.kind === "ya-validada") {
    console.log("Los subtítulos ya están listos y el plan no cambió.");
    console.log(`Video: ${join(res.dir, "subtitulado.mp4")}`);
    console.log(`Si te gusta: pnpm run edit ${id} --aprobar`);
  } else if (res.kind === "tramo") {
    console.log(`Tramo listo: ${res.archivo}`);
    console.log("Es solo una vista previa: no cambia nada de lo que ya tienes.");
  } else {
    const r = res.resumen;
    console.log(`\nPuse ${r.palabras} palabras en ${r.eventos} subtítulos.`);
    if (r.fusionadas > 0) console.log(`${r.fusionadas} palabras cortas y rápidas (como «de» o «la») se muestran junto a otra palabra para que alcances a leerlas.`);
    if (r.omitidas > 0) console.log(`${r.omitidas} ${r.omitidas === 1 ? "marca sin letras no se muestra" : "marcas sin letras no se muestran"}.`);
    for (const a of r.avisos) console.log(`Aviso: ${a}`);
    console.log(`\nVideo: ${join(res.dir, "subtitulado.mp4")}`);
    console.log(`Revísalo. Si te gusta: pnpm run edit ${id} --aprobar. Si quieres corregir un texto, edita subtitulos.json y vuelve a correr pnpm run edit ${id}.`);
  }
}

async function graphicsPass(config: ReturnType<typeof editConfigFromEnv>, id: string, gancho?: number, rehacer = explicitPass === 4, reabrir = false): Promise<void> {
  const db = openDb();
  try {
    await migrate(db);
    const runner = createRunner({ db, engine: createClaudeCliEngine(), dailyCalls: EDITOR_DAILY_CALLS, now: () => new Date(), timeZone: values.tz });
    const run = createRunProcess();
    const tool = resolveHyperframes({ platform: process.platform, env: process.env, nodeBin: process.execPath, isFile, readText });
    const state = await readState(folderOf(config, id));
    const estado4 = state?.pasadas[3]?.estado;
    if (gancho === undefined && (rehacer || (estado4 !== "generada" && estado4 !== "validada"))) console.log("Voy a pedirle a Claude el gancho y las cifras.");
    const onStart = () => console.log("Voy a dibujar los gráficos y revisarlos. Puede tardar unos minutos.");
    const deps = { run, config, now: () => new Date(), tool, platform: process.platform, runner, onStart, ...(notasProvider ? { notas: notasProvider } : {}) };
    if (gancho !== undefined) console.log(`Cambio al gancho ${gancho}; el plan y tus cambios se quedan como están.`);
    const res = gancho !== undefined ? await changeHook(deps, { scriptId: id, gancho, ...(reabrir ? { reabrir } : {}) }) : await runGraphicsPass(deps, { scriptId: id, rehacer });
    if (res.kind === "plan") await marcarAplicadas(res.dir, res.resumen.notasUsadas, new Date());
    console.log("");
    for (const line of describeGraphicsResult(res, id)) console.log(line);
  } finally {
    db.close();
  }
}

/** The cutout backends, in the order `chooseSegmenter` tries them. None downloads anything: that is `recorte:preparar`. */
function segmentersFor(run: ReturnType<typeof createRunProcess>): Segmenter[] {
  const repo = (rel: string) => fileURLToPath(new URL(`../../${rel}`, import.meta.url));
  const cacheDir = recorteCacheDir(process.platform, process.env, homedir());
  const vision = createVisionSegmenter({ run, platform: process.platform, cacheDir, swiftBin: "swiftc", sourcePath: repo("native/macos/segmentar-persona.swift") });
  let catalogo: ModeloCatalogo = { modelos: [] };
  try {
    catalogo = ModeloCatalogoSchema.parse(JSON.parse(readFileSync(repo("recorte-modelos.json"), "utf8")));
  } catch {
    // without a catalogue the ONNX backends simply say the model is not confirmed
  }
  const onnx = (modelId: "modnet" | "mediapipe") =>
    createOnnxSegmenter({ run, platform: process.platform, cacheDir, modelId, scriptPath: repo("scripts/segmentar_onnx.py"), catalogo });
  return [vision, onnx("modnet"), onnx("mediapipe")];
}

async function mattePass(config: ReturnType<typeof editConfigFromEnv>, id: string): Promise<void> {
  const run = createRunProcess();
  const { estilo } = await loadEstilo(config.estiloPath);
  const onStart = () => console.log("Recortando a la persona… esto tarda unos minutos.");
  const res = await runMattePass({ run, config, segmenters: segmentersFor(run), platform: process.platform, now: () => new Date(), estilo, onStart }, { scriptId: id, rehacer: args.rehacer });
  for (const line of describeMateResult(res, id)) console.log(line);
}

async function soundPass(config: ReturnType<typeof editConfigFromEnv>, id: string): Promise<void> {
  // No database and no runner: Claude is not asked anything in this pass.
  const run = createRunProcess();
  const onStart = () => console.log("Voy a poner los efectos y la música y a medir el volumen. Puede tardar un momento.");
  const res = await runSoundPass(
    { run, config, now: () => new Date(), onStart },
    { scriptId: id, rehacer: explicitPass === 5, sinMusica: values.sinMusica, ...(values.musica !== undefined ? { musica: values.musica } : {}) },
  );
  console.log("");
  for (const line of describeSoundResult(res, id)) console.log(line);
}

async function noteCommand(config: ReturnType<typeof editConfigFromEnv>, id: string, nombreEstilo: string, recordar: () => Promise<void>): Promise<void> {
  const dir = folderOf(config, id);
  const now = () => new Date();
  if (values.notas) {
    for (const line of describeNotas(await readNotas(dir))) console.log(line);
    return;
  }
  if (values.notaQuitar !== undefined) {
    const n = await quitarNota({ config }, { scriptId: id, n: values.notaQuitar });
    console.log(`Quité la nota ${values.notaQuitar} («${n.texto}»). Ya no se le pasa a Claude.`);
    return;
  }
  if (values.notaOk !== undefined || values.notaNo !== undefined) {
    const n = (values.notaOk ?? values.notaNo) as number;
    const r = await decidirAjusteDeNota({ config, now }, { scriptId: id, n, decision: values.notaOk !== undefined ? "aceptar" : "rechazar" });
    for (const line of values.notaOk !== undefined ? describeAjusteAceptado(r, id) : [r.texto]) console.log(line);
    return;
  }
  const texto = values.nota as string;
  const db = openDb();
  let res: Awaited<ReturnType<typeof registrarNota>>;
  try {
    await migrate(db);
    const runner = createRunner({ db, engine: createClaudeCliEngine(), dailyCalls: EDITOR_DAILY_CALLS, now, timeZone: values.tz });
    console.log("Le pregunto a Claude a qué pasada va tu nota…");
    res = await registrarNota({ runner, config, now }, { scriptId: id, texto, ...(explicitPass !== undefined ? { pasada: explicitPass as PasadaConNotas } : {}) });
  } finally {
    db.close();
  }
  for (const line of describeNotaResultado(res, id)) console.log(line);
  if (res.kind !== "ahora") return;
  notasProvider = crearNotasProvider({ dir, reglasPath: REGLAS_PATH, estilo: nombreEstilo });
  console.log("");
  if (res.pasada === 1) await cutPass(config, id, true);
  else await graphicsPass(config, id, undefined, true);
  await recordar();
}

try {
  if (args.fino) {
    await correrFino({ scriptId, ...(args.estilo !== undefined ? { estilo: args.estilo } : {}) });
    process.exit(0);
  }
  const soloNotas = values.notas || values.notaQuitar !== undefined || values.notaNo !== undefined;
  const elegido = await elegirEstilo({
    config: editConfigFromEnv(),
    scriptId,
    arg: values.estilo,
    pasadaPedida: explicitPass,
    estilosDir: ESTILOS_DIR,
    isFile,
    necesitaEstilo: !soloNotas,
  });
  if (elegido.aviso && !soloNotas) console.log(elegido.aviso);
  // The language chosen for this video in the panel («Idioma del video») wins over WHISPER_LANG.
  const idiomaElegido = await idiomaDelProyecto(folderOf(elegido.config, scriptId));
  const config = idiomaElegido === null ? elegido.config : { ...elegido.config, language: idiomaElegido };
  const recordar = () => registrarEstiloUsado({ config, scriptId, nombre: elegido.nombre, ruta: elegido.rutaRecordar, now: new Date() });
  const esNota = values.nota !== undefined || values.notas || values.notaOk !== undefined || values.notaNo !== undefined || values.notaQuitar !== undefined;
  if (esNota) {
    await noteCommand(config, scriptId, elegido.nombre, recordar);
    process.exit(0);
  }
  notasProvider = crearNotasProvider({ dir: folderOf(config, scriptId), reglasPath: REGLAS_PATH, estilo: elegido.nombre });
  const state = await readState(folderOf(config, scriptId));
  const estado4 = state?.pasadas[3]?.estado;
  if (args.gancho !== undefined) {
    if (estado4 === "generada" || estado4 === "validada") await graphicsPass(config, scriptId, args.gancho);
    else if (estado4 === "aprobada") await graphicsPass(config, scriptId, args.gancho, false, true); // takes the approval back; the sound pass after it starts over
    else fail(`Todavía no hay un plan de gráficos para elegir el gancho. Sigue: pnpm run edit ${scriptId}.`);
  } else if (values.aprobar) {
    if (state && planToApprove(state) === 4) {
      const { gancho } = await approveGraphicsPlan({ config, now: () => new Date() }, { scriptId, ...(args.gancho !== undefined ? { gancho: args.gancho } : {}) });
      console.log(`Plan aprobado${gancho !== null ? ` (gancho ${gancho})` : ""}. Corre pnpm run edit ${scriptId} para dibujarlo.`);
    } else if (await apoyoPorAprobar(folderOf(config, scriptId))) {
      await approveApoyoPass({ config, now: () => new Date() }, { scriptId });
      console.log(`Tomas de apoyo aprobadas. Sigue: pnpm run edit ${scriptId}.`);
    } else {
      const n = state ? passToApprove(state) : null;
      if (n === 2) {
        const { estilo } = await loadEstilo(config.estiloPath);
        await approveMattePass({ config, run: createRunProcess(), now: () => new Date(), estilo }, { scriptId });
        console.log(`Recorte aprobado. Sigue: pnpm run edit ${scriptId} para poner los subtítulos.`);
      } else if (n === 1) {
        await approveCutPass({ config, now: () => new Date() }, { scriptId });
        console.log(`Cortes aprobados. Sigue: pnpm run edit ${scriptId} para poner los subtítulos.`);
      } else if (n === 3) {
        const { final } = await approveSubtitlePass({ config, now: () => new Date() }, { scriptId });
        console.log(`Subtítulos aprobados. Tu video quedó en ${final}. Sigue: pnpm run edit ${scriptId} para ponerle el gancho y las cifras.`);
      } else if (n === 4) {
        const { final } = await approveGraphicsPass({ config, now: () => new Date() }, { scriptId });
        console.log(`Gráficos aprobados. Tu video quedó en ${final}. Sigue: pnpm run edit ${scriptId} para ponerle el sonido.`);
      } else if (n === 5) {
        const { final } = await approveSoundPass({ config, now: () => new Date() }, { scriptId });
        console.log(`Sonido aprobado. Tu video quedó en ${final}. Está listo para revisarlo y publicarlo desde el panel: yo nunca publico solo.`);
        const oferta = ofertaReglas(candidatasAReglas(await readNotas(folderOf(config, scriptId))), scriptId);
        if (oferta.length > 0) console.log(`\n${oferta.join("\n")}`);
      } else {
        console.log("No hay nada listo para aprobar todavía.");
        if (state) console.log(describeNext(state, scriptId));
      }
      if (n !== null) await recordar();
    }
  } else {
    let pass = explicitPass ?? (state ? nextPass(state) : 1);
    // The cuts on disk were made with other takes, marks («Hablando» / «Casa»), names or canvas: whatever pass was next,
    // the work starts again from the cuts, so nothing is built on a plan that no longer holds.
    if (state && explicitPass === undefined && pass !== 1 && !tramo) {
      const cambios = await (async () => {
        const tomas = await resolveTake({ scriptId, outRoot: config.outRoot, tomaArg: values.toma });
        const { estilo } = await loadEstilo(config.estiloPath);
        return cambiosDesdeLosCortes({ config, lienzo: estilo.lienzo, colaCierreS: colaDeCierreS(".") }, { scriptId, tomas });
      })().catch(() => [] as string[]);
      if (cambios.length > 0) {
        console.log(`Desde que armé los cortes cambió ${enumerar(cambios)}. Vuelvo a empezar desde los cortes para que el video salga con lo que hay ahora.`);
        pass = 1;
      }
    }
    if (pass === null && state) {
      console.log(describeNext(state, scriptId));
      console.log(`Carpeta: ${folderOf(config, scriptId)}`);
    } else {
      if (tramo && pass !== 3) fail(tramoSoloSubtitulos(scriptId));
      if ((values.musica !== undefined || values.sinMusica) && pass !== 5) fail(`La música se elige en la pasada 5: pnpm run edit ${scriptId} --musica <archivo>.`);
      if (pass === 1) await cutPass(config, scriptId);
      else if (pass === 2 && explicitPass === undefined && (await apoyoPendiente(folderOf(config, scriptId)))) await apoyoPass(config, scriptId);
      else if (pass === 2) await mattePass(config, scriptId);
      else if (pass === 3) await subtitlePass(config, scriptId);
      else if (pass === 5) await soundPass(config, scriptId);
      else await graphicsPass(config, scriptId);
      // A span is only a preview: it does not mean the video now uses this style.
      if (!tramo) await recordar();
    }
  }
} catch (err) {
  fail(describeEditError(err));
}
