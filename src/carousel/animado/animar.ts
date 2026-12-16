import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import type { EditConfig } from "../../edit/config.ts";
import { ESTILO_ACTUAL, ESTILOS_DIR, listarEstilos, resolverEstilo } from "../../edit/estilos.ts";
import { hyperframesPreflight, type HyperframesTool } from "../../edit/hyperframes.ts";
import { ProcessError, type RunProcess } from "../../edit/proc.ts";
import { huellaCarrusel, loadEstilo, type EstiloVideo } from "../../edit/style.ts";
import type { Slide } from "../schema.ts";
import { acentoDe } from "./adaptadores.ts";
import { laminaHtml, revisarLamina } from "./html.ts";
import { nombrePng, planCarrusel, planComoFija, textosPermitidos, type Diseno, type LaminaPlan } from "./plan.ts";
import { pngRelDe, probeMp4, problemasDeMp4, renderLamina } from "./render.ts";
import { sonorizarLamina } from "./sonido.ts";

export const CARPETA_ANIMADO = "animado";
export const MANIFIESTO = "animado.json";
/** Browsers HyperFrames starts at once for a slide (about 256 MB each): kept low for machines short of memory. */
export const WORKERS_CARRUSEL = 2;

const DISENOS = ["portada", "titulo-cuerpo", "lista", "cifra", "comparar", "fija"] as const satisfies readonly Diseno[];

export const LaminaManifiestoSchema = z.object({
  n: z.number().int().min(1),
  diseno: z.enum(DISENOS),
  motivoFija: z.string().nullable(),
  archivo: z.string().nullable(),
  fijo: z.string().nullable(),
  huella: z.string(),
  bytes: z.number().nullable(),
  duracionS: z.number().nullable(),
  error: z.string().nullable(),
  medicion: z.object({ i: z.number(), tp: z.number(), lra: z.number(), cumple: z.boolean(), motivos: z.array(z.string()) }).nullable(),
  /** Sound was asked but not delivered (the master missed, or the mix failed): why. The MP4 is the silent one. */
  sinSonido: z.string().nullable().optional(),
});
export type LaminaManifiesto = z.infer<typeof LaminaManifiestoSchema>;

export const AnimadoManifiestoSchema = z.object({
  version: z.literal(1),
  estilo: z.object({ nombre: z.string(), huella: z.string() }),
  sonido: z.boolean(),
  laminas: z.array(LaminaManifiestoSchema),
  creadoEn: z.string(),
});
export type AnimadoManifiesto = z.infer<typeof AnimadoManifiestoSchema>;

export interface AnimarDeps {
  run: RunProcess;
  tool: HyperframesTool;
  config: EditConfig;
  now: () => Date;
  platform?: NodeJS.Platform;
  workers?: number;
  /** Builds a slide's composition; tests swap it to prove the checks before writing bite. */
  componer?: typeof laminaHtml;
}

export interface AnimarArgs {
  outDir: string;
  slides: Slide[];
  pillar: string | null;
  keyword?: string | null;
  handle: string | null;
  accents: Readonly<Record<string, string>>;
  estilo: EstiloVideo;
  estiloNombre: string;
  proof: readonly string[];
  conSonido: boolean;
  rehacer: boolean;
  /** Time budget for the whole carousel, in seconds (the daily run sets it). Absent = no limit. */
  limiteS?: number;
}

export interface AnimadoResultado {
  estado: "hecho" | "parcial" | "rechazado" | "sin-herramientas";
  carpeta: string;
  laminas: LaminaManifiesto[];
  /** How many slides were rendered in this run (the rest were already up to date). */
  hechasAhora: number;
  /** Slides left for later because the time budget ran out. */
  pendientes: number;
  avisos: string[];
  motivo?: string;
}

const NUMERO = (n: number) => String(n).padStart(2, "0");

async function leerManifiesto(path: string): Promise<AnimadoManifiesto | null> {
  try {
    const r = AnimadoManifiestoSchema.safeParse(JSON.parse(await readFile(path, "utf8")));
    return r.success ? r.data : null;
  } catch {
    return null;
  }
}

async function escribirManifiesto(path: string, m: AnimadoManifiesto): Promise<void> {
  const tmp = `${path}.tmp`;
  await writeFile(tmp, `${JSON.stringify(m, null, 2)}\n`);
  await rename(tmp, path);
}

/** ffmpeg and ffprobe answer; null when both are there, else the plain reason. */
async function faltaFfmpeg(run: RunProcess, config: EditConfig): Promise<string | null> {
  for (const [bin, nombre] of [
    [config.ffmpegBin, "ffmpeg"],
    [config.ffprobeBin, "ffprobe"],
  ] as const) {
    try {
      await run(bin, ["-version"], { timeoutMs: 30_000 });
    } catch (err) {
      if (err instanceof ProcessError && err.notFound) return `Para animar los carruseles necesito ${nombre}, y no lo encuentro. Instálalo (te pido permiso antes) y vuelve a intentarlo.`;
      return `Encontré ${nombre} pero no pude ejecutarlo: ${(err instanceof Error ? err.message : String(err)).slice(0, 160)}`;
    }
  }
  return null;
}

/**
 * Version of the slide layout code. Raise it whenever a change to the plan, the blocks or the sound changes how a slide
 * looks or sounds: it is part of every fingerprint, so slides made by older code are made again.
 */
export const VERSION_DISENO = 2;

/** What a slide's video depends on: the layout version, its copy, the style's carousel fingerprint, the sound, the handle, the accent and, for a fixed slide, its PNG. */
export async function huellaDe(
  a: { slide: Slide; plan: LaminaPlan; estilo: EstiloVideo; conSonido: boolean; handle: string | null; acento: string; keyword: string | null; png: string },
  version = VERSION_DISENO,
): Promise<string> {
  let png: { size: number; mtimeMs: number } | null = null;
  if (a.plan.diseno === "fija") {
    try {
      const s = await stat(a.png);
      png = { size: s.size, mtimeMs: Math.round(s.mtimeMs) };
    } catch {
      png = null;
    }
  }
  const datos = { version, slide: a.slide, estilo: huellaCarrusel(a.estilo), sonido: a.conSonido, handle: a.handle, acento: a.acento, keyword: a.slide.kind === "cta" ? a.keyword : null, png };
  return createHash("sha256").update(JSON.stringify(datos)).digest("hex");
}

/**
 * Animates every slide of one carousel into `<outDir>/animado/`. One slide failing is recorded and the others go on;
 * the manifest is rewritten after every slide, so a stopped run picks up where it was. It never touches the PNGs
 * and never publishes.
 */
export async function animarCarrusel(deps: AnimarDeps, a: AnimarArgs): Promise<AnimadoResultado> {
  const inicio = deps.now().getTime();
  const carpeta = join(a.outDir, CARPETA_ANIMADO);
  const vacio = (estado: AnimadoResultado["estado"], motivo: string): AnimadoResultado => ({ estado, carpeta, laminas: [], hechasAhora: 0, pendientes: 0, avisos: [], motivo });

  const hf = await hyperframesPreflight({ run: deps.run, tool: deps.tool, platform: deps.platform ?? process.platform });
  if (!hf.ok) return vacio("sin-herramientas", hf.reason ?? "Falta HyperFrames.");
  const ff = await faltaFfmpeg(deps.run, deps.config);
  if (ff) return vacio("sin-herramientas", ff);

  let pngs: string[] = [];
  try {
    pngs = (await readdir(a.outDir)).filter((f) => /^slide-\d{2}\.png$/.test(f));
  } catch {
    pngs = [];
  }
  const planes = planCarrusel({ slides: a.slides, keyword: a.keyword ?? null }, { estilo: a.estilo, conSonido: a.conSonido, handle: a.handle, proof: a.proof, pngs });
  if (!planes.ok) return vacio("rechazado", planes.motivo);

  await mkdir(carpeta, { recursive: true });
  const trabajo = join(carpeta, ".trabajo");
  const manifiestoPath = join(carpeta, MANIFIESTO);
  const anterior = await leerManifiesto(manifiestoPath);
  const acento = acentoDe(a.estilo, a.pillar, a.accents).principal;
  const manifiesto: AnimadoManifiesto = {
    version: 1,
    estilo: { nombre: a.estiloNombre, huella: huellaCarrusel(a.estilo) },
    sonido: a.conSonido,
    laminas: [],
    creadoEn: deps.now().toISOString(),
  };
  const avisos = [...planes.avisos];
  let hechasAhora = 0;
  let pendientes = 0;
  const restanteMs = () => (a.limiteS === undefined ? Infinity : a.limiteS * 1000 - (deps.now().getTime() - inicio));

  for (let plan of planes.laminas) {
    const n = plan.indice + 1;
    const slide = a.slides[plan.indice]!;
    const archivoNombre = `slide-${NUMERO(n)}.mp4`;
    const salida = join(carpeta, archivoNombre);
    const png = join(a.outDir, nombrePng(plan.indice));
    const huella = await huellaDe({ slide, plan, estilo: a.estilo, conSonido: a.conSonido, handle: a.handle, acento, keyword: a.keyword ?? null, png });
    const previa = anterior?.laminas.find((l) => l.n === n);
    const previaSirve = previa && previa.huella === huella && previa.error === null && !(a.conSonido && previa.sinSonido) && previa.archivo && existsSync(join(carpeta, previa.archivo));
    if (!a.rehacer && previaSirve) {
      manifiesto.laminas.push(previa);
      continue;
    }
    const entrada: LaminaManifiesto = { n, diseno: plan.diseno, motivoFija: plan.motivoFija, archivo: null, fijo: null, huella, bytes: null, duracionS: null, error: null, medicion: null };
    // Out of time: this slide and the ones after it wait for the next run; what is done stays done.
    if (restanteMs() <= 0) {
      entrada.error = SIN_TIEMPO;
      pendientes++;
      manifiesto.laminas.push(entrada);
      continue;
    }
    try {
      const tienePng = pngs.includes(nombrePng(plan.indice));
      if (plan.diseno === "fija" && !tienePng) throw new Error(plan.motivoFija ?? `no encuentro ${nombrePng(plan.indice)}`);
      const componer = deps.componer ?? laminaHtml;
      const permitidos = textosPermitidos(slide, a.handle, a.keyword ?? null);
      const opciones = { slide, estilo: a.estilo, acento, handle: a.handle, keyword: a.keyword ?? null };
      let html = componer(plan, { ...opciones, ...(plan.diseno === "fija" ? { pngRel: pngRelDe(plan.indice) } : {}) });
      // Last checks before anything is written: the loop seam and that every drawn string is approved copy.
      const problemas = revisarLamina(plan, html.textos, permitidos);
      if (problemas.length > 0) {
        if (plan.diseno === "fija" || !tienePng) throw new Error(problemas.join("; "));
        const motivo = `no pasó la revisión antes de guardarla (${problemas.join("; ")}); se queda como imagen fija`;
        plan = planComoFija(plan, motivo, a.estilo);
        entrada.diseno = "fija";
        entrada.motivoFija = motivo;
        avisos.push(`La lámina ${n} se queda como imagen fija: ${problemas.join("; ")}.`);
        html = componer(plan, { ...opciones, pngRel: pngRelDe(plan.indice) });
        const otra = revisarLamina(plan, html.textos, permitidos);
        if (otra.length > 0) throw new Error(otra.join("; "));
      }
      const fija = plan.diseno === "fija";
      const r = await renderLamina({
        run: deps.run,
        tool: deps.tool,
        ffmpegBin: deps.config.ffmpegBin,
        ffprobeBin: deps.config.ffprobeBin,
        dir: trabajo,
        plan,
        html,
        fontRoots: deps.config.fontRoots,
        fuentes: html.fuentes,
        ...(fija ? { pngFuente: png } : {}),
        salida,
        fps: 30,
        workers: deps.workers ?? WORKERS_CARRUSEL,
        ...(a.limiteS !== undefined ? { timeoutMs: Math.max(1, Math.min(10 * 60_000, Math.round(restanteMs()))) } : {}),
      });
      if (a.conSonido) {
        // The sound version goes to the work folder first: only a checked one replaces the silent MP4.
        const workDir = join(trabajo, `sonido-${NUMERO(n)}`);
        await mkdir(workDir, { recursive: true });
        const conSonido = join(workDir, archivoNombre);
        let sinSonido: string | null = null;
        try {
          const s = await sonorizarLamina({ run: deps.run, ffmpegBin: deps.config.ffmpegBin, video: salida, workDir, output: conSonido, plan, estilo: a.estilo });
          entrada.medicion = { i: s.medicion.final.i, tp: s.medicion.final.tp, lra: s.medicion.final.lra, cumple: s.medicion.cumple, motivos: s.medicion.motivos };
          avisos.push(...s.medicion.avisos);
          if (!s.medicion.cumple) sinSonido = s.medicion.motivos.join(" ");
          else {
            const medida = await probeMp4({ run: deps.run, ffprobeBin: deps.config.ffprobeBin, video: conSonido });
            const problemas = problemasDeMp4(medida, { frames: plan.frames, fps: 30, conAudio: true });
            if (problemas.length > 0) sinSonido = `la versión con sonido ${problemas.join("; ")}`;
            else await rename(conSonido, salida);
          }
        } catch (err) {
          sinSonido = err instanceof Error ? err.message : String(err);
        }
        if (sinSonido !== null) {
          await rm(conSonido, { force: true });
          entrada.sinSonido = sinSonido;
          avisos.push(`La lámina ${n} quedó sin sonido: ${/[.!?]$/.test(sinSonido) ? sinSonido : `${sinSonido}.`} El video sin sonido sí quedó listo.`);
        }
      }
      entrada.archivo = archivoNombre;
      entrada.fijo = `slide-${NUMERO(n)}-fijo.png`;
      entrada.bytes = (await stat(salida)).size;
      entrada.duracionS = plan.duracionS;
      hechasAhora++;
    } catch (err) {
      entrada.error = err instanceof Error ? err.message : String(err);
    }
    manifiesto.laminas.push(entrada);
    // After every slide, so a stopped run resumes where it was.
    await escribirManifiesto(manifiestoPath, { ...manifiesto, laminas: [...manifiesto.laminas, ...(anterior?.laminas.filter((l) => l.n > n) ?? [])] });
  }
  await escribirManifiesto(manifiestoPath, manifiesto);
  await rm(trabajo, { recursive: true, force: true });
  if (pendientes > 0) {
    avisos.push(`Se acabó el tiempo para animar (${Math.round((a.limiteS ?? 0) / 60)} min): ${pendientes} ${pendientes === 1 ? "lámina quedó" : "láminas quedaron"} sin hacer. Las que ya estaban listas se guardaron; las demás se hacen en la próxima corrida o con pnpm carousel --animar.`);
  }
  const conError = manifiesto.laminas.some((l) => l.error !== null);
  return { estado: conError ? "parcial" : "hecho", carpeta, laminas: manifiesto.laminas, hechasAhora, pendientes, avisos };
}

/** What a slide left for later says, in the manifest and the panel. */
export const SIN_TIEMPO = "se acabó el tiempo de la corrida antes de llegar a esta lámina; se hace la próxima vez";

export const SIN_ESTILO = "Todavía no tienes un estilo de video, y los carruseles animados lo usan. Crea uno con: pnpm run estilo:importar <ficha> (o pásame uno con --estilo <archivo>).";

/**
 * The style of the slides: the flag over `carrusel.json`'s `animado.estilo` over the active style. `origen: "defecto"`
 * when nothing was asked and there is no style file: the caller then explains instead of animating with a made-up look.
 */
export async function elegirEstiloCarrusel(a: {
  arg: string | undefined;
  configEstilo: string | undefined;
  config: EditConfig;
  isFile: (p: string) => boolean;
  estilosDir?: string;
}): Promise<{ estilo: EstiloVideo; nombre: string; origen: "archivo" | "defecto" }> {
  const dir = a.estilosDir ?? ESTILOS_DIR;
  const r = await resolverEstilo({ arg: a.arg ?? a.configEstilo, recordado: null, dir, actual: a.config.estiloPath, isFile: a.isFile, list: () => listarEstilos(dir) });
  const cargado = await loadEstilo(r.ruta);
  if (cargado.origen === "defecto") return { estilo: cargado.estilo, nombre: ESTILO_ACTUAL, origen: "defecto" };
  return { estilo: cargado.estilo, nombre: r.nombre, origen: "archivo" };
}
