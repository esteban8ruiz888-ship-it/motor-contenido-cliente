/**
 * Transitions between the picture segments of the support-take render (see `apoyo-render.ts`). Ported from the client's
 * hand-made `segmentos.mjs`. Everything is counted in frames with `n`, never with `t`, so rounding of timestamps cannot
 * make a frame jump.
 *
 * Only a support take transitions; the return to the person is always a hard cut. `barrido` is a real horizontal sweep
 * (3 frames in, 2 frames out) with horizontal motion blur; `zoom` settles from 1.3× to 1× in 6 frames; `fundido` fades in
 * over 8 frames; `corte` adds nothing.
 */

export const TIPOS_TRANSICION = ["barrido", "corte", "zoom", "fundido"] as const;
export type TipoTransicion = (typeof TIPOS_TRANSICION)[number];

/** Pixels a support take drifts across its stretch, so it is never a still image. */
export const DERIVA_PX = 30;
export const BARRIDO_ENTRADA = 3;
export const BARRIDO_SALIDA = 2;
export const ZOOM_CUADROS = 6;
export const ZOOM_INICIAL = 1.3;
export const FUNDIDO_CUADROS = 8;
/** The whoosh starts this long before the cut it belongs to. */
export const WHOOSH_ADELANTO_S = 0.15;

export interface DimsTransicion {
  ancho: number;
  alto: number;
  /** Frames of the segment. */
  cuadros: number;
  /** Half of the horizontal room the zoomed support take leaves around the crop, in pixels. */
  cx: number;
  /** +1 or -1: alternates between support segments. */
  dir: 1 | -1;
}

/** The sigma of the blur at every frame of a sweep: 60/25/8 coming in, 25/60 going out, sharp in the middle. */
export const BARRIDO_MIN_CUADROS = 6;

/** Below `BARRIDO_MIN_CUADROS` the in and out sweeps would overlap, so a short segment is a plain cut (no blur). */
export function sigmasDeBarrido(cuadros: number): number[] {
  return Array.from({ length: cuadros }, (_, n) => {
    if (cuadros < BARRIDO_MIN_CUADROS) return 0;
    if (n === 0 || n === cuadros - 1) return 60;
    if (n === 1 || n === cuadros - 2) return 25;
    if (n === 2) return 8;
    return 0;
  });
}

/**
 * `x` is the crop's horizontal offset expression (it always carries the slow drift); `despues` is the filter chain
 * (empty, or ending in a comma) that goes after the crop and before the colour correction.
 */
export function filtroTransicion(tipo: TipoTransicion, d: DimsTransicion): { x: string; despues: string } {
  const { cx, dir, cuadros: N } = d;
  const deriva = `${DERIVA_PX}*n/${N}`;
  if (tipo === "barrido" && N >= BARRIDO_MIN_CUADROS) {
    const x = `${cx}+${dir}*(${cx}*max(0\\,1-n/${BARRIDO_ENTRADA})-${deriva}-${cx}*max(0\\,(n-${N - BARRIDO_ENTRADA})/${BARRIDO_SALIDA}))`;
    const despues =
      `gblur=sigma=60:sigmaV=0.01:enable='eq(n\\,0)+gte(n\\,${N - 1})',` +
      `gblur=sigma=25:sigmaV=0.01:enable='eq(n\\,1)+eq(n\\,${N - 2})',` +
      `gblur=sigma=8:sigmaV=0.01:enable='eq(n\\,2)',`;
    return { x, despues };
  }
  const x = `${cx}+${dir}*(-${deriva})`;
  if (tipo === "barrido") return { x, despues: "" };
  if (tipo === "zoom") {
    const f = `(1+${+(ZOOM_INICIAL - 1).toFixed(4)}*max(0\\,1-n/${ZOOM_CUADROS}))`;
    // Scaled up (never below the canvas) and cropped back to the centre, so it settles to exactly 1×.
    return { x, despues: `scale=w='trunc(${d.ancho}*${f}/2)*2':h='trunc(${d.alto}*${f}/2)*2':eval=frame,crop=${d.ancho}:${d.alto},` };
  }
  if (tipo === "fundido") return { x, despues: `fade=t=in:start_frame=0:nb_frames=${FUNDIDO_CUADROS},` };
  return { x, despues: "" };
}

export interface EventoTransicion {
  id: string;
  /** The cut: when the new picture appears. */
  t: number;
  /** When the whoosh's first sample goes (`t` minus the lead). */
  inicioS: number;
  sonido: "whoosh";
}

/**
 * One whoosh per picture change that lands on a support take, only for the types that move (`barrido`, `zoom`).
 * Wire these into the sound plan next to the cut events (`planSoundEvents`).
 */
export function eventosDeTransicion(
  fronteras: { cuadro: number; a: number }[],
  segs: { tipo: "persona" | "apoyo" }[],
  fps: number,
  tipo: TipoTransicion,
): EventoTransicion[] {
  if (tipo !== "barrido" && tipo !== "zoom") return [];
  return fronteras
    .filter((f) => segs[f.a]?.tipo === "apoyo")
    .map((f, k) => {
      const t = f.cuadro / fps;
      return { id: `transicion-${k + 1}`, t, inicioS: t - WHOOSH_ADELANTO_S, sonido: "whoosh" as const };
    });
}
