import { basename, dirname, join } from "node:path";
import { parseArgs } from "node:util";
import type { GraphicsPassResult } from "./graphics-pass.ts";
import type { MattePassResult } from "./matte-pass.ts";
import type { EditState } from "./schemas.ts";
import { MUSICA_DEL_ESTILO } from "./sound-pass.ts";
import type { SoundPassResult } from "./sound-pass.ts";
import { parseTramo } from "./tramo.ts";

/** A mistake in what the person typed after `pnpm run edit`. */
export class EditArgsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EditArgsError";
  }
}

export interface EditArgs {
  scriptId: string;
  pasada?: number;
  aprobar: boolean;
  gancho?: number;
  tramo?: { desdeS: number; hastaS: number };
  estilo?: string;
  toma?: string;
  musica?: string;
  sinMusica: boolean;
  /** Pass 2 only: redo the cutout even when later passes were approved (they reopen). */
  rehacer: boolean;
  tz: string;
  /** A note in the person's words: stored per video, routed to a pass. */
  nota?: string;
  /** List this video's notes. */
  notas: boolean;
  notaOk?: number;
  notaNo?: number;
  notaQuitar?: number;
  /** Apply the fine edit the review screen left (`ajuste-fino.json`) and draw again only what it touched. */
  fino: boolean;
}

const USO = "Falta el id del guion. Ejemplo: pnpm run edit <scriptId> [--toma <archivo>] [--aprobar] [--gancho 1] [--pasada 1|2|3|4|5] [--rehacer] [--tramo 0:04-0:07] [--estilo <nombre o archivo>] [--musica <archivo> | --sin-musica] [--nota «…» | --notas | --nota-ok N | --nota-no N | --nota-quitar N]";

export function parseEditArgs(argv: string[]): EditArgs {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        toma: { type: "string" },
        pasada: { type: "string" },
        aprobar: { type: "boolean", default: false },
        gancho: { type: "string" },
        tramo: { type: "string" },
        // Draw with another style file (a preview of a style, or one kept next to brand/estilo-video.json).
        estilo: { type: "string" },
        // Pass 5: the person's own music for this run, or none.
        musica: { type: "string" },
        "sin-musica": { type: "boolean", default: false },
        rehacer: { type: "boolean", default: false },
        fino: { type: "boolean", default: false },
        nota: { type: "string" },
        notas: { type: "boolean", default: false },
        "nota-ok": { type: "string" },
        "nota-no": { type: "string" },
        "nota-quitar": { type: "string" },
        // Same zone as the daily job, so the daily LLM budget counts the same calendar day.
        tz: { type: "string", default: "America/Bogota" },
      },
    });
  } catch {
    throw new EditArgsError(`No entendí lo que escribiste. ${USO.replace("Falta el id del guion. ", "")}`);
  }
  const { values, positionals } = parsed;
  const scriptId = positionals[0];
  if (!scriptId) throw new EditArgsError(USO);

  let pasada: number | undefined;
  if (values.pasada !== undefined) {
    if (!/^[1-5]$/.test(values.pasada)) throw new EditArgsError("La pasada tiene que ser un número del 1 al 5.");
    pasada = Number(values.pasada);
  }

  const rehacer = values.rehacer ?? false;
  if (rehacer && pasada !== 2) throw new EditArgsError(`--rehacer solo va con el recorte: pnpm run edit ${scriptId} --pasada 2 --rehacer.`);

  const sinMusica = values["sin-musica"] ?? false;
  if (values.musica !== undefined && sinMusica) throw new EditArgsError("Elige una: --musica o --sin-musica.");

  let gancho: number | undefined;
  if (values.gancho !== undefined) {
    if (!/^[1-5]$/.test(values.gancho)) throw new EditArgsError("El gancho se elige con un número: --gancho 2.");
    gancho = Number(values.gancho);
    if (values.pasada !== undefined) throw new EditArgsError(`--gancho no va con --pasada: para cambiar de gancho usa pnpm run edit ${scriptId} --gancho ${gancho}.`);
  }

  let tramo: EditArgs["tramo"];
  if (values.tramo !== undefined) {
    if (pasada !== undefined && pasada !== 3) throw new EditArgsError(tramoSoloSubtitulos(scriptId));
    try {
      tramo = parseTramo(values.tramo);
    } catch (err) {
      throw new EditArgsError((err as Error).message);
    }
  }

  const notas = values.notas ?? false;
  const deNotas: [string, boolean][] = [
    ["--nota", values.nota !== undefined],
    ["--notas", notas],
    ["--nota-ok", values["nota-ok"] !== undefined],
    ["--nota-no", values["nota-no"] !== undefined],
    ["--nota-quitar", values["nota-quitar"] !== undefined],
  ];
  const usadas = deNotas.filter(([, on]) => on).map(([f]) => f);
  if (usadas.length > 1) throw new EditArgsError(`Usa una sola de estas a la vez: ${usadas.join(", ")}.`);
  const flagNota = usadas[0];
  let nota: string | undefined;
  let notaOk: number | undefined;
  let notaNo: number | undefined;
  let notaQuitar: number | undefined;
  if (flagNota !== undefined) {
    const choques: [string, boolean][] = [
      ["--aprobar", values.aprobar ?? false],
      ["--gancho", values.gancho !== undefined],
      ["--tramo", values.tramo !== undefined],
      ["--musica", values.musica !== undefined],
      ["--sin-musica", sinMusica],
      ["--rehacer", rehacer],
    ];
    const choque = choques.find(([, on]) => on);
    if (choque) throw new EditArgsError(`${flagNota} no va con ${choque[0]}: primero guarda la nota y después sigue con lo otro.`);
    if (pasada !== undefined && flagNota !== "--nota") throw new EditArgsError(`--pasada solo va con --nota (para decir de qué pasada es la nota).`);
    if (values.nota !== undefined) {
      nota = values.nota.trim();
      if (nota === "") throw new EditArgsError('La nota está vacía. Ejemplo: pnpm run edit <id> --nota "el gancho tapa mi barbilla".');
      if (nota.length > 500) throw new EditArgsError("La nota es muy larga: escríbela en 500 caracteres o menos.");
      if (pasada !== undefined && ![1, 3, 4, 5].includes(pasada)) throw new EditArgsError("Una nota puede ser de la pasada 1, 3, 4 o 5 (el recorte lo decide el estilo).");
    }
    const numero = (flag: string, v: string | undefined): number | undefined => {
      if (v === undefined) return undefined;
      if (!/^[1-9]\d{0,3}$/.test(v)) throw new EditArgsError(`${flag} necesita el número de la nota, por ejemplo ${flag} 1. Míralas con --notas.`);
      return Number(v);
    };
    notaOk = numero("--nota-ok", values["nota-ok"]);
    notaNo = numero("--nota-no", values["nota-no"]);
    notaQuitar = numero("--nota-quitar", values["nota-quitar"]);
  }

  return {
    scriptId,
    notas,
    ...(nota !== undefined ? { nota } : {}),
    ...(notaOk !== undefined ? { notaOk } : {}),
    ...(notaNo !== undefined ? { notaNo } : {}),
    ...(notaQuitar !== undefined ? { notaQuitar } : {}),
    aprobar: values.aprobar ?? false,
    fino: values.fino ?? false,
    sinMusica,
    rehacer,
    tz: values.tz ?? "America/Bogota",
    ...(pasada !== undefined ? { pasada } : {}),
    ...(gancho !== undefined ? { gancho } : {}),
    ...(tramo ? { tramo } : {}),
    ...(values.estilo !== undefined ? { estilo: values.estilo } : {}),
    ...(values.toma !== undefined ? { toma: values.toma } : {}),
    ...(values.musica !== undefined ? { musica: values.musica } : {}),
  };
}

export const tramoSoloSubtitulos = (id: string) => `El tramo solo sirve para los subtítulos: corre pnpm run edit ${id} --pasada 3 --tramo 0:04-0:07`;

const estadoDe = (s: EditState, n: number) => s.pasadas[n - 1]?.estado ?? "pendiente";

/** One sentence telling the person exactly what to type next. */
export function describeNext(s: EditState, id: string): string {
  const cmd = `pnpm run edit ${id}`;
  const p1 = estadoDe(s, 1);
  if (p1 !== "aprobada") return p1 === "validada" ? `Mira cortado.mp4. Si te gusta: ${cmd} --aprobar.` : `Sigue: ${cmd} para armar los cortes.`;
  if (estadoDe(s, 2) === "validada") return VISTA_RECORTE(id);
  const p3 = estadoDe(s, 3);
  if (p3 !== "aprobada") return p3 === "validada" ? `Mira subtitulado.mp4. Si te gusta: ${cmd} --aprobar.` : `Sigue: ${cmd} para poner los subtítulos.`;
  const p4 = estadoDe(s, 4);
  if (p4 === "aprobada") {
    const p5 = estadoDe(s, 5);
    if (p5 === "aprobada") return "Los cortes, los subtítulos, los gráficos y el sonido ya están aprobados. Tu video está en FINAL.mp4 (con sonido).";
    if (p5 === "validada") return `Escucha sonorizado.mp4. Si te gusta: ${cmd} --aprobar.`;
    return `Sigue: ${cmd} para ponerle el sonido.`;
  }
  if (p4 === "validada") return `Mira graficado.mp4 y critico/hoja.jpg. Si te gusta: ${cmd} --aprobar.`;
  if (p4 === "generada") return `${eligeGancho(id)} Si ya lo aprobaste: ${cmd} para dibujarlo.`;
  return `Sigue: ${cmd} para que Claude proponga el gancho y las cifras.`;
}

const VISTA_RECORTE = (id: string) =>
  `Mira vista-recorte.mp4 (la persona sobre fondo magenta). Si los bordes y el pelo se ven bien: pnpm run edit ${id} --pasada 2 --aprobar.`;
const MOTOR_NOMBRE = { vision: "Vision de Apple", onnx: "MODNet", mediapipe: "MediaPipe" } as const;

/** What pass 2 did, in plain Spanish, ending with what to type next. */
export function describeMateResult(res: MattePassResult, id: string): string[] {
  const sigue = `Sigue: pnpm run edit ${id} para poner los subtítulos.`;
  if (res.estado === "ya-aprobada") return [`El recorte ya está aprobado. Para rehacerlo: pnpm run edit ${id} --pasada 2 --rehacer.`];
  if (res.estado === "ya-validada") return ["El recorte ya está listo y no cambió.", VISTA_RECORTE(id)];
  if (res.estado === "omitida") {
    return [res.motivo === "sin-modelo" && res.comando ? `Este video sigue sin texto detrás de la cabeza. ${res.mensaje}` : res.mensaje, sigue];
  }
  const carpeta = res.archivos[0] ? dirname(res.archivos[0]) : null;
  const lines = [`Listo en ${sec(res.segundos)} s: recorté ${res.cuadros} cuadros con ${MOTOR_NOMBRE[res.motor]}.`];
  if (res.motor === "mediapipe") lines.push("Ojo: con este programa el recorte es más tosco en el pelo.");
  lines.push(...res.avisos.map((a) => `Aviso: ${a}`));
  if (carpeta) lines.push(`Carpeta: ${carpeta}`);
  lines.push(VISTA_RECORTE(id));
  return lines;
}

const sec = (n: number) => n.toFixed(1).replace(".", ",");
const eligeGancho = (id: string) => `Elige un gancho y aprueba el plan: pnpm run edit ${id} --aprobar --gancho 1 (o edita plan-graficos.json antes).`;

/** The lines printed after `runGraphicsPass`. */
export function describeGraphicsResult(res: GraphicsPassResult, id: string): string[] {
  const video = `Video: ${join(res.dir, "graficado.mp4")}. Si te gusta: pnpm run edit ${id} --aprobar.`;
  if (res.kind === "ya-aprobada") return [`Los gráficos de este guion ya están aprobados. Para rehacerlos: pnpm run edit ${id} --pasada 4. Ojo: borra el plan, tu elección de gancho y el FINAL.mp4 con gráficos.`];
  if (res.kind === "ya-validada") return ["Los gráficos ya están listos y el plan no cambió.", video];
  const r = res.resumen;
  if (res.kind === "plan" || res.kind === "plan-pendiente") {
    const lines = [
      ...r.ganchos.map((g, k) => `Gancho ${k + 1}: ${g.texto} · ${sec(g.inicio)}–${sec(g.fin)} s`),
      ...r.cifras.map((c) => `Cifra: ${c.valor} ${c.unidad} · ${sec(c.inicio)}–${sec(c.fin)} s`),
    ];
    if (!r.claude) lines.push("Claude no respondió, así que el plan solo trae las cifras que dijiste (sin gancho).");
    if (lines.length === 0) lines.push("No encontré un gancho ni cifras que mostrar en esta toma.");
    for (const a of r.avisos) lines.push(`Aviso: ${a}`);
    lines.push(r.ganchos.length > 1 ? eligeGancho(id) : `Revisa el plan y apruébalo: pnpm run edit ${id} --aprobar (o edita plan-graficos.json antes).`);
    return lines;
  }
  const d = res.resumen;
  const n = d.cifras.length + (d.ganchos.length > 0 ? 1 : 0);
  const lines = [`Puse ${n} ${n === 1 ? "gráfico" : "gráficos"}.`];
  if (d.ocultas > 0) lines.push(`Quité ${d.ocultas} ${d.ocultas === 1 ? "subtítulo que repetía" : "subtítulos que repetían"} un gráfico.`);
  for (const a of d.avisos) lines.push(`Aviso: ${a}`);
  if (d.critico.veredicto === "corregir") lines.push("Claude revisó los cuadros y sugiere corregir:", ...d.critico.lineas.map((l) => `- ${l}`));
  else if (d.critico.veredicto === "ok") lines.push("Claude revisó los cuadros y no vio problemas.", ...d.critico.lineas.map((l) => `- ${l}`));
  else if (d.critico.lineas.length > 0) lines.push("Preguntas para mirar la hoja:", ...d.critico.lineas.map((l) => `- ${l}`));
  if (d.critico.hoja) lines.push(`Hoja de cuadros: ${d.critico.hoja}`);
  if (d.ganchos.length > 1) lines.push(`Para probar otro gancho sin pedir un plan nuevo: pnpm run edit ${id} --gancho N (del 1 al ${d.ganchos.length}).`);
  lines.push(video);
  return lines;
}

/** A number the Spanish way: decimal comma, a real minus sign, no «,0». */
export const num1 = (n: number): string => {
  const r = Math.round(n * 10) / 10;
  const abs = Math.abs(r);
  const text = Number.isInteger(abs) ? String(abs) : abs.toFixed(1).replace(".", ",");
  return r < 0 ? `−${text}` : text;
};

const reloj = (t: number) => {
  const m = Math.floor(t / 60);
  const rest = t - m * 60;
  return `${m}:${rest < 10 ? "0" : ""}${rest.toFixed(1).replace(".", ",")}`;
};

const SONIDO_DE: Record<string, string> = { "salida-gancho": "whoosh (salida del gancho)", corte: "whoosh (corte)", "entrada-cifra": "golpe (cifra)" };

/** The lines printed after `runSoundPass`. */
export function describeSoundResult(res: SoundPassResult, id: string): string[] {
  const video = join(res.dir, "sonorizado.mp4");
  if (res.kind === "ya-aprobada") return [`El sonido de este guion ya está aprobado. Para rehacerlo: pnpm run edit ${id} --pasada 5. Tu FINAL.mp4 vuelve al video con gráficos mientras tanto.`];
  if (res.kind === "ya-validada") return ["El sonido ya está listo y el plan no cambió.", `Video: ${video}. Si te gusta: pnpm run edit ${id} --aprobar.`];
  const r = res.resumen;
  const n = r.eventos.length;
  const lines = [n === 0 ? "No puse efectos." : `Puse ${n} ${n === 1 ? "efecto" : "efectos"}: ${r.eventos.map((e) => `${reloj(e.t)} ${SONIDO_DE[e.tipo] ?? e.tipo}`).join(", ")}.`];
  const queda = `Se queda así hasta que la cambies; para volver a la de tu estilo: --musica ${MUSICA_DEL_ESTILO}`;
  if (r.musica.fuente === "propia" && r.musica.elegidaCon === "--musica") lines.push(`Música: la tuya (${basename(r.musica.archivo ?? "")}), la que elegiste con --musica. ${queda}`);
  else if (r.musica.fuente === "propia") lines.push(`Música: la de tu carpeta (${basename(r.musica.archivo ?? "")})`);
  else if (r.musica.fuente === "sintetizada") lines.push(`Música: la base propia a ${r.musica.bpm ?? ""} BPM`);
  else if (r.musica.elegidaCon === "--sin-musica") lines.push(`Sin música, como elegiste con --sin-musica. ${queda}`);
  else lines.push("Sin música");
  const pedido = r.master ?? { lufs: -14, picoMaxDb: -1.5 };
  lines.push(`Voz: ${num1(r.vozLufs)} LUFS`);
  lines.push(`Máster: ${num1(r.final.i)} LUFS y pico ${num1(r.final.tp)} dB (pedido: ${num1(pedido.lufs)} y menos de ${num1(pedido.picoMaxDb)})`);
  for (const a of r.avisos) lines.push(`Aviso: ${a}`);
  lines.push(`Video: ${video}`);
  if (r.cumple) lines.push(`Escúchalo. Si te gusta: pnpm run edit ${id} --aprobar`);
  else {
    lines.push("El sonido no cumple lo que pide el máster, así que no se puede aprobar:", ...r.motivos.map((m) => `- ${m}`));
    lines.push(`Rehazlo con pnpm run edit ${id} --pasada 5.`);
  }
  return lines;
}
