import { basename } from "node:path";

/**
 * The checks of the end-to-end harness (`pnpm run edit:e2e`): each one looks at something the finished reel has to get
 * right and gives one PASS / FAIL line. Pure: numbers and texts in, verdict out. The harness (`src/cli/edit-e2e.ts`)
 * measures the files and feeds them.
 */
export interface ChequeoE2e {
  nombre: string;
  ok: boolean;
  detalle: string;
}

export const lineaDe = (c: ChequeoE2e): string => `${c.ok ? "PASS" : "FAIL"}  ${c.nombre}: ${c.detalle}`;

const coma = (n: number, d = 1): string => n.toFixed(d).replace(".", ",");

export const LIMITES_E2E = { ancho: 1080, alto: 1920, duracionMinS: 20, duracionMaxS: 90, lufs: -14, toleranciaLu: 1, picoMaxDb: -1, cierreMaxS: 2.5, diferenciaMinima: 8 };

export function chequearVideo(v: { ancho: number; alto: number; duracionS: number }): ChequeoE2e[] {
  const L = LIMITES_E2E;
  return [
    { nombre: "tamaño del video", ok: v.ancho === L.ancho && v.alto === L.alto, detalle: `${v.ancho}x${v.alto} (se espera ${L.ancho}x${L.alto})` },
    { nombre: "duración", ok: v.duracionS >= L.duracionMinS && v.duracionS <= L.duracionMaxS, detalle: `${coma(v.duracionS)} s (entre ${L.duracionMinS} y ${L.duracionMaxS} s)` },
  ];
}

export function chequearSonido(m: { i: number; tp: number }): ChequeoE2e[] {
  const L = LIMITES_E2E;
  return [
    { nombre: "volumen", ok: Math.abs(m.i - L.lufs) <= L.toleranciaLu + 1e-9, detalle: `${coma(m.i)} LUFS (se espera ${L.lufs} ± ${L.toleranciaLu})` },
    { nombre: "pico real", ok: m.tp <= L.picoMaxDb + 1e-9, detalle: `${coma(m.tp)} dB (hasta ${L.picoMaxDb} dB)` },
  ];
}

const sinExtension = (ruta: string): string => basename(ruta).replace(/\.[^.]+$/, "");

/** `hablando`: the takes (file name without extension) where someone talks to the camera; every other take must be «Casa». */
export function chequearTomas(tipos: { archivo: string; tipo: "hablando" | "apoyo" }[], hablando: string[]): ChequeoE2e {
  const nombre = "clasificación de las tomas";
  const esperadas = new Set(hablando);
  const vistas = new Set(tipos.map((t) => sinExtension(t.archivo)));
  const mal = tipos.filter((t) => (t.tipo === "hablando") !== esperadas.has(sinExtension(t.archivo))).map((t) => `${sinExtension(t.archivo)} salió «${t.tipo === "hablando" ? "Hablando" : "Casa"}»`);
  const faltan = hablando.filter((h) => !vistas.has(h)).map((h) => `${h} no está entre las tomas`);
  const errores = [...mal, ...faltan];
  const n = tipos.filter((t) => t.tipo === "hablando").length;
  return { nombre, ok: errores.length === 0, detalle: errores.length === 0 ? `${n} «Hablando» y ${tipos.length - n} «Casa», como se esperaba` : errores.join("; ") };
}

const NUMEROS: Record<string, number> = { uno: 1, una: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, "1": 1, "2": 2, "3": 3, "4": 4, "5": 5 };

/**
 * Counting before a take («1, 2, 3», «tres, dos, uno») must never reach the captions. It is told apart from the figures of
 * the house («3 habitaciones y 2 baños») by being two or more small numbers in a row that go up or down one by one.
 */
export function chequearConteo(textos: string[]): ChequeoE2e {
  const nombre = "sin conteos en los subtítulos";
  const tokens = textos.flatMap((t) => t.split(/\s+/)).filter((t) => t !== "");
  const valor = (t: string): number | null => NUMEROS[t.toLocaleLowerCase("es").replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "")] ?? null;
  for (let k = 0; k + 1 < tokens.length; k++) {
    const a = valor(tokens[k] as string);
    const b = valor(tokens[k + 1] as string);
    if (a !== null && b !== null && Math.abs(a - b) === 1) return { nombre, ok: false, detalle: `hay un conteo: «${tokens.slice(k, k + 3).join(" ")}»` };
  }
  return { nombre, ok: true, detalle: `ninguno en ${textos.length} subtítulos` };
}

const limpia = (t: string): string => t.toLocaleLowerCase("es").replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");
const sinTildes = (t: string): string => t.normalize("NFD").replace(/\p{M}/gu, "");

function distancia(a: string, b: string): number {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min((prev[j] as number) + 1, (cur[j - 1] as number) + 1, (prev[j - 1] as number) + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length] as number;
}

/** How different a word may be from a name's word and still be «that name, written wrong» (as in `vocabulario.ts`). Short words (la, de) must match. */
const PARECIDO_MAX = 0.26;
const LARGO_MIN = 5;
const esParecida = (vista: string, parte: string): boolean => {
  if (vista === parte) return true;
  // a plural of a common noun in the list («condominios») is not a misspelling
  if (vista === `${parte}s` || vista === `${parte}es`) return false;
  const [v, p] = [sinTildes(vista), sinTildes(parte)];
  return parte.length >= LARGO_MIN && distancia(v, p) / Math.max(v.length, p.length) <= PARECIDO_MAX;
};

/**
 * Every expected name that is spoken has to be written exactly (capitals aside: the style decides those). A name counts as
 * spoken when its words, or something that sounds like them («prahera», «ruitoke»), are in the text; one nobody says is fine.
 */
export function chequearNombres(nombres: string[], palabras: string[]): ChequeoE2e {
  const nombre = "nombres propios bien escritos";
  const dichas = palabras.map(limpia).filter((t) => t !== "");
  const mal: string[] = [];
  const bien: string[] = [];
  const ausentes: string[] = [];
  for (const n of nombres) {
    const partes = n.split(/\s+/).map(limpia).filter((t) => t !== "");
    if (partes.length === 0) continue;
    const objetivo = partes.join(" ");
    let exacto = false;
    let parecido: string | null = null;
    for (let k = 0; k + partes.length <= dichas.length; k++) {
      const visto = dichas.slice(k, k + partes.length).join(" ");
      if (visto === objetivo) exacto = true;
      else if (partes.every((parte, j) => esParecida(dichas[k + j] as string, parte))) parecido = visto;
    }
    if (parecido !== null) mal.push(`«${n}» salió «${parecido}»`);
    else if (exacto) bien.push(n);
    else ausentes.push(n);
  }
  const partes = [...(mal.length > 0 ? [mal.join("; ")] : []), ...(bien.length > 0 ? [`bien: ${bien.join(", ")}`] : []), ...(ausentes.length > 0 ? [`no se dice: ${ausentes.join(", ")}`] : [])];
  return { nombre, ok: mal.length === 0, detalle: partes.join(" · ") || "no hay nombres que revisar" };
}

/** With a card in the brand, the graphics plan has one closing piece that ends with the video and starts in its last `cierreMaxS`; with none, no piece. */
export function chequearCierreEnPlan(a: { piezas: { tipo: string; inicio?: number; fin?: number }[]; duracionS: number; esperado: boolean }): ChequeoE2e {
  const nombre = "tarjeta de cierre en el plan";
  const cierres = a.piezas.filter((p) => p.tipo === "cierre");
  if (!a.esperado) return { nombre, ok: cierres.length === 0, detalle: cierres.length === 0 ? "la marca no tiene tarjeta y el video no la lleva" : "la marca no tiene tarjeta y el video lleva una" };
  const c = cierres[0];
  if (cierres.length !== 1 || !c || c.inicio === undefined || c.fin === undefined) return { nombre, ok: false, detalle: cierres.length === 0 ? "la marca tiene tarjeta y el video no la lleva" : "hay más de una tarjeta" };
  const alFinal = Math.abs(c.fin - a.duracionS) <= 0.05 && c.inicio >= a.duracionS - LIMITES_E2E.cierreMaxS - 0.05;
  return { nombre, ok: alFinal, detalle: `de ${coma(c.inicio, 2)} a ${coma(c.fin, 2)} s en un video de ${coma(a.duracionS, 2)} s${alFinal ? "" : " (no está en los últimos 2,5 s)"}` };
}

export function chequearSubtitulosFueraDelCierre(eventos: { inicio: number; fin: number }[], inicioCierre: number): ChequeoE2e {
  const debajo = eventos.filter((e) => e.fin > inicioCierre + 0.001).length;
  return { nombre: "sin subtítulos debajo de la tarjeta", ok: debajo === 0, detalle: debajo === 0 ? "ninguno" : `${debajo} subtítulo(s) siguen cuando ya está la tarjeta` };
}

/** Mean absolute difference between two frames of the same size (grey, one byte per pixel): 0 is the same picture. */
export function diferenciaMedia(a: Uint8Array, b: Uint8Array): number {
  const n = Math.min(a.length, b.length);
  if (n === 0) return 0;
  let suma = 0;
  for (let i = 0; i < n; i++) suma += Math.abs((a[i] as number) - (b[i] as number));
  return suma / n;
}

/** `n` moments spread over the video for the contact sheet: the middle of each of `n` equal parts. */
export function tiemposDeHoja(duracionS: number, n: number): number[] {
  return Array.from({ length: n }, (_, k) => Math.round(((k + 0.5) * duracionS * 1000) / n) / 1000);
}
