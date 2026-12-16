import type { GraphicsPlan } from "./graphics-plan.ts";
import type { PalabrasClavePieza } from "./piezas/palabras-clave.ts";
import { anchoTextoPx } from "./piezas/util.ts";
import type { RunProcess } from "./proc.ts";
import type { EstiloVideo } from "./style.ts";

/** Target WCAG contrast ratio for big display text, counting the shadow behind it. */
export const objetivoRatio = 3;
/** The colour the big line takes only as the very last resort (extreme brightness, after the soft glow). */
export const COLOR_SOBRE_CLARO = "#FFFFFF";

export type NivelContraste = "normal" | "fuerte" | "halo";

/**
 * How much of the picture's light the shadow of each level takes away right behind the glyphs (0–1). Estimates from the
 * shadows `sombraReforzada` draws: the style's own soft shadow, the stronger one, and the glow that hugs the letters.
 */
const COBERTURA: Record<NivelContraste, number> = { normal: 0.15, fuerte: 0.4, halo: 0.65 };

/** Relative luminance (WCAG) of a `#RRGGBB` colour. */
export function luminanciaRelativa(hex: string): number {
  const n = Number.parseInt(hex.slice(1, 7), 16);
  const c = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    const x = v / 255;
    return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * (c[0] as number) + 0.7152 * (c[1] as number) + 0.0722 * (c[2] as number);
}

/** WCAG contrast ratio between two relative luminances, in either order. */
export function ratioContraste(a: number, b: number): number {
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

/** The relative luminance of a grey measured as mean luma (0–1, gamma-encoded) of the picture. */
function luminanciaDeLuma(luma: number): number {
  const x = Math.min(1, Math.max(0, luma));
  return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
}

function aHsl(hex: string): { h: number; s: number; l: number } {
  const n = Number.parseInt(hex.slice(1, 7), 16);
  const r = ((n >> 16) & 255) / 255;
  const g = ((n >> 8) & 255) / 255;
  const b = (n & 255) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  if (d === 0) return { h: 0, s: 0, l };
  const s = d / (1 - Math.abs(2 * l - 1));
  const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return { h: ((h * 60) % 360 + 360) % 360, s, l };
}

function deHsl(h: number, s: number, l: number): string {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  const hex = (v: number) => Math.round((v + m) * 255).toString(16).padStart(2, "0");
  return `#${hex(r as number)}${hex(g as number)}${hex(b as number)}`.toUpperCase();
}

/** Hue (degrees) of a colour. */
export const tonoHsl = (hex: string): number => aHsl(hex).h;

/** The same hue at a lower lightness, and at least 0,8 saturated (it darkens, it does not wash out). */
export function oscurecerMismoTono(hex: string, luminosidad: number): string {
  const { h, s } = aHsl(hex);
  return deHsl(h, Math.min(1, Math.max(s, 0.8)), luminosidad);
}

/**
 * Pure decision by contrast ratio (not by a fixed luma): the first of these that reaches `objetivo` wins.
 * (a) the accent as it is, with the stronger soft shadow; (b) a darker variant of the SAME hue with that shadow;
 * (c) the soft glow that hugs the glyphs, with the accent, and only if even that falls short, white. Over a dark picture
 * the style's own shadow already reaches it and nothing changes.
 */
export function decidirContraste(luma: number, color: string, objetivo: number = objetivoRatio): { nivel: NivelContraste; color: string } {
  const fondo = luminanciaDeLuma(luma);
  const ratio = (c: string, n: NivelContraste) => ratioContraste(luminanciaRelativa(c), fondo * (1 - COBERTURA[n]));
  if (ratio(color, "normal") >= objetivo) return { nivel: "normal", color };
  if (ratio(color, "fuerte") >= objetivo) return { nivel: "fuerte", color };
  const l0 = aHsl(color).l;
  for (let l = l0 - 0.04; l >= 0.22; l -= 0.04) {
    const v = oscurecerMismoTono(color, l);
    // a darker line gains nothing from a dark shadow around it, so the variant is judged against the picture with only the style's own shadow
    if (ratio(v, "normal") >= objetivo) return { nivel: "fuerte", color: v };
  }
  if (ratio(color, "halo") >= objetivo) return { nivel: "halo", color };
  return { nivel: "halo", color: COLOR_SOBRE_CLARO };
}

export interface Region {
  x: number;
  y: number;
  w: number;
  h: number;
}

const par = (n: number): number => Math.max(2, Math.round(n / 2) * 2);

/** The rectangle the text of a keyword block covers: centred in the graphics zone, as wide as its widest line. */
export function regionDeBloque(p: PalabrasClavePieza, estilo: EstiloVideo): Region {
  const g = estilo.graficos.gancho;
  const alto = Math.min(g.zona.abajoPx - g.zona.arribaPx, p.lineas.reduce((a, l) => a + l.px * g.interlineaEm, 0));
  const ancho = Math.min(anchoTextoPx(estilo), Math.max(...p.lineas.map((l) => [...l.texto].length * l.px * g.anchoEm)));
  const w = Math.min(par(ancho), par(estilo.lienzo.ancho));
  const h = par(alto);
  const centro = (g.zona.arribaPx + g.zona.abajoPx) / 2;
  const y = Math.max(g.zona.arribaPx, Math.round(centro - h / 2));
  const x = Math.max(0, Math.round((estilo.lienzo.ancho - w) / 2));
  return { x, y: y + h > g.zona.abajoPx ? g.zona.abajoPx - h : y, w, h };
}

/** The mean luma (0–1) in ffmpeg's `signalstats` output (the first frame's YAVG); null when there is none. */
export function lumaDeSignalstats(salida: string): number | null {
  const m = /YAVG=([0-9.]+)/.exec(salida);
  if (!m) return null;
  const v = Number(m[1]);
  return Number.isFinite(v) ? Math.min(1, v / 255) : null;
}

/** Mean luma of a region of the base video at a time; null when it cannot be told. */
export type MuestreoLuma = (t: number, region: Region) => Promise<number | null>;

const MUESTRA_TIMEOUT_MS = 20_000;
const MUESTRA_CONCURRENCIA = 4;

/**
 * Wraps a sampler so one stuck grab cannot hold the pass (each call has its own time limit), at most `concurrencia`
 * run at once, and the failures are counted (an error, a timeout or "no answer") to tell the person once.
 */
export function muestreoVigilado(base: MuestreoLuma, o: { timeoutMs?: number; concurrencia?: number } = {}): { muestrear: MuestreoLuma; estado: () => { total: number; fallos: number } } {
  const limite = o.concurrencia ?? MUESTRA_CONCURRENCIA;
  const tiempo = o.timeoutMs ?? MUESTRA_TIMEOUT_MS;
  let vivas = 0;
  const cola: (() => void)[] = [];
  let total = 0;
  let fallos = 0;
  const turno = async () => {
    if (vivas >= limite) await new Promise<void>((r) => cola.push(r));
    vivas += 1;
  };
  const muestrear: MuestreoLuma = async (t, region) => {
    total += 1;
    await turno();
    let valor: number | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      valor = await Promise.race([base(t, region), new Promise<null>((r) => (timer = setTimeout(() => r(null), tiempo)))]);
    } catch {
      valor = null;
    } finally {
      if (timer) clearTimeout(timer);
      vivas -= 1;
      cola.shift()?.();
    }
    if (valor === null) fallos += 1;
    return valor;
  };
  return { muestrear, estado: () => ({ total, fallos }) };
}

/** One plain notice when more than half of the samples could not be taken. */
export function avisoDeMuestreo(e: { total: number; fallos: number }): string | null {
  if (e.total === 0 || e.fallos * 2 <= e.total) return null;
  return `No pude medir el brillo del fondo en ${e.fallos} de ${e.total} puntos, así que no pude comprobar bien si los textos se leen sobre las tomas claras. Mira el video con calma.`;
}

/** The real sampler: one ffmpeg frame grab per call, cropped to the region (cheap: one frame, no output file). */
export function muestreoFfmpeg(a: { run: RunProcess; ffmpegBin: string; video: string }): MuestreoLuma {
  return async (t, r) => {
    const { stdout, stderr } = await a.run(a.ffmpegBin, [
      "-nostdin", "-hide_banner", "-loglevel", "error",
      "-ss", t.toFixed(3), "-i", a.video,
      "-frames:v", "1",
      "-vf", `crop=${r.w}:${r.h}:${r.x}:${r.y},signalstats,metadata=mode=print:key=lavfi.signalstats.YAVG:file=-`,
      "-f", "null", "-",
    ], { timeoutMs: MUESTRA_TIMEOUT_MS });
    return lumaDeSignalstats(`${stdout}\n${stderr}`);
  };
}

const seg = (n: number): string => String(Math.round(n * 100) / 100).replace(".", ",");

/**
 * The contrast guard: for each keyword block, looks at the base video behind its text (one grab, halfway through the block)
 * and decides by contrast ratio how to keep the big line readable (see `decidirContraste`): the accent stays, with a stronger
 * shadow or a soft glow; its colour changes only as a darker shade of the same hue, or to white in the extreme. The small
 * white line is never touched. A grab that fails or says nothing leaves the block as it was. Returns a new plan.
 */
export async function aplicarContrasteAFondo(a: {
  plan: GraphicsPlan;
  estilo: EstiloVideo;
  muestrear: MuestreoLuma;
  objetivo?: number;
}): Promise<{ plan: GraphicsPlan; avisos: string[] }> {
  const avisos: string[] = [];
  const piezas: GraphicsPlan["piezas"] = [];
  // All the grabs start together (the sampler limits how many run at once); the blocks are then judged in order.
  const medidas = await Promise.all(
    a.plan.piezas.map((p) =>
      p.tipo !== "palabras-clave" ? Promise.resolve(null) : Promise.resolve(a.muestrear(Math.round(((p.inicio + p.fin) / 2) * 1000) / 1000, regionDeBloque(p, a.estilo))).catch(() => null),
    ),
  );
  for (const [k, p] of a.plan.piezas.entries()) {
    piezas.push(await (async () => {
      if (p.tipo !== "palabras-clave") return p;
      const luma: number | null = medidas[k] ?? null;
      if (luma === null) return p;
      // the strongest need among the coloured (big) lines decides the block's level; each line keeps or darkens its own colour
      let nivel: NivelContraste = "normal";
      const orden: Record<NivelContraste, number> = { normal: 0, fuerte: 1, halo: 2 };
      const lineas = p.lineas.map((l) => {
        if (l.chica) return l;
        const d = decidirContraste(luma as number, l.color, a.objetivo);
        if (orden[d.nivel] > orden[nivel]) nivel = d.nivel;
        return d.color === l.color ? l : { ...l, color: d.color };
      });
      if (nivel === "normal") return p;
      avisos.push(`La palabra clave «${p.lineas.map((l) => l.texto).join(" ")}» cae sobre un fondo claro (${seg(luma)}): ${nivel === "halo" ? "le puse un halo suave detrás de las letras" : "le subí la sombra"}.`);
      return { ...p, contraste: nivel, lineas };
    })());
  }
  return { plan: { ...a.plan, piezas }, avisos };
}

/** The strip of picture behind a caption: as wide as its text (about 0,6 em a letter), centred in the caption zone. */
export function regionDeSubtitulo(e: { texto: string; fontPx: number }, estilo: EstiloVideo): Region {
  const z = estilo.subtitulos.zona;
  const s = estilo.subtitulos.zonasSeguras;
  const maxW = estilo.lienzo.ancho - s.izquierdaPx - s.derechaPx;
  const w = Math.min(par(maxW), par([...e.texto].length * 0.6 * e.fontPx));
  const h = par(z.abajoPx - z.arribaPx);
  return { x: Math.max(0, Math.round((estilo.lienzo.ancho - w) / 2)), y: z.arribaPx, w, h };
}

/**
 * The same check for the small white captions, which also weaken over bright shots: one grab per caption (halfway through
 * it); the ones whose white text would not reach the target ratio with the style's own shadow get the stronger one.
 */
export async function aplicarContrasteASubtitulos(a: {
  eventos: { id: number; texto: string; inicio: number; fin: number; fontPx: number }[];
  estilo: EstiloVideo;
  muestrear: MuestreoLuma;
  objetivo?: number;
}): Promise<{ ids: number[] }> {
  const ids: number[] = [];
  const medidas = await Promise.all(a.eventos.map((e) => Promise.resolve(a.muestrear(Math.round(((e.inicio + e.fin) / 2) * 1000) / 1000, regionDeSubtitulo(e, a.estilo))).catch(() => null)));
  for (const [k, e] of a.eventos.entries()) {
    const luma = medidas[k] ?? null;
    if (luma !== null && decidirContraste(luma, a.estilo.subtitulos.color, a.objetivo).nivel !== "normal") ids.push(e.id);
  }
  return { ids };
}
