/**
 * Arnés de audio: la prueba contra el eco y la voz duplicada. Mira la mezcla final en PCM (antes de codificar) y
 * dice, chequeo por chequeo, si algo anda mal y en qué segundo. Portado de `arnes_audio.py` (autocorrelación
 * blanqueada) más tres chequeos nuevos que miran el residuo = mezcla − g·voz. Sin dependencias: trae su propia FFT.
 *
 * - residuo: ganancia g por mínimos cuadrados, ajustada cada 50 ms (el máster puede mover la ganancia), y r = mezcla − g(t)·voz.
 * - soloEfectos: fuera de las ventanas de los efectos (±0,4 s) el residuo está por debajo de −50 dBFS.
 * - parecidoConVoz: el residuo no se parece a la voz con ningún retardo de ±30 s (correlación < 0,15).
 * - eco: autocorrelación blanqueada con retardos de 25 a 900 ms.
 * - vacios: ningún tramo sin voz de más de 0,45 s.
 */
import { readFile } from "node:fs/promises";
import { parseWav16Channels } from "./audio.ts";
import { CUT_DEFAULTS } from "./params.ts";
import type { PcmInfo } from "./sound-render.ts";
import { SAMPLE_RATE } from "./sound-dsp.ts";

export interface Chequeo {
  nombre: string;
  ok: boolean;
  detalle: string;
  segundo?: number;
}
export interface ArnesResultado {
  ok: boolean;
  chequeos: Chequeo[];
}
export type EventoPcm = PcmInfo["eventos"][number];

export const UMBRALES = {
  /** Lo más alto que puede sonar el residuo fuera de los efectos (dBFS, RMS de ventanas de 50 ms). */
  soloEfectosDb: -50,
  /** Margen alrededor de cada efecto (s). */
  margenEfectoS: 0.4,
  /** Correlación normalizada máxima del residuo contra la voz. */
  parecidoMax: 0.15,
  /** Rango de retardos que se busca (s) y retardo mínimo (por debajo está el desajuste de ganancia, no un eco). */
  parecidoBuscaS: 30,
  parecidoMinMs: 60,
  /**
   * Bloque (s) en el que se ajusta la ganancia del máster. Un limitador de picos (ataque 1 ms, suelta 20 ms) mueve la ganancia en milisegundos:
   * con bloques de 50 ms el residuo de una voz limpia quedaba en −24 dBFS (con la mezcla alineada). Con 0,5 ms baja de −50. Un eco no es una ganancia:
   * es otra copia retrasada, y sigue fallando (probado con la voz real y con ecos de 28 a 120 ms).
   */
  bloqueGananciaS: 0.0005,
  /** Eco: retardos de 25 a 900 ms, pico mínimo 0,07 (≈ eco de −23 dB), tramos de 8 s. */
  ecoMinMs: 25,
  /** Most a limiter's look-ahead can delay the mix. Under `ecoMinMs` on purpose: a doubled voice of 25 ms or more must reach the echo check, never be aligned away. */
  alinearMaxMs: 12,
  ecoMaxMs: 900,
  ecoPisoMin: 0.07,
  ecoTramoS: 8,
  /** Vacíos: ventana, nivel de ruido y largo máximo vienen de los parámetros de corte. */
  vacioMaxS: CUT_DEFAULTS.vacioMaxS,
  vacioRuidoDb: CUT_DEFAULTS.noiseDb,
  vacioVentanaMs: CUT_DEFAULTS.windowMs,
};

const DECIMADO_HZ = 8000;
/** Taps of the windowed-sinc that moves the mix by a fraction of a sample. */
const SINC_TAPS = 24;
const fmt = (n: number, d = 1) => n.toFixed(d).replace(".", ",");

export class ArnesFalloError extends Error {
  chequeos: Chequeo[];
  constructor(fallidos: Chequeo[]) {
    const lista = fallidos.map((c) => `«${c.nombre}»${c.segundo !== undefined ? ` en el segundo ${fmt(c.segundo)}` : ""}: ${c.detalle}`).join("; ");
    super(`El sonido no pasó la prueba contra el eco y la voz duplicada: ${lista}. No lo apruebes; rehazlo con --pasada 5 o revisa los cortes.`);
    this.name = "ArnesFalloError";
    this.chequeos = fallidos;
  }
}

// ---------------------------------------------------------------------------------------------- FFT (radix-2)

const tablas = new Map<number, { cos: Float64Array; sin: Float64Array }>();
function tabla(n: number) {
  let t = tablas.get(n);
  if (!t) {
    const cos = new Float64Array(n / 2);
    const sin = new Float64Array(n / 2);
    for (let k = 0; k < n / 2; k++) {
      cos[k] = Math.cos((2 * Math.PI * k) / n);
      sin[k] = Math.sin((2 * Math.PI * k) / n);
    }
    t = { cos, sin };
    tablas.set(n, t);
  }
  return t;
}

/** In-place complex FFT; the inverse is scaled by 1/n. `re.length` must be a power of two. */
export function fft(re: Float64Array, im: Float64Array, inversa = false): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      const a = re[i]!;
      re[i] = re[j]!;
      re[j] = a;
      const b = im[i]!;
      im[i] = im[j]!;
      im[j] = b;
    }
  }
  const { cos, sin } = tabla(n);
  const signo = inversa ? 1 : -1;
  for (let len = 2; len <= n; len <<= 1) {
    const half = len >> 1;
    const paso = n / len;
    for (let i = 0; i < n; i += len) {
      for (let k = 0; k < half; k++) {
        const wr = cos[k * paso]!;
        const wi = signo * sin[k * paso]!;
        const a = i + k;
        const b = a + half;
        const xr = re[b]! * wr - im[b]! * wi;
        const xi = re[b]! * wi + im[b]! * wr;
        re[b] = re[a]! - xr;
        im[b] = im[a]! - xi;
        re[a]! += xr;
        im[a]! += xi;
      }
    }
  }
  if (inversa) {
    for (let i = 0; i < n; i++) {
      re[i]! /= n;
      im[i]! /= n;
    }
  }
}

const potencia2 = (n: number) => {
  let p = 1;
  while (p < n) p <<= 1;
  return p;
};

/** Mean of blocks: a cheap low-pass + decimation from 48 kHz to 8 kHz. */
export function decimar(x: Float32Array, sr = SAMPLE_RATE): Float64Array {
  const f = Math.max(1, Math.round(sr / DECIMADO_HZ));
  const y = new Float64Array(Math.floor(x.length / f));
  for (let i = 0; i < y.length; i++) {
    let s = 0;
    for (let j = 0; j < f; j++) s += x[i * f + j]!;
    y[i] = s / f;
  }
  return y;
}

// ------------------------------------------------------------------------------------------------ chequeos

/**
 * The gain of the master at every sample: least squares per 50 ms block (`g = <m,v>/<v,v>`), blocks without voice take
 * the nearest block that has it, and between block centres the gain is interpolated linearly. A limiter or a dynamic
 * loudnorm moves the gain slowly; fitting one number for the whole video would leave `(g(t) − g)·voz` in the residue
 * and that correlates with the voice. A real echo is not a gain: it is a delayed copy, so the fit cannot absorb it.
 */
export function gananciaLocal(mezcla: Float32Array, voz: Float32Array): Float32Array {
  const n = Math.min(mezcla.length, voz.length);
  const w = Math.max(1, Math.round(UMBRALES.bloqueGananciaS * SAMPLE_RATE));
  const bloques = Math.max(1, Math.ceil(n / w));
  const mv = new Float64Array(bloques);
  const vv = new Float64Array(bloques);
  for (let i = 0; i < n; i++) {
    const k = Math.floor(i / w);
    mv[k]! += mezcla[i]! * voz[i]!;
    vv[k]! += voz[i]! * voz[i]!;
  }
  let vvTotal = 0;
  for (const e of vv) vvTotal += e;
  const piso = (vvTotal / bloques) * 1e-3;
  const g = new Float64Array(bloques).fill(NaN);
  for (let k = 0; k < bloques; k++) if (vv[k]! > piso && vv[k]! > 0) g[k] = mv[k]! / vv[k]!;
  // Blocks with no voice: the nearest block with a gain (their residue does not depend on it, the voice is silent).
  let ultimo = NaN;
  const izq = new Float64Array(bloques);
  for (let k = 0; k < bloques; k++) {
    if (!Number.isNaN(g[k]!)) ultimo = g[k]!;
    izq[k] = ultimo;
  }
  ultimo = NaN;
  for (let k = bloques - 1; k >= 0; k--) {
    if (!Number.isNaN(g[k]!)) ultimo = g[k]!;
    if (Number.isNaN(g[k]!)) g[k] = Number.isNaN(izq[k]!) ? (Number.isNaN(ultimo) ? 0 : ultimo) : izq[k]!;
  }
  const y = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = (i + 0.5) / w - 0.5;
    const k0 = Math.max(0, Math.min(bloques - 1, Math.floor(x)));
    const k1 = Math.min(bloques - 1, k0 + 1);
    const f = Math.max(0, Math.min(1, x - k0));
    y[i] = g[k0]! * (1 - f) + g[k1]! * f;
  }
  return y;
}

/**
 * The master (its limiter looks ahead) can delay the mix a few milliseconds against the voice stem. A few ms is a whole phase of a
 * high voice: the residue would hold the voice itself and look like a duplicate. The delay is found on the loudest second of the
 * voice (up to ±12 ms, below the 25 ms where an echo starts, sample by sample) and the mix is moved back by it; a real echo (60 ms and more) is a second copy and stays.
 */
export function alinear(mezcla: Float32Array, voz: Float32Array): { mezcla: Float32Array; retrasoMs: number } {
  const n = Math.min(mezcla.length, voz.length);
  const w = SAMPLE_RATE;
  if (n < 3 * w) return { mezcla, retrasoMs: 0 };
  let mejorA = 0;
  let mejorE = -1;
  for (let a = 0; a + w <= n - w; a += w >> 1) {
    let e = 0;
    for (let i = a; i < a + w; i += 4) e += voz[i]! * voz[i]!;
    if (e > mejorE) {
      mejorE = e;
      mejorA = a;
    }
  }
  const max = Math.round((UMBRALES.alinearMaxMs / 1000) * SAMPLE_RATE);
  let mejorLag = 0;
  let mejorC = -Infinity;
  let cero = 0;
  for (let lag = -max; lag <= max; lag++) {
    let c = 0;
    for (let i = Math.max(mejorA, max); i < Math.min(mejorA + w, n - max); i += 2) c += mezcla[i + lag]! * voz[i]!;
    if (lag === 0) cero = c;
    if (c > mejorC) {
      mejorC = c;
      mejorLag = lag;
    }
  }
  // Only a clear gain in alignment moves anything.
  if (mejorLag === 0 || mejorC < cero * 1.05 + 1e-12) return { mezcla, retrasoMs: 0 };
  // The limiter's resampling delays by a fraction of a sample: a whole-sample shift leaves the voice's own slope in the residue
  // (−17 dB under the voice, enough to fail «solo efectos» on a clean master). The peak is refined between samples and the mix moved by that exact amount.
  const corr = (lag: number) => {
    let c = 0;
    for (let i = Math.max(mejorA, max + 2); i < Math.min(mejorA + w, n - max - 2); i++) c += mezcla[i + lag]! * voz[i]!;
    return c;
  };
  const cm = corr(mejorLag - 1);
  const c0 = corr(mejorLag);
  const cp = corr(mejorLag + 1);
  const den = cm - 2 * c0 + cp;
  const frac = den < 0 ? Math.max(-0.5, Math.min(0.5, (0.5 * (cm - cp)) / den)) : 0;
  const retraso = mejorLag + frac;
  const y = new Float32Array(mezcla.length);
  const base = Math.floor(retraso);
  const f = retraso - base;
  const mitad = SINC_TAPS / 2;
  const h = new Float64Array(SINC_TAPS);
  let suma = 0;
  for (let k = 0; k < SINC_TAPS; k++) {
    const x = k - mitad + 1 - f;
    const sinc = Math.abs(x) < 1e-12 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x);
    h[k] = sinc * (0.5 + 0.5 * Math.cos((Math.PI * x) / mitad));
    suma += h[k]!;
  }
  for (let k = 0; k < SINC_TAPS; k++) h[k]! /= suma;
  for (let i = 0; i < y.length; i++) {
    let acc = 0;
    for (let k = 0; k < SINC_TAPS; k++) acc += (mezcla[i + base + k - mitad + 1] ?? 0) * h[k]!;
    y[i] = acc;
  }
  return { mezcla: y, retrasoMs: (retraso * 1000) / SAMPLE_RATE };
}

/** Overall gain by least squares and the residue `r = mezcla − g(t)·voz` with the gain fitted per 50 ms block (both cut to the shorter one). */
export function residuo(mezcla: Float32Array, voz: Float32Array): { ganancia: number; residuo: Float32Array } {
  const n = Math.min(mezcla.length, voz.length);
  let mv = 0;
  let vv = 0;
  for (let i = 0; i < n; i++) {
    mv += mezcla[i]! * voz[i]!;
    vv += voz[i]! * voz[i]!;
  }
  const ganancia = vv > 0 ? mv / vv : 0;
  const g = gananciaLocal(mezcla, voz);
  const r = new Float32Array(n);
  for (let i = 0; i < n; i++) r[i] = mezcla[i]! - g[i]! * voz[i]!;
  return { ganancia, residuo: r };
}

/** Same with a music stem: `m ≈ a·voz + b·música` by least squares; `sinMusica = m − b·música` keeps voice + whatever is wrong. */
export function residuoConMusica(mezcla: Float32Array, voz: Float32Array, musica: Float32Array): { ganancia: number; residuo: Float32Array; sinMusica: Float32Array } {
  const n = Math.min(mezcla.length, voz.length, musica.length);
  let vv = 0;
  let uu = 0;
  let vu = 0;
  let mv = 0;
  let mu = 0;
  for (let i = 0; i < n; i++) {
    const m = mezcla[i]!;
    const v = voz[i]!;
    const u = musica[i]!;
    vv += v * v;
    uu += u * u;
    vu += v * u;
    mv += m * v;
    mu += m * u;
  }
  const det = vv * uu - vu * vu;
  const a = Math.abs(det) > 1e-18 ? (mv * uu - mu * vu) / det : vv > 0 ? mv / vv : 0;
  const b = Math.abs(det) > 1e-18 ? (mu * vv - mv * vu) / det : 0;
  const sin = new Float32Array(n);
  for (let i = 0; i < n; i++) sin[i] = mezcla[i]! - b * musica[i]!;
  // The music share is one number (the music is not touched by the master's gain moves the way the voice is); the voice's gain is fitted per block.
  return { ganancia: a, residuo: residuo(sin, voz).residuo, sinMusica: sin };
}

/** Outside the effects' windows (±0,4 s) the residue must stay under −50 dBFS (RMS per 50 ms). */
export function soloEfectos(r: Float32Array, eventos: Pick<EventoPcm, "inicioS" | "duracionS">[]): Chequeo {
  const nombre = "solo efectos";
  const w = Math.round(0.05 * SAMPLE_RATE);
  const zonas = eventos.map((e) => [e.inicioS - UMBRALES.margenEfectoS, e.inicioS + e.duracionS + UMBRALES.margenEfectoS] as const);
  let peor = -Infinity;
  let en = 0;
  for (let a = 0; a + w <= r.length; a += w) {
    const t0 = a / SAMPLE_RATE;
    const t1 = (a + w) / SAMPLE_RATE;
    if (zonas.some(([z0, z1]) => t0 < z1 && t1 > z0)) continue;
    let e = 0;
    for (let i = a; i < a + w; i++) e += r[i]! * r[i]!;
    const db = 10 * Math.log10(e / w + 1e-12);
    if (db > peor) {
      peor = db;
      en = t0;
    }
  }
  if (peor === -Infinity) return { nombre, ok: true, detalle: "no hay tramos fuera de los efectos" };
  const ok = peor < UMBRALES.soloEfectosDb;
  return { nombre, ok, detalle: `lo más alto fuera de los efectos: ${fmt(peor)} dBFS (límite ${UMBRALES.soloEfectosDb})`, ...(ok ? {} : { segundo: en }) };
}

/** Max normalised cross-correlation of the residue against the voice at any lag within ±30 s (FFT at 8 kHz). */
export function parecidoConVoz(r: Float32Array, voz: Float32Array): Chequeo {
  const nombre = "parecido con la voz";
  const a = decimar(r);
  const b = decimar(voz);
  let ea = 0;
  let eb = 0;
  for (const v of a) ea += v * v;
  for (const v of b) eb += v * v;
  const norma = Math.sqrt(ea * eb);
  if (norma < 1e-9) return { nombre, ok: true, detalle: "el residuo no tiene energía" };
  const N = potencia2(a.length + b.length);
  const ar = new Float64Array(N);
  const ai = new Float64Array(N);
  const br = new Float64Array(N);
  const bi = new Float64Array(N);
  ar.set(a);
  br.set(b);
  fft(ar, ai);
  fft(br, bi);
  for (let k = 0; k < N; k++) {
    const x = ar[k]! * br[k]! + ai[k]! * bi[k]!;
    const y = ai[k]! * br[k]! - ar[k]! * bi[k]!;
    ar[k] = x;
    ai[k] = y;
  }
  fft(ar, ai, true);
  const maxLag = Math.min(Math.floor(UMBRALES.parecidoBuscaS * DECIMADO_HZ), N / 2 - 1);
  const minLag = Math.round((UMBRALES.parecidoMinMs * DECIMADO_HZ) / 1000);
  let mejor = -Infinity;
  let lagMejor = 0;
  for (let l = minLag; l <= maxLag; l++) {
    for (const lag of [l, -l]) {
      const c = ar[lag >= 0 ? lag : N + lag]! / norma;
      if (c > mejor) {
        mejor = c;
        lagMejor = lag;
      }
    }
  }
  const ok = mejor < UMBRALES.parecidoMax;
  return { nombre, ok, detalle: `se parece a la voz ${fmt(mejor, 2)} con ${fmt(lagMejor / DECIMADO_HZ, 2)} s de retardo (límite ${fmt(UMBRALES.parecidoMax, 2)})` };
}

interface PicoEco {
  retardoMs: number;
  altura: number;
  umbral: number;
  /** The whitened autocorrelation over the searched delays (index 0 is the minimum delay). */
  curva: Float64Array;
}

/** Whitened autocorrelation of one stretch (8 kHz): an echo of gain g at delay d leaves a peak ≈ g at d. */
function ecoDeTramo(x: Float64Array): PicoEco {
  const n = x.length;
  const N = potencia2(2 * n);
  const re = new Float64Array(N);
  const im = new Float64Array(N);
  for (let i = 0; i < n; i++) re[i] = x[i]! * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1)));
  fft(re, im);
  const m = N / 2;
  const P = new Float64Array(m + 1);
  for (let j = 0; j <= m; j++) P[j] = re[j]! * re[j]! + im[j]! * im[j]!;
  // Smooth the spectrum (2001 bins) to drop timbre and pitch and keep the ripple an echo produces.
  const k = 2001;
  const medio = (k - 1) / 2;
  const acum = new Float64Array(m + 2);
  for (let j = 0; j <= m; j++) acum[j + 1] = acum[j]! + P[j]!;
  const Q = new Float64Array(m + 1);
  for (let j = 0; j <= m; j++) {
    const env = (acum[Math.min(m, j + medio) + 1]! - acum[Math.max(0, j - medio)]!) / k + 1e-12;
    Q[j] = P[j]! / env;
  }
  for (let j = 0; j < N; j++) {
    re[j] = Q[j <= m ? j : N - j]!;
    im[j] = 0;
  }
  fft(re, im, true);
  const lo = Math.round((UMBRALES.ecoMinMs * DECIMADO_HZ) / 1000);
  const hi = Math.min(Math.round((UMBRALES.ecoMaxMs * DECIMADO_HZ) / 1000), n - 1);
  const seg = new Float64Array(hi - lo);
  let pico = -Infinity;
  let iPico = 0;
  for (let i = 0; i < seg.length; i++) {
    seg[i] = re[lo + i]! / re[0]!;
    if (seg[i]! > pico) {
      pico = seg[i]!;
      iPico = i;
    }
  }
  const abs = Float64Array.from(seg, Math.abs).sort();
  const mediana = abs[abs.length >> 1]!;
  return { retardoMs: ((lo + iPico) * 1000) / DECIMADO_HZ, altura: pico, umbral: Math.max(mediana * 6 + 0.01, UMBRALES.ecoPisoMin), curva: seg };
}

/** The echo peak of every 8 s stretch with sound in it. */
function ecoPorTramos(x: Float32Array): { segundo: number; pico: PicoEco }[] {
  const d = decimar(x);
  const w = UMBRALES.ecoTramoS * DECIMADO_HZ;
  const out: { segundo: number; pico: PicoEco }[] = [];
  for (let a = 0; a < Math.max(1, d.length - w / 2); a += w) {
    const t = d.subarray(a, a + w);
    if (t.length < 2 * DECIMADO_HZ) continue;
    let s = 0;
    let s2 = 0;
    for (const v of t) {
      s += v;
      s2 += v * v;
    }
    const std = Math.sqrt(Math.max(0, s2 / t.length - (s / t.length) ** 2));
    if (std < 1e-3) continue;
    out.push({ segundo: a / DECIMADO_HZ, pico: ecoDeTramo(t) });
  }
  return out;
}

/**
 * With `voz` (the voice as it was before the mix) the echo the voice already has is taken out, stretch by stretch and delay by delay:
 * a person recorded in a bare room (or a compressed file) has "echo" of their own, and only what the mix added counts.
 */
export function eco(señal: Float32Array, voz?: Float32Array): Chequeo {
  const nombre = "eco";
  const tramos = ecoPorTramos(señal);
  if (tramos.length === 0) return { nombre, ok: true, detalle: "no hay audio suficiente para medir el eco" };
  const propios = voz ? ecoPorTramos(voz) : [];
  const añadido = (t: { segundo: number; pico: PicoEco }): PicoEco => {
    const base = propios.find((p) => Math.abs(p.segundo - t.segundo) < 0.5)?.pico.curva;
    if (!base || base.length !== t.pico.curva.length) return t.pico;
    let altura = -Infinity;
    let iPico = 0;
    for (let i = 0; i < base.length; i++) {
      const v = t.pico.curva[i]! - base[i]!;
      if (v > altura) {
        altura = v;
        iPico = i;
      }
    }
    const lo = Math.round((UMBRALES.ecoMinMs * DECIMADO_HZ) / 1000);
    return { ...t.pico, altura, retardoMs: ((lo + iPico) * 1000) / DECIMADO_HZ };
  };
  const medidos = tramos.map((t) => ({ segundo: t.segundo, pico: añadido(t) }));
  const peor = medidos.reduce((x, y) => (y.pico.altura - y.pico.umbral > x.pico.altura - x.pico.umbral ? y : x));
  const ok = peor.pico.altura <= peor.pico.umbral;
  const d = `pico ${fmt(peor.pico.altura, 3)} a ${fmt(peor.pico.retardoMs, 0)} ms (umbral ${fmt(peor.pico.umbral, 3)})`;
  return { nombre, ok, detalle: d, ...(ok ? {} : { segundo: peor.segundo }) };
}

/** No stretch of the voice without voice (windows under the noise level) longer than 0,45 s. */
export function vacios(vozEntera: Float32Array, /** Seconds at the end that are the closing card's tail: nobody speaks there on purpose, so they are not looked at. */ colaS = 0): Chequeo {
  const nombre = "vacíos";
  const voz = colaS > 0 ? vozEntera.subarray(0, Math.max(0, vozEntera.length - Math.round(colaS * SAMPLE_RATE))) : vozEntera;
  const w = Math.round((UMBRALES.vacioVentanaMs / 1000) * SAMPLE_RATE);
  const ws = UMBRALES.vacioVentanaMs / 1000;
  let ini = -1;
  let peor = 0;
  let peorIni = 0;
  const cerrar = (k: number) => {
    const largo = Math.min(k * ws, voz.length / SAMPLE_RATE) - ini * ws;
    if (largo > peor) {
      peor = largo;
      peorIni = ini * ws;
    }
    ini = -1;
  };
  const n = Math.ceil(voz.length / w);
  for (let k = 0; k < n; k++) {
    let e = 0;
    const b = Math.min(voz.length, (k + 1) * w);
    for (let i = k * w; i < b; i++) e += voz[i]! * voz[i]!;
    const db = 10 * Math.log10(e / Math.max(1, b - k * w) + 1e-12);
    if (db < UMBRALES.vacioRuidoDb) {
      if (ini < 0) ini = k;
    } else if (ini >= 0) cerrar(k);
  }
  if (ini >= 0) cerrar(n);
  const ok = peor <= UMBRALES.vacioMaxS + 1e-9;
  return { nombre, ok, detalle: `el tramo más largo sin voz dura ${fmt(peor, 2)} s (límite ${fmt(UMBRALES.vacioMaxS, 2)})`, ...(ok ? {} : { segundo: peorIni }) };
}

/** The detector tests itself: echoes put on purpose (−20 dB/120 ms, −14 dB/60 ms, −8 dB/300 ms) must be found. */
export function autoprueba(señal: Float32Array): Chequeo {
  const nombre = "autoprueba del detector";
  if (ecoPorTramos(señal).length === 0) return { nombre, ok: true, detalle: "no hay audio suficiente para probar el detector" };
  const fallos: string[] = [];
  for (const [db, ms] of [[-20, 120], [-14, 60], [-8, 300]] as const) {
    const g = 10 ** (db / 20);
    const d = Math.round((ms * SAMPLE_RATE) / 1000);
    const y = señal.slice();
    for (let i = d; i < y.length; i++) y[i]! += g * señal[i - d]!;
    const tramos = ecoPorTramos(y);
    const halladas = tramos.filter((t) => t.pico.altura > t.pico.umbral && Math.abs(t.pico.retardoMs - ms) < 3).length;
    if (halladas < Math.max(1, Math.floor(tramos.length / 2))) fallos.push(`${db} dB a ${ms} ms`);
  }
  return fallos.length === 0 ? { nombre, ok: true, detalle: "encontró los ecos puestos a propósito" } : { nombre, ok: false, detalle: `no encontró el eco de ${fallos.join(", ")}: no confíes en esta medición` };
}

// ------------------------------------------------------------------------------------------------- runner

async function leerMono(path: string): Promise<Float32Array> {
  const { sampleRate, channels } = parseWav16Channels(await readFile(path));
  if (sampleRate !== SAMPLE_RATE) throw new Error(`El arnés espera audio a ${SAMPLE_RATE} Hz y ${path} está a ${sampleRate} Hz.`);
  const n = channels[0]?.length ?? 0;
  const y = new Float32Array(n);
  for (const c of channels) for (let i = 0; i < n; i++) y[i]! += c[i]! / 32768 / channels.length;
  return y;
}

/**
 * Runs every check on the final PCM mix. With music the residue holds the music, so `solo efectos` is skipped; the rest
 * always run. A master that moves the gain (limiter, dynamic loudnorm) is handled by fitting the gain per block. When the
 * music stem is given, its share (found by least squares) is taken out before looking for echoes.
 * The detector tests itself on the clean voice, never on a mix, so tonal music cannot fail the self-test.
 */
export async function correrArnes(a: {
  mezclaWav: string;
  vozWav: string;
  eventos: Pick<EventoPcm, "inicioS" | "duracionS">[];
  conMusica: boolean;
  musicaWav?: string | null;
  /** Seconds of closing card at the end of the video (`colaCierreS` of `words.json`). */
  colaS?: number;
}): Promise<ArnesResultado> {
  const [mezclaBruta, voz] = await Promise.all([leerMono(a.mezclaWav), leerMono(a.vozWav)]);
  const mezcla = alinear(mezclaBruta, voz).mezcla;
  let r: Float32Array;
  let paraEco = mezcla;
  if (a.conMusica && a.musicaWav) {
    const con = residuoConMusica(mezcla, voz, await leerMono(a.musicaWav));
    r = con.residuo;
    paraEco = con.sinMusica;
  } else r = residuo(mezcla, voz).residuo;
  const chequeos: Chequeo[] = [autoprueba(voz)];
  if (a.conMusica) chequeos.push({ nombre: "solo efectos", ok: true, detalle: "se salta: hay música en la mezcla" });
  else chequeos.push(soloEfectos(r, a.eventos));
  chequeos.push(parecidoConVoz(r, voz), eco(paraEco, voz), vacios(voz, a.colaS ?? 0));
  return { ok: chequeos.every((c) => c.ok), chequeos };
}

export function tablaDeArnes(res: ArnesResultado): string[] {
  const ancho = Math.max(...res.chequeos.map((c) => c.nombre.length));
  return [
    ...res.chequeos.map((c) => `${c.ok ? "ok   " : "FALLA"}  ${c.nombre.padEnd(ancho)}  ${c.detalle}${c.segundo !== undefined ? ` (segundo ${fmt(c.segundo)})` : ""}`),
    res.ok ? "Resultado: el audio pasa todas las pruebas." : "Resultado: el audio NO pasa la prueba.",
  ];
}
