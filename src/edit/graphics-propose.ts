import { z } from "zod";
import { BudgetExceededError } from "../runner/errors.ts";
import type { Runner } from "../runner/runner.ts";
import { buildGraphicsPlan } from "./graphics-plan.ts";
import type { CierreTexto } from "./piezas/cierre.ts";
import { PALABRAS_CONECTORAS } from "./piezas/gancho-apilado.ts";
import type { GraphicsPlan } from "./graphics-plan.ts";
import type { Cabeza } from "./matte.ts";
import type { Word } from "./schemas.ts";
import { findFigures } from "./spoken-numbers.ts";
import type { FigureCandidate } from "./spoken-numbers.ts";
import { huellaGraficos } from "./style.ts";
import type { EstiloVideo } from "./style.ts";

/**
 * The only thing Claude decides: which spoken words make each hook option, which figure candidates (found by code)
 * are worth showing, and the accent. There is no field for a free-text word or number.
 */
export const GraficosPropuestosSchema = z.object({
  acento: z.enum(["principal", "lujo"]),
  ganchos: z
    .array(z.object({ lineas: z.array(z.object({ i: z.number().int().min(0), chica: z.boolean() })) }))
    .min(0)
    .max(3),
  cifras: z
    .array(z.object({ candidato: z.number().int().min(1) }))
    .min(0)
    .max(3),
  /** Only read when the style uses the cutout and the matte is approved. */
  detras: z
    .array(z.object({ palabras: z.array(z.number().int().min(0)).min(1).max(2) }))
    .max(1)
    .default([]),
  /** Keyword blocks for the B-roll spans: one or two spoken words in a row. Only read when there are B-roll spans. */
  claves: z
    .array(z.object({ lineas: z.array(z.object({ i: z.number().int().min(0), chica: z.boolean() })).min(1).max(2) }))
    .max(16)
    .default([]),
});
export type GraficosPropuestos = z.infer<typeof GraficosPropuestosSchema>;

/** Seconds with a comma, as a person reads them. */
const coma = (n: number, decimals: number): string => n.toFixed(decimals).replace(".", ",");
/** `1.2` → «1,2», `3` → «3». */
const num = (n: number): string => String(n).replace(".", ",");

/** How many hooks to ask for: «2 o 3», or one number when both ends match. Claude's form holds at most 3. */
const cuantos = (min: number, max: number): string => (min >= max ? String(max) : `${min} o ${max}`);

/** A B-roll span on the cut timeline (from `apoyos.json`). */
export interface TramoApoyo {
  ini: number;
  fin: number;
}

export function buildGraphicsPrompt(a: { words: Word[]; estilo: EstiloVideo; candidatos: FigureCandidate[]; notas?: string; detras?: boolean; apoyos?: TramoApoyo[] }): {
  system: string;
  prompt: string;
} {
  const g = a.estilo.graficos.gancho;
  const conApoyos = (a.apoyos?.length ?? 0) > 0;
  const system =
    "Eres editor de reels hablados de una inmobiliaria. Eliges, entre lo que la persona dijo, las palabras del gancho " +
    "del comienzo y las cifras que vale la pena mostrar en grande. Respondes solo con JSON válido.";
  const list = a.words.map((w) => `[${w.i}] ${w.texto} (${coma(w.inicio, 2)} s)`).join("\n");
  const cifras = a.candidatos.length > 0 ? a.candidatos.map((c) => `[${c.n}] ${c.valor} ${c.unidad.texto} (${coma(c.inicio, 1)} s)`).join("\n") : "(ninguna)";
  const prompt = [
    "Esta es la transcripción de la toma ya cortada, una palabra por línea con su número y su tiempo de inicio:",
    "",
    list,
    "",
    "Estas son las cifras que la persona dijo con su unidad (las encontró el programa):",
    "",
    cifras,
    "",
    "1. El gancho: un texto apilado, una palabra por línea, que aparece mientras se dice.",
    `- Usa entre ${g.lineas.min} y ${g.lineas.max} palabras SEGUIDAS (índices consecutivos, sin saltarte ninguna), solo de los primeros ${num(g.empiezaAntesDeS)} s.`,
    `- Que decirlas tome entre ${num(g.armadoS.min)} y ${num(g.armadoS.max)} s: la última palabra tiene que decirse antes de que el gancho se vaya (dura como mucho ${num(g.duracionS.max)} s).`,
    `- Nunca empieces ni termines con un conector (${PALABRAS_CONECTORAS.join(", ")}); en el medio sí pueden ir.`,
    `- Las palabras fuertes se dibujan grandes (entre ${g.pesadaPx.min} y ${g.pesadaPx.max} px): prefiere palabras cortas.`,
    '- Marca con "chica": true las palabras pequeñas que unen (de, una, la, en…); van en cursiva y más chicas.',
    `- Propón ${cuantos(g.opciones.min, Math.min(3, g.opciones.max))} ganchos distintos; la persona elige uno.`,
    "",
    "2. Las cifras: elige por su número solo las que son un dato de venta real (precio, tamaño, habitaciones, minutos).",
    "- Nunca la misma información que ya dice el gancho.",
    "",
    '3. El acento: usa "lujo" solo si lo dicen (lujo, exclusivo, premium); si no, "principal".',
    "",
    ...(a.detras
      ? [
          "4. El texto detrás: opcional, máximo uno, solo si el estilo lo usa y hay recorte aprobado (aquí se cumple las dos cosas).",
          "- Una palabra fuerte de la transcripción (o dos seguidas, 14 letras como mucho) que aparece gigante detrás de la cabeza mientras se dice.",
          "- Que no se diga mientras está el gancho ni una cifra. Si ninguna vale la pena, deja la lista vacía.",
          "",
        ]
      : []),
    ...(conApoyos
      ? [
          `${a.detras ? "5" : "4"}. Las palabras clave: mientras se ven las tomas de apoyo (B-roll), una palabra fuerte de lo que dices aparece en grande.`,
          "Estos son los tramos de apoyo y las palabras que se dicen dentro de cada uno:",
          "",
          ...a.apoyos!.map((t, k) => `Tramo ${k + 1} (${coma(t.ini, 1)}–${coma(t.fin, 1)} s): ${a.words.filter((w) => w.inicio >= t.ini - 0.001 && w.inicio < t.fin).map((w) => `[${w.i}] ${w.texto}`).join(" ") || "(sin palabras)"}`),
          "",
          "- Elige uno por cada tramo (una palabra que nombra algo que se ve o se vende: sala, piscina, vista, privacidad), y además los nombres de lugares (barrio, ciudad, conjunto) aunque sea un segundo bloque en el mismo tramo.",
          "- Nunca elijas conectores ni palabras sueltas sin valor (esta, tiene, muy, también). Si en un tramo no hay nada que valga, sáltalo.",
          '- Cada bloque es una frase corta de una o dos palabras seguidas: el sustantivo con su adjetivo o complemento (cocina integral, piso inferior, zona exterior, momentos especiales), con "chica": true en la que va arriba y más pequeña (el sustantivo, o «la» en «la pradera»). Nunca un adjetivo ni un adverbio solo.',
          "- Los nombres de lugares (barrio, ciudad, conjunto) también, aunque se digan mientras ella habla a cámara.",
          "- Que no repitan lo del gancho ni una cifra. Si ninguna vale la pena, deja la lista vacía.",
          "",
        ]
      : []),
    "Reglas: no inventes palabras ni números: usa solo los índices de la lista. Los textos los escribe el programa.",
    ...(a.notas ? ["", "Notas de la persona:", a.notas] : []),
    "",
    'Responde únicamente con este JSON: {"acento":"principal"|"lujo","ganchos":[{"lineas":[{"i":n,"chica":true|false}]}],"cifras":[{"candidato":n}]' +
      (a.detras ? ',"detras":[{"palabras":[n]}]' : "") +
      (conApoyos ? ',"claves":[{"lineas":[{"i":n,"chica":true|false}]}]' : "") +
      "}",
  ].join("\n");
  return { system, prompt };
}

const SIN_CLAUDE = "No pude pedirle el gancho a Claude; armé solo las cifras. Puedes escribir el gancho en plan-graficos.json.";

/**
 * Asks Claude for the hooks and the figures, then lets code build and size everything.
 * If Claude cannot be reached, the plan is built from the figures alone so the person is never blocked.
 * A spent daily budget is not hidden: it propagates.
 */
export async function proposeGraphics(a: {
  runner: Pick<Runner, "runJson">;
  words: Word[];
  duracionS: number;
  estilo: EstiloVideo;
  huellas: { palabras: string; subtitulos: string };
  notas?: string;
  /** Set only when the style uses the cutout and pass 2 is approved: then Claude may propose one behind word. */
  detras?: { mate: { disponible: boolean; cabezas: Cabeza[] } };
  /** The B-roll spans on the cut timeline (`apoyos.json`). With them, Claude may also pick keyword blocks inside them. */
  apoyos?: TramoApoyo[];
  /** The end card text from `brand/`; drawn only if the cut leaves a tail after the last word. */
  cierre?: CierreTexto;
  /** The proper names of `brand/vocabulario.json`: places are recognised by them in any case. */
  nombres?: string[];
}): Promise<{ plan: GraphicsPlan; avisos: string[]; claude: boolean }> {
  const candidatos = findFigures(a.words);
  const apoyos = a.apoyos && a.apoyos.length > 0 ? a.apoyos : undefined;
  const base = { ganchoLejosDeLaCara: true, words: a.words, duracionS: a.duracionS, estilo: a.estilo, huellas: a.huellas, ...(a.cierre ? { cierre: a.cierre } : {}), ...(a.nombres && a.nombres.length > 0 ? { nombres: a.nombres } : {}) };
  let propuesta: GraficosPropuestos;
  try {
    const { system, prompt } = buildGraphicsPrompt({ words: a.words, estilo: a.estilo, candidatos, notas: a.notas, detras: a.detras !== undefined, ...(apoyos ? { apoyos } : {}) });
    propuesta = await a.runner.runJson({
      task: "plan_graficos",
      system,
      prompt,
      schema: GraficosPropuestosSchema,
      cacheKeyParts: [a.huellas.palabras, huellaGraficos(a.estilo), ...(a.detras ? ["detras"] : []), ...(apoyos ? [`apoyos:${apoyos.map((t) => `${t.ini}-${t.fin}`).join(",")}`] : [])],
    });
  } catch (err) {
    if (err instanceof BudgetExceededError) throw err;
    const r = buildGraphicsPlan({ ...base, acento: "principal", ganchos: [], candidatos, ...(apoyos ? { claves: [], apoyos, autoClaves: true } : {}) });
    return { plan: r.plan, avisos: [SIN_CLAUDE, ...r.avisos], claude: false };
  }

  const avisos: string[] = [];
  const elegidos = new Set<number>();
  for (const { candidato } of propuesta.cifras) {
    if (candidatos.some((c) => c.n === candidato)) elegidos.add(candidato);
    else avisos.push(`Claude eligió la cifra ${candidato}, que no está entre las que dijiste; la ignoré.`);
  }
  const r = buildGraphicsPlan({
    ...base,
    acento: propuesta.acento,
    ganchos: propuesta.ganchos.map((h) => h.lineas),
    candidatos: candidatos.filter((c) => elegidos.has(c.n)),
    ...(a.detras ? { detras: { palabras: propuesta.detras.map((d) => d.palabras), mate: a.detras.mate } } : {}),
    ...(apoyos ? { claves: propuesta.claves, apoyos, autoClaves: true } : {}),
  });
  return { plan: r.plan, avisos: [...avisos, ...r.avisos], claude: true };
}
