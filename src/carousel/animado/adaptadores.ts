import { fitCifra, type CifraPieza } from "../../edit/piezas/cifra-gigante.ts";
import type { GanchoPieza } from "../../edit/piezas/gancho-apilado.ts";
import { ms } from "../../edit/piezas/util.ts";
import type { Word } from "../../edit/schemas.ts";
import { CARRUSEL_LIENZO, type EstiloVideo } from "../../edit/style.ts";
import { CARRUSEL_FPS, type LaminaPlan, type Zona } from "./plan.ts";

/**
 * The video style seen from a carousel slide: the Instagram canvas, the title and figure in the carousel's title
 * zone at the carousel's sizes, and a wipe exit as long as the slide's exit. Fonts, colours, shadow, entrance and the
 * side margins stay the video's own. A copy: the input is never changed, and it is not parsed again.
 */
export function estiloParaCarrusel(estilo: EstiloVideo, a: { acento?: string; zonaTitulo?: Zona } = {}): EstiloVideo {
  const d = structuredClone(estilo);
  const k = d.carrusel;
  const zona = a.zonaTitulo ?? k.zonas.titulo;
  d.lienzo = { ancho: CARRUSEL_LIENZO.ancho, alto: CARRUSEL_LIENZO.alto, fps: CARRUSEL_FPS };
  d.graficos.gancho.zona = { ...zona };
  d.graficos.gancho.pesadaPx = { ...k.tituloPx };
  d.graficos.gancho.lineas = { min: 1, max: 5 };
  d.graficos.cifra.zona = { ...k.zonas.titulo };
  d.graficos.cifra.salidaS = k.salidaS;
  d.graficos.salida = { tipo: "barrido", duracionS: k.salidaS };
  if (a.acento) d.graficos.acento.principal = a.acento;
  return d;
}

/**
 * The pieces time every pop from a spoken word. A slide has no voice, so each entrance time of the plan becomes a
 * stand-in word that starts `popAdelantoS` later: the pieces' own `delayFor` then gives back exactly the plan's time.
 * This is the only place the trick lives.
 */
export function palabrasDeEntrada(tiempos: number[], popAdelantoS: number, textos: string[] = []): Word[] {
  return tiempos.map((t, i) => {
    const inicio = ms(t + popAdelantoS);
    return { i, texto: textos[i] ?? "·", inicio, fin: ms(inicio + 0.1) };
  });
}

/** The slide title as a stacked hook: one option, a line per title line, leaving with the wipe on the last frame. */
export function tituloComoGancho(p: LaminaPlan, px: { px: number; chicaPx: number }, id: string): GanchoPieza {
  const titulo = p.titulo ?? [];
  const bloque = p.bloques.find((b) => b.tipo === "titulo");
  return {
    id,
    tipo: "gancho-apilado",
    capa: "delante",
    opciones: [
      {
        lineas: titulo.map((l, i) => ({ i, texto: l.texto, chica: l.chica, px: l.chica ? px.chicaPx : px.px, ...(l.acento ? { acento: true } : {}) })),
        inicio: ms(bloque?.entradaS ?? 0),
        fin: ms(p.finS),
        salida: "barrido",
      },
    ],
  };
}

/**
 * The stat as the giant figure, in the derived style's figure zone. Without a unit the piece still needs one: it gets
 * the figure itself, and the HTML leaves the unit line out (`cifraHtml` with `sinUnidad`); nothing is invented.
 */
export function cifraComoPieza(split: { valor: string; unidad: string | null }, p: LaminaPlan, estilo: EstiloVideo, id: string): CifraPieza | { error: string } {
  if ([...split.valor].length > 9) return { error: `la cifra «${split.valor}» no cabe a tamaño gigante` };
  const fit = fitCifra(split.valor, split.unidad ?? "", estilo);
  if (!fit.ok) return { error: fit.motivo };
  const bloque = p.bloques.find((b) => b.tipo === "cifra");
  return {
    id,
    tipo: "cifra-gigante",
    capa: "delante",
    palabras: [0],
    valor: split.valor,
    unidad: { texto: split.unidad ?? split.valor, palabras: [1] },
    px: fit.px,
    unidadPx: fit.unidadPx,
    inicio: ms(bloque?.entradaS ?? 0),
    fin: ms(p.finS),
  };
}

/** The accent of the slides: the video style's, or the pillar's from `carrusel.json` when the style asks for it. */
export function acentoDe(estilo: EstiloVideo, pilar: string | null, accents: Readonly<Record<string, string>>): { principal: string } {
  if (estilo.carrusel.acento === "pilar" && pilar && accents[pilar]) return { principal: accents[pilar] };
  return { principal: estilo.graficos.acento.principal };
}
