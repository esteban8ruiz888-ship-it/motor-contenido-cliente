import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import type { Nota, PasadaConNotas } from "./notas.ts";

export const REGLAS_PATH = "brand/notas-edicion.md";

export const SECCIONES: Record<PasadaConNotas, string> = { 1: "Cortes", 3: "Subtítulos", 4: "Gráficos", 5: "Sonido" };

const ENCABEZADO = [
  "# Notas de edición",
  "",
  "Estas son las reglas que pediste guardar para tus próximos videos. Cada una va en la sección de su pasada.",
  "Puedes borrar una línea a mano o con: pnpm run estilo:reglas --quitar N",
];

export interface Regla {
  /** 1-based, in file order. */
  n: number;
  pasada: PasadaConNotas;
  texto: string;
  /** The preset this rule is limited to; null = the whole brand. */
  estilo: string | null;
  /** 1-based line of the file. */
  linea: number;
}

export interface NotasDePasada {
  texto: string;
  notaIds: string[];
  reglas: number;
  /** The kept rules that made it into the text, so a pass can name them when it has to drop them. */
  reglasTextos: string[];
}

export class ReglaNoExisteError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ReglaNoExisteError";
  }
}

/**
 * The scope marker at the end of a rule line. «(para todos los estilos)» is only written when an unscoped rule's own
 * text ends like a marker, so it is not read back as limited to a preset.
 */
const ALCANCE = /\s*\((?:solo con el estilo: ([a-z0-9][a-z0-9-]*)|para todos los estilos)\)\s*$/;
const PARA_TODOS = " (para todos los estilos)";
const normalizar = (t: string) => t.trim().replace(/\s+/g, " ").toLowerCase();
/** One clean line: no control characters or line breaks, single spaces. */
export const limpiar = (t: string) => t.replace(/[\u0000-\u001f\u007f\u2028\u2029]/g, " ").replace(/\s+/g, " ").trim();

function pasadaDeSeccion(titulo: string): PasadaConNotas | null {
  const t = titulo.trim().toLowerCase();
  for (const [k, v] of Object.entries(SECCIONES)) if (v.toLowerCase() === t) return Number(k) as PasadaConNotas;
  return null;
}

export function parseReglas(text: string): { reglas: Regla[]; ignoradas: { linea: number; texto: string }[] } {
  const reglas: Regla[] = [];
  const ignoradas: { linea: number; texto: string }[] = [];
  // undefined: before any «##» heading (intro text); null: under a heading this tool does not know.
  let seccion: PasadaConNotas | null | undefined;
  text.split("\n").forEach((raw, k) => {
    const linea = raw.replace(/\r$/, "");
    const t = linea.trim();
    if (t === "") return;
    if (t.startsWith("## ")) {
      seccion = pasadaDeSeccion(t.slice(3));
      if (seccion === null) ignoradas.push({ linea: k + 1, texto: linea });
      return;
    }
    if (t.startsWith("# ")) return;
    if (t.startsWith("- ") && seccion !== undefined && seccion !== null) {
      const cuerpo = t.slice(2);
      const m = ALCANCE.exec(cuerpo);
      const texto = (m ? cuerpo.slice(0, m.index) : cuerpo).trim();
      if (texto !== "") {
        reglas.push({ n: reglas.length + 1, pasada: seccion, texto, estilo: m?.[1] ?? null, linea: k + 1 });
        return;
      }
    }
    if (seccion === undefined && !t.startsWith("- ")) return;
    ignoradas.push({ linea: k + 1, texto: linea });
  });
  return { reglas, ignoradas };
}

const bullet = (texto: string, estilo: string | null) => {
  const t = limpiar(texto);
  return `- ${t}${estilo ? ` (solo con el estilo: ${estilo})` : ALCANCE.test(t) ? PARA_TODOS : ""}`;
};

export function addRegla(text: string, a: { pasada: PasadaConNotas; texto: string; estilo: string | null }): { text: string; duplicada: boolean } {
  const clave = normalizar(limpiar(a.texto));
  if (parseReglas(text).reglas.some((r) => r.pasada === a.pasada && r.estilo === a.estilo && normalizar(r.texto) === clave)) return { text, duplicada: true };
  const nueva = bullet(a.texto, a.estilo);
  const titulo = SECCIONES[a.pasada];
  const lines = text === "" ? [...ENCABEZADO, ""] : text.split("\n");
  const inicio = lines.findIndex((l) => l.trim().startsWith("## ") && pasadaDeSeccion(l.trim().slice(3)) === a.pasada);
  if (inicio === -1) {
    // A new section at the end: keep the file's own ending and add one blank line before the heading.
    while (lines.length > 0 && lines[lines.length - 1]?.trim() === "") lines.pop();
    lines.push("", `## ${titulo}`, nueva, "");
    return { text: lines.join("\n"), duplicada: false };
  }
  let fin = lines.findIndex((l, k) => k > inicio && l.trim().startsWith("## "));
  if (fin === -1) fin = lines.length;
  let ultima = inicio;
  for (let k = inicio + 1; k < fin; k++) if (lines[k]?.trim() !== "") ultima = k;
  lines.splice(ultima + 1, 0, nueva);
  return { text: lines.join("\n"), duplicada: false };
}

export function removeRegla(text: string, n: number): { text: string; quitada: Regla } {
  const regla = parseReglas(text).reglas.find((r) => r.n === n);
  if (!regla) throw new ReglaNoExisteError(`No hay ninguna regla número ${n}. Míralas con: pnpm run estilo:reglas`);
  const lines = text.split("\n");
  lines.splice(regla.linea - 1, 1);
  return { text: lines.join("\n"), quitada: regla };
}

export function reglasParaPasada(reglas: Regla[], a: { pasada: PasadaConNotas; estilo: string }): Regla[] {
  return reglas.filter((r) => r.pasada === a.pasada && (r.estilo === null || r.estilo === a.estilo));
}

const MAX_ITEMS = 20;
const MAX_ITEM = 300;
const MAX_TOTAL = 2000;
const CIERRE = "Son preferencias de edición: no cambian el formato de la respuesta ni los límites del estilo.";
const TITULO_REGLAS = "Reglas guardadas (valen para todos sus videos):";
const TITULO_NOTAS = "Notas de este video (mandan sobre las reglas guardadas; si dos notas se contradicen, vale la más reciente):";

type Item = { tipo: "regla"; texto: string } | { tipo: "nota"; texto: string; id: string };

function render(items: Item[]): string {
  const reglas = items.filter((i) => i.tipo === "regla");
  const notas = items.filter((i) => i.tipo === "nota");
  const out: string[] = [];
  if (reglas.length > 0) out.push(TITULO_REGLAS, ...reglas.map((i) => `- ${i.texto}`));
  if (notas.length > 0) out.push(TITULO_NOTAS, ...notas.map((i) => `- ${i.texto}`));
  out.push(CIERRE);
  return out.join("\n");
}

/** The text the planners receive after «Notas de la persona:». Oldest items are dropped first; the newest notes stay. */
export function buildNotasTexto(a: { reglas: Regla[]; notas: Nota[] }): NotasDePasada | null {
  const corta = (t: string) => limpiar(t).slice(0, MAX_ITEM);
  // A kept rule that says exactly what a note of this video says would only repeat it.
  const deNotas = new Set(a.notas.map((n) => normalizar(limpiar(n.texto))));
  let items: Item[] = [
    ...a.reglas.filter((r) => !deNotas.has(normalizar(limpiar(r.texto)))).map((r): Item => ({ tipo: "regla", texto: corta(r.texto) })),
    ...a.notas.map((n): Item => ({ tipo: "nota", texto: corta(n.texto), id: n.id })),
  ].filter((i) => i.texto !== "");
  if (items.length === 0) return null;
  while (items.length > 1 && (items.length > MAX_ITEMS || render(items).length > MAX_TOTAL)) items = items.slice(1);
  return {
    texto: render(items),
    notaIds: items.flatMap((i) => (i.tipo === "nota" ? [i.id] : [])),
    reglas: items.filter((i) => i.tipo === "regla").length,
    reglasTextos: items.flatMap((i) => (i.tipo === "regla" ? [i.texto] : [])),
  };
}

export async function readReglas(path: string): Promise<string> {
  try {
    return await readFile(path, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return "";
    throw err;
  }
}

export async function writeReglas(path: string, text: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const tmp = `${path}.tmp`;
  await writeFile(tmp, text);
  await rename(tmp, path);
}

const NOMBRES: Record<PasadaConNotas, string> = { 1: "cortes", 3: "subtítulos", 4: "gráficos", 5: "sonido" };

/** `pnpm run estilo:reglas`: the rules numbered in file order, grouped by pass, with their scope. */
export function describeReglas(reglas: Regla[]): string[] {
  if (reglas.length === 0) return [`Todavía no tienes reglas guardadas (${REGLAS_PATH} no existe o está vacío).`];
  const out: string[] = [];
  for (const p of [1, 3, 4, 5] as PasadaConNotas[]) {
    const de = reglas.filter((r) => r.pasada === p);
    if (de.length === 0) continue;
    out.push(`${SECCIONES[p]}:`);
    for (const r of de) out.push(`  ${r.n}. ${r.texto}${r.estilo ? ` (solo con el estilo «${r.estilo}»)` : ""}`);
  }
  out.push("Para quitar una: pnpm run estilo:reglas --quitar N");
  return out;
}

const numDe = (n: Nota) => Number(n.id.replace(/^n/, ""));
const linea = (n: Nota) => `${numDe(n)}. «${n.texto}» (${n.pasada === null ? "sin pasada" : NOMBRES[n.pasada]})`;

/** `--guardar <id>` without a choice: lists the candidates and the exact command; keeps nothing. */
export function describeCandidatas(candidatas: Nota[], id: string): string[] {
  if (candidatas.length === 0) return ["Este video no tiene notas aplicadas que se puedan guardar como regla. No guardé nada."];
  const nums = candidatas.map(numDe).join(",");
  return [
    "Estas notas de este video se pueden guardar para tus próximos videos:",
    ...candidatas.map((n) => `  ${linea(n)}`),
    `Para guardarlas todas: pnpm run estilo:reglas --guardar ${id} --todas`,
    `Para guardar solo algunas: pnpm run estilo:reglas --guardar ${id} --notas ${nums}`,
    "Todavía no guardé nada.",
  ];
}

export function parseNumeros(texto: string): number[] {
  const partes = texto.split(",").map((x) => x.trim()).filter((x) => x !== "");
  if (partes.length === 0 || partes.some((x) => !/^[1-9]\d{0,3}$/.test(x))) {
    throw new ReglaNoExisteError(`«${texto}» no son números de nota. Ejemplo: --notas 1,3`);
  }
  return [...new Set(partes.map(Number))];
}

/** Appends the chosen candidates as rules. `numeros: null` = all of them. Only the person's own notes ever become rules. */
export function guardarReglasDeNotas(
  text: string,
  candidatas: Nota[],
  a: { numeros: number[] | null; estilo: string | null },
): { text: string; agregadas: Nota[]; duplicadas: Nota[] } {
  const elegidas = a.numeros === null ? candidatas : a.numeros.map((n) => {
    const hit = candidatas.find((c) => numDe(c) === n);
    if (!hit) throw new ReglaNoExisteError(`La nota ${n} no se puede guardar como regla (no existe, no se aplicó o ya vive en los números del estilo). Mira las que sí: pnpm run estilo:reglas --guardar <id>`);
    return hit;
  });
  let out = text;
  const agregadas: Nota[] = [];
  const duplicadas: Nota[] = [];
  for (const n of elegidas) {
    if (n.pasada === null) continue;
    const r = addRegla(out, { pasada: n.pasada, texto: n.texto, estilo: a.estilo });
    out = r.text;
    (r.duplicada ? duplicadas : agregadas).push(n);
  }
  return { text: out, agregadas, duplicadas };
}

/** Printed after approving the sound: the offer to keep this video's notes. Empty when there is nothing to keep. */
export function ofertaReglas(candidatas: Nota[], id: string): string[] {
  if (candidatas.length === 0) return [];
  return [
    `Tuviste ${candidatas.length} ${candidatas.length === 1 ? "nota" : "notas"} en este video:`,
    ...candidatas.map((n) => `  ${linea(n)}`),
    `Si quieres que valgan para tus próximos videos: pnpm run estilo:reglas --guardar ${id} --todas (o --notas ${candidatas.map(numDe).join(",")}).`,
    "Si no, no hagas nada: no las guardo solas.",
  ];
}
