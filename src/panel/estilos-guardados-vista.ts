import { ESTILOS_BASE } from "../edit/estilos.ts";
import type { EstiloVideo } from "../edit/style.ts";
import { estilosCompletosHtml } from "./editor-biblioteca.ts";
import { cargarPresetGuardado, listarMisEstilos } from "./estilos-guardados.ts";
import { html, raw } from "./html.ts";

// What «Copiar un estilo» adds to the «Tu estilo» screen: the styles the owner saved, as one-click presets next to the
// ones that come with the tool, and the way in to copy the style of another reel.

/** The mark of the style screen the block goes before: the divider «O arma el tuyo, opción por opción». */
const ANTES_DE = '<p class="ed-or">';

const COPIAR_CSS = `.ed-copiar-link { margin: 14px 0 0; font-size: 14.5px; font-weight: 600; }
.ed-copiar-link a { text-underline-offset: 4px; }`;

/** `estilo`: the saved style itself, when it could be read: with it the preset is a card like the ones that come with the tool. */
export function misEstilosHtml(estilos: readonly { preset: string; nombre: string; desc: string; estilo?: EstiloVideo | null }[]): string {
  const tarjetas = estilos.flatMap((e) => (e.estilo ? [{ id: e.preset, nombre: e.nombre, desc: e.desc, estilo: e.estilo }] : []));
  const sueltos = estilos.filter((e) => !e.estilo);
  const bloque = html`<style>${raw(COPIAR_CSS)}</style><div class="ed-sec">${
    estilos.length === 0
      ? ""
      : html`<p class="ed-eyebrow">Mis estilos · ${estilos.length}</p><p class="muted">Los que guardaste al copiar el estilo de un video. Un clic y queda todo.</p>
${tarjetas.length > 0 ? estilosCompletosHtml(tarjetas, null, ESTILOS_BASE.length) : ""}${sueltos.map((e) => html`<button type="submit" name="preset" value="${e.preset}" formnovalidate class="ed-preset"><b>${e.nombre}</b><span>${e.desc}</span></button>`)}`
  }<p class="ed-copiar-link"><a href="/editor/referencias">¿Viste un reel que te encanta? Cópiale el estilo ↗</a></p></div>`;
  return String(bloque);
}

/** The style screen with the saved styles and the link, placed right after the styles that come with the tool. */
export async function conMisEstilos(pagina: string, brandDir: string): Promise<string> {
  const i = pagina.indexOf(ANTES_DE);
  if (i === -1) return pagina;
  const lista = await listarMisEstilos(brandDir).catch(() => []);
  const estilos = await Promise.all(lista.map(async (e) => ({ ...e, estilo: await cargarPresetGuardado(e.preset, { brandDir, refsRoot: undefined }).catch(() => null) })));
  return `${pagina.slice(0, i)}${misEstilosHtml(estilos)}\n${pagina.slice(i)}`;
}
