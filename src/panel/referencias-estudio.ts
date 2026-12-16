import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { closeSync, openSync } from "node:fs";
import { appendFile, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { importStyle } from "../edit/style-import.ts";
import type { LlmImage } from "../runner/engine.ts";
import { BudgetExceededError } from "../runner/errors.ts";
import type { Runner } from "../runner/runner.ts";

// Studying a reference reel: the copy-video-style kit measures it (cuts, contact sheets, colours), Claude reads the
// sheets and fills the style card, and the existing style import turns that card into a style the editor can use.

/** The kit that studies a reference. It ships with the tool: nothing is downloaded. */
const KIT = fileURLToPath(new URL("../../.claude/skills/copy-video-style/kit/style.mjs", import.meta.url));

/** Runs the study kit (`kit`) or ffmpeg inside the reference's folder and gives the exit code. Output goes to `logPath`. */
export type RunTool = (a: { herramienta: "kit" | "ffmpeg"; args: string[]; cwd: string; logPath: string }) => Promise<number>;

export const defaultRunTool: RunTool = ({ herramienta, args, cwd, logPath }) =>
  new Promise<number>((resolve, reject) => {
    const log = openSync(logPath, "a");
    const [cmd, argv] = herramienta === "kit" ? [process.execPath, [KIT, ...args]] : ["ffmpeg", args];
    const child = spawn(cmd, argv, { cwd, shell: false, windowsHide: true, stdio: ["ignore", log, log] });
    const done = (fn: () => void) => {
      try {
        closeSync(log);
      } catch {
        // already closed
      }
      fn();
    };
    child.on("error", (err) => done(() => reject(err)));
    child.on("close", (code) => done(() => resolve(code ?? 1)));
  });

/** Whether yt-dlp (the program that brings a video from a link) is on this computer. Never installs it. */
export const defaultTieneYtDlp = (): Promise<boolean> =>
  new Promise<boolean>((resolve) => {
    try {
      const child = spawn("yt-dlp", ["--version"], { shell: false, windowsHide: true, stdio: "ignore" });
      child.on("error", () => resolve(false));
      child.on("close", (code) => resolve(code === 0));
    } catch {
      resolve(false);
    }
  });

// ---------------------------------------------------------------------------------------------------------------------
// The style card, as Claude fills it. Everything is text for the person, in plain Spanish.
// ---------------------------------------------------------------------------------------------------------------------

const texto = z.string().trim().min(1).max(900);
const Hex = z
  .string()
  .trim()
  .regex(/^#[0-9A-Fa-f]{6}$/)
  .transform((h) => h.toUpperCase());

export const FichaSchema = z.object({
  nombre: z.string().trim().min(2).max(80),
  enUnaFrase: texto,
  lienzo: texto,
  paleta: z.array(z.object({ hex: Hex, uso: z.string().trim().min(1).max(120) })).min(2).max(8),
  letra: z.object({ descripcion: texto, parecidaA: z.string().trim().min(1).max(80), mayusculas: z.enum(["mayusculas", "minusculas", "mixto"]) }),
  formas: texto,
  subtitulos: texto,
  movimiento: z.object({ entran: texto, salen: texto, camara: texto, entreTomas: texto }),
  ritmo: z.object({ resumen: texto, graficoEnPantallaS: z.number().positive().max(60).nullable(), capas: texto }),
  disposicion: z.object({ donde: texto, tamanoTexto: texto, persona: texto }),
  movimientos: z.array(z.object({ nombre: z.string().trim().min(1).max(80), comoEs: texto })).min(1).max(5),
  nuncaHace: z.array(texto).max(10),
  grabar: z.object({
    gancho: texto,
    queDecir: z.array(texto).min(1).max(10),
    tomas: z.array(z.object({ nombre: z.string().trim().min(1).max(120), encuadre: texto, duracion: z.string().trim().min(1).max(80), consejo: texto })).min(2).max(14),
    apoyo: z.array(texto).min(1).max(14),
    consejos: z.array(texto).max(10),
  }),
});
export type Ficha = z.infer<typeof FichaSchema>;

/** What the kit measured, as far as the screens and the prompt need it. */
export interface Medidas {
  segundos: number;
  duracionTotal: number;
  forma: "vertical" | "landscape" | "square";
  cortes: number;
  cortesPorMinuto: number;
  tomaPromedioS: number;
  tomaMasCortaS: number;
  tomaMasLargaS: number;
  colores: string[];
}

const obj = (x: unknown): Record<string, unknown> => (typeof x === "object" && x !== null && !Array.isArray(x) ? (x as Record<string, unknown>) : {});
const num = (x: unknown, d = 0): number => (typeof x === "number" && Number.isFinite(x) ? x : d);

async function leerJson(path: string): Promise<unknown> {
  try {
    return JSON.parse(await readFile(path, "utf8"));
  } catch {
    return null;
  }
}

export async function leerMedidas(dir: string): Promise<Medidas | null> {
  const info = obj(await leerJson(join(dir, "reference", "info.json")));
  const cuts = obj(await leerJson(join(dir, "study", "cuts.json")));
  const colors = obj(await leerJson(join(dir, "study", "colors.json")));
  if (typeof info.seconds !== "number") return null;
  const hexes = [...(Array.isArray(colors.main) ? colors.main : []), ...(Array.isArray(colors.accents) ? colors.accents : [])]
    .map((c) => obj(c).hex)
    .filter((h): h is string => typeof h === "string" && /^#[0-9A-Fa-f]{6}$/.test(h));
  const forma = info.shape === "landscape" || info.shape === "square" ? info.shape : "vertical";
  return {
    segundos: num(info.seconds),
    duracionTotal: num(info.total, num(info.seconds)),
    forma,
    cortes: num(cuts.count),
    cortesPorMinuto: num(cuts.per_minute),
    tomaPromedioS: num(cuts.average_shot),
    tomaMasCortaS: num(cuts.shortest),
    tomaMasLargaS: num(cuts.longest),
    colores: hexes,
  };
}

/** 2.21 as «2,2»: the way the person reads a number. */
const coma = (n: number): string => (Number.isInteger(n) ? String(n) : n.toFixed(1).replace(/\.0$/, "").replace(".", ","));

export function buildFichaPrompt(m: Medidas, imagenes: { hojas: number; hojasInicio: number; cuadros: number }): { system: string; prompt: string } {
  const system =
    "Eres editora de video de reels y directora de rodaje. Estudias un reel de referencia cuadro por cuadro y explicas su estilo de edición a una persona que no es editora, " +
    "en español latinoamericano sencillo y tratándola de tú. Después le dices cómo grabar sus propias tomas para lograr ese mismo look. Respondes solo con JSON válido.";
  const prompt = [
    "Te paso imágenes de UN reel de referencia, en este orden:",
    `- ${imagenes.hojas} hoja(s) de contacto del video completo: cuadros pequeños, uno por segundo, que se leen de izquierda a derecha y de arriba abajo.`,
    ...(imagenes.hojasInicio > 0 ? [`- ${imagenes.hojasInicio} hoja(s) de contacto de los primeros segundos, con más cuadros por segundo, para ver cómo entra y se mueve el texto del inicio (el gancho).`] : []),
    ...(imagenes.cuadros > 0 ? [`- ${imagenes.cuadros} cuadro(s) grandes de momentos distintos, para ver bien la letra, los colores y dónde va cada cosa.`] : []),
    "",
    "Lo que medí del video (son datos, úsalos tal cual, no los cambies):",
    `- Dura ${m.duracionTotal.toFixed(0)} segundos; estudié ${m.segundos.toFixed(0)}. Formato ${m.forma === "vertical" ? "vertical" : m.forma === "square" ? "cuadrado" : "horizontal"}.`,
    `- Cambios de toma: ${m.cortes} (${coma(m.cortesPorMinuto)} por minuto). Una toma dura en promedio ${coma(m.tomaPromedioS)} s; la más corta ${coma(m.tomaMasCortaS)} s y la más larga ${coma(m.tomaMasLargaS)} s.`,
    ...(m.colores.length > 0 ? [`- Colores medidos en la imagen (incluyen los del video de fondo): ${m.colores.join(", ")}.`] : []),
    "",
    "Llena la ficha de estilo. Reglas:",
    "- Escribe para alguien que no sabe de edición: frases cortas, palabras simples, sin palabras en inglés ni jerga (nada de «b-roll», «lower third», «keyframe», «tracking»). Di «tomas de apoyo», «tercio de abajo», «letras juntas».",
    "- Los números con decimales van con coma y un solo decimal (2,2 y no 2.21). Para citar una palabra usa comillas « », nunca comillas simples.",
    "- Describe solo lo que ves en las imágenes. Si algo no se alcanza a ver, dilo con sencillez en vez de inventarlo.",
    "- `nombre`: un nombre corto para este estilo (3 a 5 palabras), que la persona reconozca. Sin el nombre de marcas ni de personas.",
    "- `paleta`: de 3 a 5 colores en #RRGGBB: los del TEXTO y los gráficos (no los del paisaje). En `uso` di para qué sirve cada uno (texto principal, palabra destacada, cifras, sombra o fondo del texto).",
    "- `letra`: cómo se ve la letra (gruesa o fina, redonda o recta, juntas o separadas) y en `parecidaA` el nombre de una tipografía conocida que se le parezca. `mayusculas`: mayusculas, minusculas o mixto.",
    "- `subtitulos`: cómo son los subtítulos que siguen a la voz: cuántas palabras a la vez, color, tamaño (chicos, medianos, grandes), dónde van, si tienen caja, contorno o sombra, y si alguna palabra cambia de color.",
    "- `formas`: cajas, píldoras, sombras, brillos o bordes detrás del texto; o que no hay.",
    "- `movimiento`: cómo entran y salen los textos, qué hace la cámara y cómo pasa de una toma a otra.",
    "- `ritmo.resumen`: el ritmo en una frase, con los números que medí. `graficoEnPantallaS`: cuántos segundos se queda un texto grande en pantalla (número o null). `capas`: si hay una sola cosa a la vez o varias encima.",
    "- `disposicion`: dónde va cada cosa en la pantalla, qué tan grande es el texto principal comparado con el alto, y cómo aparece la persona (o que no aparece).",
    "- `movimientos`: los TRES recursos que hacen reconocible este estilo; para cada uno, cómo se ve, cuándo aparece (en una cifra, un nombre, un cambio de espacio…) y cómo se mueve.",
    "- `nuncaHace`: de 2 a 4 cosas que este estilo evita.",
    "- `grabar` es la guía «Cómo grabar tus tomas» para que SU video se vea así. Es para OTRO video de la persona (otra casa, otro producto, otro tema): no copies los datos del video de referencia (nombres, marcas, precios, medidas); di qué tipo de dato va en cada momento («el precio», «el nombre del lugar») y háblale de tú («párate», «camina», «di»).",
    "  - `gancho`: cómo abrir los primeros 3 segundos (qué se ve y qué tipo de frase decir).",
    "  - `queDecir`: de 3 a 5 momentos de lo que hay que decir, en orden (qué contar en cada uno, no un guion palabra por palabra).",
    "  - `tomas`: la lista de tomas a grabar, de 5 a 9, en el orden del video. Para cada una: `nombre` (qué es), `encuadre` (celular vertical u horizontal, qué tan cerca, quieto o en movimiento y hacia dónde), `duracion` (cuántos segundos grabar) y `consejo` (un detalle para que salga bien).",
    "  - `apoyo`: de 4 a 8 tomas de apoyo (imágenes sin hablar que van encima de la voz) que hay que capturar, concretas.",
    "  - `consejos`: de 2 a 4 consejos generales de luz, sonido y movimiento.",
    "",
    "Responde únicamente con este JSON:",
    '{"nombre":"…","enUnaFrase":"…","lienzo":"…","paleta":[{"hex":"#FFFFFF","uso":"…"}],"letra":{"descripcion":"…","parecidaA":"…","mayusculas":"mayusculas"|"minusculas"|"mixto"},' +
      '"formas":"…","subtitulos":"…","movimiento":{"entran":"…","salen":"…","camara":"…","entreTomas":"…"},"ritmo":{"resumen":"…","graficoEnPantallaS":2|null,"capas":"…"},' +
      '"disposicion":{"donde":"…","tamanoTexto":"…","persona":"…"},"movimientos":[{"nombre":"…","comoEs":"…"}],"nuncaHace":["…"],' +
      '"grabar":{"gancho":"…","queDecir":["…"],"tomas":[{"nombre":"…","encuadre":"…","duracion":"…","consejo":"…"}],"apoyo":["…"],"consejos":["…"]}}',
  ].join("\n");
  return { system, prompt };
}

/** The card as the one-page text the style import reads (the shape of the kit's `style-card.md`, in Spanish). */
export function fichaAMarkdown(f: Ficha, m: Medidas): string {
  const lista = (xs: readonly string[]) => (xs.length === 0 ? "- (nada)" : xs.map((x) => `- ${x}`).join("\n"));
  return [
    `# Ficha de estilo: ${f.nombre}`,
    "",
    `**En una frase:** ${f.enUnaFrase}`,
    "",
    "## El look",
    "",
    `- **Lienzo:** ${f.lienzo}`,
    `- **Paleta:** ${f.paleta.map((p) => `${p.hex} (${p.uso})`).join("; ")}`,
    `- **Letra:** ${f.letra.descripcion} Se parece a ${f.letra.parecidaA}. Va en ${f.letra.mayusculas === "mixto" ? "mayúsculas y minúsculas" : f.letra.mayusculas === "mayusculas" ? "mayúsculas" : "minúsculas"}.`,
    `- **Formas y superficies:** ${f.formas}`,
    `- **Subtítulos:** ${f.subtitulos}`,
    "",
    "## El movimiento",
    "",
    `- **Cómo entran las cosas:** ${f.movimiento.entran}`,
    `- **Cómo salen:** ${f.movimiento.salen}`,
    `- **La cámara:** ${f.movimiento.camara}`,
    `- **Entre tomas:** ${f.movimiento.entreTomas}`,
    "",
    "## El ritmo",
    "",
    `- **Paso:** ${m.cortesPorMinuto} cambios de toma por minuto; una toma dura ${m.tomaPromedioS} s en promedio y la más larga ${m.tomaMasLargaS} s. ${f.ritmo.resumen}`,
    ...(f.ritmo.graficoEnPantallaS !== null ? [`- **Cuánto se queda un gráfico:** ${f.ritmo.graficoEnPantallaS} s`] : []),
    `- **Qué tan cargado:** ${f.ritmo.capas}`,
    "",
    "## La disposición",
    "",
    `- **Dónde va cada cosa:** ${f.disposicion.donde}`,
    `- **Tamaño del texto principal:** ${f.disposicion.tamanoTexto}`,
    `- **La persona:** ${f.disposicion.persona}`,
    "",
    "## Movimientos que lo distinguen",
    "",
    ...f.movimientos.slice(0, 3).map((x, i) => `${i + 1}. **${x.nombre}:** ${x.comoEs}`),
    "",
    "## Lo que este estilo nunca hace",
    "",
    lista(f.nuncaHace),
    "",
  ].join("\n");
}

// ---------------------------------------------------------------------------------------------------------------------
// The study itself.
// ---------------------------------------------------------------------------------------------------------------------

export const PASOS_ESTUDIO: readonly { id: string; nombre: string; detalle: string }[] = [
  { id: "preparar", nombre: "Preparar el video", detalle: "Tomo hasta un minuto para estudiarlo" },
  { id: "cortes", nombre: "Contar los cambios de toma", detalle: "Así mido el ritmo" },
  { id: "cuadros", nombre: "Mirarlo cuadro por cuadro", detalle: "Letra, posiciones y movimiento" },
  { id: "colores", nombre: "Medir los colores", detalle: "Los que más se repiten" },
  { id: "ficha", nombre: "Escribir la ficha de estilo", detalle: "Y la guía para grabar tus tomas" },
  { id: "estilo", nombre: "Convertirla en un estilo del editor", detalle: "Listo para usar con un clic" },
];

/** A failure the person can read as is. The technical detail stays in the reference's log. */
export class EstudioError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EstudioError";
  }
}

export interface EstudioDeps {
  runTool: RunTool;
  runner: Pick<Runner, "runJson">;
  fontRoots: string[];
  now: () => Date;
}

export const FICHA_JSON = "ficha.json";
export const ESTILO_JSON = "estilo.json";
export const CARD_MD = "style-card.md";
export const LOG_ESTUDIO = "estudio.log";
const MAX_IMAGEN_BYTES = 3_500_000;
const MAX_HOJAS = 2;

async function existe(path: string): Promise<boolean> {
  return (await stat(path).catch(() => null))?.isFile() ?? false;
}

/** The contact sheets of the whole video (one still a second), in order. The denser sheets of the first seconds are named apart. */
export async function hojasDe(dir: string): Promise<{ completas: string[]; inicio: string[] }> {
  const names = (await readdir(join(dir, "study", "sheets")).catch(() => [] as string[])).filter((f) => /\.jpg$/i.test(f)).sort();
  // The kit names a sheet «<from>-<to>s@<fps>fps-NN.jpg»: 4 stills a second is the close look at the opening.
  const inicio = names.filter((f) => /@4fps-/.test(f));
  return { completas: names.filter((f) => !inicio.includes(f)), inicio };
}

async function imagen(path: string): Promise<LlmImage | null> {
  const st = await stat(path).catch(() => null);
  if (!st?.isFile() || st.size === 0 || st.size > MAX_IMAGEN_BYTES) return null;
  return { mediaType: "image/jpeg", base64: (await readFile(path)).toString("base64") };
}

/**
 * Studies the reference in `dir` from `fuente` (a video file inside the folder, or an https link) and leaves the card
 * (`ficha.json`, `style-card.md`) and the editor style (`estilo.json`). `paso` is told which step starts.
 */
export async function estudiarReferencia(deps: EstudioDeps, a: { dir: string; fuente: string; esEnlace: boolean; paso: (id: string) => Promise<void> | void }): Promise<{ ficha: Ficha; medidas: Medidas }> {
  const { dir } = a;
  const logPath = join(dir, LOG_ESTUDIO);
  await rename(logPath, `${logPath}.1`).catch(() => undefined);
  const correr = async (herramienta: "kit" | "ffmpeg", args: string[], cwd: string, mensaje: string): Promise<void> => {
    await appendFile(logPath, `\n=== ${deps.now().toISOString()} ${herramienta} ${args[0] ?? ""} ===\n`).catch(() => undefined);
    let code: number;
    try {
      code = await deps.runTool({ herramienta, args, cwd, logPath });
    } catch (err) {
      await appendFile(logPath, `${err instanceof Error ? err.message : String(err)}\n`).catch(() => undefined);
      code = 1;
    }
    if (code !== 0) throw new EstudioError(mensaje);
  };
  const noLei = "No pude leer ese video. Prueba con otro archivo MP4 o MOV, o con el mismo video guardado de nuevo.";

  await a.paso("preparar");
  if (!(await existe(join(dir, "style.mjs")))) await correr("kit", ["init", dir], dir, noLei);
  await correr(
    "kit",
    ["reference", a.fuente],
    dir,
    a.esEnlace ? "No pude traer el video de ese enlace. Algunas redes no dejan bajarlo: guarda el video en tu equipo y súbelo aquí." : noLei,
  );

  await a.paso("cortes");
  await correr("kit", ["cuts"], dir, noLei);

  await a.paso("cuadros");
  const info = obj(await leerJson(join(dir, "reference", "info.json")));
  const segundos = num(info.seconds);
  if (!(segundos > 0)) throw new EstudioError(noLei);
  await correr("kit", ["sheet", "--fps", "1"], dir, noLei);
  await correr("kit", ["sheet", "--from", "0", "--to", String(Math.min(5, segundos)), "--fps", "4"], dir, noLei);
  // Three larger stills (the opening and two later moments): the small tiles of a sheet do not show the letter well.
  const momentos = [...new Set([Math.min(1.5, segundos / 2), segundos * 0.4, segundos * 0.75].map((t) => Number(t.toFixed(2))))];
  const cuadros: string[] = [];
  for (const [i, t] of momentos.entries()) {
    const rel = join("study", "frames", `vista-${i + 1}.jpg`);
    // A still that fails is not worth stopping for: the sheets are enough.
    const ok = await deps
      .runTool({ herramienta: "ffmpeg", args: ["-v", "error", "-y", "-ss", String(t), "-i", join("reference", "study.mp4"), "-frames:v", "1", "-vf", "scale=-2:960", "-q:v", "4", rel], cwd: dir, logPath })
      .then((c) => c === 0, () => false);
    if (ok) cuadros.push(join(dir, rel));
  }

  await a.paso("colores");
  await correr("kit", ["colors"], dir, noLei);

  await a.paso("ficha");
  const medidas = await leerMedidas(dir);
  if (medidas === null) throw new EstudioError(noLei);
  const hojas = await hojasDe(dir);
  const grupos = {
    hojas: hojas.completas.slice(0, MAX_HOJAS).map((f) => join(dir, "study", "sheets", f)),
    inicio: hojas.inicio.slice(0, 1).map((f) => join(dir, "study", "sheets", f)),
    cuadros,
  };
  const cargadas = { hojas: [] as LlmImage[], inicio: [] as LlmImage[], cuadros: [] as LlmImage[] };
  for (const k of ["hojas", "inicio", "cuadros"] as const) {
    for (const p of grupos[k]) {
      const im = await imagen(p);
      if (im) cargadas[k].push(im);
    }
  }
  if (cargadas.hojas.length === 0) throw new EstudioError(noLei);
  const images = [...cargadas.hojas, ...cargadas.inicio, ...cargadas.cuadros];
  const { system, prompt } = buildFichaPrompt(medidas, { hojas: cargadas.hojas.length, hojasInicio: cargadas.inicio.length, cuadros: cargadas.cuadros.length });
  let ficha: Ficha;
  try {
    ficha = await deps.runner.runJson({
      task: "estudiar_referencia",
      system,
      prompt,
      schema: FichaSchema,
      images,
      cacheKeyParts: images.map((im) => createHash("sha256").update(im.base64).digest("hex")),
    });
  } catch (err) {
    await appendFile(logPath, `ficha: ${err instanceof Error ? err.message : String(err)}\n`).catch(() => undefined);
    if (err instanceof BudgetExceededError) throw new EstudioError("Hoy ya se usó el tope diario de consultas. Mañana puedes estudiar este video: dale a «Intentar otra vez».");
    throw new EstudioError("No pude escribir la ficha de estilo de este video. Espera unos minutos y dale a «Intentar otra vez».");
  }
  await writeFile(join(dir, FICHA_JSON), `${JSON.stringify(ficha, null, 2)}\n`);
  const cardPath = join(dir, CARD_MD);
  await writeFile(cardPath, fichaAMarkdown(ficha, medidas));

  await a.paso("estilo");
  const salida = join(dir, ESTILO_JSON);
  // A second study starts clean: the import would otherwise keep a copy of the old style next to the new one.
  await rm(salida, { force: true });
  try {
    await importStyle({ runner: deps.runner, now: deps.now, fontRoots: deps.fontRoots }, { cardPath, salida, estudioDir: join(dir, "study") });
  } catch (err) {
    await appendFile(logPath, `estilo: ${err instanceof Error ? err.message : String(err)}\n`).catch(() => undefined);
    if (err instanceof BudgetExceededError) throw new EstudioError("Hoy ya se usó el tope diario de consultas. Mañana puedes terminar este estilo: dale a «Intentar otra vez».");
    throw new EstudioError("Escribí la ficha, pero no pude convertirla en un estilo del editor. Dale a «Intentar otra vez».");
  }
  return { ficha, medidas };
}
