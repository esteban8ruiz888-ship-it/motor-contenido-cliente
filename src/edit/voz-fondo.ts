import type { Removal, Word } from "./schemas.ts";

/**
 * Speech that is not the presenter's: someone counting «dos, tres» behind the camera, a remark from the back of the room.
 * It is told apart with local signals only: inside a take the presenter is the voice most words are said at, and a phrase
 * said far below that level is somebody else (or the presenter not talking to the microphone). Those phrases are removed
 * by the cut plan, so they never become voice or captions. Whole takes of chatter are handled before, by `clasificarTomas`.
 */

/** Words further apart than this (seconds) belong to different phrases. */
export const FRASE_HUECO_S = 0.45;
/**
 * A phrase this many dB (or more) below the main voice of its take is background speech. La Pradera: the presenter's
 * phrases stay within 2,5 dB of each other (4,2 dB in the take she starts over); the aside and the countdown behind the
 * camera are 6,3 and 7,6 dB below. At 5 dB a line the presenter says softly was one step away from being dropped.
 */
export const FONDO_BAJO_DB = 6;
/**
 * A short remark (up to `FRASE_CORTA_PALABRAS` words) is background speech from this many dB: with another transcription
 * of the same footage the aside «¡Undo así!» measures 5,7 dB below. A whole sentence that much lower is still the presenter.
 */
export const FONDO_BAJO_CORTA_DB = 5;
export const FRASE_CORTA_PALABRAS = 3;
/** A take needs this many phrases for that threshold: with fewer there is no "level most of the take is said at". */
export const MIN_FRASES = 3;
/**
 * A take of only two phrases has one phrase to compare the other with, which says little: there, only speech far from
 * the microphone goes out (La Pradera: the «1, 2, 3» before a take said in one breath is 17 dB below the presenter).
 */
export const FONDO_BAJO_DOS_FRASES_DB = 12;
/** Under this level (dBFS) there is nothing to hear at all: that is a word stretched over silence, which the cut pass already handles. */
const PISO_DB = -70;
/** The rule never removes more than this share of a take's words: past that, the level is not telling voices apart. */
const MAX_FRACCION_TOMA = 0.5;
const VENTANA_S = 0.02;
const EPS = 1e-9;

const toDb = (potencia: number) => (potencia <= 0 ? -Infinity : 10 * Math.log10(potencia));

/**
 * How loud each word is said (dBFS): the upper quartile of the power of its 20 ms windows, so a word Whisper stretched
 * over a bit of silence still reads at the level of its voice.
 */
export function nivelesDePalabras(voz: Float32Array, sampleRate: number, palabras: readonly { inicio: number; fin: number }[]): number[] {
  const w = Math.max(1, Math.round(VENTANA_S * sampleRate));
  return palabras.map((p) => {
    const desde = Math.max(0, Math.round(p.inicio * sampleRate));
    const hasta = Math.min(voz.length, Math.round(p.fin * sampleRate));
    const potencias: number[] = [];
    for (let i = desde; i < hasta; i += w) {
      const fin = Math.min(hasta, i + w);
      let suma = 0;
      for (let j = i; j < fin; j++) suma += voz[j]! * voz[j]!;
      potencias.push(suma / (fin - i));
    }
    if (potencias.length === 0) return -Infinity;
    potencias.sort((x, y) => x - y);
    return toDb(potencias[Math.floor(0.75 * (potencias.length - 1))]!);
  });
}

export interface Frase {
  /** Indices (into the word list) of the first and last word. */
  desde: number;
  hasta: number;
  /** Mean level of its words (power mean weighted by how long each lasts), dBFS. */
  nivelDb: number;
}

/** Splits the words into phrases (a gap over `FRASE_HUECO_S`, or the edge of a take, starts a new one) and gives each its level. */
export function frasesConNivel(a: { palabras: readonly Word[]; nivelesDb: readonly number[]; tomas?: readonly { ini: number; fin: number }[] }): Frase[] {
  const tomaDe = (w: Word) => (a.tomas ? a.tomas.findIndex((t) => w.inicio >= t.ini - EPS && w.inicio < t.fin - EPS) : 0);
  const frases: Frase[] = [];
  let ini = 0;
  const cerrar = (fin: number) => {
    let potencia = 0;
    let largo = 0;
    for (let k = ini; k <= fin; k++) {
      const d = Math.max(1e-3, a.palabras[k]!.fin - a.palabras[k]!.inicio);
      const n = a.nivelesDb[k] ?? -Infinity;
      potencia += (Number.isFinite(n) ? 10 ** (n / 10) : 0) * d;
      largo += d;
    }
    frases.push({ desde: ini, hasta: fin, nivelDb: toDb(potencia / largo) });
  };
  for (let k = 1; k <= a.palabras.length; k++) {
    const prev = a.palabras[k - 1]!;
    const w = a.palabras[k];
    if (w === undefined || w.inicio - prev.fin > FRASE_HUECO_S || tomaDe(w) !== tomaDe(prev)) {
      cerrar(k - 1);
      ini = k;
    }
  }
  return frases;
}

/**
 * The phrases that are not the main voice, as removals for the cut plan (`tipo: "voz-de-fondo"`). Each take is judged
 * against its own main level (the level most of its words are said at), because the join brings every take to the same loudness.
 * The last phrase of the last take is never removed: it is the presenter's closing line, and people drop their voice at the end.
 */
export function vozDeFondo(a: { palabras: readonly Word[]; nivelesDb: readonly number[]; tomas?: readonly { ini: number; fin: number }[] }): Removal[] {
  if (a.palabras.length === 0) return [];
  const frases = frasesConNivel(a);
  const tomaDe = (f: Frase) => {
    const w = a.palabras[f.desde]!;
    return a.tomas ? a.tomas.findIndex((t) => w.inicio >= t.ini - EPS && w.inicio < t.fin - EPS) : 0;
  };
  const porToma = new Map<number, Frase[]>();
  for (const f of frases) porToma.set(tomaDe(f), [...(porToma.get(tomaDe(f)) ?? []), f]);
  const quitar: Removal[] = [];
  const cierre = frases[frases.length - 1];
  for (const grupo of porToma.values()) {
    const oibles = grupo.filter((f) => f.nivelDb > PISO_DB);
    if (oibles.length < 2) continue;
    const palabrasDe = (f: Frase) => f.hasta - f.desde + 1;
    const total = oibles.reduce((s, f) => s + palabrasDe(f), 0);
    // The level most words of the take are said at (median weighted by words).
    const orden = [...oibles].sort((x, y) => x.nivelDb - y.nivelDb);
    let acc = 0;
    let principal = orden[orden.length - 1]!.nivelDb;
    for (const f of orden) {
      acc += palabrasDe(f);
      if (acc >= total / 2) {
        principal = f.nivelDb;
        break;
      }
    }
    const umbral = (f: Frase) => (oibles.length < MIN_FRASES ? FONDO_BAJO_DOS_FRASES_DB : palabrasDe(f) <= FRASE_CORTA_PALABRAS ? FONDO_BAJO_CORTA_DB : FONDO_BAJO_DB);
    const bajas = oibles.filter((f) => f !== cierre && principal - f.nivelDb >= umbral(f));
    if (bajas.reduce((s, f) => s + palabrasDe(f), 0) > total * MAX_FRACCION_TOMA) continue;
    for (const f of bajas) {
      const texto = a.palabras.slice(f.desde, f.hasta + 1).map((w) => w.texto).join(" ");
      const db = (principal - f.nivelDb).toFixed(0);
      quitar.push({
        desde: a.palabras[f.desde]!.i,
        hasta: a.palabras[f.hasta]!.i,
        tipo: "voz-de-fondo",
        motivo: `Se oye ${db} dB más bajo que la voz principal, no es quien habla a la cámara: «${texto}»`.slice(0, 200),
      });
    }
  }
  return quitar.sort((x, y) => x.desde - y.desde);
}
