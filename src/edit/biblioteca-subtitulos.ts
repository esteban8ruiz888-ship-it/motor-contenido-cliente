import type { EstiloVideo, SubtitulosEstilo } from "./style.ts";

// The subtitle library: looks ready to pick on the style screen. Each one is a part of the `subtitulos` section of a
// style, laid over the style the video already has. Every letter is a file that comes with the tool (nothing to download).

export const FILTROS_SUBTITULOS = [
  { id: "limpios", nombre: "Limpios" },
  { id: "color", nombre: "Con color" },
  { id: "caja", nombre: "Con caja" },
  { id: "grandes", nombre: "Grandes" },
] as const;
export type FiltroSubtitulos = (typeof FILTROS_SUBTITULOS)[number]["id"];

/** What a preset sets. The safe zones, the key colour (`acento`) and the word timings stay as the style has them. */
export type SubtitulosDePreset = Pick<SubtitulosEstilo, "modo" | "tipografia" | "color" | "sombra" | "caja" | "contorno" | "palabraActiva" | "dobleLinea" | "frase" | "zona" | "entrada">;

export interface SubtituloPreset {
  id: string;
  nombre: string;
  /** When to use it, in one short line. */
  uso: string;
  filtros: readonly FiltroSubtitulos[];
  subtitulos: SubtitulosDePreset;
}

const NEGRA = (y: number, desenfoquePx: number, opacidad: number) => ({ x: 0, y, desenfoquePx, color: "#000000", opacidad });
const POPPINS = { familia: "Poppins", archivo: "Poppins-SemiBold.ttf", peso: 600 };
const INTER = { familia: "Inter", archivo: "Inter-Variable.ttf" };
const MONTSERRAT = { familia: "Montserrat", archivo: "Montserrat[wght].ttf" };
const ABAJO = { arribaPx: 1200, abajoPx: 1320 };
const SIN = { caja: null, contorno: null, palabraActiva: null, dobleLinea: null };
const FRASE3 = { maxPalabras: 3, maxS: 2.5 };
const FRASE4 = { maxPalabras: 4, maxS: 3 };

export const BIBLIOTECA_SUBTITULOS: readonly SubtituloPreset[] = [
  {
    id: "limpio-blanco",
    nombre: "Limpio blanco",
    uso: "El de siempre: se lee bien sobre cualquier toma",
    filtros: ["limpios"],
    subtitulos: { ...SIN, modo: "frase", tipografia: { ...INTER, peso: 700, tamanoPx: 54, minPx: 36, letras: "original" }, color: "#FFFFFF", sombra: NEGRA(3, 16, 0.5), frase: FRASE3, zona: ABAJO, entrada: { tipo: "aparecer", duracionS: 0.12 } },
  },
  {
    id: "resaltado-amarillo",
    nombre: "Resaltado amarillo",
    uso: "La palabra que dices se pinta de amarillo",
    filtros: ["color"],
    subtitulos: { ...SIN, modo: "frase", tipografia: { ...POPPINS, tamanoPx: 56, minPx: 36, letras: "minusculas" }, color: "#FFFFFF", sombra: NEGRA(3, 18, 0.55), palabraActiva: { modo: "color", color: "#FFE44D", texto: null }, frase: FRASE3, zona: ABAJO, entrada: { tipo: "ninguna", duracionS: 0.08 } },
  },
  {
    id: "caja-negra",
    nombre: "Caja negra",
    uso: "Texto sobre una caja oscura: para tomas con mucha luz",
    filtros: ["caja"],
    subtitulos: { ...SIN, modo: "frase", tipografia: { ...INTER, peso: 600, tamanoPx: 46, minPx: 32, letras: "original" }, color: "#FFFFFF", sombra: null, caja: { color: "#000000", opacidad: 0.82, padXPx: 22, padYPx: 10, radioPx: 12 }, frase: FRASE3, zona: { arribaPx: 1210, abajoPx: 1330 }, entrada: { tipo: "subir", duracionS: 0.12 } },
  },
  {
    id: "karaoke",
    nombre: "Karaoke",
    uso: "Las palabras se llenan de color al ritmo de tu voz",
    filtros: ["color"],
    subtitulos: { ...SIN, modo: "frase", tipografia: { ...MONTSERRAT, peso: 800, tamanoPx: 52, minPx: 34, letras: "mayusculas" }, color: "#FFFFFF", sombra: NEGRA(3, 14, 0.6), contorno: { color: "#000000", anchoPx: 3 }, palabraActiva: { modo: "relleno", color: "#8DF0A0", texto: null }, frase: FRASE4, zona: ABAJO, entrada: { tipo: "ninguna", duracionS: 0.08 } },
  },
  {
    id: "grande-centro",
    nombre: "Grande al centro",
    uso: "Una o dos palabras enormes en el centro: ritmo rápido",
    filtros: ["grandes"],
    subtitulos: { ...SIN, modo: "palabra", tipografia: { ...MONTSERRAT, peso: 900, tamanoPx: 118, minPx: 64, letras: "mayusculas" }, color: "#FFFFFF", sombra: NEGRA(6, 0, 0.9), contorno: { color: "#000000", anchoPx: 8 }, frase: FRASE3, zona: { arribaPx: 840, abajoPx: 1060 }, entrada: { tipo: "pop", duracionS: 0.12 } },
  },
  {
    id: "mayusculas-impacto",
    nombre: "Mayúsculas impacto",
    uso: "Frases cortas en mayúsculas con borde negro: anuncios y ofertas",
    filtros: ["grandes"],
    subtitulos: { ...SIN, modo: "frase", tipografia: { ...MONTSERRAT, peso: 900, tamanoPx: 78, minPx: 48, letras: "mayusculas" }, color: "#FFFFFF", sombra: null, contorno: { color: "#000000", anchoPx: 6 }, frase: { maxPalabras: 2, maxS: 2 }, zona: { arribaPx: 1180, abajoPx: 1330 }, entrada: { tipo: "subir", duracionS: 0.1 } },
  },
  {
    id: "editorial-serif",
    nombre: "Editorial serif",
    uso: "Letra de revista en cursiva: propiedades de alta gama",
    filtros: ["limpios"],
    subtitulos: { ...SIN, modo: "frase", tipografia: { familia: "Instrument Serif", archivo: "InstrumentSerif-Italic.ttf", peso: 400, tamanoPx: 68, minPx: 40, letras: "original" }, color: "#FFF8EC", sombra: NEGRA(2, 14, 0.6), frase: FRASE3, zona: ABAJO, entrada: { tipo: "aparecer", duracionS: 0.2 } },
  },
  {
    id: "minimal-abajo",
    nombre: "Minimal abajo",
    uso: "Chico y bien abajo: deja ver toda la casa",
    filtros: ["limpios"],
    subtitulos: { ...SIN, modo: "frase", tipografia: { ...INTER, peso: 500, tamanoPx: 38, minPx: 28, letras: "minusculas" }, color: "#FFFFFF", sombra: NEGRA(1, 8, 0.7), frase: FRASE4, zona: { arribaPx: 1440, abajoPx: 1530 }, entrada: { tipo: "ninguna", duracionS: 0.08 } },
  },
  {
    id: "pastilla-color",
    nombre: "Pastilla de color",
    uso: "Una pastilla de color salta de palabra en palabra",
    filtros: ["color", "caja"],
    subtitulos: { ...SIN, modo: "frase", tipografia: { ...POPPINS, tamanoPx: 52, minPx: 34, letras: "minusculas" }, color: "#FFFFFF", sombra: NEGRA(3, 16, 0.6), palabraActiva: { modo: "pastilla", color: "#F2A99C", texto: "#141312" }, frase: FRASE3, zona: ABAJO, entrada: { tipo: "ninguna", duracionS: 0.08 } },
  },
  {
    id: "neon-suave",
    nombre: "Neón suave",
    uso: "Un brillo rosado alrededor: tomas de noche o interiores",
    filtros: ["color"],
    subtitulos: { ...SIN, modo: "frase", tipografia: { familia: "Sora", archivo: "Sora-Variable.ttf", peso: 700, tamanoPx: 54, minPx: 36, letras: "minusculas" }, color: "#FFFFFF", sombra: { x: 0, y: 0, desenfoquePx: 26, color: "#FF4FD8", opacidad: 0.95 }, frase: FRASE3, zona: ABAJO, entrada: { tipo: "aparecer", duracionS: 0.15 } },
  },
  {
    id: "doble-linea-clave",
    nombre: "Doble línea con clave",
    uso: "Dos líneas: la de abajo, más grande y de color",
    filtros: ["color", "grandes"],
    subtitulos: { ...SIN, modo: "frase", tipografia: { ...POPPINS, tamanoPx: 46, minPx: 32, letras: "minusculas" }, color: "#FFFFFF", sombra: NEGRA(3, 18, 0.55), dobleLinea: { color: "#F2F56A", escala: 1.6 }, frase: FRASE4, zona: { arribaPx: 1160, abajoPx: 1340 }, entrada: { tipo: "subir", duracionS: 0.12 } },
  },
  {
    id: "inmobiliaria-pradera",
    nombre: "Inmobiliaria (La Pradera)",
    uso: "Los del reel de La Pradera: chicos, blancos, en frases",
    filtros: ["limpios"],
    subtitulos: { ...SIN, modo: "frase", tipografia: { ...POPPINS, tamanoPx: 50, minPx: 36, letras: "minusculas" }, color: "#FFFFFF", sombra: NEGRA(3, 18, 0.55), frase: FRASE3, zona: { arribaPx: 1240, abajoPx: 1340 }, entrada: { tipo: "ninguna", duracionS: 0.08 } },
  },
];

export const subtituloPreset = (id: string): SubtituloPreset | undefined => BIBLIOTECA_SUBTITULOS.find((p) => p.id === id);

/** The style with the preset's subtitles laid over it. Returns a plain object: validate it with `parseEstilo` before saving. */
export function aplicarSubtitulo(base: EstiloVideo, preset: SubtituloPreset): Record<string, unknown> {
  const copia = JSON.parse(JSON.stringify(base)) as EstiloVideo;
  return { ...copia, subtitulos: { ...copia.subtitulos, ...JSON.parse(JSON.stringify(preset.subtitulos)) } };
}

/** The preset whose subtitles the style has now, or null when it uses something the library does not offer. */
export function subtituloActual(e: EstiloVideo): string | null {
  const s = e.subtitulos as unknown as Record<string, unknown>;
  const igual = (p: SubtituloPreset) => Object.entries(p.subtitulos).every(([k, v]) => JSON.stringify(s[k]) === JSON.stringify(v));
  return BIBLIOTECA_SUBTITULOS.find(igual)?.id ?? null;
}
