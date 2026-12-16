import { createHash } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { z } from "zod";
import { aplicarMarca, cargarMarca } from "../brand/marca-estilo.ts";
import { ANIMACION_DEFECTO, esAnimacionTexto, mensajeAnimacionDesconocida } from "./piezas/animaciones.ts";
import type { AnimacionTexto } from "./piezas/animaciones.ts";
import { TIPOS_TRANSICION } from "./transiciones.ts";

export const HexSchema = z.string().regex(/^#[0-9A-Fa-f]{6}$/, "tiene que ser un color como #FFFFFF");

const px = z.number().min(0);
const smallPx = z.number().min(0).max(80);

const SUPPORTED_FPS = [24, 25, 30, 60];

export const SombraSchema = z.object({ x: z.number(), y: z.number(), desenfoquePx: px, color: HexSchema, opacidad: z.number().min(0).max(1) });
/** A box behind the text: colour with its own opacity, padding and rounded corners. */
export const CajaSchema = z.object({ color: HexSchema, opacidad: z.number().min(0).max(1), padXPx: smallPx, padYPx: smallPx, radioPx: smallPx });
export const ContornoSchema = z.object({ color: HexSchema, anchoPx: z.number().min(0.5).max(24) });
/** The colour of the captions the plan marks as key (`clave`). `cifras`: a caption with a figure is marked by itself. */
export const AcentoSchema = z.object({ color: HexSchema, cifras: z.boolean().default(true) });
/** Phrase mode: how many words share a caption and the longest a caption stays. */
export const FraseSchema = z.object({ maxPalabras: z.number().int().min(1).max(6).default(3), maxS: z.number().min(0.3).max(6).default(2.5) });
export const ENTRADAS = ["ninguna", "aparecer", "subir", "pop"] as const;
export const EntradaSchema = z.object({ tipo: z.enum(ENTRADAS), duracionS: z.number().min(0.02).max(0.5) });

/**
 * The word being said stands out inside its phrase. «color»: it takes the colour while it is said. «relleno»: the words
 * start dimmed and fill in as they are said (karaoke). «pastilla»: a coloured pill behind it, with `texto` as its ink.
 */
export const PalabraActivaSchema = z.object({ modo: z.enum(["color", "relleno", "pastilla"]), color: HexSchema, texto: HexSchema.nullable().default(null) }).strict();
/** Phrase mode: the caption is drawn in two lines and the second one is the key line (its own colour, `escala` times bigger). */
export const DobleLineaSchema = z.object({ color: HexSchema, escala: z.number().min(1).max(2) }).strict();

const FRASE_DEFECTO = { maxPalabras: 3, maxS: 2.5 };

export const SubtitulosEstiloSchema = z
  .object({
    /** «palabra»: one word per caption. «frase»: short phrases of up to `frase.maxPalabras` words. */
    modo: z.enum(["palabra", "frase"]),
    tipografia: z
      .object({
        familia: z.string().min(1),
        archivo: z.string().min(1),
        peso: z.number().int().min(100).max(900),
        tamanoPx: z.number().min(24).max(160),
        minPx: z.number().min(16).max(160),
        letras: z.enum(["minusculas", "mayusculas", "original"]),
      })
      .refine((t) => t.minPx <= t.tamanoPx, { message: "minPx no puede ser mayor que tamanoPx", path: ["minPx"] }),
    color: HexSchema,
    sombra: SombraSchema.nullable(),
    caja: CajaSchema.nullable().default(null),
    acento: AcentoSchema.nullable().default(null),
    contorno: ContornoSchema.nullable().default(null),
    palabraActiva: PalabraActivaSchema.nullable().default(null),
    dobleLinea: DobleLineaSchema.nullable().default(null),
    frase: FraseSchema.default(FRASE_DEFECTO),
    zona: z.object({ arribaPx: px, abajoPx: z.number() }).refine((z0) => z0.abajoPx > z0.arribaPx, {
      message: "abajoPx tiene que ser mayor que arribaPx",
      path: ["abajoPx"],
    }),
    zonasSeguras: z.object({ arribaPx: px, abajoPx: px, izquierdaPx: px, derechaPx: px }),
    palabra: z
      .object({
        /** A word whose own time is shorter than this, and that is short, is shown next to its neighbour so it can be read. */
        legibleS: z.number().min(0.05).max(2).default(0.15),
        /** The longest a caption stays on screen. */
        maxS: z.number().min(0.1).max(5).default(0.6),
        adelantoS: z.number().min(0).max(0.2).default(0.03),
        /** The most words that can share a caption. */
        maxPorTrozo: z.number().int().min(1).max(3).default(2),
        /** Words with this many letters or fewer (punctuation not counted) are the only ones that can share a caption. */
        palabraCortaLetras: z.number().int().min(1).max(6).default(3),
        /** How long a caption stays after its voice ends (and the gap after which the next word starts a new phrase). */
        sostenS: z.number().min(0).max(1).default(0.15),
      })
      .refine((p) => p.maxS >= p.legibleS, { message: "maxS no puede ser menor que legibleS", path: ["maxS"] }),
    /** «ninguna»: the caption appears and disappears on its times. The others are CSS animations that HyperFrames seeks frame by frame. */
    entrada: EntradaSchema,
  })
  .strict();
export type SubtitulosEstilo = z.infer<typeof SubtitulosEstiloSchema>;

// ---------------------------------------------------------------------------------------------------------------------
// Graphics (pass 4): the numbers of the stacked hook and the giant figure. Every size, time, colour and zone lives here.
// ---------------------------------------------------------------------------------------------------------------------

/**
 * How far above the top safe zone a graphic zone may start. The first client's own rules put the hook band at 192 px
 * (10 % of the height) while the top safe zone is 220 px, so the two rules only agree with a small allowance.
 */
export const MARGEN_SEGURA_GRAFICOS_PX = 40;

/** An entrance curve: a CSS cubic-bezier. `y` stays between 0 and 1, so the text never bounces past its place. */
export const CurvaSchema = z.tuple([z.number(), z.number(), z.number(), z.number()]).superRefine((c, ctx) => {
  if (c[0] < 0 || c[0] > 1 || c[2] < 0 || c[2] > 1) ctx.addIssue({ code: "custom", message: "la curva de entrada necesita x entre 0 y 1" });
  if (c[1] < 0 || c[1] > 1 || c[3] < 0 || c[3] > 1) ctx.addIssue({ code: "custom", message: "la curva de entrada no puede rebotar (y entre 0 y 1)" });
});

export const FuenteGraficaSchema = z.object({
  familia: z.string().min(1),
  archivo: z.string().min(1),
  peso: z.number().int().min(100).max(900),
  cursiva: z.boolean().default(false),
});
export type FuenteGrafica = z.infer<typeof FuenteGraficaSchema>;

const rango = (min: number, max: number, entero = false) => {
  const n = entero ? z.number().int().min(min).max(max) : z.number().min(min).max(max);
  return z.object({ min: n, max: n }).refine((r) => r.min <= r.max, { message: "el mínimo no puede ser mayor que el máximo", path: ["min"] });
};
const ZonaGraficaSchema = z.object({ arribaPx: px, abajoPx: z.number() }).refine((z0) => z0.abajoPx > z0.arribaPx, {
  message: "abajoPx tiene que ser mayor que arribaPx",
  path: ["abajoPx"],
});

export const GanchoEstiloSchema = z
  .object({
    pesada: FuenteGraficaSchema,
    chica: FuenteGraficaSchema,
    letras: z.enum(["mayusculas", "minusculas", "original"]),
    espaciadoEm: z.number().min(-0.1).max(0.1),
    pesadaPx: rango(24, 400),
    chicaRel: rango(0.2, 1),
    interlineaEm: z.number().min(0.6).max(1.6),
    anchoEm: z.number().min(0.4).max(1.2),
    lineas: rango(1, 8, true),
    zona: ZonaGraficaSchema,
    empiezaAntesDeS: z.number().min(0).max(30),
    armadoS: rango(0, 10),
    duracionS: rango(0.2, 20),
    sostenS: z.number().min(0).max(5),
    opciones: rango(1, 5, true),
  })
  .strict();
export type GanchoEstilo = z.infer<typeof GanchoEstiloSchema>;

export const CifraEstiloSchema = z
  .object({
    pesada: FuenteGraficaSchema,
    tamanoPx: rango(24, 600),
    unidadRel: z.number().min(0.1).max(0.5),
    anchoEm: z.number().min(0.4).max(1.2),
    interlineaEm: z.number().min(0.6).max(1.6),
    zona: ZonaGraficaSchema,
    duracionS: rango(0.2, 10),
    sostenS: z.number().min(0).max(3),
    maxPorVideo: z.number().int().min(0).max(8),
    salidaS: z.number().min(0.02).max(0.5),
  })
  .strict();
export type CifraEstilo = z.infer<typeof CifraEstiloSchema>;

export const PalabraDetrasEstiloSchema = z
  .object({ zona: ZonaGraficaSchema, pxMax: z.number().min(24).max(900), color: HexSchema, opacidad: z.number().min(0).max(1) })
  .strict();
export type PalabraDetrasEstilo = z.infer<typeof PalabraDetrasEstiloSchema>;
/** The sky band of the hook (10–35 % of the height), in the text colour. */
export const PALABRA_DETRAS_DEFECTO: PalabraDetrasEstilo = { zona: { arribaPx: 192, abajoPx: 672 }, pxMax: 520, color: "#FFFFFF", opacidad: 1 };

const AnimacionTextoSchema = z
  .string()
  .superRefine((s, ctx) => {
    if (!esAnimacionTexto(s)) ctx.addIssue({ code: "custom", message: mensajeAnimacionDesconocida(s) });
  })
  .transform((s) => s as AnimacionTexto);

export const GraficosEstiloSchema = z
  .object({
    texto: HexSchema,
    sombra: SombraSchema.nullable(),
    acento: z.object({ principal: HexSchema, lujo: HexSchema }).strict(),
    entrada: z.object({ popS: z.number().min(0.05).max(0.5), adelantoS: z.number().min(0).max(0.2), curva: CurvaSchema }).strict(),
    salida: z.object({ tipo: z.enum(["barrido", "destello"]), duracionS: z.number().min(0.1).max(0.6) }).strict(),
    gancho: GanchoEstiloSchema,
    cifra: CifraEstiloSchema,
    /** A band of the screen where a face is expected (set when the style knows it); graphics stay out of it. */
    caraLibre: ZonaGraficaSchema.nullable(),
    zoomMaxPct: z.number().min(0).max(10),
    /** The giant word drawn behind the person (pass 4, needs the matte of pass 2). */
    palabraDetras: PalabraDetrasEstiloSchema.default(PALABRA_DETRAS_DEFECTO),
    /** How the text of the graphics enters and leaves (the catalogue of `piezas/animaciones.ts`). */
    animacionTexto: AnimacionTextoSchema.default(ANIMACION_DEFECTO),
    /** What keeps the graphics' text readable over a bright picture (see `piezas/contraste.ts`). */
    contraste: z.enum(["sombra", "contorno", "fondo", "suave"]).default("contorno"),
    /** A slow 1.00 → 1.06 zoom on the base video over the talking spans longer than 3 s. */
    zoomSuave: z.boolean().default(false),
  })
  .strict();
export type GraficosEstilo = z.infer<typeof GraficosEstiloSchema>;

const FUENTE_PESADA: FuenteGrafica = { familia: "Montserrat", archivo: "Montserrat[wght].ttf", peso: 900, cursiva: false };

/** The first client's numbers; a style file without a `graficos` section gets them. */
export const GRAFICOS_DEFECTO: GraficosEstilo = {
  texto: "#FFFFFF",
  sombra: { x: 0, y: 4, desenfoquePx: 24, color: "#000000", opacidad: 0.35 },
  acento: { principal: "#F2A99C", lujo: "#E8C77A" },
  entrada: { popS: 0.2, adelantoS: 0.03, curva: [0.2, 0.8, 0.2, 1] },
  salida: { tipo: "barrido", duracionS: 0.25 },
  gancho: {
    pesada: FUENTE_PESADA,
    chica: { familia: "EB Garamond", archivo: "EBGaramond-Italic[wght].ttf", peso: 500, cursiva: true },
    letras: "mayusculas",
    espaciadoEm: -0.01,
    pesadaPx: { min: 115, max: 190 },
    chicaRel: { min: 0.5, max: 0.6 },
    interlineaEm: 0.95,
    anchoEm: 0.76,
    lineas: { min: 3, max: 5 },
    zona: { arribaPx: 192, abajoPx: 672 },
    empiezaAntesDeS: 3,
    armadoS: { min: 1.2, max: 1.5 },
    duracionS: { min: 1.5, max: 3 },
    sostenS: 1.0,
    opciones: { min: 2, max: 3 },
  },
  cifra: {
    pesada: FUENTE_PESADA,
    tamanoPx: { min: 150, max: 420 },
    unidadRel: 0.2,
    anchoEm: 0.76,
    interlineaEm: 0.9,
    zona: { arribaPx: 220, abajoPx: 640 },
    duracionS: { min: 1, max: 2 },
    sostenS: 0.8,
    maxPorVideo: 3,
    salidaS: 0.12,
  },
  caraLibre: null,
  zoomMaxPct: 6,
  palabraDetras: PALABRA_DETRAS_DEFECTO,
  animacionTexto: ANIMACION_DEFECTO,
  contraste: "contorno",
  zoomSuave: false,
};

// ---------------------------------------------------------------------------------------------------------------------
// Sound (pass 5): effects, music bed and master. The bounds are the spec's, so a card can move numbers but never loosen them.
// ---------------------------------------------------------------------------------------------------------------------

const entre = (min: number, max: number) => z.number().min(min).max(max);

// ---------------------------------------------------------------------------------------------------------------------
// Cutout (pass 2): the matte of the person, so a word can go behind the head. Off unless the style asks for it.
// ---------------------------------------------------------------------------------------------------------------------

export const RecorteEstiloSchema = z
  .object({
    activo: z.boolean(),
    motor: z.enum(["auto", "vision", "onnx", "mediapipe"]),
    calidad: z.enum(["rapida", "equilibrada", "precisa"]),
    suavizadoCuadros: z
      .number()
      .int()
      .min(1)
      .max(7)
      .refine((n) => n % 2 === 1, { message: "el suavizado tiene que ser un número impar de cuadros" }),
    bordeSuavePx: entre(0, 6),
    erosionPx: entre(0, 4),
    /** The least part of the behind word that must stay outside the person in every frame, so it can be read. */
    visibleMinimo: entre(0.2, 0.9),
  })
  .strict();
export type RecorteEstilo = z.infer<typeof RecorteEstiloSchema>;

export const RECORTE_DEFECTO: RecorteEstilo = { activo: false, motor: "auto", calidad: "equilibrada", suavizadoCuadros: 3, bordeSuavePx: 2, erosionPx: 1, visibleMinimo: 0.35 };

// ---------------------------------------------------------------------------------------------------------------------
// Support takes (between the cut and the cutout): footage of the place laid over the voice.
// ---------------------------------------------------------------------------------------------------------------------

export const ApoyoEstiloSchema = z
  .object({
    activo: z.boolean(),
    /** The share (percent) of the video the support takes cover: the plan must land between `min` and `max`. */
    coberturaPct: z.object({ min: entre(0, 100), max: entre(0, 100) }).strict().refine((r) => r.min <= r.max, { message: "el mínimo no puede ser mayor que el máximo", path: ["min"] }),
    /** Zoom of a support take before the 1080×1920 crop (it gives room for the slow drift). */
    escala: entre(1, 2),
    /** The fastest a support take is played (it is slowed instead when the file runs out). */
    velocidadMax: entre(1, 3),
  })
  .strict();
export type ApoyoEstilo = z.infer<typeof ApoyoEstiloSchema>;

export const APOYO_DEFECTO: ApoyoEstilo = { activo: true, coberturaPct: { min: 35, max: 60 }, escala: 1.25, velocidadMax: 1.5 };

export const TransicionesEstiloSchema = z.object({ tipo: z.enum(TIPOS_TRANSICION) }).strict();
export type TransicionesEstilo = z.infer<typeof TransicionesEstiloSchema>;
export const TRANSICIONES_DEFECTO: TransicionesEstilo = { tipo: "barrido" };

export const SonidoEstiloSchema = z
  .object({
    efectos: z
      .object({
        /** How far under the voice's integrated loudness each sound's momentary max sits. */
        nivelDb: entre(20, 25),
        /** How long before the visual event the sound's onset falls. */
        adelantoMs: entre(20, 40),
        separacionMinS: entre(0.3, 3),
        cortes: z.object({ modo: z.enum(["grandes", "todos", "ninguno"]), quitadoMinS: entre(0.2, 10) }).strict(),
        gancho: z.boolean(),
        cifra: z.boolean(),
        whoosh: z.object({ duracionS: entre(0.3, 1), graveHz: entre(80, 1000), agudoHz: entre(2000, 12000), semilla: z.number().int() }).strict(),
        golpe: z.object({ duracionS: entre(0.2, 0.8), semilla: z.number().int() }).strict(),
      })
      .strict(),
    musica: z
      .object({
        modo: z.enum(["auto", "sintetizada", "ninguna"]),
        carpeta: z.string().min(1),
        bpm: z.number().int().min(100, "la música no puede ser lenta (mínimo 100 BPM)").max(150),
        nivelDb: entre(10, 14),
        duckDb: entre(5, 9),
        ataqueMs: entre(5, 100),
        liberacionMs: entre(100, 1000),
        mantenerMs: entre(0, 600),
        semilla: z.number().int(),
      })
      .strict(),
    master: z
      .object({
        lufs: entre(-16, -12),
        picoMaxDb: z.number().min(-6).max(-1, "el pico real no puede pasar de −1 dB"),
        margenPicoDb: entre(0, 2),
        toleranciaLu: entre(0.1, 1.5),
        gananciaMaxDb: entre(6, 30),
      })
      .strict(),
  })
  .strict()
  .superRefine((s, ctx) => {
    const f = s.efectos;
    const largo = Math.max(f.whoosh.duracionS, f.golpe.duracionS);
    if (f.separacionMinS < largo) {
      ctx.addIssue({
        code: "custom",
        message: `dos efectos no pueden sonar a la vez: la separación mínima tiene que ser de al menos ${largo} s`,
        path: ["efectos", "separacionMinS"],
      });
    }
    if (f.whoosh.graveHz >= f.whoosh.agudoHz) {
      ctx.addIssue({ code: "custom", message: "el tono grave del whoosh tiene que ser más bajo que el agudo", path: ["efectos", "whoosh", "graveHz"] });
    }
  });
export type SonidoEstilo = z.infer<typeof SonidoEstiloSchema>;

/** The first client's sound; a style file without a `sonido` section gets it. */
export const SONIDO_DEFECTO: SonidoEstilo = {
  efectos: {
    nivelDb: 22,
    adelantoMs: 30,
    separacionMinS: 0.7,
    cortes: { modo: "grandes", quitadoMinS: 1.0 },
    gancho: true,
    cifra: true,
    whoosh: { duracionS: 0.55, graveHz: 250, agudoHz: 5000, semilla: 11 },
    golpe: { duracionS: 0.4, semilla: 12 },
  },
  musica: { modo: "auto", carpeta: "brand/recursos/musica", bpm: 122, nivelDb: 12, duckDb: 7, ataqueMs: 30, liberacionMs: 350, mantenerMs: 250, semilla: 21 },
  master: { lufs: -14, picoMaxDb: -1.5, margenPicoDb: 0.5, toleranciaLu: 0.5, gananciaMaxDb: 20 },
};

// ---------------------------------------------------------------------------------------------------------------------
// Animated carousels: one short looping MP4 per slide (1080×1350, 30 fps), drawn with the same pieces as the reels.
// ---------------------------------------------------------------------------------------------------------------------

/** The Instagram carousel canvas: a constant of the format, not a style value. */
export const CARRUSEL_LIENZO = { ancho: 1080, alto: 1350 } as const;
const PIE_MAX_PX = CARRUSEL_LIENZO.alto - 60;

const ZonaCarruselSchema = z.object({ arribaPx: z.number().int().min(0), abajoPx: z.number().int().max(CARRUSEL_LIENZO.alto) }).strict();
const pxEntero = (min: number, max: number) => z.number().int().min(min).max(max);

export const CarruselEstiloSchema = z
  .object({
    duracionS: entre(2.5, 8),
    entrada: z.object({ inicioS: entre(0.05, 0.6), escalonS: entre(0.05, 0.4) }).strict(),
    salidaS: entre(0.15, 0.8),
    zonas: z.object({ chip: ZonaCarruselSchema, titulo: ZonaCarruselSchema, cuerpo: ZonaCarruselSchema, pie: ZonaCarruselSchema }).strict(),
    tituloPx: z.object({ min: pxEntero(60, 200), max: pxEntero(60, 240) }).strict(),
    cuerpoPx: pxEntero(28, 72),
    itemPx: pxEntero(32, 80),
    chipPx: pxEntero(20, 48),
    piePx: pxEntero(20, 44),
    acento: z.enum(["estilo", "pilar"]),
    sonido: z.object({ modo: z.enum(["ninguno", "completo"]), efectosDb: entre(-6, 6), toleranciaLu: entre(0.3, 2) }).strict(),
  })
  .strict()
  .superRefine((c, ctx) => {
    const issue = (path: (string | number)[], message: string) => ctx.addIssue({ code: "custom", message, path });
    if (c.tituloPx.min > c.tituloPx.max) issue(["tituloPx", "min"], "el tamaño mínimo del título no puede ser mayor que el máximo");
    const orden = [
      ["chip", "del chip"],
      ["titulo", "del título"],
      ["cuerpo", "del cuerpo"],
      ["pie", "del pie"],
    ] as const;
    for (const [clave, nombre] of orden) {
      const z0 = c.zonas[clave];
      if (z0.arribaPx >= z0.abajoPx) issue(["zonas", clave, "abajoPx"], `la zona ${nombre} tiene que terminar más abajo de donde empieza`);
    }
    for (const [i, [antes, nombreAntes]] of orden.slice(0, -1).entries()) {
      const [despues, nombreDespues] = orden[i + 1]!;
      if (c.zonas[antes].abajoPx > c.zonas[despues].arribaPx) {
        issue(["zonas", antes, "abajoPx"], `la zona ${nombreAntes} se pisa con la ${nombreDespues}`);
      }
    }
    if (c.zonas.pie.abajoPx > PIE_MAX_PX) issue(["zonas", "pie", "abajoPx"], `el pie no puede pasar de ${PIE_MAX_PX} px`);
    if (c.entrada.inicioS + 4 * c.entrada.escalonS + 0.2 + c.salidaS >= c.duracionS) {
      issue(["duracionS"], "la entrada y la salida no caben en la duración de la lámina");
    }
  });
export type CarruselEstilo = z.infer<typeof CarruselEstiloSchema>;

/** Default numbers for an animated slide; a style file without a `carrusel` section gets them. */
export const CARRUSEL_DEFECTO: CarruselEstilo = {
  duracionS: 4,
  entrada: { inicioS: 0.15, escalonS: 0.14 },
  salidaS: 0.3,
  zonas: { chip: { arribaPx: 140, abajoPx: 200 }, titulo: { arribaPx: 240, abajoPx: 760 }, cuerpo: { arribaPx: 800, abajoPx: 1180 }, pie: { arribaPx: 1230, abajoPx: 1290 } },
  tituloPx: { min: 84, max: 150 },
  cuerpoPx: 44,
  itemPx: 52,
  chipPx: 30,
  piePx: 28,
  acento: "estilo",
  sonido: { modo: "ninguno", efectosDb: 3, toleranciaLu: 0.5 },
};

export const EstiloVideoSchema = z
  .looseObject({
    version: z.literal(1),
    lienzo: z.object({
      ancho: z.number().int().min(1),
      alto: z.number().int().min(1),
      // HyperFrames only renders a span (--start/--end, used by --tramo) at a whole frame rate of 24, 25, 30 or 60.
      fps: z.number().refine((n) => SUPPORTED_FPS.includes(n), { message: "tiene que ser 24, 25, 30 o 60 fotogramas por segundo" }),
    }),
    subtitulos: SubtitulosEstiloSchema,
    graficos: GraficosEstiloSchema.default(GRAFICOS_DEFECTO),
    sonido: SonidoEstiloSchema.default(SONIDO_DEFECTO),
    recorte: RecorteEstiloSchema.default(RECORTE_DEFECTO),
    apoyo: ApoyoEstiloSchema.default(APOYO_DEFECTO),
    transiciones: TransicionesEstiloSchema.default(TRANSICIONES_DEFECTO),
    carrusel: CarruselEstiloSchema.default(CARRUSEL_DEFECTO),
  })
  .superRefine((e, ctx) => {
    const { zona, zonasSeguras: z0 } = e.subtitulos;
    const issue = (path: string[], message: string) => ctx.addIssue({ code: "custom", message, path: ["subtitulos", ...path] });
    if (zona.arribaPx < z0.arribaPx) issue(["zona", "arribaPx"], `la zona de subtítulos no puede empezar antes de la zona segura de arriba (${z0.arribaPx} px)`);
    if (zona.abajoPx > e.lienzo.alto - z0.abajoPx) {
      issue(["zona", "abajoPx"], `la zona de subtítulos no puede pasar de ${e.lienzo.alto - z0.abajoPx} px (zona segura de abajo)`);
    }
    if (z0.izquierdaPx + z0.derechaPx >= e.lienzo.ancho) issue(["zonasSeguras", "izquierdaPx"], "las zonas seguras de los lados no dejan ancho para el texto");

    const g = e.graficos;
    const gIssue = (path: string[], message: string) => ctx.addIssue({ code: "custom", message, path: ["graficos", ...path] });
    const piezas: [string, { arribaPx: number; abajoPx: number }, string][] = [
      ["gancho", g.gancho.zona, "del gancho"],
      ["cifra", g.cifra.zona, "de la cifra"],
      // The behind word only matters when the style uses the cutout; a style without it never draws there.
      ...(e.recorte.activo ? [["palabraDetras", g.palabraDetras.zona, "de la palabra de detrás"] as [string, { arribaPx: number; abajoPx: number }, string]] : []),
    ];
    for (const [clave, z1, nombre] of piezas) {
      const minArriba = z0.arribaPx - MARGEN_SEGURA_GRAFICOS_PX;
      if (z1.arribaPx < minArriba) gIssue([clave, "zona", "arribaPx"], `la zona ${nombre} no puede empezar antes de ${minArriba} px (zona segura de arriba: ${z0.arribaPx} px)`);
      if (z1.abajoPx > e.lienzo.alto - z0.abajoPx) gIssue([clave, "zona", "abajoPx"], `la zona ${nombre} no puede pasar de ${e.lienzo.alto - z0.abajoPx} px (zona segura de abajo)`);
      if (z1.arribaPx < zona.abajoPx && z1.abajoPx > zona.arribaPx) {
        gIssue([clave, "zona", "abajoPx"], `la zona ${nombre} no puede tocar la banda de los subtítulos (${zona.arribaPx}–${zona.abajoPx} px)`);
      }
      const cara = g.caraLibre;
      if (cara && cara.arribaPx <= z1.arribaPx && cara.abajoPx >= z1.abajoPx) {
        gIssue(["caraLibre"], `la cara no puede cubrir entera la zona ${nombre}: los gráficos no tendrían dónde ir`);
      }
    }
  });
export type EstiloVideo = z.infer<typeof EstiloVideoSchema>;

export const DEFAULT_ESTILO: EstiloVideo = {
  version: 1,
  lienzo: { ancho: 1080, alto: 1920, fps: 30 },
  subtitulos: {
    modo: "palabra",
    tipografia: { familia: "Poppins", archivo: "Poppins-SemiBold.ttf", peso: 600, tamanoPx: 56, minPx: 36, letras: "minusculas" },
    color: "#FFFFFF",
    sombra: { x: 0, y: 4, desenfoquePx: 24, color: "#000000", opacidad: 0.35 },
    caja: null,
    acento: null,
    contorno: null,
    palabraActiva: null,
    dobleLinea: null,
    frase: FRASE_DEFECTO,
    zona: { arribaPx: 1056, abajoPx: 1248 },
    zonasSeguras: { arribaPx: 220, abajoPx: 380, izquierdaPx: 140, derechaPx: 140 },
    palabra: { legibleS: 0.15, maxS: 0.6, adelantoS: 0.03, maxPorTrozo: 2, palabraCortaLetras: 3, sostenS: 0.15 },
    entrada: { tipo: "ninguna", duracionS: 0.08 },
  },
  graficos: GRAFICOS_DEFECTO,
  sonido: SONIDO_DEFECTO,
  recorte: RECORTE_DEFECTO,
  apoyo: APOYO_DEFECTO,
  transiciones: TRANSICIONES_DEFECTO,
  carrusel: CARRUSEL_DEFECTO,
};

/** `archivo`: the file the JSON came from, named in the error so a broken preset is not blamed on the brand style. */
export function parseEstilo(json: unknown, archivo = "brand/estilo-video.json"): EstiloVideo {
  const palabra = (json as { subtitulos?: { palabra?: Record<string, unknown> } } | null)?.subtitulos?.palabra;
  if (palabra && typeof palabra === "object" && "minS" in palabra) {
    throw new Error(`${archivo} no es válido: subtitulos.palabra.minS ya no existe. Ahora se llama legibleS (el tiempo mínimo para leer una palabra, por ejemplo 0.15).`);
  }
  const r = EstiloVideoSchema.safeParse(json);
  if (r.success) return r.data;
  const issues = r.error.issues.slice(0, 5).map((i) => `${i.path.join(".") || "(raíz)"}: ${i.message}`);
  throw new Error(`${archivo} no es válido: ${issues.join("; ")}`);
}

export interface LoadedEstilo {
  estilo: EstiloVideo;
  origen: "archivo" | "defecto";
  huella: string;
}

/**
 * Fingerprint of the numbers a plan was drawn with. Fields that were added after the first style files existed are left
 * out while they hold their default, so a file written before them keeps the fingerprint it always had.
 */
export function huellaOf(e: EstiloVideo): string {
  const { contorno, frase, palabraActiva, dobleLinea, ...rest } = e.subtitulos;
  const compact = {
    ...rest,
    ...(contorno !== null ? { contorno } : {}),
    // The active word and the double line came later: left out while they are off, so older videos keep their fingerprint.
    ...(palabraActiva !== null ? { palabraActiva } : {}),
    ...(dobleLinea !== null ? { dobleLinea } : {}),
    // The phrase settings only matter when the subtitles are phrases: unused, they do not change what is drawn.
    ...(rest.modo === "frase" && JSON.stringify(frase) !== JSON.stringify(FRASE_DEFECTO) ? { frase } : {}),
  };
  return createHash("sha256").update(JSON.stringify({ lienzo: e.lienzo, subtitulos: compact })).digest("hex");
}

/** Fingerprint of what the graphics were drawn with: the canvas, the subtitle band they must avoid, and the `graficos` section. */
export function huellaGraficos(e: EstiloVideo): string {
  // The behind word came later: left out while it holds its default, so approved graphics keep their fingerprint.
  // The text animation and the soft zoom came later too: left out while they hold their defaults.
  const { palabraDetras, animacionTexto, zoomSuave, contraste, ...rest } = e.graficos;
  const graficos = {
    ...(JSON.stringify(palabraDetras) === JSON.stringify(PALABRA_DETRAS_DEFECTO) ? rest : { ...rest, palabraDetras }),
    ...(animacionTexto === ANIMACION_DEFECTO ? {} : { animacionTexto }),
    ...(zoomSuave ? { zoomSuave } : {}),
    ...(contraste === "contorno" ? {} : { contraste }),
  };
  return createHash("sha256").update(JSON.stringify({ lienzo: e.lienzo, zona: e.subtitulos.zona, graficos })).digest("hex");
}

/** Fingerprint of the `sonido` section: what the stems and the master were made with. */
export function huellaSonido(e: EstiloVideo): string {
  return createHash("sha256").update(JSON.stringify(e.sonido)).digest("hex");
}

/**
 * Fingerprint of what the matte was made with: only the `recorte` fields that change it. `activo` (whether the pass
 * runs) and `visibleMinimo` (a rule for the behind word) leave the matte as it is, so changing them does not stale it.
 */
export function huellaRecorte(e: EstiloVideo): string {
  const { motor, calidad, suavizadoCuadros, bordeSuavePx, erosionPx } = e.recorte;
  return createHash("sha256").update(JSON.stringify({ motor, calidad, suavizadoCuadros, bordeSuavePx, erosionPx })).digest("hex");
}

/** Fingerprint of the `apoyo` section: what the support-take plan and its render depend on. */
export function huellaApoyo(e: EstiloVideo): string {
  return createHash("sha256").update(JSON.stringify({ lienzo: e.lienzo, apoyo: e.apoyo, transiciones: e.transiciones })).digest("hex");
}

/**
 * Fingerprint of what an animated carousel slide depends on: the `carrusel` section, the graphics look, the type and
 * safe margins, and the sound only when the slides carry it.
 */
export function huellaCarrusel(e: EstiloVideo): string {
  const datos = {
    carrusel: e.carrusel,
    graficos: e.graficos,
    tipografia: e.subtitulos.tipografia,
    seguras: e.subtitulos.zonasSeguras,
    sonido: e.carrusel.sonido.modo === "completo" ? e.sonido : null,
  };
  return createHash("sha256").update(JSON.stringify(datos)).digest("hex");
}

/**
 * The brand's own look (`marca.json`, next to `estilo-video.json`, written by the «Mi marca» screen) goes over the brand
 * style only: a preset or a project's own style file is an explicit choice and stays as it is.
 */
async function conMarca(path: string, e: EstiloVideo): Promise<EstiloVideo> {
  if (basename(path) !== "estilo-video.json") return e;
  const marca = await cargarMarca(dirname(path));
  return marca === null ? e : aplicarMarca(e, marca);
}

export async function loadEstilo(path: string): Promise<LoadedEstilo> {
  let raw: string;
  try {
    raw = await readFile(path, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") {
      const estilo = await conMarca(path, DEFAULT_ESTILO);
      return { estilo, origen: "defecto", huella: huellaOf(estilo) };
    }
    throw err;
  }
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    throw new Error(`${path} no es un JSON válido. Revisa que no falte ninguna coma o comilla.`);
  }
  const estilo = await conMarca(path, parseEstilo(json, path));
  return { estilo, origen: "archivo", huella: huellaOf(estilo) };
}

export async function resolveFontFile(a: { archivo: string; roots: string[] }): Promise<string> {
  if (/[\\/]/.test(a.archivo) || a.archivo.includes("..")) throw new Error("El nombre de la letra no puede tener rutas.");
  for (const root of a.roots) {
    const candidate = join(root, a.archivo);
    try {
      if ((await stat(candidate)).isFile()) return candidate;
    } catch {
      // try the next folder
    }
  }
  throw new Error(`No encuentro la letra «${a.archivo}». Ponla en brand/recursos/fuentes/ (o en assets/fonts/).`);
}
