/**
 * End-to-end harness of the video editor: makes a fresh project from a folder of takes, edits it exactly as the panel's
 * «Editar» does (same loop, same child command), and checks the finished reel, one PASS / FAIL line per check. It leaves a
 * contact sheet, the frames of the closing card and a short report.
 *
 *   pnpm run edit:e2e --tomas <carpeta> [--id _e2e] [--estilo inmobiliaria-claro] [--nombres "La Pradera, Ruitoque"]
 *                     [--hablando "MVI_3134,MVI_3147"] [--camara-de-lado si] [--salida <carpeta>] [--cierre-de-prueba <carpeta de respaldo>]
 *
 * It really edits: it calls Claude and takes several minutes. The project id has to start with `_` (those never show in
 * the panel), and an existing project is never overwritten. `--cierre-de-prueba` copies `brand/` to the given folder, puts a
 * closing card with test data in `brand/cierre.json` for the run when the brand has none, and leaves `brand/` as it was.
 */
import { cpSync, existsSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { openDb } from "../db/client.ts";
import { leerTiposTomas, videoBaseDe } from "../edit/apoyo-pass.ts";
import { tablaDeArnes } from "../edit/audio-arnes.ts";
import { editConfigFromEnv } from "../edit/config.ts";
import {
  chequearCierreEnPlan,
  chequearConteo,
  chequearNombres,
  chequearSonido,
  chequearSubtitulosFueraDelCierre,
  chequearTomas,
  chequearVideo,
  diferenciaMedia,
  LIMITES_E2E,
  lineaDe,
  tiemposDeHoja,
} from "../edit/e2e-chequeos.ts";
import type { ChequeoE2e } from "../edit/e2e-chequeos.ts";
import { sha256File } from "../edit/final-output.ts";
import { cargarCierreTexto, CIERRE_JSON } from "../edit/piezas/cierre.ts";
import { probeTake } from "../edit/probe.ts";
import { createRunProcess } from "../edit/proc.ts";
import { buildVerifyArgs, parseEbur128 } from "../edit/sound-mix.ts";
import { correrArnesDeProyecto } from "../edit/sound-pass.ts";
import { createEditorRuns, defaultRunStep, siguienteAccion } from "../panel/editor-run.ts";

const { values } = parseArgs({
  options: {
    tomas: { type: "string" },
    id: { type: "string", default: "_e2e" },
    estilo: { type: "string", default: "inmobiliaria-claro" },
    nombres: { type: "string", default: "" },
    hablando: { type: "string" },
    "camara-de-lado": { type: "string" },
    salida: { type: "string" },
    "cierre-de-prueba": { type: "string" },
  },
});

const fail = (m: string): never => {
  console.error(m);
  process.exit(1);
};

const id = values.id;
if (!/^_[a-z0-9][a-z0-9-]*$/.test(id)) fail("El id del proyecto de prueba tiene que empezar con «_» (así no aparece en el panel). Ejemplo: --id _e2e");
if (!values.tomas) fail("Falta la carpeta de las tomas. Ejemplo: pnpm run edit:e2e --tomas ~/Videos/mis-tomas");
const carpetaTomas = resolve((values.tomas as string).replace(/^~(?=\/)/, homedir()));
if (!existsSync(carpetaTomas)) fail(`No encuentro la carpeta de tomas «${carpetaTomas}».`);
const lado = values["camara-de-lado"];
if (lado !== undefined && !["auto", "si", "no", "encajar"].includes(lado)) fail("--camara-de-lado tiene que ser auto, si, no o encajar.");

const config = editConfigFromEnv();
const dir = join(config.outRoot, id);
if (existsSync(dir)) fail(`Ya existe ${dir}. Esta prueba siempre empieza de cero: bórralo o usa otro --id.`);
const salida = resolve(values.salida ?? join(dir, "e2e"));
const tomas = readdirSync(carpetaTomas)
  .filter((f) => /\.(mp4|mov|m4v)$/i.test(f))
  .sort()
  .map((f) => join(carpetaTomas, f));
if (tomas.length === 0) fail(`En «${carpetaTomas}» no hay videos (.mp4 o .mov).`);
const nombres = values.nombres.split(",").map((n) => n.trim()).filter((n) => n !== "");
const hablando = values.hablando?.split(",").map((n) => n.trim()).filter((n) => n !== "");

// The transcriber's model: the same default the panel is started with on this kind of install, when nothing else is set.
const modeloPorDefecto = join(homedir(), ".cache", "whisper-cpp", "ggml-small.bin");
if (!process.env.WHISPER_MODEL && existsSync(modeloPorDefecto)) process.env.WHISPER_MODEL = modeloPorDefecto;

// ---------------------------------------------------------------------------------------------- brand, with a way back

const BRAND = "brand";
const CIERRE_DE_PRUEBA = { activo: true, lema: "Lema de prueba", nombre: "Marca de prueba", telefono: "+00 000 000 0000", instagram: "@marcadeprueba" };
const respaldo = values["cierre-de-prueba"] ? resolve(values["cierre-de-prueba"]) : null;
let cierreOriginal: Buffer | null = null;
let cierreEscrito = false;

function archivosDe(raiz: string, rel = ""): string[] {
  return readdirSync(join(raiz, rel), { withFileTypes: true })
    .flatMap((e) => (e.isDirectory() ? archivosDe(raiz, join(rel, e.name)) : [join(rel, e.name)]))
    .sort();
}

async function mismosArchivos(a: string, b: string): Promise<string[]> {
  const [fa, fb] = [archivosDe(a), archivosDe(b)];
  const distintos = [...fa.filter((f) => !fb.includes(f)).map((f) => `sobra ${f}`), ...fb.filter((f) => !fa.includes(f)).map((f) => `falta ${f}`)];
  for (const f of fa.filter((x) => fb.includes(x))) {
    if (statSync(join(a, f)).size !== statSync(join(b, f)).size || (await sha256File(join(a, f))) !== (await sha256File(join(b, f)))) distintos.push(`cambió ${f}`);
  }
  return distintos;
}

function ponerCierreDePrueba(): void {
  if (respaldo === null) return;
  rmSync(respaldo, { recursive: true, force: true });
  cpSync(BRAND, respaldo, { recursive: true });
  let hay = false;
  try {
    hay = cargarCierreTexto(".") !== null;
  } catch {
    hay = false;
  }
  if (hay) return;
  cierreOriginal = existsSync(CIERRE_JSON) ? readFileSync(CIERRE_JSON) : null;
  writeFileSync(CIERRE_JSON, `${JSON.stringify(CIERRE_DE_PRUEBA, null, 2)}\n`);
  cierreEscrito = true;
}

/** Puts `brand/cierre.json` back as it was. Synchronous, so it also runs when the harness is interrupted. */
function devolverCierre(): void {
  if (!cierreEscrito) return;
  if (cierreOriginal === null) rmSync(CIERRE_JSON, { force: true });
  else writeFileSync(CIERRE_JSON, cierreOriginal);
  cierreEscrito = false;
}
for (const s of ["SIGINT", "SIGTERM"] as const) {
  process.on(s, () => {
    devolverCierre();
    process.exit(130);
  });
}

// ------------------------------------------------------------------------------------------------------------ measuring

const run = createRunProcess();
const INFO = ["-nostdin", "-hide_banner", "-loglevel", "error", "-y"];

async function llamadasAClaude(): Promise<number | null> {
  try {
    const db = openDb();
    try {
      const r = await db.execute("SELECT COUNT(*) AS n FROM llm_runs WHERE cache_hit = 0");
      return Number(r.rows[0]?.n ?? 0);
    } finally {
      db.close();
    }
  } catch {
    return null;
  }
}

/** The middle band of a frame (where the closing card lives), small and grey, as bytes. */
async function franjaCentral(video: string, t: number, archivo: string): Promise<Uint8Array> {
  await run(config.ffmpegBin, [...INFO, "-ss", t.toFixed(3), "-i", video, "-frames:v", "1", "-vf", "crop=iw*0.7:ih*0.26:iw*0.15:ih*0.33,scale=96:64,format=gray", "-f", "rawvideo", archivo]);
  return new Uint8Array(await readFile(archivo));
}

async function cuadro(video: string, t: number, archivo: string, ancho?: number): Promise<void> {
  await run(config.ffmpegBin, [...INFO, "-ss", Math.max(0, t).toFixed(3), "-i", video, "-frames:v", "1", ...(ancho ? ["-vf", `scale=${ancho}:-2`] : []), archivo]);
}

async function leerJson(archivo: string): Promise<unknown> {
  try {
    return JSON.parse(await readFile(archivo, "utf8"));
  } catch {
    return null;
  }
}

// ------------------------------------------------------------------------------------------------------------------ run

const chequeos: ChequeoE2e[] = [];
const notas: string[] = [];
const anota = (c: ChequeoE2e | ChequeoE2e[]) => chequeos.push(...(Array.isArray(c) ? c : [c]));
const inicio = Date.now();
const antes = await llamadasAClaude();
let brandIgual: string[] | null = null;

try {
  ponerCierreDePrueba();
  let hayCierre = false;
  try {
    hayCierre = cargarCierreTexto(".") !== null;
  } catch {
    hayCierre = false;
  }

  // 1. A fresh project, with the files the panel writes: the takes (no marks), the name and the proper names.
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, "manifest.json"), `${JSON.stringify({ takes: tomas.map((path) => ({ path, sizeBytes: statSync(path).size })), ...(lado ? { camaraDeLado: lado } : {}) }, null, 2)}\n`);
  await writeFile(join(dir, "proyecto.json"), `${JSON.stringify({ nombre: `Prueba de punta a punta (${id})`, creado: new Date().toISOString() }, null, 2)}\n`);
  if (nombres.length > 0) await writeFile(join(dir, "vocabulario.json"), `${JSON.stringify({ nombres }, null, 2)}\n`);
  console.log(`Proyecto ${dir}: ${tomas.length} tomas, estilo ${values.estilo}${hayCierre ? ", con tarjeta de cierre" : ", sin tarjeta de cierre"}. Edito; tarda varios minutos.`);

  // 2. The whole edit, as the panel's «Editar».
  let fin!: () => void;
  const hecho = new Promise<void>((r) => (fin = r));
  const runs = createEditorRuns({ exportRoot: config.outRoot, runStep: defaultRunStep, siguiente: siguienteAccion, runBackground: (start) => void start().finally(fin), now: () => new Date() });
  runs.start(id, values.estilo);
  await hecho;
  const ultima = runs.ultima(id);
  const final = join(dir, "FINAL.mp4");
  const termino = ultima?.estado === "listo" && existsSync(final);
  anota({ nombre: "la edición termina sola", ok: termino, detalle: termino ? `en ${Math.round((Date.now() - inicio) / 1000)} s` : (ultima?.error ?? "no quedó FINAL.mp4") });

  // 3. What the takes were taken for is known as soon as the cuts are made, even if a later pass failed.
  if (hablando) {
    const tipos = await leerTiposTomas(dir).catch(() => []);
    anota(tipos.length === 0 ? { nombre: "clasificación de las tomas", ok: false, detalle: "no hay clasificación (tipos-tomas.json)" } : chequearTomas(tipos, hablando));
  }

  if (termino) {
    await mkdir(salida, { recursive: true });
    const info = await probeTake({ run, ffprobeBin: config.ffprobeBin, path: final });
    anota(chequearVideo({ ancho: info.ancho, alto: info.alto, duracionS: info.duracionVideoS }));
    const medida = parseEbur128((await run(config.ffmpegBin, buildVerifyArgs(final))).stderr);
    anota(chequearSonido(medida));

    const subs = ((await leerJson(join(dir, "subtitulos.json"))) as { eventos?: { texto: string; inicio: number; fin: number }[] } | null)?.eventos ?? [];
    const words = (await leerJson(join(dir, "words.json"))) as { duracionS: number; colaCierreS?: number; palabras: { texto: string }[] } | null;
    anota(chequearConteo(subs.map((e) => e.texto)));
    if (nombres.length > 0) anota(chequearNombres(nombres, [...(words?.palabras ?? []).map((p) => p.texto), ...subs.flatMap((e) => e.texto.split(/\s+/))]));

    const plan = (await leerJson(join(dir, "plan-graficos.json"))) as { duracionS: number; piezas: { tipo: string; inicio?: number; fin?: number }[] } | null;
    const enPlan = chequearCierreEnPlan({ piezas: plan?.piezas ?? [], duracionS: plan?.duracionS ?? info.duracionVideoS, esperado: hayCierre });
    anota(enPlan);
    const cierre = plan?.piezas.find((p) => p.tipo === "cierre");
    if (hayCierre && cierre?.inicio !== undefined && cierre.fin !== undefined) {
      anota(chequearSubtitulosFueraDelCierre(subs, cierre.inicio));
      // The card on the picture: the middle band of the finished video against the same moment before the graphics.
      const base = await videoBaseDe(dir);
      const t = Math.min(cierre.fin - 0.2, cierre.inicio + 1.5);
      const dif = diferenciaMedia(await franjaCentral(final, t, join(salida, "con.gray")), await franjaCentral(base, t, join(salida, "sin.gray")));
      await Promise.all(["con.gray", "sin.gray"].map((f) => rm(join(salida, f), { force: true })));
      anota({ nombre: "tarjeta de cierre en la imagen", ok: dif >= LIMITES_E2E.diferenciaMinima, detalle: `el centro del cuadro cambia ${dif.toFixed(1)} de 255 frente al video sin gráficos (mínimo ${LIMITES_E2E.diferenciaMinima})` });
      anota({ nombre: "el video se alargó para la tarjeta", ok: (words?.colaCierreS ?? 0) > 0, detalle: `cola de ${words?.colaCierreS ?? 0} s después de la voz` });
      for (const [nombre, tt] of [["cierre-0.5.png", cierre.inicio + 0.5], ["cierre-1.5.png", cierre.inicio + 1.5], ["cierre-fin.png", cierre.fin - 0.07]] as const) await cuadro(final, tt, join(salida, nombre));
      notas.push(`Cuadros de la tarjeta: ${["cierre-0.5.png", "cierre-1.5.png", "cierre-fin.png"].map((f) => join(salida, f)).join(", ")}`);
    }

    try {
      const arnes = await correrArnesDeProyecto(config, id);
      anota({ nombre: "arnés de audio (eco, voz doble, vacíos)", ok: arnes.ok, detalle: arnes.ok ? "pasa todas las pruebas" : arnes.chequeos.filter((c) => !c.ok).map((c) => `${c.nombre}: ${c.detalle}`).join("; ") });
      notas.push(...tablaDeArnes(arnes).map((l) => `  ${l}`));
    } catch (err) {
      anota({ nombre: "arnés de audio (eco, voz doble, vacíos)", ok: false, detalle: err instanceof Error ? err.message : "no se pudo correr" });
    }

    // The contact sheet: 12 frames over the whole video, 6 per row.
    const tmp = join(salida, "hoja-tmp");
    await mkdir(tmp, { recursive: true });
    const tiempos = tiemposDeHoja(info.duracionVideoS, 12);
    for (const [k, t] of tiempos.entries()) await cuadro(final, t, join(tmp, `c${String(k).padStart(2, "0")}.jpg`), 360);
    await run(config.ffmpegBin, [...INFO, "-framerate", "1", "-i", join(tmp, "c%02d.jpg"), "-vf", "tile=6x2:padding=6:color=white", "-frames:v", "1", join(salida, "hoja.jpg")]);
    await rm(tmp, { recursive: true, force: true });
    notas.push(`Hoja de contacto (segundos ${tiempos.map((t) => t.toFixed(1)).join(", ")}): ${join(salida, "hoja.jpg")}`);
  }
} catch (err) {
  anota({ nombre: "el arnés corre completo", ok: false, detalle: err instanceof Error ? err.message : String(err) });
} finally {
  devolverCierre();
  if (respaldo !== null) brandIgual = await mismosArchivos(BRAND, respaldo).catch((e: unknown) => [e instanceof Error ? e.message : "no pude comparar"]);
}
if (brandIgual !== null) anota({ nombre: "brand/ quedó como estaba", ok: brandIgual.length === 0, detalle: brandIgual.length === 0 ? `igual al respaldo en ${respaldo}` : brandIgual.join("; ") });

const despues = await llamadasAClaude();
const ok = chequeos.every((c) => c.ok);
const lineas = [
  ...chequeos.map(lineaDe),
  ok ? "Resultado: PASS, el video pasa todas las pruebas." : `Resultado: FAIL (${chequeos.filter((c) => !c.ok).length} de ${chequeos.length}).`,
];
for (const l of lineas) console.log(l);
const informe = [
  `Prueba de punta a punta del editor · ${new Date().toISOString()}`,
  `Proyecto: ${dir} · tomas: ${carpetaTomas} (${tomas.map((t) => basename(t)).join(", ")})`,
  `Estilo: ${values.estilo} · nombres: ${nombres.join(", ") || "(ninguno)"} · cámara de lado: ${lado ?? "auto"}`,
  ...(antes !== null && despues !== null ? [`Llamadas a Claude en esta corrida: ${despues - antes}`] : []),
  `Duración de la prueba: ${Math.round((Date.now() - inicio) / 1000)} s`,
  "",
  ...lineas,
  "",
  ...notas,
];
await mkdir(salida, { recursive: true });
await writeFile(join(salida, "informe.txt"), `${informe.join("\n")}\n`);
console.log(`Informe: ${join(salida, "informe.txt")}`);
for (const n of notas.filter((x) => !x.startsWith("  "))) console.log(n);
process.exit(ok ? 0 : 1);
