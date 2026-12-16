import type { EstiloVideo } from "../style.ts";

/** Rounds to milliseconds, so plans and HTML never carry floating-point noise. */
export const ms = (n: number): number => Math.round(n * 1000) / 1000;

export const clamp = (n: number, min: number, max: number): number => Math.min(Math.max(n, min), max);

/** Seconds as a person reads them: `1,5`, `3`, `2,25`. */
export const seg = (n: number): string => String(Math.round(n * 100) / 100).replace(".", ",");

/** Seconds as the composition writes them: always three decimals. */
export const s3 = (n: number): string => n.toFixed(3);

/** What one piece adds to the composition: its CSS rules, its clips and the font files it needs. */
export interface PiezaHtml {
  css: string[];
  clips: string;
  fuentes: { familia: string; archivo: string; peso: number; cursiva: boolean }[];
}

/** Entrance and exits of the graphics: CSS `@keyframes`, which HyperFrames seeks frame by frame. */
export const KF_POP = "@keyframes g-pop{from{opacity:0;transform:scale(0.8)}to{opacity:1;transform:scale(1)}}";
export const KF_WIPE = "@keyframes g-wipe{from{clip-path:inset(0 0 0 0)}to{clip-path:inset(0 0 0 100%)}}";
export const KF_FLASH = "@keyframes g-flash{0%{opacity:0}50%{opacity:1}100%{opacity:0}}";
export const KF_FADE = "@keyframes g-fade{from{opacity:1}to{opacity:0}}";

/** In-clip delay of something that appears when a word is said: its start, a little early, relative to the clip. */
export const delayFor = (wordStart: number, adelantoS: number, clipStart: number): number => Math.max(0, ms(wordStart - adelantoS - clipStart));

/** The share of the canvas width a line of text may use: wider than that, the font shrinks until it fits. */
export const ANCHO_TEXTO_REL = 0.88;
/** Below this size a line is not readable: a word that needs less is too wide for the screen. */
export const PX_PISO_TEXTO = 40;

/** Width in px a single line of text may use. */
export const anchoTextoPx = (e: EstiloVideo): number => e.lienzo.ancho * ANCHO_TEXTO_REL;

/** The biggest size at which `texto` fits on one line within `anchoTextoPx` (glyph width `anchoEm`, in em per character). */
export const pxQueCabe = (texto: string, anchoEm: number, e: EstiloVideo): number =>
  Math.floor(anchoTextoPx(e) / (Math.max(1, [...texto].length) * anchoEm));
