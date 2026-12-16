/**
 * Fine edits from the review screen: fix one caption word, remove or change a keyword, swap one support take, move or
 * rewrite the hook. Each edit changes ONE plan file of the project (subtitulos.json, plan-graficos.json, apoyos.json),
 * checks it with the same validators the passes use, and says which part of the video has to be drawn again.
 * Nothing here asks a model anything: the words always come from what the person said.
 */
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { z } from "zod";
import { validarApoyos } from "./apoyo-plan.ts";
import type { Apoyo, TomaApoyo } from "./apoyo-plan.ts";
import { GraphicsPlanSchema, validateGraphicsPlan } from "./graphics-plan.ts";
import type { GraphicsPlan } from "./graphics-plan.ts";
import { buildGancho, esConectora, validateGanchoOpcion } from "./piezas/gancho-apilado.ts";
import { buildPalabrasClave } from "./piezas/palabras-clave.ts";
import { WordsFileSchema } from "./schemas.ts";
import type { Word } from "./schemas.ts";
import { loadEstilo } from "./style.ts";
import type { EstiloVideo } from "./style.ts";
import { SubtitlePlanSchema, validateSubtitlePlan } from "./subtitle-plan.ts";
import type { SubtitlePlan } from "./subtitle-plan.ts";

/** The request the panel leaves for the command: what to change. It is deleted as soon as it is read. */
export const AJUSTE_FINO_JSON = "ajuste-fino.json";

/** The part of the editing that has to start again, in order. */
export const DESDE = ["apoyo", "subtitulos", "graficos", "sonido"] as const;
export type Desde = (typeof DESDE)[number];

const entero = z.number().int().min(0);

export const CambioSchema = z.discriminatedUnion("tipo", [
  /** One word of one caption, retyped. `posicion` counts the words of that caption from 0. */
  z.object({ tipo: z.literal("palabra"), evento: entero, posicion: entero, texto: z.string().min(1).max(40) }),
  /** The keyword block (a piece of plan-graficos.json) disappears. */
  z.object({ tipo: z.literal("clave-quitar"), pieza: z.string().min(1) }),
  /** The big word of a keyword block is another spoken word (index in words.json). */
  z.object({ tipo: z.literal("clave-cambiar"), pieza: z.string().min(1), i: entero }),
  /** A caption stops being drawn in the keyword colour. */
  z.object({ tipo: z.literal("clave-subtitulo"), evento: entero }),
  /** The n-th support clip (1-based) shows another house take (file name inside tomas/). */
  z.object({ tipo: z.literal("apoyo"), n: z.number().int().min(1), toma: z.string().min(1) }),
  /** The hook (option `opcion`, 1-based) is made of other spoken words: `cuantas` words starting at word `desde`. */
  z.object({ tipo: z.literal("gancho-palabras"), opcion: z.number().int().min(1), desde: entero, cuantas: z.number().int().min(1).max(8) }),
  /** The hook shows from another second, lasting what it lasted. */
  z.object({ tipo: z.literal("gancho-cuando"), opcion: z.number().int().min(1), inicio: z.number().min(0) }),
  /** The project's style file already changed (a note): redraw from `desde`. `escalaSubtitulos` resizes every caption. */
  z.object({ tipo: z.literal("estilo"), desde: z.enum(["subtitulos", "graficos", "sonido"]), escalaSubtitulos: z.number().gt(0).max(4).optional() }),
]);
export type Cambio = z.infer<typeof CambioSchema>;

export const PedidoFinoSchema = z.object({ version: z.literal(1), cambios: z.array(CambioSchema).min(1).max(20) });
export type PedidoFino = z.infer<typeof PedidoFinoSchema>;

/** The earliest part of the editing a change touches. */
export function desdeDe(c: Cambio): Desde {
  switch (c.tipo) {
    case "apoyo":
      return "apoyo";
    case "palabra":
    case "clave-subtitulo":
      return "subtitulos";
    case "clave-quitar":
    case "clave-cambiar":
    case "gancho-palabras":
    case "gancho-cuando":
      return "graficos";
    case "estilo":
      return c.desde;
  }
}

/** The earliest of all: redrawing from there also redraws everything after it. */
export function desdeMinimo(cambios: readonly Cambio[]): Desde {
  const k = Math.min(...cambios.map((c) => DESDE.indexOf(desdeDe(c))));
  return DESDE[k] as Desde;
}

const toJson = (v: unknown) => `${JSON.stringify(v, null, 2)}\n`;

async function leerOpcional(path: string): Promise<string | null> {
  try {
    return await readFile(path, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw err;
  }
}

async function escribirAtomico(path: string, text: string): Promise<void> {
  await mkdir(join(path, ".."), { recursive: true });
  const tmp = `${path}.tmp`;
  await writeFile(tmp, text);
  await rename(tmp, path);
}

/** Leaves the request for the command. */
export async function escribirPedido(dir: string, pedido: PedidoFino): Promise<void> {
  await escribirAtomico(join(dir, AJUSTE_FINO_JSON), toJson(PedidoFinoSchema.parse(pedido)));
}

/** Reads and removes the request. Null when there is none or it does not read. */
export async function tomarPedido(dir: string): Promise<PedidoFino | null> {
  const raw = await leerOpcional(join(dir, AJUSTE_FINO_JSON));
  if (raw === null) return null;
  await rm(join(dir, AJUSTE_FINO_JSON), { force: true });
  try {
    return PedidoFinoSchema.parse(JSON.parse(raw));
  } catch {
    return null;
  }
}

export interface ContextoFino {
  dir: string;
  words: Word[];
  duracionS: number;
  estilo: EstiloVideo;
}

export async function cargarContexto(dir: string, estiloPath: string): Promise<ContextoFino> {
  const raw = await leerOpcional(join(dir, "words.json"));
  if (raw === null) throw new Error("No encuentro words.json: este video todavía no tiene lo que dijiste.");
  const parsed = WordsFileSchema.parse(JSON.parse(raw));
  return { dir, words: parsed.palabras, duracionS: parsed.duracionS, estilo: (await loadEstilo(estiloPath)).estilo };
}

export interface AplicarOpciones {
  /** Durations of the support takes, to check a swap the way the support pass does. Without them only the name is checked. */
  tomasApoyo?: TomaApoyo[];
  /** The hook option the person had chosen (1-based), for the plan check. */
  gancho?: number | null;
}

export type ResultadoFino =
  | { ok: true; escribir: () => Promise<void>; palabras: { antes: string; despues: string }[]; desde: Desde }
  | { ok: false; errores: string[] };

const quitarBordes = (s: string) => s.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");

/**
 * Applies the changes in memory, checks every file that changed with the validators of the passes and, only when all is
 * well, hands back the function that writes them. A bad change never touches the disk.
 */
export async function aplicarCambios(ctx: ContextoFino, cambios: readonly Cambio[], opciones: AplicarOpciones = {}): Promise<ResultadoFino> {
  const { dir, words, duracionS, estilo } = ctx;
  const errores: string[] = [];
  const palabras: { antes: string; despues: string }[] = [];

  const subsRaw = await leerOpcional(join(dir, "subtitulos.json"));
  const grafRaw = await leerOpcional(join(dir, "plan-graficos.json"));
  const apoyosRaw = await leerOpcional(join(dir, "apoyos.json"));
  let subs: SubtitlePlan | null = null;
  let graf: GraphicsPlan | null = null;
  let apoyos: Apoyo[] | null = null;
  let subsCambio = false;
  let grafCambio = false;
  let apoyosCambio = false;
  try {
    if (subsRaw !== null) subs = SubtitlePlanSchema.parse(JSON.parse(subsRaw));
    if (grafRaw !== null) graf = GraphicsPlanSchema.parse(JSON.parse(grafRaw));
    if (apoyosRaw !== null) apoyos = JSON.parse(apoyosRaw) as Apoyo[];
  } catch (err) {
    return { ok: false, errores: [`No pude leer los archivos del video: ${err instanceof Error ? err.message.slice(0, 160) : "formato"}.`] };
  }

  const necesita = <T>(x: T | null, que: string): x is T => {
    if (x === null) errores.push(`Este video todavía no tiene ${que}.`);
    return x !== null;
  };

  for (const c of cambios) {
    switch (c.tipo) {
      case "palabra": {
        if (!necesita(subs, "subtítulos")) break;
        const e = subs.eventos.find((x) => x.id === c.evento);
        const tokens = e?.texto.split(" ").filter((t) => t !== "") ?? [];
        const nuevo = c.texto.trim();
        if (!e || c.posicion >= tokens.length) errores.push("Esa palabra ya no está en los subtítulos. Recarga la página.");
        else if (nuevo === "" || /\s/.test(nuevo)) errores.push("Escribe una sola palabra, sin espacios.");
        else {
          palabras.push({ antes: tokens[c.posicion] as string, despues: nuevo });
          tokens[c.posicion] = nuevo;
          e.texto = tokens.join(" ");
          subsCambio = true;
        }
        break;
      }
      case "clave-subtitulo": {
        if (!necesita(subs, "subtítulos")) break;
        const e = subs.eventos.find((x) => x.id === c.evento);
        if (!e || e.clave !== true) errores.push("Ese subtítulo ya no tiene palabra clave.");
        else {
          delete e.clave;
          subsCambio = true;
        }
        break;
      }
      case "clave-quitar": {
        if (!necesita(graf, "plan de gráficos")) break;
        const k = graf.piezas.findIndex((p) => p.id === c.pieza && p.tipo === "palabras-clave");
        if (k < 0) errores.push("Esa palabra clave ya no está en el plan.");
        else {
          graf.piezas.splice(k, 1);
          grafCambio = true;
        }
        break;
      }
      case "clave-cambiar": {
        if (!necesita(graf, "plan de gráficos")) break;
        const k = graf.piezas.findIndex((p) => p.id === c.pieza && p.tipo === "palabras-clave");
        const vieja = graf.piezas[k];
        if (!vieja || vieja.tipo !== "palabras-clave") {
          errores.push("Esa palabra clave ya no está en el plan.");
          break;
        }
        // The block is gone when the next piece that starts after it arrives.
        const siguientes = graf.piezas.filter((p) => p !== vieja && "inicio" in p && typeof p.inicio === "number" && p.inicio > vieja.inicio).map((p) => (p as { inicio: number }).inicio);
        const grande = vieja.lineas.find((l) => !l.chica) ?? vieja.lineas[0];
        const r = buildPalabrasClave({
          words,
          lineas: [{ i: c.i, chica: false }],
          estilo,
          duracionS,
          id: vieja.id,
          ...(grande ? { color: grande.color } : {}),
          ...(siguientes.length > 0 ? { hastaS: Math.min(...siguientes) } : {}),
        });
        if (!r.ok) errores.push(`No puedo poner esa palabra: ${r.motivo}.`);
        else {
          graf.piezas[k] = r.pieza;
          grafCambio = true;
        }
        break;
      }
      case "gancho-palabras":
      case "gancho-cuando": {
        if (!necesita(graf, "plan de gráficos")) break;
        const g = graf.piezas.find((p) => p.tipo === "gancho-apilado");
        const op = g && g.tipo === "gancho-apilado" ? g.opciones[c.opcion - 1] : undefined;
        if (!g || g.tipo !== "gancho-apilado" || !op) {
          errores.push("Ese gancho ya no está en el plan.");
          break;
        }
        if (c.tipo === "gancho-cuando") {
          const largo = op.fin - op.inicio;
          op.inicio = Math.round(c.inicio * 1000) / 1000;
          op.fin = Math.round((c.inicio + largo) * 1000) / 1000;
        } else {
          const lineas = Array.from({ length: c.cuantas }, (_, j) => c.desde + j)
            .filter((i) => words[i] !== undefined)
            .map((i, j, todas) => ({ i, chica: j > 0 && j < todas.length - 1 && esConectora((words[i] as Word).texto) }));
          const r = buildGancho({ words, lineas, estilo, duracionS });
          if (!r.ok) {
            errores.push(`No puedo armar ese gancho: ${r.motivo}.`);
            break;
          }
          g.opciones[c.opcion - 1] = r.opcion;
        }
        grafCambio = true;
        break;
      }
      case "apoyo": {
        if (!necesita(apoyos, "tomas de apoyo")) break;
        const a = apoyos[c.n - 1];
        const nombre = basename(c.toma);
        const toma = opciones.tomasApoyo?.find((t) => basename(t.archivo) === nombre);
        if (!a) errores.push("Ese apoyo ya no está en el plan.");
        else if (opciones.tomasApoyo && !toma) errores.push("Esa no es una toma de la casa de este video.");
        else {
          const archivo = toma?.archivo ?? join(dir, "tomas", nombre);
          const largo = a.fin - a.ini;
          // The new take may be shorter: start it early enough to last what the cut-away lasts.
          const desde = toma ? Math.max(0, Math.min(a.desde, toma.duracionS - largo)) : a.desde;
          apoyos[c.n - 1] = { ...a, archivo, desde: Math.round(desde * 1000) / 1000 };
          apoyosCambio = true;
        }
        break;
      }
      case "estilo": {
        if (c.escalaSubtitulos !== undefined) {
          if (!necesita(subs, "subtítulos")) break;
          for (const e of subs.eventos) e.fontPx = Math.max(10, Math.round(e.fontPx * (c.escalaSubtitulos as number)));
          subsCambio = true;
        }
        break;
      }
    }
  }
  if (errores.length > 0) return { ok: false, errores };

  if (subs && subsCambio) {
    const r = validateSubtitlePlan(subs, words, duracionS, estilo);
    if (!r.ok) return { ok: false, errores: r.errores };
  }
  if (graf && grafCambio && !graf.piezas.some((p) => p.capa === "detras")) {
    const r = validateGraphicsPlan(graf, words, duracionS, estilo, { gancho: opciones.gancho ?? null });
    if (!r.ok) return { ok: false, errores: r.errores };
  }
  if (apoyos && apoyosCambio && opciones.tomasApoyo) {
    const r = validarApoyos({ apoyos, palabras: words, duracionS, tomas: opciones.tomasApoyo, estilo });
    if (!r.ok) return { ok: false, errores: r.errores };
  }

  const desde = desdeMinimo(cambios);
  return {
    ok: true,
    palabras,
    desde,
    escribir: async () => {
      if (subs && subsCambio) await escribirAtomico(join(dir, "subtitulos.json"), toJson(subs));
      if (graf && grafCambio) await escribirAtomico(join(dir, "plan-graficos.json"), toJson(graf));
      if (apoyos && apoyosCambio) await escribirAtomico(join(dir, "apoyos.json"), toJson(apoyos));
    },
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// What the review screen shows to pick from.
// ---------------------------------------------------------------------------------------------------------------------

export interface FraseSubtitulo {
  id: number;
  inicio: number;
  palabras: string[];
  clave: boolean;
}

export async function leerFrases(dir: string): Promise<FraseSubtitulo[]> {
  const raw = await leerOpcional(join(dir, "subtitulos.json"));
  if (raw === null) return [];
  const p = SubtitlePlanSchema.safeParse(JSON.parse(raw));
  if (!p.success) return [];
  return p.data.eventos.map((e) => ({ id: e.id, inicio: e.inicio, palabras: e.texto.split(" ").filter((t) => t !== ""), clave: e.clave === true }));
}

export interface ClaveEditable {
  pieza: string;
  inicio: number;
  /** What the block shows now. */
  texto: string;
  /** Spoken words near it that could be the big one instead (index in words.json and text). */
  otras: { i: number; texto: string }[];
}

export async function leerClaves(dir: string): Promise<ClaveEditable[]> {
  const raw = await leerOpcional(join(dir, "plan-graficos.json"));
  const rawW = await leerOpcional(join(dir, "words.json"));
  if (raw === null || rawW === null) return [];
  const plan = GraphicsPlanSchema.safeParse(JSON.parse(raw));
  const w = WordsFileSchema.safeParse(JSON.parse(rawW));
  if (!plan.success || !w.success) return [];
  const palabras = w.data.palabras;
  const out: ClaveEditable[] = [];
  for (const p of plan.data.piezas) {
    if (p.tipo !== "palabras-clave") continue;
    const usadas = new Set(p.lineas.flatMap((l) => Array.from({ length: l.n ?? 1 }, (_, k) => l.i + k)));
    const primera = Math.min(...usadas);
    const ultima = Math.max(...usadas);
    const otras = [];
    for (let i = Math.max(0, primera - 3); i <= Math.min(palabras.length - 1, ultima + 3); i++) {
      const t = quitarBordes(palabras[i]?.texto ?? "");
      if (t !== "" && !(usadas.size === 1 && usadas.has(i))) otras.push({ i, texto: t });
    }
    out.push({ pieza: p.id, inicio: p.inicio, texto: p.lineas.map((l) => l.texto).join(" "), otras });
  }
  return out.sort((a, b) => a.inicio - b.inicio);
}

export interface GanchoEditable {
  /** 1-based option in use. */
  opcion: number;
  texto: string;
  inicio: number;
  fin: number;
  /** The first spoken words, to start the hook from. */
  primeras: { i: number; texto: string; inicio: number }[];
}

export async function leerGancho(dir: string, elegido: number): Promise<GanchoEditable | null> {
  const raw = await leerOpcional(join(dir, "plan-graficos.json"));
  const rawW = await leerOpcional(join(dir, "words.json"));
  if (raw === null || rawW === null) return null;
  const plan = GraphicsPlanSchema.safeParse(JSON.parse(raw));
  const w = WordsFileSchema.safeParse(JSON.parse(rawW));
  if (!plan.success || !w.success) return null;
  const g = plan.data.piezas.find((p) => p.tipo === "gancho-apilado");
  if (!g || g.tipo !== "gancho-apilado") return null;
  const k = Math.min(Math.max(1, elegido), g.opciones.length);
  const op = g.opciones[k - 1];
  if (!op) return null;
  const primeras = w.data.palabras.filter((p) => p.inicio < 10).slice(0, 14).map((p) => ({ i: p.i, texto: quitarBordes(p.texto), inicio: p.inicio }));
  return { opcion: k, texto: op.lineas.map((l) => l.texto).join(" "), inicio: op.inicio, fin: op.fin, primeras };
}

export interface ApoyoEditable {
  n: number;
  ini: number;
  fin: number;
  toma: string;
}

export async function leerApoyos(dir: string): Promise<ApoyoEditable[]> {
  const raw = await leerOpcional(join(dir, "apoyos.json"));
  if (raw === null) return [];
  try {
    const lista = JSON.parse(raw) as { ini: number; fin: number; archivo: string }[];
    return lista.map((a, k) => ({ n: k + 1, ini: a.ini, fin: a.fin, toma: basename(a.archivo.replace(/\\/g, "/")) }));
  } catch {
    return [];
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Remembering a correction for the next videos.
// ---------------------------------------------------------------------------------------------------------------------

/** Adds «lo que oyó» → «lo correcto» to the brand's vocabulary file (keeps everything else in it). */
export async function recordarCorreccion(archivo: string, oyo: string, correcto: string): Promise<boolean> {
  const clave = quitarBordes(oyo).toLocaleLowerCase("es");
  const valor = quitarBordes(correcto);
  if (clave === "" || valor === "" || clave === valor.toLocaleLowerCase("es")) return false;
  let actual: { correcciones?: Record<string, string>; nombres?: string[] } = {};
  const raw = await leerOpcional(archivo);
  if (raw !== null) {
    try {
      actual = JSON.parse(raw) as typeof actual;
    } catch {
      return false;
    }
  }
  await escribirAtomico(archivo, toJson({ ...actual, correcciones: { ...(actual.correcciones ?? {}), [clave]: valor }, nombres: actual.nombres ?? [] }));
  return true;
}
