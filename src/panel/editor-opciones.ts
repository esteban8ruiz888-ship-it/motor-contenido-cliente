import type { AnimacionTexto } from "../edit/piezas/animaciones.ts";
import type { TipoTransicion } from "../edit/transiciones.ts";

// The fixed lists the style screen offers. Every option is a value the style schema already accepts.

export interface OpcionUi {
  id: string;
  nombre: string;
  desc: string;
}

export const ANIMACIONES_UI: readonly (OpcionUi & { id: AnimacionTexto })[] = [
  { id: "suave-abajo", nombre: "Suave desde abajo", desc: "Elegante, sin rebote" },
  { id: "golpe-rebote", nombre: "Golpe con rebote", desc: "Energético, para ofertas" },
  { id: "letra-por-letra", nombre: "Letra por letra", desc: "Llama la atención" },
  { id: "barrido-texto", nombre: "Barrido de texto", desc: "Limpio y moderno" },
  { id: "maquina-escribir", nombre: "Máquina de escribir", desc: "Se escribe ante el público" },
  { id: "resaltado", nombre: "Resaltado", desc: "Una marca de color detrás" },
];

export const TRANSICIONES_UI: readonly (OpcionUi & { id: TipoTransicion })[] = [
  { id: "barrido", nombre: "Barrido rápido", desc: "Con desenfoque de movimiento" },
  { id: "corte", nombre: "Corte seco", desc: "Directo, ritmo alto" },
  { id: "zoom", nombre: "Zoom de entrada", desc: "Sensación de lujo" },
  { id: "fundido", nombre: "Fundido", desc: "Tranquilo, más lento" },
];

export const PALETAS_UI: readonly (OpcionUi & { principal: string; lujo: string; extra: string })[] = [
  { id: "amarillo-verde", nombre: "Amarillo y verde", desc: "Fresco, campestre", principal: "#F2F56A", lujo: "#C8EE82", extra: "#FFFFFF" },
  { id: "dorado", nombre: "Dorado lujo", desc: "Propiedades premium", principal: "#D4AF6A", lujo: "#F5EBDD", extra: "#1E1E1E" },
  { id: "azul", nombre: "Azul costa", desc: "Playa y apartamentos", principal: "#7FB4D9", lujo: "#E8F1F8", extra: "#FFFFFF" },
  { id: "blanco-negro", nombre: "Blanco y negro", desc: "Minimalista", principal: "#FFFFFF", lujo: "#BBBBBB", extra: "#000000" },
];

export interface LetraUi extends OpcionUi {
  familia: string;
  archivo: string;
  peso: number;
  cursiva: boolean;
  letras: "minusculas" | "mayusculas" | "original";
  /** The CSS the preview card draws with. */
  css: string;
}

export const LETRAS_UI: readonly LetraUi[] = [
  { id: "redonda", nombre: "Redonda moderna", desc: "Poppins, minúsculas", familia: "Poppins", archivo: "Poppins-SemiBold.ttf", peso: 600, cursiva: false, letras: "minusculas", css: "font-weight:700" },
  { id: "clasica", nombre: "Clásica elegante", desc: "Con serifa, tipo revista", familia: "Instrument Serif", archivo: "InstrumentSerif-Italic.ttf", peso: 400, cursiva: true, letras: "original", css: "font-family:Georgia,serif;font-weight:400;font-style:italic" },
  { id: "fuerte", nombre: "Mayúsculas fuertes", desc: "Impacto, anuncios", familia: "Montserrat", archivo: "Montserrat[wght].ttf", peso: 800, cursiva: false, letras: "mayusculas", css: "font-weight:900;text-transform:uppercase" },
  { id: "fina", nombre: "Fina y espaciada", desc: "Alta gama, sobria", familia: "Inter", archivo: "Inter-Variable.ttf", peso: 300, cursiva: false, letras: "mayusculas", css: "font-weight:300;letter-spacing:.08em;text-transform:uppercase" },
];
