import type { GraficosEstilo } from "../style.ts";
import { rgba } from "./subtitulos-palabra.ts";

/**
 * What keeps the text of the graphics readable over a bright picture (gold on beige, white on a pale wall). Four ways, chosen
 * in the style (`graficos.contraste`): `suave` (only the style's own soft shadow, like the reference reel), `sombra` (a stronger shadow), `contorno` (the default: the same shadow plus a thin dark
 * outline painted behind the fill) and `fondo` (a soft dark glow behind the whole block).
 * `texto` goes in the rule of every line of text; `fondo` (empty unless the mode is `fondo`) in the rule of the block around it.
 */
export function contrasteCss(g: GraficosEstilo): { texto: string; fondo: string } {
  if (g.contraste === "suave") return { texto: g.sombra ? `text-shadow:${g.sombra.x}px ${g.sombra.y}px ${g.sombra.desenfoquePx}px ${rgba(g.sombra.color, g.sombra.opacidad)};` : "", fondo: "" };
  const sombras = [
    ...(g.sombra ? [`${g.sombra.x}px ${g.sombra.y}px ${g.sombra.desenfoquePx}px ${rgba(g.sombra.color, g.sombra.opacidad)}`] : []),
    `0px 2px 5px ${rgba("#000000", 0.55)}`,
    `0px 0px 30px ${rgba("#000000", 0.5)}`,
  ];
  const texto = `text-shadow:${sombras.join(",")};`;
  if (g.contraste === "contorno") return { texto: `${texto}paint-order:stroke fill;-webkit-text-stroke:0.07em ${rgba("#000000", 0.5)};`, fondo: "" };
  if (g.contraste === "fondo") return { texto, fondo: `background:radial-gradient(ellipse 62% 55% at 50% 50%,${rgba("#000000", 0.5)} 0%,${rgba("#000000", 0)} 100%);` };
  return { texto, fondo: "" };
}

export type NivelSombra = "fuerte" | "halo";

/**
 * The stronger soft shadow the contrast guard asks for on a bright picture, as a `text-shadow` value (no trailing `;`).
 * `fuerte`: a tighter and a wider dark shadow. `halo`: the same plus three soft, wide glows that hug the glyphs and fade
 * out on their own: there is no box and no gradient, so no grey band or edge can show. `base` (the style's own shadow) goes first.
 */
export function sombraReforzada(nivel: NivelSombra, base?: GraficosEstilo["sombra"] | null): string {
  const negro = (a: number) => rgba("#000000", a);
  const capas = [
    ...(base ? [`${base.x}px ${base.y}px ${base.desenfoquePx}px ${rgba(base.color, base.opacidad)}`] : []),
    `0px 2px 4px ${negro(0.6)}`,
    `0px 0px 18px ${negro(0.6)}`,
    `0px 4px 30px ${negro(0.5)}`,
    ...(nivel === "halo" ? [`0px 0px 44px ${negro(0.7)}`, `0px 0px 74px ${negro(0.55)}`, `0px 0px 110px ${negro(0.4)}`] : []),
  ];
  return capas.join(",");
}
