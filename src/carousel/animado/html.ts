import { cifraHtml } from "../../edit/piezas/cifra-gigante.ts";
import { ganchoHtml } from "../../edit/piezas/gancho-apilado.ts";
import { cssString } from "../../edit/piezas/subtitulos-palabra.ts";
import { s3, type PiezaHtml } from "../../edit/piezas/util.ts";
import type { EstiloVideo } from "../../edit/style.ts";
import type { Slide } from "../schema.ts";
import { cifraComoPieza, estiloParaCarrusel, palabrasDeEntrada, tituloComoGancho } from "./adaptadores.ts";
import { chipHtml, compararHtml, contenidoClip, cuerpoHtml, fijaHtml, listaHtml, marcaHtml, pastillaHtml, pieHtml, type BloqueCtx } from "./bloques.ts";
import { contenidoDe, doblar, loopProblems, splitStat, zonasDe, type Bloque, type LaminaPlan } from "./plan.ts";

/** The page behind every animated slide: dark, like the reels' footage. Not a style field in this step. */
export const FONDO_CARRUSEL = "#0B0B12";

/** Every text node of the composition's body, unescaped and trimmed: what the slide actually draws. */
export function textosDelHtml(html: string): string[] {
  const body = /<body>([\s\S]*)<\/body>/.exec(html)?.[1] ?? html;
  return body
    .split(/<[^>]*>/)
    .map((t) =>
      t
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .replace(/&amp;/g, "&")
        .trim(),
    )
    .filter((t) => t !== "");
}

const palabras = (s: string): string[] => doblar(s).split(" ").filter(Boolean);

/** Whether `parte` appears in `todo` as whole words in a row (a «5» is not inside «15»). */
function enPalabras(parte: string[], todo: string[]): boolean {
  if (parte.length === 0) return true;
  for (let i = 0; i + parte.length <= todo.length; i++) if (parte.every((w, j) => todo[i + j] === w)) return true;
  return false;
}

/**
 * The drawn strings that are not whole words in a row of some allowed string (both folded). Empty = nothing invented.
 * Whole words, not substrings: a stray «5» must not pass because the copy says «15».
 */
export function auditarTextos(textos: readonly string[], permitidos: readonly string[]): string[] {
  const todos = permitidos.map(palabras);
  return textos.filter((t) => {
    const p = palabras(t);
    return !todos.some((x) => enPalabras(p, x));
  });
}

/** Everything that keeps a slide from being written as animated: the loop-seam rules and the text audit, in plain words. */
export function revisarLamina(plan: LaminaPlan, textos: readonly string[], permitidos: readonly string[]): string[] {
  return [...loopProblems(plan), ...auditarTextos(textos, permitidos).map((t) => `dibujaría «${t}», que no está en el texto del carrusel`)];
}

/** One full HyperFrames composition for one slide. Pure: the same plan and style give the same bytes. */
export function laminaHtml(
  plan: LaminaPlan,
  a: { slide: Slide; estilo: EstiloVideo; acento: string; handle: string | null; pngRel?: string; fondo?: string; keyword?: string | null; extra?: PiezaHtml[] },
): { html: string; fuentes: { archivo: string }[]; textos: string[] } {
  const zonas = plan.zonas ?? zonasDe(plan.diseno, a.estilo);
  const estilo = estiloParaCarrusel(a.estilo, { acento: a.acento, zonaTitulo: zonas.titulo });
  const ctx: BloqueCtx = { estilo, acento: a.acento, zonas, itemPx: plan.itemPx };
  const piezas: PiezaHtml[] = [];
  const de = (tipo: Bloque["tipo"]) => plan.bloques.filter((b) => b.tipo === tipo);

  if (plan.diseno === "fija") {
    if (!a.pngRel) throw new Error(`No encuentro la imagen de la lámina ${plan.indice + 1} para dejarla fija.`);
    for (const b of de("fija")) piezas.push(fijaHtml(a.pngRel, b, ctx));
  } else {
    for (const b of de("chip")) piezas.push(chipHtml(b.textos[0]!, b, ctx));
    for (const b of de("titulo")) {
      const words = palabrasDeEntrada(b.filasS ?? [b.entradaS], estilo.graficos.entrada.adelantoS);
      piezas.push(ganchoHtml(tituloComoGancho(plan, plan.tituloPx!, b.id), 0, { estilo, acento: "principal", words }));
    }
    for (const b of de("cifra")) {
      const split = splitStat(a.slide.stat!)!;
      const pieza = cifraComoPieza(split, plan, estilo, b.id);
      if ("error" in pieza) throw new Error(`La lámina ${plan.indice + 1}: ${pieza.error}.`);
      const words = palabrasDeEntrada([b.entradaS, b.entradaS], estilo.graficos.entrada.adelantoS);
      piezas.push(cifraHtml(pieza, { estilo, acento: "principal", words, sinUnidad: split.unidad === null }));
    }
    const contenido = plan.bloques.filter((b) => b.tipo === "cuerpo" || b.tipo === "lista" || b.tipo === "comparar" || b.tipo === "pastilla");
    if (contenido.length > 0) {
      const inicioClip = contenido[0]!.entradaS;
      const c = contenidoDe(a.slide, a.keyword ?? null);
      const sub = { ...ctx, inicioClip };
      const partes = contenido.map((b) => {
        if (b.tipo === "lista") return listaHtml(b.textos, b, sub);
        if (b.tipo === "comparar") return compararHtml(c.comparar!, b, sub);
        if (b.tipo === "pastilla") return pastillaHtml(b.textos[0]!, b, sub);
        return cuerpoHtml(b.textos, b, sub);
      });
      const envolvente: Bloque = { ...contenido[0]!, id: `l${plan.indice + 1}-contenido` };
      piezas.push(contenidoClip(partes, envolvente, ctx));
    }
    for (const b of de("pie")) piezas.push(pieHtml(b.textos[0]!, b, ctx));
    for (const b of de("marca")) piezas.push(marcaHtml(b.textos[0]!, { ...ctx, duracionS: plan.duracionS }));
  }
  piezas.push(...(a.extra ?? []));

  const archivos: string[] = [];
  const caras: string[] = [];
  for (const f of piezas.flatMap((p) => p.fuentes)) {
    if (archivos.includes(f.archivo)) continue;
    archivos.push(f.archivo);
    caras.push(`@font-face{font-family:"${cssString(f.familia)}";font-weight:${f.peso};font-style:${f.cursiva ? "italic" : "normal"};src:url("assets/fonts/${encodeURIComponent(f.archivo)}")}`);
  }
  const fondo = a.fondo ?? FONDO_CARRUSEL;
  const css = [
    ...caras,
    "html,body{margin:0;padding:0}",
    `#root{position:relative;width:${estilo.lienzo.ancho}px;height:${estilo.lienzo.alto}px;overflow:hidden;background:${fondo}}`,
    ...new Set(piezas.flatMap((p) => p.css)),
  ];
  const html = `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<title>carrusel</title>
<style>
${css.join("\n")}
</style>
</head>
<body>
<div id="root" data-composition-id="carrusel" data-width="${estilo.lienzo.ancho}" data-height="${estilo.lienzo.alto}" data-fps="${estilo.lienzo.fps}" data-start="0" data-duration="${s3(plan.duracionS)}">
${piezas.map((p) => p.clips).join("\n")}
</div>
</body>
</html>
`;
  return { html, fuentes: archivos.map((archivo) => ({ archivo })), textos: textosDelHtml(html) };
}
