import { aplicarSubtitulo, BIBLIOTECA_SUBTITULOS, FILTROS_SUBTITULOS } from "../edit/biblioteca-subtitulos.ts";
import type { SubtituloPreset } from "../edit/biblioteca-subtitulos.ts";
import { cargarEstiloBase, ESTILOS_BASE } from "../edit/estilos.ts";
import { dosLineas, palabrasDeEvento, rgba } from "../edit/piezas/subtitulos-palabra.ts";
import { DEFAULT_ESTILO, parseEstilo } from "../edit/style.ts";
import type { EstiloVideo } from "../edit/style.ts";
import { displayText } from "../edit/subtitle-text.ts";
import { buildSubtitleEvents } from "../edit/subtitles.ts";
import { html, raw, type Raw } from "./html.ts";

// The library on the style screen: the full styles that come with the tool and the subtitle looks, each with a live
// preview. A preview is drawn from the same numbers the renderer uses (the preset laid over a style, cut into captions
// by the real planner), scaled to the card with container units: what the card shows is what the video gets.

/** The sample phrase of every preview and when each word is said, in seconds of a loop. */
const MUESTRA = [
  { i: 0, texto: "cocina", inicio: 0.2, fin: 0.62 },
  { i: 1, texto: "integral", inicio: 0.66, fin: 1.2 },
  { i: 2, texto: "con", inicio: 1.24, fin: 1.4 },
  { i: 3, texto: "isla", inicio: 1.44, fin: 1.95 },
];
const VUELTA_S = 2.8;
/**
 * The part of the 1080×1920 frame a preview shows (a 9:10 window, closer than the whole frame so the letters can be
 * read on a card): the middle 830 px of the width, from `arribaPx` down, where the subtitles live.
 */
const ACERCAR = 1.3;
const VENTANA = { anchoPx: 1080 / ACERCAR, arribaPx: 700, altoPx: ((1080 / ACERCAR) * 10) / 9 };

/** The letter files a preview may ask the panel for: only the ones the library names. */
export const FUENTES_BIBLIOTECA: readonly string[] = [...new Set(BIBLIOTECA_SUBTITULOS.map((p) => p.subtitulos.tipografia.archivo))];

/** Pixels of the video as a share of the card's width. */
export const cqw = (px: number): string => `${Number(((px / VENTANA.anchoPx) * 100).toFixed(3))}cqw`;
const pct = (s: number): string => `${Number(((Math.min(VUELTA_S, Math.max(0, s)) / VUELTA_S) * 100).toFixed(2))}%`;
const familiaCss = (archivo: string): string => `"bib-${archivo.replace(/[^A-Za-z0-9]/g, "")}"`;

export function fuentesCss(id: string): string {
  return FUENTES_BIBLIOTECA.map((a) => `@font-face{font-family:${familiaCss(a)};font-weight:100 900;font-display:swap;src:url(/editor/${encodeURIComponent(id)}/fuente/${encodeURIComponent(a)})}`).join("\n");
}

const ENTRADA: Record<string, string> = { ninguna: "", aparecer: "", subir: "transform:translateY(1.2cqw);", pop: "transform:scale(.8);" };

/** One preview: the captions of the sample phrase with the preset's look, and the CSS that plays them in a loop. */
export function vistaSubtitulo(p: SubtituloPreset): { html: string; css: string } {
  const estilo = parseEstilo(aplicarSubtitulo(DEFAULT_ESTILO, p), p.id);
  const sub = estilo.subtitulos;
  const t = sub.tipografia;
  const c = `bp-${p.id}`;
  const { eventos } = buildSubtitleEvents(MUESTRA, VUELTA_S, estilo);
  const centro = (sub.zona.arribaPx + sub.zona.abajoPx) / 2;
  const sombra = sub.sombra ? `text-shadow:${cqw(sub.sombra.x)} ${cqw(sub.sombra.y)} ${cqw(sub.sombra.desenfoquePx)} ${rgba(sub.sombra.color, sub.sombra.opacidad)};` : "";
  const contorno = sub.contorno ? `-webkit-text-stroke:${cqw(sub.contorno.anchoPx)} ${sub.contorno.color};paint-order:stroke fill;` : "";
  const caja = sub.caja ? `background:${rgba(sub.caja.color, sub.caja.opacidad)};padding:${cqw(sub.caja.padYPx)} ${cqw(sub.caja.padXPx)};border-radius:${cqw(sub.caja.radioPx)};` : "";
  const serif = /serif|garamond/i.test(t.familia) && !/sans/i.test(t.familia);
  const css: string[] = [
    `.${c} .bib-sub{top:${Number((((centro - VENTANA.arribaPx) / VENTANA.altoPx) * 100).toFixed(2))}%}`,
    `.${c} .bib-t{font-family:${familiaCss(t.archivo)},${serif ? "Georgia,serif" : "system-ui,sans-serif"};font-weight:${t.peso};${serif ? "font-style:italic;" : ""}color:${sub.color};${sombra}${contorno}${caja}}`,
  ];
  const pa = sub.palabraActiva;
  if (pa?.modo === "pastilla") css.push(`.${c} .bib-w{display:inline-block;padding:.04em .2em;margin:0 -.06em;border-radius:.26em}`);
  if (sub.dobleLinea) css.push(`.${c} .bib-t{display:inline-flex;flex-direction:column;align-items:center;line-height:1.05}`, `.${c} .bib-l2{color:${sub.dobleLinea.color}}`);

  const clips = eventos.map((e, k) => {
    const d = Number(pct(sub.entrada.tipo === "ninguna" ? 0 : sub.entrada.duracionS).replace("%", ""));
    const a = Number(pct(e.inicio).replace("%", ""));
    const b = Number(pct(e.fin).replace("%", ""));
    const antes = a > 0.02 ? `0%,${(a - 0.01).toFixed(2)}%{opacity:0;${ENTRADA[sub.entrada.tipo] ?? ""}}` : "";
    const despues = b < 99.9 ? `${(b + 0.01).toFixed(2)}%,100%{opacity:0}` : "";
    css.push(`@keyframes ${c}-e${k}{${antes}${Math.min(b, a + d).toFixed(2)}%,${b.toFixed(2)}%{opacity:1;transform:none}${despues}}`);
    const doble = sub.modo === "frase" ? dosLineas(e.texto, e.fontPx, estilo) : null;
    let dentro: string;
    let px = e.fontPx;
    if (doble) {
      px = doble.px1;
      dentro = `<span>${doble.l1}</span><span class="bib-l2" style="font-size:${cqw(doble.px2)}">${doble.l2}</span>`;
    } else if (pa) {
      const ws = palabrasDeEvento(e, MUESTRA) ?? [];
      dentro = ws
        .map((w, j) => {
          const [p1, p2] = [pct(e.inicio + w.ini), pct(e.inicio + w.fin)];
          const n = `${c}-w${k}-${j}`;
          const kf =
            pa.modo === "color"
              ? `0%{color:${sub.color}}${p1}{color:${pa.color}}${p2},100%{color:${sub.color}}`
              : pa.modo === "relleno"
                ? `0%{opacity:.4;color:${sub.color}}${p1},100%{opacity:1;color:${pa.color}}`
                : `0%{background:transparent;color:${sub.color}}${p1}{background:${pa.color};color:${pa.texto ?? "#141312"};text-shadow:none}${p2},100%{background:transparent;color:${sub.color}}`;
          css.push(`@keyframes ${n}{${kf}}`);
          return `<span class="bib-w" style="animation-name:${n}">${w.texto}</span>`;
        })
        .join(" ");
    } else dentro = e.texto;
    return `<div class="bib-ev" style="animation-name:${c}-e${k}"><span class="bib-t" style="font-size:${cqw(px)}">${dentro}</span></div>`;
  });
  return { html: `<div class="bib-sub">${clips.join("")}</div>`, css: css.join("\n") };
}

export const BIBLIOTECA_CSS = `
.bib { position: relative; }
.bib h2 { font-size: 24px; margin: 0 0 6px; }
.bib-fi { position: absolute; width: 1px; height: 1px; opacity: 0; pointer-events: none; }
.bib-chips { display: flex; flex-wrap: wrap; gap: 8px; margin: 16px 0 18px; }
.bib-chips label { display: inline-flex; align-items: center; min-height: 40px; padding: 0 16px; border-radius: 99px; border: 1px solid var(--line); background: var(--card); font-weight: 600; font-size: 13.5px; color: var(--ink); cursor: pointer; transition: background .15s, border-color .15s; }
.bib-chips label:hover { border-color: var(--ink); }
.bib-chips label small { margin-left: 8px; font: 600 11px var(--body); color: inherit; opacity: .65; }
${["todos", ...FILTROS_SUBTITULOS.map((f) => f.id)]
  .map(
    (f) =>
      `#bib-f-${f}:checked ~ .bib-chips label[for="bib-f-${f}"] { background: var(--ink); border-color: var(--ink); color: #fff; }\n#bib-f-${f}:focus-visible ~ .bib-chips label[for="bib-f-${f}"] { outline: 3px solid var(--ph); outline-offset: 2px; }${f === "todos" ? "" : `\n#bib-f-${f}:checked ~ .bib-grid .bib-card:not([data-f~="${f}"]) { display: none; }`}`,
  )
  .join("\n")}
.bib-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(210px, 1fr)); gap: 16px; }
.bib-pv { position: relative; overflow: hidden; aspect-ratio: 9 / 10; border-radius: 10px; container-type: inline-size; background: linear-gradient(165deg, #6B7482 0%, #3A424E 45%, #14161b 100%); }
.bib-foto { position: absolute; left: ${cqw(-(1080 - VENTANA.anchoPx) / 2)}; top: ${cqw(-VENTANA.arribaPx)}; width: ${cqw(1080)}; height: ${cqw(1920)}; overflow: hidden; }
.bib-foto video { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
.bib-foto.de-lado video { inset: auto; top: 50%; left: 50%; width: 177.78%; height: 56.25%; transform: translate(-50%, -50%) rotate(90deg); }
.bib-pv::after { content: ""; position: absolute; inset: 0; background: linear-gradient(180deg, #0000 45%, #0000002e 100%); pointer-events: none; }
.bib-n { position: absolute; z-index: 3; top: 10px; left: 10px; min-width: 30px; padding: 4px 8px; border-radius: 8px; background: #000000b8; color: #fff; font: 700 11px/1 var(--body); letter-spacing: .08em; text-align: center; backdrop-filter: blur(6px); }
.bib-sub { position: absolute; z-index: 2; left: 0; right: 0; height: 0; }
.bib-ev { position: absolute; left: 0; right: 0; top: 0; display: flex; justify-content: center; transform: none; animation: ${VUELTA_S}s linear infinite both; }
.bib-ev > .bib-t { transform: translateY(-50%); text-align: center; white-space: nowrap; line-height: 1.1; }
.bib-w { animation: ${VUELTA_S}s step-end infinite both; }
.bib-card .ed-lb span { display: block; }
.bib-card input:checked + .ed-card .bib-n { background: var(--ph); color: #fff; }
.bib-est { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px; margin: 14px 0 0; }
@media (min-width: 64rem) { .bib-est { grid-template-columns: repeat(4, minmax(0, 1fr)); } }
.bib-est .ed-preset { margin: 0; padding: 8px 8px 60px; height: 100%; justify-content: flex-start; gap: 0; }
.bib-est .ed-preset b { padding: 12px 8px 6px; }
.bib-est .ed-preset b small { display: block; margin-top: 3px; font: 400 12.5px var(--body); letter-spacing: 0; color: var(--muted); }
.bib-est .ed-preset b em { font-style: normal; color: var(--ph); }
.bib-est .ed-preset > span { padding: 0 8px; font-size: 13px; line-height: 1.4; }
.bib-est .ed-preset::after { right: 14px; bottom: 14px; }
.bib-arte { position: relative; display: grid; place-items: center; width: 100%; aspect-ratio: 16 / 10; border-radius: 10px; overflow: hidden; container-type: inline-size; }
.bib-arte .bib-n { background: #00000026; color: #000; backdrop-filter: none; }
.bib-arte i { font-style: normal; display: block; text-align: center; line-height: .95; }
.bib-marco { display: grid; place-items: center; width: 50%; aspect-ratio: 9 / 12; border-radius: 12px; background: linear-gradient(165deg, #4A5160, #14161b); transform: rotate(-3deg); }
.bib-uso { position: absolute; left: 20px; bottom: 22px; font: 700 11px/1 var(--body); letter-spacing: .08em; text-transform: uppercase; color: #fff; background: var(--ok); padding: 6px 10px; border-radius: 999px; }
.bib-est .ed-preset.on { border-color: var(--ph); box-shadow: 0 0 0 4px #2563eb22; }
.ed-gancho { margin: 0 0 34px; }
@media (prefers-reduced-motion: reduce) { .bib-ev, .bib-w { animation: none; } .bib-ev:not(:first-child) { display: none; } }
`;

const PASTELES = ["#EEF1F7", "#E7F5EE", "#FBF1D9", "#F1ECFA"];
const dos = (n: number): string => String(n + 1).padStart(2, "0");

/** «Biblioteca de estilos»: the last word in the accent color, like the headings of the screen. */
function nombreConCursiva(nombre: string): Raw {
  const resto = /\s*\((.*)\)$/.exec(nombre)?.[1];
  const m = /^(.*\S)\s+(\S+)$/.exec(nombre.replace(/\s*\(.*\)$/, ""));
  return html`${m ? html`${m[1]} <em>${m[2]}</em>` : html`<em>${nombre.replace(/\s*\(.*\)$/, "")}</em>`}${resto ? html`<small>${resto}</small>` : ""}`;
}

export interface EstiloCompletoUi {
  id: string;
  nombre: string;
  desc: string;
  estilo: EstiloVideo;
}

let completos: Promise<EstiloCompletoUi[]> | undefined;
/** The full styles that come with the tool, read once. */
export function estilosCompletos(): Promise<EstiloCompletoUi[]> {
  completos ??= Promise.all(ESTILOS_BASE.map(async (b) => ({ id: b.id, nombre: b.nombre, desc: b.desc, estilo: await cargarEstiloBase(b.id) })));
  return completos;
}

/** The full style a project has on, or null when it mixes its own. */
export const estiloCompletoActual = (estilo: EstiloVideo, lista: readonly EstiloCompletoUi[]): string | null => lista.find((c) => JSON.stringify(c.estilo) === JSON.stringify(estilo))?.id ?? null;

/** `desde`: how many cards come before these on the screen, so the numbers keep counting (the saved styles follow the four that come with the tool). */
export function estilosCompletosHtml(lista: readonly EstiloCompletoUi[], actual: string | null, desde = 0): Raw {
  return html`<div class="bib-est">${lista.map((c, k) => {
    const i = k + desde;
    const g = c.estilo.graficos;
    const p = g.gancho.pesada;
    const letra = `font-family:${familiaCss(p.archivo)},${p.cursiva ? "Georgia,serif" : "system-ui,sans-serif"};font-weight:${p.peso};${p.cursiva ? "font-style:italic;" : ""}`;
    const caso = (s: string) => displayText(s, g.gancho.letras);
    const mayus = g.gancho.letras === "mayusculas";
    return html`<button type="submit" name="preset" value="${c.id}" formnovalidate class="ed-preset${actual === c.id ? " on" : ""}" aria-label="${c.nombre}. ${c.desc}${actual === c.id ? ". En uso" : ""}"><span class="bib-arte" style="background:${PASTELES[i % PASTELES.length]!}"><span class="bib-n">${dos(i)}</span><span class="bib-marco"><i style="${letra}color:${g.texto};letter-spacing:${g.gancho.espaciadoEm}em"><span style="display:block;font-size:${mayus ? 5 : 6.5}cqw;opacity:.9">${caso("la")}</span><span style="display:block;font-size:${mayus ? 7.4 : 11.5}cqw;color:${g.acento.principal}">${caso("pradera")}</span></i></span></span><b>${nombreConCursiva(c.nombre)}</b><span>${c.desc}</span>${actual === c.id ? html`<span class="bib-uso">En uso</span>` : ""}</button>`;
  })}</div>`;
}

export interface BibliotecaVista {
  /** The preset the style has on now, or null. */
  actual: string | null;
  /** A take of the project to show behind the captions (already a safe URL of the panel), or null for a plain backdrop. */
  foto: string | null;
  /** That take was shot with the camera on its side: the preview turns it upright, like the takes screen does. */
  fotoDeLado?: boolean;
}

export function bibliotecaSubtitulosHtml(d: BibliotecaVista): Raw {
  const vistas = BIBLIOTECA_SUBTITULOS.map((p) => vistaSubtitulo(p));
  const cuenta = (f: string) => BIBLIOTECA_SUBTITULOS.filter((p) => (p.filtros as readonly string[]).includes(f)).length;
  const filtros = [{ id: "todos", nombre: "Todos", n: BIBLIOTECA_SUBTITULOS.length }, ...FILTROS_SUBTITULOS.map((f) => ({ id: f.id, nombre: f.nombre, n: cuenta(f.id) }))];
  return html`<style>${raw(vistas.map((v) => v.css).join("\n"))}</style>
<div class="ed-sec bib" id="subtitulos"><p class="ed-eyebrow">Subtítulos · ${BIBLIOTECA_SUBTITULOS.length} estilos</p>
<h2>Biblioteca <em class="hl">de subtítulos.</em></h2>
<p class="muted">Así se va a leer lo que dices. Toca uno para elegirlo; si no tocas ninguno, los subtítulos quedan como están.</p>
${filtros.map((f, i) => html`<input type="radio" class="bib-fi" name="bib-f" id="bib-f-${f.id}" form="bib-sin-enviar" aria-label="Ver: ${f.nombre}"${i === 0 ? raw(" checked") : ""}>`)}
<div class="bib-chips">${filtros.map((f) => html`<label for="bib-f-${f.id}">${f.nombre}<small>${f.n}</small></label>`)}</div>
<div class="bib-grid">${BIBLIOTECA_SUBTITULOS.map(
    (p, i) =>
      html`<label class="ed-opt bib-card" data-f="${p.filtros.join(" ")}"><input type="radio" name="subtitulo" value="${p.id}"${d.actual === p.id ? raw(" checked") : ""}><div class="ed-card"><div class="bib-pv bp-${p.id}">${d.foto ? html`<span class="bib-foto${d.fotoDeLado ? " de-lado" : ""}"><video src="${d.foto}#t=1" preload="metadata" muted playsinline tabindex="-1" aria-hidden="true"></video></span>` : ""}<span class="bib-n">${dos(i)}</span>${raw(vistas[i]!.html)}</div><div class="ed-lb"><b>${p.nombre}</b><span>${p.uso}</span></div></div></label>`,
  )}</div></div>`;
}
