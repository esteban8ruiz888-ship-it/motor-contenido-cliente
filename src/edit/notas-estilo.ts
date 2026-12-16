/**
 * Notes about the captions and the sound, read WITHOUT a model: a few plain phrases map to numbers of the style
 * («subtítulos más grandes», «música más baja», «sin música»). What does not map is said so, never ignored.
 */
import { proponerAjuste } from "./nota-analisis.ts";
import type { PedidoAjuste } from "./nota-analisis.ts";
import { parseEstilo } from "./style.ts";
import type { EstiloVideo } from "./style.ts";

export const MOTIVO_NO_SUPE = "No supe aplicar esta nota: prueba con algo como «subtítulos más grandes», «subtítulos más abajo», «música más baja» o «sin música».";

export type Parte = "subtitulos" | "sonido";

export interface CambioDeNota {
  parte: Parte;
  /** What was done, in plain words. */
  texto: string;
  estilo: EstiloVideo;
  /** Captions only: how much every caption grows or shrinks. */
  escalaSubtitulos?: number;
}

export type LecturaNota = { ok: true; parte: Parte; pedidos: PedidoAjuste[]; sinMusica: boolean } | { ok: false; motivo: string };

const plano = (t: string) => t.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
const MUCHO = /\b(mucho|bastante|muy|bien)\b/;
const POCO = /\b(un poco|poquito|poco|ligeramente)\b/;

export function leerNotaDeEstilo(texto: string): LecturaNota {
  const t = plano(texto);
  const pasos = (base: number) => (POCO.test(t) ? Math.max(1, Math.round(base / 2)) : MUCHO.test(t) ? base * 2 : base);
  const musica = /\bmusica\b/.test(t);
  if (musica && /\b(sin|quita|quitar|quitale|apaga|apagar|elimina)\b/.test(t) && !/\bmas\b/.test(t)) return { ok: true, parte: "sonido", pedidos: [], sinMusica: true };
  const baja = /\b(baja|bajita|bajo|suave|menos fuerte|menos volumen|callada|silenci)/.test(t) || /\bmenos\b/.test(t);
  const alta = /\b(sube|subir|fuerte|alta|mas volumen|se oiga mas|se escuche mas)/.test(t) && !baja;
  if (musica && (baja || alta)) return { ok: true, parte: "sonido", pedidos: [{ ruta: "sonido.musica.nivelDb", sentido: alta ? 1 : -1, pasos: pasos(3) }], sinMusica: false };
  if (/\befectos?\b/.test(t) && (baja || alta)) return { ok: true, parte: "sonido", pedidos: [{ ruta: "sonido.efectos.nivelDb", sentido: alta ? 1 : -1, pasos: pasos(2) }], sinMusica: false };
  if (/\b(subtitulos?|letras?|texto)\b/.test(t)) {
    if (/\b(mas grande|mas grandes|grande|grandes|agranda|aumenta|aumentar|mas visible)\b/.test(t) && !/\b(chico|chicos|pequeno|pequenos)\b/.test(t))
      return { ok: true, parte: "subtitulos", pedidos: [{ ruta: "subtitulos.tipografia.tamanoPx", sentido: 1, pasos: pasos(1) }], sinMusica: false };
    if (/\b(chico|chicos|chica|chicas|pequeno|pequenos|pequena|reduce|reducir|achica|menos grande)\b/.test(t))
      return { ok: true, parte: "subtitulos", pedidos: [{ ruta: "subtitulos.tipografia.tamanoPx", sentido: -1, pasos: pasos(1) }], sinMusica: false };
    if (/\b(abajo|bajar|baja|mas bajo)\b/.test(t)) return { ok: true, parte: "subtitulos", pedidos: [{ ruta: "subtitulos.zona", sentido: 1, pasos: pasos(1) }], sinMusica: false };
    if (/\b(arriba|subir|sube|mas alto)\b/.test(t)) return { ok: true, parte: "subtitulos", pedidos: [{ ruta: "subtitulos.zona", sentido: -1, pasos: pasos(1) }], sinMusica: false };
  }
  return { ok: false, motivo: MOTIVO_NO_SUPE };
}

/** Applies the reading to a style: the most the style allows when the note asks for more than that. */
export function aplicarNotaAlEstilo(estilo: EstiloVideo, lectura: Extract<LecturaNota, { ok: true }>): { ok: true; cambio: CambioDeNota } | { ok: false; motivo: string } {
  if (lectura.sinMusica) {
    const copia = structuredClone(estilo) as EstiloVideo;
    if (copia.sonido.musica.modo === "ninguna") return { ok: false, motivo: "La música ya estaba apagada." };
    copia.sonido.musica.modo = "ninguna";
    return { ok: true, cambio: { parte: "sonido", texto: "Quité la música.", estilo: parseEstilo(copia) } };
  }
  const pedido = lectura.pedidos[0] as PedidoAjuste;
  for (let pasos = pedido.pasos; pasos >= 1; pasos--) {
    const r = proponerAjuste(estilo, { ...pedido, pasos });
    if (!r.ok) continue;
    const texto = `${r.texto.charAt(0).toUpperCase()}${r.texto.slice(1)}.${pasos < pedido.pasos ? " Es lo más que permite el estilo." : ""}`;
    const escala = pedido.ruta === "subtitulos.tipografia.tamanoPx" ? r.ajuste.a / r.ajuste.de : undefined;
    return { ok: true, cambio: { parte: lectura.parte, texto, estilo: r.nuevo, ...(escala !== undefined ? { escalaSubtitulos: escala } : {}) } };
  }
  return { ok: false, motivo: "Ya está en el límite que permite el estilo: no se puede mover más." };
}
