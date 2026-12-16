import { IDIOMAS, idiomaDelProyecto } from "../edit/idioma.ts";
import { fileURLToPath } from "node:url";
import { createHash, randomBytes } from "node:crypto";
import { mkdir, readFile, readdir, rename, rm, rmdir, stat, writeFile } from "node:fs/promises";
import type http from "node:http";
import { basename, extname, isAbsolute, join, relative, sep } from "node:path";
import { findTakes } from "../export/takes.ts";
import { findFinalVideo, SAFE_SCRIPT_ID } from "../publish/final-video.ts";
import { ANIMACIONES_TEXTO, esAnimacionTexto, type AnimacionTexto } from "../edit/piezas/animaciones.ts";
import { addNota, emptyNotas, markApplied, NotasDanadasError, readNotas, writeNotas, type PasadaConNotas } from "../edit/notas.ts";
import { aplicarCambios, cargarContexto, escribirPedido, leerApoyos, leerClaves, leerFrases, leerGancho, recordarCorreccion, type Cambio } from "../edit/edicion-fina.ts";
import { aplicarNotaAlEstilo, leerNotaDeEstilo, MOTIVO_NO_SUPE } from "../edit/notas-estilo.ts";
import { leerFormFino, type FinoData } from "./editor-fino.ts";
import { apoyoPorAprobar } from "../edit/apoyo-pass.ts";
import { cargarEstiloBase, chequearCambioDeEstilo, ESTILO_ACTUAL, ESTILOS_BASE, estiloUsadoDe, readEstiloUsado } from "../edit/estilos.ts";
import { nextPass, readState } from "../edit/state.ts";
import { encodeWav16 } from "../edit/audio.ts";
import { SAMPLE_RATE, toPcm16 } from "../edit/sound-dsp.ts";
import { synthBed } from "../edit/sound-synth.ts";
import { CARPETA_MUSICA, esNombreDeMusica, leerSonidoDelProyecto, listarMusicaDelCliente, VOLUMENES, type SonidoProyecto } from "../edit/sonido-proyecto.ts";
import { loadEstilo, parseEstilo, resolveFontFile, type EstiloVideo } from "../edit/style.ts";
import { TIPOS_TRANSICION, type TipoTransicion } from "../edit/transiciones.ts";
import { ANIMACIONES_UI, LETRAS_UI, PALETAS_UI, TRANSICIONES_UI } from "./editor-opciones.ts";
import { cargarPresetGuardado, esPresetGuardado } from "./estilos-guardados.ts";
import { APROBADO_JSON, leerEdicion, REHACER_JSON, type EditorRuns } from "./editor-run.ts";
import { leerGanchoElegido } from "./editor-run.ts";
import { aplicarSubtitulo, subtituloActual, subtituloPreset } from "../edit/biblioteca-subtitulos.ts";
import { estiloCompletoActual, estilosCompletos, FUENTES_BIBLIOTECA } from "./editor-biblioteca.ts";
import { agruparTablero, columnaDe, duplicarProyecto, slugProyecto, type TarjetaTablero } from "./editor-tablero.ts";
import { editorArchivadosView, editorTableroView, editorListView, editorProcesoView, editorRevisarView, editorTomasView, editorEstiloView } from "./editor-views.ts";
import { receiveTakes, UploadError, type UploadLimits } from "./takes-upload.ts";

// ---------------------------------------------------------------------------------------------------------------------
// The fixed lists the style screen offers. Every option is a value the style schema already accepts.
// ---------------------------------------------------------------------------------------------------------------------

export interface Elecciones {
  animacion: AnimacionTexto;
  transicion: TipoTransicion;
  paleta: string;
  letra: string;
}

/** What the form sent, or the plain-words reason it cannot be used. Every value must be one of the fixed lists. */
export function leerElecciones(form: URLSearchParams): { ok: true; value: Elecciones } | { ok: false; message: string } {
  const animacion = form.get("animacion") ?? "";
  const transicion = form.get("transicion") ?? "";
  const paleta = form.get("paleta") ?? "";
  const letra = form.get("letra") ?? "";
  if (!esAnimacionTexto(animacion)) return { ok: false, message: `Esa animación de texto no existe. Elige una de las que ves en pantalla (${ANIMACIONES_TEXTO.length} opciones).` };
  if (!(TIPOS_TRANSICION as readonly string[]).includes(transicion)) return { ok: false, message: "Ese cambio entre tomas no existe. Elige uno de los que ves en pantalla." };
  if (paleta !== PALETA_ACTUAL && !PALETAS_UI.some((p) => p.id === paleta)) return { ok: false, message: "Esa paleta de colores no existe. Elige una de las que ves en pantalla." };
  if (!LETRAS_UI.some((l) => l.id === letra)) return { ok: false, message: "Esa letra no existe. Elige una de las que ves en pantalla." };
  return { ok: true, value: { animacion, transicion: transicion as TipoTransicion, paleta, letra } };
}

/** The value the «Colores» row sends to keep the colours the style already has. */
export const PALETA_ACTUAL = "actual";

/** The style with the owner's four choices applied. Returns a plain object: validate it with `parseEstilo` before saving. */
export function aplicarElecciones(base: EstiloVideo, e: Elecciones): Record<string, unknown> {
  // «actual»: the colours the style already has (they are not one of the four palettes), kept as they are.
  const paleta = PALETAS_UI.find((p) => p.id === e.paleta) ?? { principal: base.graficos.acento.principal, lujo: base.graficos.acento.lujo };
  const letra = LETRAS_UI.find((l) => l.id === e.letra)!;
  const copia = JSON.parse(JSON.stringify(base)) as EstiloVideo;
  return {
    ...copia,
    transiciones: { ...copia.transiciones, tipo: e.transicion },
    subtitulos: {
      ...copia.subtitulos,
      color: copia.subtitulos.color,
      acento: { color: paleta.principal, cifras: copia.subtitulos.acento?.cifras ?? true },
      tipografia: { ...copia.subtitulos.tipografia, familia: letra.familia, archivo: letra.archivo, peso: letra.peso, letras: letra.letras },
    },
    graficos: {
      ...copia.graficos,
      animacionTexto: e.animacion,
      acento: { principal: paleta.principal, lujo: paleta.lujo },
      gancho: { ...copia.graficos.gancho, pesada: { ...copia.graficos.gancho.pesada, familia: letra.familia, archivo: letra.archivo, peso: letra.peso, cursiva: letra.cursiva } },
    },
  };
}

/** Which option of each list the style has now; null where the style uses something the lists do not offer. */
export function eleccionesActuales(e: EstiloVideo): { animacion: string; transicion: string; paleta: string | null; letra: string | null } {
  const sinMayusculas = (s: string) => s.toLowerCase();
  return {
    animacion: e.graficos.animacionTexto,
    transicion: e.transiciones.tipo,
    paleta: PALETAS_UI.find((p) => sinMayusculas(p.principal) === sinMayusculas(e.graficos.acento.principal))?.id ?? null,
    letra: LETRAS_UI.find((l) => l.archivo === e.subtitulos.tipografia.archivo)?.id ?? null,
  };
}

export { ANIMACIONES_UI, LETRAS_UI, PALETAS_UI, TRANSICIONES_UI } from "./editor-opciones.ts";
export type { LetraUi, OpcionUi } from "./editor-opciones.ts";

export const ESTILO_PROYECTO = "estilo-proyecto.json";
/** The letters that come with the tool (`assets/fonts`); the brand's own are in `brand/recursos/fuentes`. */
const FUENTES_DE_FABRICA = fileURLToPath(new URL("../../assets/fonts", import.meta.url));

// ---------------------------------------------------------------------------------------------------------------------
// The review screen: the tracks of the timeline and the figures to confirm, read from what the editor left on disk.
// ---------------------------------------------------------------------------------------------------------------------

export interface Tramo {
  ini: number;
  fin: number;
  texto: string;
  tipo: "voz" | "apoyo" | "clave" | "cifra" | "gancho";
}

export interface LineaDeTiempo {
  duracionS: number;
  video: Tramo[];
  textos: Tramo[];
  /** Loudness bars of the voice: 1 where someone speaks, 0 in the silences. */
  voz: number[];
  efectos: number[];
  claves: { ini: number; fin: number; texto: string }[];
  datos: { etiqueta: string; valor: string }[];
}

const BARRAS_VOZ = 150;

async function leerJson(path: string): Promise<unknown> {
  try {
    return JSON.parse(await readFile(path, "utf8"));
  } catch {
    return null;
  }
}

const obj = (x: unknown): Record<string, unknown> => (typeof x === "object" && x !== null && !Array.isArray(x) ? (x as Record<string, unknown>) : {});
const lista = (x: unknown): unknown[] => (Array.isArray(x) ? x : []);
const num = (x: unknown): number | null => (typeof x === "number" && Number.isFinite(x) ? x : null);
const txt = (x: unknown): string => (typeof x === "string" ? x : "");
const sinCarpeta = (ruta: string): string => basename(ruta.replace(/\\/g, "/"));
export type TipoTomaUi = "hablando" | "apoyo";
const sinExtension = (ruta: string): string => basename(ruta.replace(/\\/g, "/")).replace(/\.[^.]+$/, "");

/** «toma-2-7df7eba7d251» is how a take is stored; the person sees «Toma 2». Original camera names stay as they are. */
function etiquetaDeToma(nombre: string): string {
  const m = /^toma-(\d+)-/.exec(nombre);
  return m ? `Toma ${m[1]}` : nombre;
}

/** Words that make the number before them a price, an area or an amount worth confirming. */
const UNIDADES_DE_DATO = new Set(["m", "m²", "m2", "mt", "mts", "metros", "metro", "hectáreas", "hectarea", "hectárea", "hectareas", "ha", "mil", "millón", "millon", "millones", "pesos", "dólares", "dolares", "usd", "cop", "euros", "%", "ciento"]);

export async function construirLineaDeTiempo(dir: string): Promise<LineaDeTiempo> {
  const [words, subs, apoyosRaw, graficos, sonido] = await Promise.all(
    ["words.json", "subtitulos.json", "apoyos.json", "plan-graficos.json", "plan-sonido.json"].map((f) => leerJson(join(dir, f))),
  );
  const palabras = lista(obj(words).palabras).map((p) => ({ texto: txt(obj(p).texto), ini: num(obj(p).inicio) ?? 0, fin: num(obj(p).fin) ?? 0 }));
  const claves: { ini: number; fin: number; texto: string }[] = lista(obj(subs).eventos)
    .filter((e) => obj(e).clave === true)
    .map((e) => ({ ini: num(obj(e).inicio) ?? 0, fin: num(obj(e).fin) ?? 0, texto: txt(obj(e).texto) }));
  const apoyos = lista(apoyosRaw)
    .map((a) => ({ ini: num(obj(a).ini) ?? 0, fin: num(obj(a).fin) ?? 0, texto: etiquetaDeToma(sinExtension(txt(obj(a).archivo))) }))
    .filter((a) => a.fin > a.ini)
    .sort((a, b) => a.ini - b.ini);
  const piezas = lista(obj(graficos).piezas).map(obj);
  const textos: Tramo[] = claves.map((k) => ({ ...k, tipo: "clave" as const }));
  const datos: { etiqueta: string; valor: string }[] = [];
  const valoresCifra: string[] = [];
  for (const p of piezas) {
    const ini = num(p.inicio) ?? 0;
    const fin = num(p.fin) ?? ini;
    if (p.tipo === "cifra-gigante") {
      const unidad = txt(obj(p.unidad).texto);
      const valor = `${txt(p.valor)}${unidad === "" ? "" : ` ${unidad}`}`.trim();
      if (valor === "") continue;
      textos.push({ ini, fin, texto: valor, tipo: "cifra" });
      datos.push({ etiqueta: "Cifra grande en pantalla", valor });
      valoresCifra.push(txt(p.valor).replace(/\D/g, ""));
    } else if (p.tipo === "palabras-clave") {
      // Styles that draw the keywords as graphics (not as subtitles) keep them in the plan.
      const frase = lista(p.lineas).map((l) => txt(obj(l).texto)).filter((t) => t !== "").join(" ");
      if (frase !== "") {
        claves.push({ ini, fin, texto: frase });
        textos.push({ ini, fin, texto: frase, tipo: "clave" });
        if (/\d/.test(frase)) datos.push({ etiqueta: "Número en pantalla", valor: frase });
      }
    } else if (p.tipo === "gancho-apilado") {
      const opcion = obj(lista(p.opciones)[0]);
      const frase = lista(opcion.lineas).map((l) => txt(obj(l).texto)).filter((t) => t !== "").join(" ");
      if (frase !== "") textos.push({ ini: num(opcion.inicio) ?? ini, fin: num(opcion.fin) ?? fin, texto: frase, tipo: "gancho" });
    }
  }
  // Numbers the person said that matter (prices, areas, years) and are not already a big figure. A bare small count
  // («2 habitaciones», «3 baños») is noise: it is only listed with a unit, a money sign or 3+ digits.
  const vistos = new Set<string>();
  for (const [k, w] of palabras.entries()) {
    if (!/\d/.test(w.texto)) continue;
    const digitos = w.texto.replace(/\D/g, "");
    if (digitos === "" || valoresCifra.includes(digitos) || vistos.has(w.texto)) continue;
    const siguiente = (palabras[k + 1]?.texto ?? "").toLowerCase().replace(/[^\p{L}²%]/gu, "");
    if (!(digitos.length >= 3 || /[$€]/.test(w.texto) || UNIDADES_DE_DATO.has(siguiente))) continue;
    vistos.add(w.texto);
    datos.push({ etiqueta: "Número que dijiste", valor: w.texto.replace(/[.,;:…¿?¡!]+$/, "") });
  }
  const efectos = lista(obj(sonido).eventos).map((e) => num(obj(e).t)).filter((t): t is number => t !== null);
  const fines = [...palabras.map((w) => w.fin), ...apoyos.map((a) => a.fin), ...textos.map((t) => t.fin), ...efectos];
  const duracionS = num(obj(words).duracionS) ?? num(obj(subs).duracionS) ?? num(obj(sonido).duracionS) ?? Math.max(1, ...fines);
  const total = duracionS > 0 ? duracionS : 1;

  const video: Tramo[] = [];
  let cursor = 0;
  for (const a of apoyos) {
    if (a.ini > cursor) video.push({ ini: cursor, fin: a.ini, texto: "Habla", tipo: "voz" });
    video.push({ ini: a.ini, fin: a.fin, texto: a.texto, tipo: "apoyo" });
    cursor = Math.max(cursor, a.fin);
  }
  if (cursor < total) video.push({ ini: cursor, fin: total, texto: "Habla", tipo: "voz" });

  const voz = Array.from({ length: BARRAS_VOZ }, (_, i) => {
    const t = ((i + 0.5) / BARRAS_VOZ) * total;
    return palabras.some((w) => t >= w.ini && t < w.fin) ? 1 : 0;
  });
  return { duracionS: total, video, textos, voz, efectos, claves, datos };
}

// ---------------------------------------------------------------------------------------------------------------------
// The routes.
// ---------------------------------------------------------------------------------------------------------------------

export interface EditorContext {
  exportRoot: string;
  brandDir: string;
  csrf: string;
  limits: UploadLimits;
  now: () => Date;
  runs: EditorRuns;
  /** Where the studied reference reels live («Copiar un estilo»): a style copied from one can be used as a preset. */
  refsRoot?: string;
  /** Throws an HTTP error the panel shows with its own message page. */
  fail(status: number, message: string): never;
  page(res: http.ServerResponse, status: number, body: string, nonce?: string, media?: boolean, connect?: boolean): Promise<void>;
  json(res: http.ServerResponse, status: number, body: unknown): void;
  redirect(res: http.ServerResponse, location: string): void;
  serveFile(req: http.IncomingMessage, res: http.ServerResponse, path: string, size: number, contentType: string): Promise<void>;
  safeEqual(a: string, b: string): boolean;
}

const PAPELERA = "papelera";

/** Names that are a screen of the editor (`/editor/<name>`): a video with one of them could never be opened. */
const NOMBRES_RESERVADOS = new Set(["referencias", "nuevo", "archivo", "archivados", "tablero"]);

const AVISO_EN_USO = "Cierra el video o el explorador que lo tenga abierto y reintenta.";

/** Moves a folder; on Windows a folder in use fails with EPERM/EBUSY/EACCES: that is a notice for the person, not a server error. */
export async function moverCarpeta(origen: string, destino: string, fail: (status: number, message: string) => never, mover: (a: string, b: string) => Promise<void> = rename): Promise<void> {
  try {
    await mover(origen, destino);
  } catch (err) {
    const code = (err as { code?: unknown } | null)?.code;
    if (code === "EPERM" || code === "EBUSY" || code === "EACCES") fail(409, AVISO_EN_USO);
    if (code === "ENOTEMPTY" || code === "EEXIST") fail(409, "Ya hay un video con ese nombre en esa carpeta. Cámbiale el nombre al que está ahí o archívalo, y reintenta.");
    throw err;
  }
}
const ARCHIVO = "_archivo";

const MUSICA_TIPOS: Record<string, string> = { ".mp3": "audio/mpeg", ".wav": "audio/wav", ".m4a": "audio/mp4", ".aac": "audio/aac", ".flac": "audio/flac", ".ogg": "audio/ogg" };

const TOMA_TIPOS: Record<string, string> = { ".mp4": "video/mp4", ".m4v": "video/mp4", ".mov": "video/quicktime" };

export { slugProyecto };

const PASADAS_NOTA: Record<string, PasadaConNotas | null> = { "": null, "1": 1, "3": 3, "4": 4, "5": 5 };

export const PASOS: readonly { id: string; nombre: string }[] = [
  { id: "cortes", nombre: "Cortar silencios y errores" },
  { id: "apoyo", nombre: "Poner las tomas de apoyo sobre la voz" },
  { id: "recorte", nombre: "Recortar a la persona" },
  { id: "subtitulos", nombre: "Subtítulos palabra por palabra" },
  { id: "graficos", nombre: "Palabras grandes y cifras" },
  { id: "sonido", nombre: "Sonido y volumen final" },
];

export interface EstadoEdicion {
  corriendo: boolean;
  listo: boolean;
  /** Every pass approved, support takes included: the only time the video on disk is the finished one and can be approved. */
  completo: boolean;
  error: string | null;
  pct: number;
  tieneFinal: boolean;
  aprobado: boolean;
  pasos: { id: string; nombre: string; estado: "hecho" | "haciendo" | "pendiente"; detalle: string }[];
}

/** The editor's notices name takes by their stored file («toma-2-7df7eba7d251.mp4»); the person sees «Toma 2». */
function nombresDeTomas(texto: string): string {
  return texto.replace(/toma-(\d+)-[0-9a-f]+\.[a-z0-9]+/gi, "Toma $1");
}

export function createEditorRoutes(ctx: EditorContext) {
  const { exportRoot } = ctx;

  /** The folder of one project. The id comes from the URL, so it must be a plain name before it touches the disk. */
  async function dirOf(id: string): Promise<string> {
    if (!SAFE_SCRIPT_ID.test(id) || id.startsWith(".") || id.startsWith("_")) ctx.fail(404, "No encontrado.");
    const dir = join(exportRoot, id);
    const st = await stat(dir).catch(() => null);
    if (!st?.isDirectory()) ctx.fail(404, "No encontrado.");
    return dir;
  }

  async function nombreDe(dir: string, id: string): Promise<string> {
    const p = obj(await leerJson(join(dir, "proyecto.json")));
    const nombre = txt(p.nombre).trim();
    return nombre === "" ? id : nombre;
  }

  async function tomasDe(dir: string): Promise<{ name: string; sizeBytes: number; tipo: TipoTomaUi | null; lado: "si" | "no" | "encajar" | null; /** What the editor detected (not what the owner marked), or null. */ detectado: TipoTomaUi | null; /** Why the editor is not sure about what it detected; null when it is sure or the owner already marked the take. */ duda: string | null }[]> {
    // What each take is: the type the owner forced in `manifest.json`, else what the editor detected (`tipos-tomas.json`), else unknown.
    const forzados = new Map<string, TipoTomaUi>();
    const lados = new Map<string, "si" | "no" | "encajar">();
    for (const t of lista(obj(await leerJson(join(dir, "manifest.json"))).takes)) {
      const lado = obj(t).camaraDeLado;
      if (lado === "si" || lado === "no" || lado === "encajar") lados.set(sinCarpeta(txt(obj(t).path)), lado);
      const tipo = obj(t).tipo;
      if (tipo === "hablando" || tipo === "apoyo") forzados.set(sinCarpeta(txt(obj(t).path)), tipo);
    }
    const detectados = new Map<string, TipoTomaUi>();
    const dudas = new Map<string, string>();
    for (const t of lista(await leerJson(join(dir, "tipos-tomas.json")))) {
      const tipo = obj(t).tipo;
      const nombreToma = sinCarpeta(txt(obj(t).archivo));
      // A take the owner forced keeps the forced type in this file: only what the editor itself decided counts as "detected".
      if ((tipo === "hablando" || tipo === "apoyo") && obj(t).forzado !== true) detectados.set(nombreToma, tipo);
      if (obj(t).dudosa === true && obj(t).forzado !== true) dudas.set(nombreToma, txt(obj(t).motivo).trim() || "No estoy seguro de qué es esta toma.");
    }
    // Natural order (toma-2 before toma-10), the order the person uploaded them in.
    const numero = (n: string) => Number(/^toma-(\d+)-/.exec(n)?.[1] ?? Number.MAX_SAFE_INTEGER);
    return (await findTakes(join(dir, "tomas")))
      .map((t) => {
        const name = basename(t.path);
        return { name, sizeBytes: t.sizeBytes, tipo: forzados.get(name) ?? detectados.get(name) ?? null, lado: lados.get(name) ?? null, detectado: detectados.get(name) ?? null, duda: forzados.has(name) ? null : (dudas.get(name) ?? null) };
      })
      .sort((a, b) => numero(a.name) - numero(b.name) || (a.name < b.name ? -1 : 1));
  }

  async function existe(path: string): Promise<boolean> {
    return (await stat(path).catch(() => null))?.isFile() ?? false;
  }

  async function estadoDe(dir: string, id: string): Promise<EstadoEdicion> {
    const { state, apoyo } = await leerEdicion(dir);
    const corriendo = ctx.runs.corriendo() === id;
    const ultima = ctx.runs.ultima(id);
    const est = (n: number) => state?.pasadas[n - 1]?.estado ?? "pendiente";
    const hechaPasada = (n: number) => est(n) === "aprobada" || est(n) === "omitida";
    const hechos: Record<string, boolean> = {
      cortes: hechaPasada(1),
      apoyo: apoyo === "aprobada" || apoyo === "omitida" || est(2) !== "pendiente",
      recorte: hechaPasada(2),
      subtitulos: hechaPasada(3),
      graficos: hechaPasada(4),
      sonido: hechaPasada(5),
    };
    const detalleDe: Record<string, string> = {
      // The takes the editor was not sure about come first: the person has to look at them, whatever else the pass said.
      cortes: nombresDeTomas([...(state?.pasadas[0]?.avisos ?? []).filter((a) => a.startsWith("Revisa «")), ...(state?.pasadas[0]?.avisos.slice(0, 1) ?? [])].filter((a, k, todos) => todos.indexOf(a) === k).join(" ")),
      apoyo: "",
      recorte: nombresDeTomas(state?.pasadas[1]?.avisos[0] ?? ""),
      subtitulos: nombresDeTomas(state?.pasadas[2]?.avisos[0] ?? ""),
      // The notices of these two passes are the editor's own timing adjustments (seconds, sound effects): not for the person.
      graficos: "",
      sonido: "",
    };
    let haciendoMarcado = false;
    const pasos = PASOS.map((p) => {
      const hecho = hechos[p.id] === true;
      let estado: "hecho" | "haciendo" | "pendiente" = hecho ? "hecho" : "pendiente";
      if (!hecho && corriendo && !haciendoMarcado) {
        estado = "haciendo";
        haciendoMarcado = true;
      }
      return { id: p.id, nombre: p.nombre, estado, detalle: detalleDe[p.id] ?? "" };
    });
    const hechosN = pasos.filter((p) => p.estado === "hecho").length;
    // Takes changed over finished work: what is on disk was made with other takes, so it is neither ready nor final.
    const retomar = await existe(join(dir, REHACER_JSON));
    const listo = !corriendo && !retomar && state !== null && nextPass(state) === null;
    const completo = listo && !(await apoyoPorAprobar(dir));
    return {
      corriendo,
      listo,
      completo,
      error: !corriendo && ultima?.estado === "error" ? nombresDeTomas(ultima.error ?? "") : null,
      pct: Math.round((hechosN / PASOS.length) * 100),
      tieneFinal: await existe(join(dir, "FINAL.mp4")),
      aprobado: await existe(join(dir, APROBADO_JSON)),
      pasos,
    };
  }

  /** The projects the editor shows (the list and the board): folders of scripts with nothing the editor knows about are skipped. */
  async function proyectosVisibles(): Promise<{ id: string; dir: string; state: Awaited<ReturnType<typeof leerEdicion>>["state"] }[]> {
    const names = await readdir(exportRoot).catch(() => [] as string[]);
    const out = [];
    for (const id of names.sort()) {
      if (!SAFE_SCRIPT_ID.test(id) || id.startsWith(".") || id.startsWith("_")) continue;
      const dir = join(exportRoot, id);
      if (!(await stat(dir).catch(() => null))?.isDirectory()) continue;
      // Folders of scripts exported from "Grabar" are projects too; one with nothing the editor knows about is skipped.
      const { state } = await leerEdicion(dir);
      const manifest = await existe(join(dir, "manifest.json"));
      const nombreFile = await existe(join(dir, "proyecto.json"));
      if (!state && !manifest && !nombreFile) continue;
      out.push({ id, dir, state });
    }
    return out;
  }

  async function list(res: http.ServerResponse): Promise<void> {
    const proyectos = [];
    for (const { id, dir, state } of await proyectosVisibles()) {
      const e = await estadoDe(dir, id);
      const estado = e.aprobado ? "Aprobado" : e.corriendo ? "Editando…" : e.tieneFinal ? "Listo para revisar" : state ? "A medias" : (await tomasDe(dir)).length > 0 ? "Con tomas" : "Sin tomas";
      proyectos.push({ id, nombre: await nombreDe(dir, id), estado });
    }
    return ctx.page(res, 200, editorListView({ csrf: ctx.csrf, proyectos, ocupado: ctx.runs.corriendo(), archivados: (await archivadosDe()).length }));
  }

  /** The board: each project as a card in its column. The picture is the browser's own first frame of a video already on disk: nothing is drawn here. */
  async function tablero(res: http.ServerResponse): Promise<void> {
    const tarjetas: TarjetaTablero[] = [];
    for (const { id, dir } of await proyectosVisibles()) {
      const e = await estadoDe(dir, id);
      const toma = (await tomasDe(dir))[0];
      const enc = encodeURIComponent;
      const miniatura = e.tieneFinal ? `/editor/${enc(id)}/video#t=0.5` : toma ? `/editor/${enc(id)}/toma/${enc(toma.name)}#t=1` : null;
      // The last time anything in the project changed: its progress, the finished video, the approval or the project file.
      const tiempos = await Promise.all(["estado.json", "FINAL.mp4", APROBADO_JSON, "proyecto.json"].map(async (f) => (await stat(join(dir, f)).catch(() => null))?.mtimeMs ?? null));
      const actualizadoMs = tiempos.reduce<number | null>((m, t) => (t !== null && (m === null || t > m) ? t : m), null);
      tarjetas.push({ id, nombre: await nombreDe(dir, id), columna: columnaDe(e), miniatura, actualizadoMs });
    }
    return ctx.page(res, 200, editorTableroView({ csrf: ctx.csrf, columnas: agruparTablero(tarjetas) }), undefined, true);
  }

  /** A new video with the same takes and settings, in «Por editar»: the original is not touched. */
  async function duplicar(res: http.ServerResponse, id: string): Promise<void> {
    const dir = await dirOf(id);
    const r = await duplicarProyecto({ exportRoot, id, nombre: await nombreDe(dir, id), now: ctx.now() });
    if (!r.ok) ctx.fail(404, "No encontrado.");
    return ctx.redirect(res, `/editor/${encodeURIComponent(r.id)}`);
  }

  /** Moves a project to `_archivo` (nothing is erased); it stops showing in the list and in the pickers. */
  async function archivar(res: http.ServerResponse, id: string): Promise<void> {
    const dir = await dirOf(id);
    if (ctx.runs.corriendo() === id) ctx.fail(409, "Este video se está editando ahora. Espera a que termine para archivarlo.");
    await mkdir(join(exportRoot, ARCHIVO), { recursive: true });
    let destino = join(exportRoot, ARCHIVO, id);
    if ((await stat(destino).catch(() => null)) !== null) destino = join(exportRoot, ARCHIVO, `${id}-${ctx.now().getTime()}`);
    await moverCarpeta(dir, destino, ctx.fail);
    return ctx.redirect(res, "/editor");
  }

  async function archivadosDe(): Promise<{ id: string; nombre: string }[]> {
    const out = [];
    for (const id of (await readdir(join(exportRoot, ARCHIVO)).catch(() => [] as string[])).sort()) {
      if (!SAFE_SCRIPT_ID.test(id) || id.startsWith(".")) continue;
      const dir = join(exportRoot, ARCHIVO, id);
      if (!(await stat(dir).catch(() => null))?.isDirectory()) continue;
      out.push({ id, nombre: await nombreDe(dir, id) });
    }
    return out;
  }

  async function archivadosPage(res: http.ServerResponse): Promise<void> {
    return ctx.page(res, 200, editorArchivadosView({ csrf: ctx.csrf, proyectos: await archivadosDe() }));
  }

  async function restaurar(res: http.ServerResponse, id: string): Promise<void> {
    if (!SAFE_SCRIPT_ID.test(id) || id.startsWith(".")) ctx.fail(404, "No encontrado.");
    const origen = join(exportRoot, ARCHIVO, id);
    if (!(await stat(origen).catch(() => null))?.isDirectory()) ctx.fail(404, "No encontrado.");
    // A video with the same name is alive: this one comes back as «<name>-restaurado» (then -2, -3…) instead of blocking the person.
    // The name is claimed with an exclusive mkdir (it fails if the folder exists, even if it was made a moment ago by another request),
    // and the archived folder is then moved onto that empty one: a restore never lands on a folder that already holds something.
    let nuevoId = id;
    let destino = join(exportRoot, nuevoId);
    for (let n = 1; ; n += 1) {
      try {
        await mkdir(destino);
        break;
      } catch (err) {
        if ((err as { code?: unknown } | null)?.code !== "EEXIST") throw err;
        nuevoId = n === 1 ? `${id}-restaurado` : `${id}-restaurado-${n}`;
        destino = join(exportRoot, nuevoId);
      }
    }
    try {
      // Windows cannot rename a folder onto an existing one, even an empty one.
      if (process.platform === "win32") await rmdir(destino);
      await moverCarpeta(origen, destino, ctx.fail);
    } catch (err) {
      await rmdir(destino).catch(() => undefined);
      // Another request restored it first: there is nothing left to restore.
      if ((err as { code?: unknown } | null)?.code === "ENOENT") ctx.fail(404, "No encontrado.");
      throw err;
    }
    if (nuevoId !== id) await reubicarTomas(destino);
    return ctx.redirect(res, `/editor/${encodeURIComponent(nuevoId)}`);
  }

  /**
   * The project's files store absolute paths (the takes in `manifest.json`, `estado.json`, `apoyo-estado.json`, `tomas.json`…): after a restore under another name
   * every path into another project folder of the editor (the old one, or the archive) is moved into this folder, so it never reads another project's files.
   */
  async function reubicarTomas(dir: string): Promise<void> {
    const raiz = exportRoot + sep;
    const aqui = (ruta: string): string | null => {
      if (!isAbsolute(ruta) || !ruta.startsWith(raiz)) return null;
      const partes = relative(exportRoot, ruta).split(sep);
      const resto = partes[0] === ARCHIVO ? partes.slice(2) : partes.slice(1);
      if (resto.length === 0 || partes[0] === join(dir).split(sep).pop()) return null;
      return join(dir, ...resto);
    };
    const movido = (v: unknown): { valor: unknown; cambio: boolean } => {
      if (typeof v === "string") {
        const nueva = aqui(v);
        return nueva !== null && nueva !== v ? { valor: nueva, cambio: true } : { valor: v, cambio: false };
      }
      if (Array.isArray(v)) {
        const r = v.map(movido);
        return { valor: r.map((x) => x.valor), cambio: r.some((x) => x.cambio) };
      }
      if (typeof v === "object" && v !== null) {
        let cambio = false;
        const out: Record<string, unknown> = {};
        for (const [k, x] of Object.entries(v)) {
          const r = movido(x);
          out[k] = r.valor;
          cambio ||= r.cambio;
        }
        return { valor: out, cambio };
      }
      return { valor: v, cambio: false };
    };
    for (const nombre of (await readdir(dir).catch(() => [] as string[])).filter((n) => n.endsWith(".json"))) {
      const ruta = join(dir, nombre);
      const actual = await leerJson(ruta);
      if (actual === null) continue;
      const r = movido(actual);
      if (!r.cambio) continue;
      const tmp = `${ruta}.tmp`;
      await writeFile(tmp, `${JSON.stringify(r.valor, null, 2)}\n`);
      await rename(tmp, ruta);
    }
  }

  async function tomasPage(res: http.ServerResponse, id: string, guardado = false): Promise<void> {
    const dir = await dirOf(id);
    const nonce = randomBytes(16).toString("base64url");
    const e = await estadoDe(dir, id);
    return ctx.page(res, 200, editorTomasView({ id, nombre: await nombreDe(dir, id), csrf: ctx.csrf, tomas: await tomasDe(dir), nombres: await nombresDe(dir), idioma: await idiomaDelProyecto(dir), editando: e.corriendo, rehacer: await existe(join(dir, REHACER_JSON)), guardado, nonce }), nonce, true);
  }

  /** The project's own style if it has one, else the brand's; a damaged file is explained, never silently replaced. */
  async function estiloBase(dir: string): Promise<{ estilo: EstiloVideo; propio: boolean }> {
    const propio = join(dir, ESTILO_PROYECTO);
    const tiene = await existe(propio);
    try {
      return { estilo: (await loadEstilo(tiene ? propio : join(ctx.brandDir, "estilo-video.json"))).estilo, propio: tiene };
    } catch (err) {
      ctx.fail(409, `No pude leer el estilo: ${err instanceof Error ? err.message : "archivo dañado"}`);
    }
  }

  async function estiloPage(res: http.ServerResponse, id: string): Promise<void> {
    const dir = await dirOf(id);
    const { estilo, propio } = await estiloBase(dir);
    const tomas = await tomasDe(dir);
    const actual = eleccionesActuales(estilo);
    const subtitulo = subtituloActual(estilo);
    // With subtitles from the library the «Letra» row is the letter of the big words, so that is the one to mark.
    if (subtitulo !== null) actual.letra = LETRAS_UI.find((l) => l.archivo === estilo.graficos.gancho.pesada.archivo)?.id ?? actual.letra;
    const completos = await estilosCompletos();
    // Behind the previews: a take of the house, else any take, else a plain backdrop.
    const toma = tomas.find((t) => t.tipo === "apoyo") ?? tomas[0];
    // Two different frames for the transition previews: two takes when there are, else two moments of the only one.
    const apoyos = tomas.filter((t) => t.tipo === "apoyo");
    const fuentes = (apoyos.length >= 2 ? apoyos : tomas).slice(0, 2);
    const urlDe = (t: { name: string }) => `/editor/${encodeURIComponent(id)}/toma/${encodeURIComponent(t.name)}`;
    const cuadros = fuentes.length >= 2 ? fuentes.map((t) => ({ url: urlDe(t), deLado: t.lado === "si", t: 1 })) : fuentes.length === 1 ? [0.5, 4].map((t) => ({ url: urlDe(fuentes[0]!), deLado: fuentes[0]!.lado === "si", t })) : [];
    const vista = editorEstiloView({
      cuadros,
      id,
      nombre: await nombreDe(dir, id),
      csrf: ctx.csrf,
      actual,
      propio,
      hayTomas: tomas.length > 0,
      colores: { principal: estilo.graficos.acento.principal, lujo: estilo.graficos.acento.lujo, texto: estilo.graficos.texto },
      subtitulo,
      completos,
      completo: propio ? estiloCompletoActual(estilo, completos) : null,
      foto: toma ? `/editor/${encodeURIComponent(id)}/toma/${encodeURIComponent(toma.name)}` : null,
      fotoDeLado: toma?.lado === "si",
      sonido: { archivos: await listarMusicaDelCliente(carpetaMusica()), elegido: (await leerSonidoDelProyecto(dir)) ?? { musica: { modo: "estilo" }, volumen: null, efectos: true } },
    });
    return ctx.page(res, 200, vista, undefined, true);
  }

  /** Where the client's own music lives (`brand/recursos/musica`): the only folder the panel plays music from. */
  const carpetaMusica = (): string => join(ctx.brandDir, ...CARPETA_MUSICA);

  /** A file of the client's music folder, to listen to it. Only a name the folder listing returns is opened: nothing the URL says builds a path. */
  async function serveMusica(req: http.IncomingMessage, res: http.ServerResponse, id: string, name: string): Promise<void> {
    await dirOf(id);
    if (!esNombreDeMusica(name) || !(await listarMusicaDelCliente(carpetaMusica())).includes(name)) ctx.fail(404, "No encontrado.");
    const ruta = join(carpetaMusica(), name);
    return ctx.serveFile(req, res, ruta, (await stat(ruta)).size, MUSICA_TIPOS[extname(name).toLowerCase()] ?? "application/octet-stream");
  }

  /** Ten seconds of the editor's own synthesized music, to listen to before choosing it. Made in memory: no file, no ffmpeg. */
  async function serveMuestraSintetizada(res: http.ServerResponse, id: string): Promise<void> {
    await dirOf(id);
    const wav = encodeWav16(toPcm16(synthBed({ bpm: 122, duracionS: 10, semilla: 21 })), SAMPLE_RATE);
    res.writeHead(200, { "Content-Type": "audio/wav", "Content-Length": wav.length, "Cache-Control": "private, max-age=3600", "X-Content-Type-Options": "nosniff" });
    res.end(wav);
  }

  /** The owner's sound for this video goes into `manifest.json` (`sonido`), which the sound pass reads. With the sound already made, only that pass is redone. */
  async function guardarSonido(res: http.ServerResponse, id: string, form: URLSearchParams): Promise<void> {
    const dir = await dirOf(id);
    const ocupado = ctx.runs.corriendo();
    if (ocupado !== null) ctx.fail(409, ocupado === id ? "Este video se está editando ahora. Cambia el sonido cuando termine." : `Ya estoy editando otro video («${ocupado}»). Espera a que termine.`);
    const eleccion = form.get("musica") ?? "";
    let musica: SonidoProyecto["musica"];
    if (eleccion === "estilo" || eleccion === "sintetizada" || eleccion === "ninguna") musica = { modo: eleccion };
    else if (eleccion.startsWith("archivo:")) {
      const archivo = eleccion.slice("archivo:".length);
      if (!esNombreDeMusica(archivo) || !(await listarMusicaDelCliente(carpetaMusica())).includes(archivo)) ctx.fail(422, "Esa música no está en tu carpeta. Elige una de las que ves en pantalla.");
      musica = { modo: "archivo", archivo };
    } else ctx.fail(422, "Esa música no existe. Elige una de las que ves en pantalla.");
    const v = form.get("volumen") ?? "";
    const volumen = VOLUMENES.find((x) => x === v) ?? null;
    if (v !== "" && volumen === null) ctx.fail(422, "Ese volumen no existe. Elige Baja, Media o Alta.");
    const efectos = form.get("efectos") ?? "si";
    if (efectos !== "si" && efectos !== "no") ctx.fail(422, "Esa respuesta no existe. Elige si quieres efectos de sonido o no.");
    const ruta = join(dir, "manifest.json");
    const actual = obj(await leerJson(ruta));
    const tmp = `${ruta}.tmp`;
    await writeFile(tmp, `${JSON.stringify({ ...actual, sonido: { musica, volumen, efectos: efectos === "si" } }, null, 2)}\n`);
    await rename(tmp, ruta);
    // Sound already made: only that pass is drawn again (`--pasada 5`), and the owner approves again. Otherwise the choice waits for the first edit.
    const state = await readState(dir).catch(() => null);
    if (state && state.pasadas[4]?.estado !== "pendiente") {
      const estilo = await estiloDelVideo(dir);
      const r = ctx.runs.start(id, estilo, 5);
      if (!r.ok) ctx.fail(409, `Ya estoy editando otro video («${r.ocupado}»). Espera a que termine.`);
      return ctx.redirect(res, `/editor/${encodeURIComponent(id)}/proceso`);
    }
    return ctx.redirect(res, `/editor/${encodeURIComponent(id)}/estilo?guardado=1`);
  }

  async function procesoPage(res: http.ServerResponse, id: string): Promise<void> {
    const dir = await dirOf(id);
    const nonce = randomBytes(16).toString("base64url");
    const estado = await estadoDe(dir, id);
    const hayProgreso = estado.corriendo || estado.listo || estado.error !== null || estado.pasos.some((p) => p.estado === "hecho");
    return ctx.page(res, 200, editorProcesoView({ id, nombre: await nombreDe(dir, id), csrf: ctx.csrf, estado, hayTomas: (await tomasDe(dir)).length > 0, hayProgreso, otro: ctx.runs.corriendo() !== null && !estado.corriendo ? ctx.runs.corriendo() : null, nonce }), nonce, false, true);
  }

  /** The hooks the graphics plan offers (one line of text each) and the one in use, for the picker on the review screen. */
  async function ganchosDe(dir: string): Promise<{ textos: string[]; elegido: number }> {
    const plan = obj(await leerJson(join(dir, "plan-graficos.json")));
    const pieza = lista(plan.piezas).map(obj).find((p) => p.tipo === "gancho-apilado");
    const textos = lista(pieza?.opciones).map((o) => lista(obj(o).lineas).map((l) => txt(obj(l).texto)).filter((t) => t !== "").join(" "));
    const elegido = await leerGanchoElegido(dir);
    return { textos, elegido: elegido !== null && elegido <= textos.length ? elegido : 1 };
  }

  /** What the fine-edit panel of the review screen lists: the captions, the keywords, the house clips and the hook in use. */
  async function datosFinos(dir: string, tomas: { name: string; tipo: TipoTomaUi | null }[]): Promise<FinoData> {
    const elegido = await leerGanchoElegido(dir);
    return {
      frases: await leerFrases(dir).catch(() => []),
      claves: await leerClaves(dir).catch(() => []),
      apoyos: await leerApoyos(dir).catch(() => []),
      tomasCasa: tomas.filter((t) => t.tipo === "apoyo").map((t) => ({ name: t.name, etiqueta: etiquetaDeToma(sinExtension(t.name)) })),
      gancho: await leerGancho(dir, elegido ?? 1).catch(() => null),
    };
  }

  async function revisarPage(res: http.ServerResponse, id: string, guardado = false): Promise<void> {
    const dir = await dirOf(id);
    const nonce = randomBytes(16).toString("base64url");
    const estado = await estadoDe(dir, id);
    const notas = await readNotas(dir).catch((err) => (err instanceof NotasDanadasError ? emptyNotas() : emptyNotas()));
    const aprobadoJson = obj(await leerJson(join(dir, APROBADO_JSON)));
    const { estilo } = await estiloBase(dir);
    const elegidas = eleccionesActuales(estilo);
    const tomas = await tomasDe(dir);
    const linea = estado.tieneFinal ? await construirLineaDeTiempo(dir) : null;
    const fino = estado.completo ? await datosFinos(dir, tomas) : undefined;
    return ctx.page(
      res,
      200,
      editorRevisarView({
        id,
        nombre: await nombreDe(dir, id),
        csrf: ctx.csrf,
        estado,
        linea,
        notas: notas.notas.filter((n) => n.estado !== "descartada" && n.estado !== "reemplazada"),
        aprobadoEn: txt(aprobadoJson.aprobado) || null,
        estilo: {
          animacion: ANIMACIONES_UI.find((a) => a.id === elegidas.animacion)?.nombre ?? elegidas.animacion,
          transicion: TRANSICIONES_UI.find((t) => t.id === elegidas.transicion)?.nombre ?? elegidas.transicion,
          letra: LETRAS_UI.find((l) => l.id === elegidas.letra)?.nombre ?? estilo.subtitulos.tipografia.familia,
          colores: [estilo.graficos.acento.principal, estilo.graficos.acento.lujo, estilo.subtitulos.color],
        },
        tomas: tomas.length,
        guardado,
        ganchos: await ganchosDe(dir),
        ...(fino ? { fino } : {}),
        apoyos: linea?.video.filter((v) => v.tipo === "apoyo").length ?? 0,
        nonce,
      }),
      nonce,
      true,
    );
  }

  async function serveToma(req: http.IncomingMessage, res: http.ServerResponse, id: string, name: string): Promise<void> {
    const dir = await dirOf(id);
    // Only names the take listing returns, inside this project's `tomas` folder: nothing the URL builds is opened.
    const take = (await findTakes(join(dir, "tomas"))).find((t) => basename(t.path) === name);
    if (!take) ctx.fail(404, "No encontrado.");
    return ctx.serveFile(req, res, take.path, take.sizeBytes, TOMA_TIPOS[extname(name).toLowerCase()] ?? "video/mp4");
  }

  /** A letter of the subtitle library, for the previews of the style screen. Only the names the library lists are opened. */
  async function serveFuente(req: http.IncomingMessage, res: http.ServerResponse, id: string, name: string): Promise<void> {
    await dirOf(id);
    if (!FUENTES_BIBLIOTECA.includes(name)) ctx.fail(404, "No encontrado.");
    const ruta = await resolveFontFile({ archivo: name, roots: [join(ctx.brandDir, "recursos", "fuentes"), FUENTES_DE_FABRICA] }).catch(() => null);
    if (ruta === null) ctx.fail(404, "No encontrado.");
    res.setHeader("Cache-Control", "private, max-age=86400");
    return ctx.serveFile(req, res, ruta, (await stat(ruta)).size, "font/ttf");
  }

  async function serveVideo(req: http.IncomingMessage, res: http.ServerResponse, id: string): Promise<void> {
    await dirOf(id);
    const video = await findFinalVideo(exportRoot, id);
    if (!video.ok) ctx.fail(404, "No encontrado.");
    return ctx.serveFile(req, res, video.path, video.sizeBytes, "video/mp4");
  }

  async function descargar(req: http.IncomingMessage, res: http.ServerResponse, id: string): Promise<void> {
    const dir = await dirOf(id);
    if (!(await estadoDe(dir, id)).completo) ctx.fail(409, "Este video todavía no está terminado: el editor no hizo todas las pasadas. Dale a «Editar» para terminarlo y después lo descargas.");
    const video = await findFinalVideo(exportRoot, id);
    if (!video.ok) ctx.fail(409, "Todavía no hay video para descargar. Edítalo primero.");
    res.setHeader("Content-Disposition", `attachment; filename="${id}.mp4"`);
    return ctx.serveFile(req, res, video.path, video.sizeBytes, "video/mp4");
  }

  async function get(req: http.IncomingMessage, res: http.ServerResponse, parts: string[]): Promise<void> {
    const [id, sub, extra] = parts;
    const guardado = new URL(req.url ?? "/", "http://127.0.0.1").searchParams.get("guardado") === "1";
    if (id === undefined) return list(res);
    if (id === "_archivados" && parts.length === 1) return archivadosPage(res);
    if (id === "tablero" && parts.length === 1) return tablero(res);
    if (parts.length === 1) return tomasPage(res, id, guardado);
    if (parts.length === 2) {
      if (sub === "estilo") return estiloPage(res, id);
      if (sub === "proceso") return procesoPage(res, id);
      if (sub === "revisar") return revisarPage(res, id, guardado);
      if (sub === "video") return serveVideo(req, res, id);
      if (sub === "musica-sintetizada.wav") return serveMuestraSintetizada(res, id);
      if (sub === "descargar") return descargar(req, res, id);
      if (sub === "estado") {
        const dir = await dirOf(id);
        return ctx.json(res, 200, await estadoDe(dir, id));
      }
    }
    if (parts.length === 3 && sub === "toma" && extra !== undefined) return serveToma(req, res, id, extra);
    if (parts.length === 3 && sub === "fuente" && extra !== undefined) return serveFuente(req, res, id, extra);
    if (parts.length === 3 && sub === "musica" && extra !== undefined) return serveMusica(req, res, id, extra);
    return ctx.fail(404, "No encontrado.");
  }

  /** Adds the saved takes to the project's `manifest.json` (the file the editor reads its takes from), keeping everything else in it. */
  async function anotarTomas(dir: string, guardadas: string[]): Promise<void> {
    const ruta = join(dir, "manifest.json");
    const actual = obj(await leerJson(ruta));
    const takes = lista(actual.takes);
    for (const name of guardadas) {
      const path = join(dir, "tomas", name);
      takes.push({ path, sizeBytes: (await stat(path)).size });
    }
    const tmp = `${ruta}.tmp`;
    await writeFile(tmp, `${JSON.stringify({ ...actual, takes }, null, 2)}\n`);
    await rename(tmp, ruta);
  }

  /** Passes drawn with other takes (approved or not) cannot be kept: the next «Editar» starts again from the first one (the CLI's `--pasada 1`). */
  async function invalidarSiHayAprobadas(dir: string, motivo: string): Promise<void> {
    const state = await readState(dir).catch(() => null);
    if (!state?.pasadas.some((p) => p.estado !== "pendiente")) return;
    await writeFile(join(dir, REHACER_JSON), `${JSON.stringify({ desde: 1, motivo, cuando: ctx.now().toISOString() }, null, 2)}\n`);
    await rm(join(dir, APROBADO_JSON), { force: true });
  }

  /** Moves a take to the project's `papelera` folder (nothing is erased) and takes it out of `manifest.json`. */
  async function borrarToma(res: http.ServerResponse, id: string, form: URLSearchParams): Promise<void> {
    const dir = await dirOf(id);
    if (ctx.runs.corriendo() === id) ctx.fail(409, "Este video se está editando ahora. Espera a que termine para borrar tomas.");
    const name = form.get("toma") ?? "";
    // Only a name the take listing returns: nothing the form sends builds a path.
    const take = (await findTakes(join(dir, "tomas"))).find((t) => basename(t.path) === name);
    if (name === "" || !take) ctx.fail(422, "Esa toma no es de este video. Recarga la página e inténtalo otra vez.");
    await mkdir(join(dir, PAPELERA), { recursive: true });
    let destino = join(dir, PAPELERA, name);
    if (await existe(destino)) destino = join(dir, PAPELERA, `${ctx.now().getTime()}-${name}`);
    await rename(take.path, destino);
    const ruta = join(dir, "manifest.json");
    const actual = obj(await leerJson(ruta));
    const takes = lista(actual.takes).filter((t) => sinCarpeta(txt(obj(t).path)) !== name);
    const tmp = `${ruta}.tmp`;
    await writeFile(tmp, `${JSON.stringify({ ...actual, takes }, null, 2)}\n`);
    await rename(tmp, ruta);
    await invalidarSiHayAprobadas(dir, "se borró una toma");
    return ctx.redirect(res, `/editor/${encodeURIComponent(id)}`);
  }

  async function upload(req: http.IncomingMessage, res: http.ServerResponse, id: string, query: URLSearchParams): Promise<void> {
    // The body is streamed, so the token travels in the query string; Origin and Host were already checked.
    if (!ctx.safeEqual(query.get("csrf") ?? "", ctx.csrf)) ctx.fail(403, "Token inválido.");
    const dir = await dirOf(id);
    if (ctx.runs.corriendo() === id) ctx.fail(409, "Este video se está editando ahora. Espera a que termine para subir más tomas.");
    let guardadas: string[];
    try {
      guardadas = await receiveTakes(req, join(dir, "tomas"), ctx.limits);
    } catch (err) {
      if (err instanceof UploadError) ctx.fail(err.status, err.message);
      throw err;
    }
    if (guardadas.length > 0) {
      await anotarTomas(dir, guardadas);
      await invalidarSiHayAprobadas(dir, "se subió una toma");
    }
    return ctx.redirect(res, `/editor/${encodeURIComponent(id)}`);
  }

  /** The owner says, take by take, whether it is someone talking or the house: it goes into `manifest.json` as `tipo`, which the classifier obeys. */
  async function guardarTipos(res: http.ServerResponse, id: string, form: URLSearchParams): Promise<void> {
    const dir = await dirOf(id);
    if (ctx.runs.corriendo() === id) ctx.fail(409, "Este video se está editando ahora. Cambia el tipo de las tomas cuando termine.");
    const antes = await tomasDe(dir);
    const nombres = new Set(antes.map((t) => t.name));
    const cambios = new Map<string, TipoTomaUi | "">();
    const cambiosLado = new Map<string, "si" | "no" | "encajar" | "">();
    for (const [clave, valor] of form.entries()) {
      if (clave.startsWith("lado:")) {
        const name = clave.slice(5);
        if (!nombres.has(name)) ctx.fail(422, "Una de las tomas no es de este video. Recarga la página e inténtalo otra vez.");
        if (valor !== "" && valor !== "si" && valor !== "no" && valor !== "encajar") ctx.fail(422, "Esa respuesta no existe. Elige «Sí», «No, recortar al centro», «Encajar completo» o «No sé».");
        cambiosLado.set(name, valor);
        continue;
      }
      if (!clave.startsWith("tipo:")) continue;
      const name = clave.slice(5);
      if (!nombres.has(name)) ctx.fail(422, "Una de las tomas no es de este video. Recarga la página e inténtalo otra vez.");
      if (valor !== "" && valor !== "hablando" && valor !== "apoyo") ctx.fail(422, "Ese tipo de toma no existe. Elige «Hablando» o «Casa».");
      cambios.set(name, valor);
    }
    const ruta = join(dir, "manifest.json");
    const actual = obj(await leerJson(ruta));
    let ladoCambio = false;
    let tipoCambio = false;
    const takes = lista(actual.takes).map((t) => {
      const nombreToma = sinCarpeta(txt(obj(t).path));
      let toma = obj(t);
      let cambio = cambios.get(nombreToma);
      const previa = antes.find((x) => x.name === nombreToma);
      // The form sends every take, also the ones the person never touched, which arrive with what the editor detected.
      // Writing those down would freeze a guess as if the person had chosen it (and hide the «revisa esta toma» notice):
      // a take that was not marked and comes back as detected, with no doubt about it, stays unmarked.
      if (cambio !== undefined && cambio !== "" && toma.tipo === undefined && previa?.detectado === cambio && previa.duda === null) cambio = undefined;
      if (cambio !== undefined) {
        const { tipo: viejo, ...resto } = toma;
        // What the video is made with: the mark, else what the editor detected.
        const efectivoAntes = viejo === "hablando" || viejo === "apoyo" ? viejo : (previa?.detectado ?? "");
        const efectivoAhora = cambio === "" ? (previa?.detectado ?? "") : cambio;
        if (efectivoAntes !== efectivoAhora) tipoCambio = true;
        toma = cambio === "" ? resto : { ...resto, tipo: cambio };
      }
      const lado = cambiosLado.get(nombreToma);
      if (lado !== undefined) {
        const { camaraDeLado: viejo, ...resto } = toma;
        if ((viejo ?? "") !== lado) ladoCambio = true;
        toma = lado === "" ? resto : { ...resto, camaraDeLado: lado };
      }
      return cambio === undefined && lado === undefined ? t : toma;
    });
    const tmp = `${ruta}.tmp`;
    await writeFile(tmp, `${JSON.stringify({ ...actual, takes }, null, 2)}\n`);
    await rename(tmp, ruta);
    // Another answer to «¿grabaste con la cámara de lado?» is another picture: the next «Editar» starts again from the first pass.
    if (ladoCambio) await invalidarSiHayAprobadas(dir, "cambió «¿grabaste con la cámara de lado?»");
    // A take that goes from «Hablando» to «Casa» (or back) changes whose voice the video has: the cuts on disk no longer hold.
    if (tipoCambio) await invalidarSiHayAprobadas(dir, "cambió qué tomas son «Hablando» y cuáles «Casa»");
    return ctx.redirect(res, `/editor/${encodeURIComponent(id)}?guardado=1`);
  }

  async function crearProyecto(res: http.ServerResponse, form: URLSearchParams): Promise<void> {
    const nombre = (form.get("nombre") ?? "").trim().slice(0, 80);
    const slug = slugProyecto(nombre);
    if (slug === "") ctx.fail(422, "Escribe un nombre para el video, con letras o números (por ejemplo: Casa La Pradera).");
    if (NOMBRES_RESERVADOS.has(slug)) ctx.fail(422, `«${nombre}» es un nombre que el editor ya usa para otra pantalla. Elige otro nombre para el video (por ejemplo: ${nombre} 2).`);
    const dir = join(exportRoot, slug);
    await mkdir(dir, { recursive: true });
    if (!(await existe(join(dir, "proyecto.json")))) await writeFile(join(dir, "proyecto.json"), `${JSON.stringify({ nombre, creado: ctx.now().toISOString() }, null, 2)}\n`);
    return ctx.redirect(res, `/editor/${encodeURIComponent(slug)}`);
  }

  async function guardarEstilo(res: http.ServerResponse, id: string, form: URLSearchParams): Promise<void> {
    const dir = await dirOf(id);
    const preset = form.get("preset") ?? "";
    let candidato: Record<string, unknown>;
    if (preset !== "") {
      // A style that comes with the tool, one the owner saved, or one copied from a reference reel: one click, the choices of the form do not apply.
      const guardado = esPresetGuardado(preset) ? await cargarPresetGuardado(preset, { brandDir: ctx.brandDir, refsRoot: ctx.refsRoot }) : null;
      if (guardado === null && !ESTILOS_BASE.some((b) => b.id === preset)) ctx.fail(422, "Ese estilo no existe. Elige uno de los que ves en pantalla.");
      if (ctx.runs.corriendo() === id) ctx.fail(409, "Este video se está editando ahora. Cambia el estilo cuando termine.");
      candidato = (guardado ?? (await cargarEstiloBase(preset))) as unknown as Record<string, unknown>;
    } else {
      const e = leerElecciones(form);
      if (!e.ok) ctx.fail(422, e.message);
      if (ctx.runs.corriendo() === id) ctx.fail(409, "Este video se está editando ahora. Cambia el estilo cuando termine.");
      const { estilo } = await estiloBase(dir);
      candidato = aplicarElecciones(estilo, e.value);
    }
    const destino = join(dir, ESTILO_PROYECTO);
    // Subtitles from the library go over the choices: they bring their own letter, size, place and colours.
    const subtitulo = preset === "" ? (form.get("subtitulo") ?? "") : "";
    const elegido = subtitulo === "" ? null : subtituloPreset(subtitulo);
    if (elegido === undefined) ctx.fail(422, "Esos subtítulos no existen. Elige unos de los que ves en la biblioteca.");
    try {
      if (elegido) candidato = aplicarSubtitulo(parseEstilo(candidato, destino), elegido);
      parseEstilo(candidato, destino);
    } catch (err) {
      ctx.fail(422, `Esa combinación no se puede guardar: ${err instanceof Error ? err.message : "estilo no válido"}`);
    }
    const tmp = `${destino}.tmp`;
    await writeFile(tmp, `${JSON.stringify(candidato, null, 2)}\n`);
    await rename(tmp, destino);
    await archivoDelEstilo(dir);
    return ctx.redirect(res, `/editor/${encodeURIComponent(id)}/proceso`);
  }

  /**
   * The editor tells styles apart by file name, so each saved style also lives under a name made from its content
   * (`estilo-proyecto-<hash>.json`). Same content, same name; a changed style gets a new name and the editor notices.
   */
  async function archivoDelEstilo(dir: string): Promise<string> {
    const contenido = await readFile(join(dir, ESTILO_PROYECTO), "utf8");
    const hash = createHash("sha256").update(contenido).digest("hex").slice(0, 8);
    const ruta = join(dir, `estilo-proyecto-${hash}.json`);
    if (!(await existe(ruta))) {
      const tmp = `${ruta}.tmp`;
      await writeFile(tmp, contenido);
      await rename(tmp, ruta);
    }
    return ruta;
  }

  /** The first pass a changed style reopens when the video already has approved work, else undefined. */
  async function pasadaDeReapertura(dir: string, id: string, ruta: string): Promise<number | undefined> {
    const state = await readState(dir).catch(() => null);
    if (!state || !state.pasadas.some((p) => p.estado === "aprobada")) return undefined;
    const usado =
      (await readEstiloUsado(dir).catch(() => null)) ??
      // Edited before styles were recorded: its approved passes were drawn with the brand's style.
      estiloUsadoDe(ESTILO_ACTUAL, (await loadEstilo(join(ctx.brandDir, "estilo-video.json"))).estilo, ctx.now());
    const nombre = basename(ruta).replace(/\.json$/i, "");
    const r = chequearCambioDeEstilo({ usado, nombre, estilo: (await loadEstilo(ruta)).estilo, state, pasadaPedida: undefined, scriptId: id });
    return r.ok ? undefined : r.primera;
  }

  async function editar(res: http.ServerResponse, id: string): Promise<void> {
    const dir = await dirOf(id);
    const manifest = lista(obj(await leerJson(join(dir, "manifest.json"))).takes);
    if (manifest.length === 0) ctx.fail(409, "Primero sube las tomas de este video (paso 1). Sin tomas no hay nada que editar.");
    const ruta = (await existe(join(dir, ESTILO_PROYECTO))) ? await archivoDelEstilo(dir) : null;
    let desde = ruta === null ? undefined : await pasadaDeReapertura(dir, id, ruta).catch(() => undefined);
    // The marker stays until the run has redrawn the first pass (editor-run.ts clears it): a run that fails before then keeps it.
    if (await existe(join(dir, REHACER_JSON))) desde = 1;
    const r = ctx.runs.start(id, ruta, desde);
    if (!r.ok) {
      ctx.fail(409, r.ocupado === id ? "Este video ya se está editando. Mira el avance en la pantalla Editando." : `Ya estoy editando otro video («${r.ocupado}»). Espera a que termine; el editor hace un video a la vez.`);
    }
    return ctx.redirect(res, `/editor/${encodeURIComponent(id)}/proceso`);
  }

  /** The proper names of this video (places, brands, the presenter): one per line, kept in the project's `vocabulario.json`. */
  async function nombresDe(dir: string): Promise<string[]> {
    return lista(obj(await leerJson(join(dir, "vocabulario.json"))).nombres).map(txt).filter((n) => n !== "");
  }

  /** The language of the voice goes in `proyecto.json`; another language is another transcript, so approved passes start again. */
  async function guardarIdioma(res: http.ServerResponse, id: string, form: URLSearchParams): Promise<void> {
    const dir = await dirOf(id);
    if (ctx.runs.corriendo() === id) ctx.fail(409, "Este video se está editando ahora. Cambia el idioma cuando termine.");
    const idioma = form.get("idioma") ?? "";
    if (!IDIOMAS.some((i) => i.id === idioma)) ctx.fail(422, "Ese idioma no está en la lista. Elige uno de los que ves en pantalla.");
    const antes = await idiomaDelProyecto(dir);
    const ruta = join(dir, "proyecto.json");
    const previo = obj(await leerJson(ruta));
    const tmp = `${ruta}.tmp`;
    await writeFile(tmp, `${JSON.stringify({ ...previo, idioma }, null, 2)}\n`);
    await rename(tmp, ruta);
    if ((antes ?? "es") !== idioma) await invalidarSiHayAprobadas(dir, "cambió el idioma del video");
    return ctx.redirect(res, `/editor/${encodeURIComponent(id)}?guardado=1`);
  }

  async function guardarNombres(res: http.ServerResponse, id: string, form: URLSearchParams): Promise<void> {
    const dir = await dirOf(id);
    if (ctx.runs.corriendo() === id) ctx.fail(409, "Este video se está editando ahora. Cambia los nombres cuando termine.");
    const vistos = new Set<string>();
    const nombres: string[] = [];
    for (const linea of (form.get("nombres") ?? "").split(/\r?\n/)) {
      const n = linea.trim().replace(/\s+/g, " ");
      if (n === "") continue;
      if (n.length > 80) ctx.fail(422, "Un nombre es demasiado largo (hasta 80 letras). Escribe un nombre por línea.");
      const k = n.normalize("NFD").replace(/\p{M}+/gu, "").toLowerCase();
      if (vistos.has(k)) continue;
      vistos.add(k);
      nombres.push(n);
    }
    if (nombres.length > 100) ctx.fail(422, "Son demasiados nombres (hasta 100).");
    const antes = await nombresDe(dir);
    const ruta = join(dir, "vocabulario.json");
    const previo = obj(await leerJson(ruta));
    const tmp = `${ruta}.tmp`;
    await writeFile(tmp, `${JSON.stringify({ ...previo, nombres }, null, 2)}\n`);
    await rename(tmp, ruta);
    // The names reach the transcript and the captions: other names, another video.
    if (JSON.stringify(antes) !== JSON.stringify(nombres)) await invalidarSiHayAprobadas(dir, "cambiaron los nombres propios");
    return ctx.redirect(res, `/editor/${encodeURIComponent(id)}?guardado=1`);
  }

  /** Another hook of the same graphics plan: the graphics are drawn again with it and the passes after them follow. */
  async function elegirGancho(res: http.ServerResponse, id: string, form: URLSearchParams): Promise<void> {
    const dir = await dirOf(id);
    const { textos } = await ganchosDe(dir);
    const n = Number(form.get("gancho") ?? "");
    if (!Number.isInteger(n) || n < 1 || n > textos.length) ctx.fail(422, "Ese gancho no existe. Elige uno de la lista.");
    return iniciar(res, id, dir, undefined, n);
  }

  /** The notes the owner left are applied by redoing from the earliest part they point at (a note without a part: from the start). */
  async function rehacerConNotas(res: http.ServerResponse, id: string): Promise<void> {
    const dir = await dirOf(id);
    // Asked before anything is written: with another video being edited the notes must stay as they are, not be spent on a run that never starts.
    const ocupado = ctx.runs.corriendo();
    if (ocupado !== null) ctx.fail(409, ocupado === id ? "Este video ya se está editando. Mira el avance en la pantalla Editando." : `Ya estoy editando otro video («${ocupado}»). Espera a que termine.`);
    const archivo = await readNotas(dir).catch(() => emptyNotas());
    const abiertas = archivo.notas.filter((n) => (n.estado === "pendiente" || n.estado === "sin-pasada") && n.motivo !== MOTIVO_NO_SUPE);
    if (abiertas.length === 0) ctx.fail(409, "No hay notas por aplicar. Escribe una nota y guárdala primero.");
    // Notes about the subtitles and the sound move numbers of the project's style: applied here, then only that part is drawn again.
    const deEstilo = abiertas.filter((n) => n.estado === "pendiente" && (n.pasada === 3 || n.pasada === 5));
    const resto = abiertas.filter((n) => !deEstilo.includes(n));
    if (deEstilo.length > 0) {
      if (!(await estadoDe(dir, id)).completo) ctx.fail(409, "Primero termina de editar el video: las notas de subtítulos y sonido se aplican sobre el video terminado.");
      const rutaBase = await estiloDelVideo(dir);
      let estilo = (await loadEstilo(rutaBase ?? join(ctx.brandDir, "estilo-video.json")).catch((err: unknown) => ctx.fail(409, `No pude leer el estilo: ${err instanceof Error ? err.message : "archivo dañado"}`))).estilo;
      const hechas: string[] = [];
      const fallidas = new Map<string, string>();
      let desde: "subtitulos" | "sonido" = "sonido";
      let escala = 1;
      for (const n of deEstilo) {
        const l = leerNotaDeEstilo(n.texto);
        const r = l.ok ? aplicarNotaAlEstilo(estilo, l) : { ok: false as const, motivo: l.motivo };
        if (!l.ok || !r.ok) {
          fallidas.set(n.id, r.ok ? MOTIVO_NO_SUPE : r.motivo);
          continue;
        }
        estilo = r.cambio.estilo;
        hechas.push(n.id);
        if (r.cambio.parte === "subtitulos") desde = "subtitulos";
        escala *= r.cambio.escalaSubtitulos ?? 1;
      }
      // A note the code could not read is said so right away; the ones it could are only marked as applied once the run has really started.
      const conFallidas = { ...archivo, notas: archivo.notas.map((n) => (fallidas.has(n.id) ? { ...n, pasada: null, estado: "sin-pasada" as const, motivo: `No supe aplicar esta nota: ${fallidas.get(n.id)}` } : n)) };
      if (fallidas.size > 0) await writeNotas(dir, conFallidas);
      if (hechas.length > 0) {
        const destino = join(dir, ESTILO_PROYECTO);
        const estiloAntes = await readFile(destino).catch(() => null);
        const tmp = `${destino}.tmp`;
        await writeFile(tmp, `${JSON.stringify(estilo, null, 2)}\n`);
        await rename(tmp, destino);
        const ruta = await archivoDelEstilo(dir);
        const cambio: Cambio = { tipo: "estilo", desde, ...(desde === "subtitulos" && Math.abs(escala - 1) > 1e-9 ? { escalaSubtitulos: escala } : {}) };
        await escribirPedido(dir, { version: 1, cambios: [cambio] });
        const r = ctx.runs.start(id, ruta, undefined, undefined, true);
        if (r.ok) await writeNotas(dir, markApplied(conFallidas, hechas, ctx.now()));
        else {
          // Another run got in between the check and the start: the project's style goes back to what it was and the notes keep waiting.
          await rm(join(dir, "ajuste-fino.json"), { force: true });
          if (estiloAntes === null) await rm(destino, { force: true });
          else await writeFile(destino, estiloAntes);
          ctx.fail(409, r.ocupado === id ? "Este video ya se está editando. Mira el avance en la pantalla Editando." : `Ya estoy editando otro video («${r.ocupado}»). Espera a que termine.`);
        }
        return ctx.redirect(res, `/editor/${encodeURIComponent(id)}/proceso`);
      }
      if (resto.length === 0) return ctx.redirect(res, `/editor/${encodeURIComponent(id)}/revisar`);
    }
    const desde = Math.min(...resto.map((n) => n.pasada ?? 1));
    return iniciar(res, id, dir, desde);
  }

  async function iniciar(res: http.ServerResponse, id: string, dir: string, desde?: number, gancho?: number): Promise<void> {
    if (!(await existe(join(dir, "FINAL.mp4")))) ctx.fail(409, "Todavía no hay un video editado. Edítalo primero.");
    const ruta = (await existe(join(dir, ESTILO_PROYECTO))) ? await archivoDelEstilo(dir) : null;
    const r = ctx.runs.start(id, ruta, desde, gancho);
    if (!r.ok) {
      ctx.fail(409, r.ocupado === id ? "Este video ya se está editando. Mira el avance en la pantalla Editando." : `Ya estoy editando otro video («${r.ocupado}»). Espera a que termine; el editor hace un video a la vez.`);
    }
    return ctx.redirect(res, `/editor/${encodeURIComponent(id)}/proceso`);
  }

  async function guardarNota(res: http.ServerResponse, id: string, form: URLSearchParams): Promise<void> {
    const dir = await dirOf(id);
    const texto = (form.get("texto") ?? "").trim();
    if (texto === "" || texto.length > 500) ctx.fail(422, "Escribe la nota con tus palabras (hasta 500 letras).");
    const pasadaRaw = form.get("pasada") ?? "";
    if (!(pasadaRaw in PASADAS_NOTA)) ctx.fail(422, "Esa parte del video no existe. Elige una de la lista.");
    let pasada = PASADAS_NOTA[pasadaRaw] ?? null;
    // Subtitle and sound notes are read by code (no model): «subtítulos más grandes», «música más baja»… What it cannot read is said, not ignored.
    let motivo: string | null = null;
    const lectura = leerNotaDeEstilo(texto);
    if (pasada === 3 || pasada === 5) {
      if (lectura.ok && (lectura.parte === "subtitulos" ? 3 : 5) === pasada) motivo = null;
      else {
        pasada = null;
        motivo = MOTIVO_NO_SUPE;
      }
    } else if (pasada === null && lectura.ok) pasada = lectura.parte === "subtitulos" ? 3 : 5;
    let archivo;
    try {
      archivo = await readNotas(dir);
    } catch (err) {
      if (err instanceof NotasDanadasError) ctx.fail(409, err.message);
      throw err;
    }
    await writeNotas(dir, addNota(archivo, { texto, pasada, ajuste: null, motivo, now: ctx.now() }).file);
    return ctx.redirect(res, `/editor/${encodeURIComponent(id)}/revisar?guardado=1`);
  }

  /** The style this video was drawn with (the one the editor recorded), else the project's own, else null (the brand's). Redrawing with another one would not match the plan on disk. */
  async function estiloDelVideo(dir: string): Promise<string | null> {
    const usado = await readEstiloUsado(dir).catch(() => null);
    if (usado?.ruta && (await existe(usado.ruta))) return usado.ruta;
    return (await existe(join(dir, ESTILO_PROYECTO))) ? await archivoDelEstilo(dir) : null;
  }

  /** One fine edit from the review screen: checked here, then drawn again by the command (only what it touches, no Claude). */
  async function guardarFino(res: http.ServerResponse, id: string, form: URLSearchParams): Promise<void> {
    const dir = await dirOf(id);
    if (ctx.runs.corriendo() !== null) ctx.fail(409, ctx.runs.corriendo() === id ? "Este video se está editando ahora. Espera a que termine." : `Ya estoy editando otro video («${ctx.runs.corriendo()}»). Espera a que termine.`);
    if (!(await estadoDe(dir, id)).completo) ctx.fail(409, "Primero termina de editar el video: los arreglos finos se hacen sobre el video terminado.");
    const lectura = leerFormFino(form);
    if (!lectura.ok) ctx.fail(422, lectura.mensaje);
    const { cambio, recordar } = lectura;
    if (cambio.tipo === "apoyo" && !(await tomasDe(dir)).some((t) => t.tipo === "apoyo" && t.name === cambio.toma)) ctx.fail(422, "Esa no es una toma de la casa de este video.");
    const ruta = await estiloDelVideo(dir);
    const cx = await cargarContexto(dir, ruta ?? join(ctx.brandDir, "estilo-video.json")).catch((err: unknown) => ctx.fail(409, `No pude leer el video: ${err instanceof Error ? err.message : "archivo dañado"}`));
    const r = await aplicarCambios(cx, [cambio], { gancho: await leerGanchoElegido(dir) });
    if (!r.ok) ctx.fail(422, r.errores.join(" "));
    if (recordar) await recordarCorreccion(join(ctx.brandDir, "vocabulario.json"), recordar.oyo, recordar.correcto);
    await escribirPedido(dir, { version: 1, cambios: [cambio] });
    const inicio = ctx.runs.start(id, ruta, undefined, undefined, true);
    if (!inicio.ok) {
      await rm(join(dir, "ajuste-fino.json"), { force: true });
      ctx.fail(409, `Ya estoy editando otro video («${inicio.ocupado}»). Espera a que termine.`);
    }
    return ctx.redirect(res, `/editor/${encodeURIComponent(id)}/proceso`);
  }

  /** Marks the reel as approved by its owner. It publishes nothing: publishing is a separate button on its own page. */
  async function aprobar(res: http.ServerResponse, id: string): Promise<void> {
    const dir = await dirOf(id);
    if (ctx.runs.corriendo() === id) ctx.fail(409, "Este video se está editando ahora. Apruébalo cuando termine.");
    if (!(await existe(join(dir, "FINAL.mp4")))) ctx.fail(409, "Todavía no hay video para aprobar. Edítalo primero.");
    // A run that stopped half way leaves the FINAL.mp4 of an earlier pass on disk: that is not the finished video.
    if (!(await estadoDe(dir, id)).completo) ctx.fail(409, "El editor no terminó todas las pasadas de este video, así que el que ves no es el final. Dale a «Editar» para terminarlo y después apruébalo.");
    await writeFile(join(dir, APROBADO_JSON), `${JSON.stringify({ aprobado: ctx.now().toISOString() }, null, 2)}\n`);
    return ctx.redirect(res, `/editor/${encodeURIComponent(id)}/revisar`);
  }

  async function post(res: http.ServerResponse, parts: string[], form: URLSearchParams): Promise<void> {
    const [id, accion] = parts;
    if (parts.length === 1 && id === "nuevo") return crearProyecto(res, form);
    if (id === "_archivados" && parts.length === 3 && parts[2] === "restaurar" && accion !== undefined) return restaurar(res, accion);
    if (id !== undefined && parts.length === 2) {
      if (accion === "estilo") return guardarEstilo(res, id, form);
      if (accion === "tipos") return guardarTipos(res, id, form);
      if (accion === "editar") return editar(res, id);
      if (accion === "nota") return guardarNota(res, id, form);
      if (accion === "nombres") return guardarNombres(res, id, form);
      if (accion === "idioma") return guardarIdioma(res, id, form);
      if (accion === "gancho") return elegirGancho(res, id, form);
      if (accion === "fino") return guardarFino(res, id, form);
      if (accion === "rehacer-notas") return rehacerConNotas(res, id);
      if (accion === "aprobar") return aprobar(res, id);
      if (accion === "archivar") return archivar(res, id);
      if (accion === "duplicar") return duplicar(res, id);
      if (accion === "sonido") return guardarSonido(res, id, form);
    }
    if (id !== undefined && parts.length === 3 && accion === "tomas" && parts[2] === "borrar") return borrarToma(res, id, form);
    return ctx.fail(404, "No encontrado.");
  }

  return { get, post, upload };
}

export type EditorRoutes = ReturnType<typeof createEditorRoutes>;
