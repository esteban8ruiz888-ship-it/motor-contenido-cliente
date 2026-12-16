import type { EstiloVideo } from "../edit/style.ts";
import { editorPage } from "./editor-views.ts";
import { html, raw, type Raw } from "./html.ts";
import type { EstadoReferencia } from "./referencias.ts";
import type { Ficha, Medidas } from "./referencias-estudio.ts";

// The screens of «Copiar un estilo», drawn with the panel's own design system (html.ts), like the rest of the editor.

const REF_CSS = `
.rf-how { display: grid; gap: 14px; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); margin: 18px 0 6px; }
.rf-how > div { background: var(--card); border: 1px solid var(--line); border-radius: 16px; padding: 16px 18px; }
.rf-how .n, .rf-move .n { width: 28px; height: 28px; border-radius: 50%; background: var(--ink); color: #fff; display: grid; place-items: center; font: 700 13px var(--display); margin: 0 0 10px; }
.rf-how b, .rf-move b { display: block; font: 700 16px/1.25 var(--display); margin: 0 0 4px; }
.rf-how span, .rf-move span { color: var(--muted); font-size: 14px; }
.rf-list { display: grid; gap: 16px; grid-template-columns: repeat(auto-fill, minmax(250px, 1fr)); }
.rf-item { display: flex; flex-direction: column; gap: 10px; background: var(--card); border: 1px solid var(--line); border-radius: 16px; padding: 16px 18px; text-decoration: none; transition: transform .15s, border-color .15s; }
.rf-item:hover { transform: translateY(-1px); border-color: var(--ink); }
.rf-item b { font: 700 17px/1.2 var(--display); }
.rf-item .rf-meta { display: flex; justify-content: space-between; align-items: center; gap: 8px; color: var(--muted); font-size: 13px; }
.rf-dots { display: flex; gap: 6px; min-height: 22px; }
.rf-dots i { width: 22px; height: 22px; border-radius: 50%; border: 1px solid #00000026; }
.rf-link { display: flex; flex-wrap: wrap; gap: 10px; width: 100%; }
.rf-link .ed-input { flex: 1; width: auto; min-width: 14rem; }
.rf-tips { margin: 26px 0 0; }
.rf-tips ul { margin: 8px 0 0; padding-left: 20px; color: var(--muted); font-size: 14.5px; }
.rf-tips li { margin: 4px 0; }
.rf-top { display: grid; gap: 24px; grid-template-columns: minmax(0, 1fr); margin: 24px 0 8px; align-items: start; }
.rf-top .ed-stage video { max-width: 300px; }
.rf-col { display: grid; gap: 18px; min-width: 0; }
.rf-card h3 { margin: 0 0 12px; }
.rf-pal { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 14px 18px; }
.rf-sw { display: flex; align-items: center; gap: 12px; min-width: 0; }
.rf-sw i { width: 46px; height: 46px; border-radius: 50%; border: 1px solid #00000026; flex: none; }
.rf-sw b { display: block; font: 600 12px var(--body); letter-spacing: .04em; }
.rf-sw span { display: block; color: var(--muted); font-size: 13px; line-height: 1.3; }
.rf-nums { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; }
.rf-num { background: var(--paper); border: 1px solid var(--line); border-radius: 14px; padding: 16px 18px; }
.rf-num b { display: block; font: 800 30px/1 var(--display); letter-spacing: -.02em; margin: 0 0 6px; }
.rf-num span { display: block; color: var(--muted); font-size: 12.5px; line-height: 1.3; }
.rf-txt { margin: 12px 0 0; color: var(--ink); font-size: 14.5px; }
.rf-dl { display: grid; grid-template-columns: minmax(0, 1fr); gap: 12px; margin: 0; }
.rf-dl dt { font: 600 10.5px/1.2 var(--body); letter-spacing: .1em; text-transform: uppercase; color: var(--muted); margin: 0 0 3px; }
.rf-dl dd { margin: 0; font-size: 14.5px; color: var(--ink); }
.rf-moves { display: grid; gap: 16px; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); }
.rf-move { background: var(--card); border: 1px solid var(--line); border-radius: 16px; padding: 16px 18px; }
.rf-two { display: grid; gap: 18px; grid-template-columns: minmax(0, 1fr); align-items: start; }
.rf-prev-wrap { display: flex; flex-wrap: wrap; gap: 22px; align-items: center; }
.rf-prev { position: relative; flex: none; width: 216px; aspect-ratio: 9 / 16; border-radius: 26px; overflow: hidden; background: #14161b; border: 5px solid var(--ink); }
.rf-prev::before { content: ""; position: absolute; inset: 0; background: linear-gradient(180deg, #0000 30%, #0007 100%), linear-gradient(0deg, #0004, #0004); }
.rf-prev .ed-w { position: absolute; left: 8%; right: 8%; top: 17%; text-shadow: 0 3px 14px #0009; }
.rf-prev .ed-w small { font-size: 15px; margin: 0 0 2px; }
.rf-prev .ed-w big { font-size: 34px; line-height: .95; }
.rf-sub { position: absolute; left: 8%; right: 8%; top: 66%; text-align: center; font-size: 15px; line-height: 1.25; }
.rf-sub span { display: inline-block; }
.rf-prev-note { flex: 1; min-width: 12rem; color: var(--muted); font-size: 14px; }
.rf-prev-note b { color: var(--ink); }
.rf-use { background: var(--card); border: 1.5px solid var(--ink); border-radius: 22px; padding: 22px 20px; margin: 34px 6px 0 0; box-shadow: 6px 6px 0 var(--ink); }
.rf-use h2 { margin: 0 0 6px; font-size: 22px; }
.rf-use p { color: var(--muted); margin: 0 0 16px; max-width: 60ch; }
.rf-proy { display: flex; flex-wrap: wrap; gap: 8px; max-height: 204px; overflow: auto; padding: 2px; margin: 0 0 18px; }
.rf-proy button { min-height: 40px; padding: 0 14px; font-size: 14px; border-radius: 12px; }
.rf-use-foot { display: flex; flex-wrap: wrap; gap: 12px; align-items: center; padding-top: 18px; border-top: 1px solid var(--line); }
.rf-guia { margin: 44px 0 0; scroll-margin-top: 20px; }
.rf-guia h2 { font-size: 24px; margin: 0 0 6px; }
.rf-gancho { background: var(--ink); color: #fff; border-radius: 16px; padding: 18px 20px; margin: 18px 0; }
.rf-gancho .ed-eyebrow { color: #B1ACA0; }
.rf-gancho p:not(.ed-eyebrow) { margin: 0; font: 600 19px/1.35 var(--display); }
.rf-decir { margin: 8px 0 0; padding: 0; list-style: none; counter-reset: d; display: grid; gap: 10px; }
.rf-decir li { counter-increment: d; display: flex; gap: 12px; align-items: baseline; font-size: 15px; }
.rf-decir li::before { content: counter(d); flex: none; width: 24px; height: 24px; border-radius: 50%; background: var(--grid); display: grid; place-items: center; font: 700 12px var(--body); }
.rf-checks { display: grid; gap: 10px; margin: 10px 0 0; }
.rf-check { display: flex; gap: 14px; align-items: flex-start; background: var(--card); border: 1px solid var(--line); border-radius: 16px; padding: 16px 18px; cursor: pointer; transition: border-color .15s, background .15s; }
.rf-check:hover { border-color: var(--faint); }
.rf-check input { width: 22px; height: 22px; margin: 2px 0 0; flex: none; accent-color: var(--ph); cursor: pointer; }
.rf-check b { display: block; font: 700 16px/1.25 var(--display); }
.rf-check .rf-enc { display: block; font-size: 14px; color: var(--ink); margin: 3px 0 0; }
.rf-check .rf-tip { display: block; font-size: 13.5px; color: var(--muted); margin: 3px 0 0; }
.rf-check .rf-dur { display: inline-block; font: 600 11px var(--body); background: var(--grid); border-radius: 99px; padding: 3px 10px; margin: 0 0 0 8px; vertical-align: middle; letter-spacing: .02em; white-space: nowrap; }
.rf-check:has(input:checked) { background: #E7F5EE; border-color: #BFE3D0; }
.rf-check:has(input:checked) b { text-decoration: line-through; text-decoration-color: var(--ok); }
.rf-apoyo { grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); }
.rf-apoyo .rf-check b { font: 500 15px/1.3 var(--body); letter-spacing: 0; }
.rf-cuenta { font: 600 12px var(--body); color: var(--muted); letter-spacing: .06em; }
.rf-hojas { margin: 22px 0 0; }
.rf-hojas summary { cursor: pointer; font-weight: 700; font-size: 14px; display: inline-flex; align-items: center; min-height: 44px; padding: 0 16px; border-radius: 14px; border: 1.5px solid var(--line); background: var(--card); list-style: none; }
.rf-hojas summary::-webkit-details-marker { display: none; }
.rf-hojas summary::after { content: "＋"; margin-left: 10px; }
.rf-hojas[open] summary::after { content: "－"; }
.rf-hojas img { display: block; width: 100%; height: auto; border-radius: 14px; margin: 14px 0 0; border: 1px solid var(--line); }
.rf-nunca { margin: 6px 0 0; padding-left: 20px; font-size: 14.5px; color: var(--ink); }
.rf-nunca li { margin: 3px 0; }
@media (min-width: 64rem) {
.rf-top { grid-template-columns: 340px minmax(0, 1fr); }
.rf-two { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); }
}
`;

const css = (): Raw => html`<style>${raw(REF_CSS)}</style>`;
const csrfField = (csrf: string): Raw => html`<input type="hidden" name="_csrf" value="${csrf}">`;
const enc = encodeURIComponent;
const HEX = /^#[0-9A-Fa-f]{6}$/;
const color = (c: string, d = "#FFFFFF"): string => (HEX.test(c) ? c : d);

const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
function fechaCorta(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  const mes = m ? MESES[Number(m[2]) - 1] : undefined;
  return m && mes ? `${Number(m[3])} de ${mes}` : "";
}

/** 1.91 as «1,9»; 30 as «30». */
const numero = (n: number): string => (Number.isInteger(n) ? String(n) : n.toFixed(1).replace(/\.0$/, "").replace(".", ","));

const ESTADO_TEXTO: Record<EstadoReferencia["estado"], string> = { estudiando: "Estudiando…", lista: "Listo", error: "Se detuvo" };

export function referenciasListView(d: { referencias: readonly { id: string; nombre: string | null; creado: string; estado: EstadoReferencia["estado"]; colores?: readonly string[] }[]; ocupado: boolean }): string {
  return editorPage(
    "Copiar un estilo",
    html`${css()}<section class="ed-hero"><p class="ed-eyebrow">Editor de video · Copiar un estilo</p>
<h1>Copia el estilo de un <em class="hl">reel que te encanta.</em></h1>
<p class="lead-in">Sube ese video que viste y dijiste «así quiero los míos». Lo estudio cuadro por cuadro, te cuento cómo está hecho y te dejo ese estilo listo para tus videos, con una guía de cómo grabar.</p>
<a class="btn dark" href="/editor/referencias/nuevo">Estudiar un video</a></section>
<div class="rf-how"><div><span class="n">1</span><b>Subes el reel</b><span>El archivo del video que te gusta.</span></div>
<div><span class="n">2</span><b>Lo estudio</b><span>Colores, letra, ritmo y movimiento. Tarda unos minutos.</span></div>
<div><span class="n">3</span><b>Lo usas con un clic</b><span>En cualquiera de tus videos, y con la guía para grabar.</span></div></div>
<p class="ed-eyebrow ed-eyebrow-sec">Estilos que ya copiaste</p>
${
  d.referencias.length === 0
    ? html`<p class="muted">Todavía no has copiado ningún estilo. Empieza con el botón de arriba.</p>`
    : html`<div class="rf-list">${d.referencias.map(
        (r) => html`<a class="rf-item" href="/editor/referencias/${enc(r.id)}"><div class="rf-dots">${(r.colores ?? []).slice(0, 5).map((c) => html`<i style="background:${color(c)}"></i>`)}</div><b>${r.nombre ?? "Video de referencia"}</b>
<div class="rf-meta"><span>${fechaCorta(r.creado)}</span><span class="badge${r.estado === "lista" ? " ok" : ""}">${ESTADO_TEXTO[r.estado]}</span></div></a>`,
      )}</div>`
}
<div class="ed-foot"><a href="/editor">← Mis videos</a></div>`,
  );
}

const megas = (bytes: number): string => (bytes >= 1024 ** 3 ? `${Number((bytes / 1024 ** 3).toFixed(1))} GB` : `${Math.max(1, Math.round(bytes / 1024 ** 2))} MB`);

export function referenciaNuevoView(d: { csrf: string; enlace: boolean; ocupado: boolean; maxBytes: number; nonce: string }): string {
  const off = d.ocupado ? raw(" disabled") : "";
  return editorPage(
    "Estudiar un video",
    html`${css()}<p class="ed-eyebrow">Copiar un estilo · Video nuevo</p>
<h1>Sube el <em class="hl">video de referencia.</em></h1>
<p class="lead-in">Un solo video: el reel cuyo estilo quieres. Estudio hasta el primer minuto. No lo publico ni lo comparto: se queda en tu equipo.</p>
${d.ocupado ? html`<p class="card capture-ask">Ahora estoy estudiando otro video. Cuando termine podrás subir el siguiente: estudio uno a la vez.</p>` : ""}
<form method="post" action="/editor/referencias/subir?csrf=${d.csrf}" enctype="multipart/form-data" class="ed-subir" data-subir>
<label class="ed-drop" data-drop><input type="file" name="video" accept="video/mp4,video/quicktime,.mp4,.mov,.m4v" required${off}><span class="ed-drop-ic" aria-hidden="true">↑</span><b>Arrastra el video aquí</b><span class="ed-drop-sub">o <u>elígelo desde tu equipo</u></span><small>MP4 o MOV, hasta ${megas(d.maxBytes)}. Se guarda en tu equipo.</small><em class="ed-drop-sel" data-drop-sel hidden></em></label>
<button type="submit" class="dark"${off}>Estudiar este video</button></form>
${
  d.enlace
    ? html`<p class="ed-or"><span>O pega el enlace</span></p>
<form method="post" action="/editor/referencias/enlace" data-enlace>${csrfField(d.csrf)}<label class="reply-label" for="enlace">Enlace del video (Instagram, TikTok o YouTube)</label>
<div class="rf-link"><input type="url" id="enlace" name="enlace" class="ed-input" maxlength="400" required placeholder="https://www.instagram.com/reel/…"${off}><button type="submit"${off}>Traer y estudiar</button></div>
<p class="small muted">Si la red no deja bajarlo, guarda el video en tu equipo y súbelo arriba.</p></form>`
    : html`<p class="card capture-ask">¿Lo viste en Instagram o TikTok? Guarda el video y súbelo aquí: en este equipo no puedo traerlo desde un enlace.</p>`
}
<div class="rf-tips"><p class="ed-eyebrow">Para que salga bien</p>
<ul><li>Elige un reel donde se vean bien los textos y los cambios de toma.</li><li>Mejor el video original que una grabación de pantalla.</li><li>El estudio tarda entre 3 y 6 minutos. Puedes dejar la pantalla abierta o volver después.</li></ul></div>
<div class="ed-foot"><a href="/editor/referencias">← Copiar un estilo</a></div>
<script nonce="${d.nonce}">${raw(`(function(){var dz=document.querySelector("[data-drop]");if(dz){var inp=dz.querySelector("input"),sel=dz.querySelector("[data-drop-sel]");var show=function(){var n=inp.files?inp.files.length:0;sel.hidden=n===0;sel.textContent=n===0?"":inp.files[0].name;dz.classList.toggle("ok",n>0);};inp.addEventListener("change",show);["dragenter","dragover"].forEach(function(t){dz.addEventListener(t,function(e){e.preventDefault();if(!inp.disabled)dz.classList.add("over");});});["dragleave","drop"].forEach(function(t){dz.addEventListener(t,function(e){e.preventDefault();dz.classList.remove("over");});});dz.addEventListener("drop",function(e){if(inp.disabled||!e.dataTransfer||!e.dataTransfer.files.length)return;var dt=new DataTransfer();dt.items.add(e.dataTransfer.files[0]);inp.files=dt.files;show();});}[["[data-subir]","Subiendo… no cierres esta página","Estudiar este video"],["[data-enlace]","Trayendo el video…","Traer y estudiar"]].forEach(function(x){var f=document.querySelector(x[0]);if(!f)return;var b=f.querySelector('button[type="submit"]');f.addEventListener("submit",function(){setTimeout(function(){if(b){b.disabled=true;b.textContent=x[1];}},0);});window.addEventListener("pageshow",function(){if(b&&!b.hasAttribute("data-off")){b.disabled=${d.ocupado ? "true" : "false"};b.textContent=x[2];}});});})();`)}</script>`,
  );
}

const ICONO: Record<string, string> = { hecho: "✓", haciendo: "…", pendiente: "" };

export function referenciaAvanceView(d: { id: string; csrf: string; estado: EstadoReferencia; ocupado: boolean; nonce: string }): string {
  const e = d.estado;
  const corriendo = e.estado === "estudiando";
  return editorPage(
    "Estudiando el video",
    html`${css()}<p class="ed-eyebrow">Copiar un estilo · Estudiando</p>
<h1 class="sm">${corriendo ? html`Estoy estudiando <em class="hl">tu video.</em>` : html`El estudio <em class="hl">se detuvo.</em>`}</h1>
<p class="lead-in">${corriendo ? "Estoy estudiando el video cuadro por cuadro. Tarda entre 3 y 6 minutos." : "No alcancé a terminar. Puedes intentarlo otra vez con el mismo video."}</p>
${e.error !== null ? html`<div class="card ed-err" role="alert"><b>No se pudo terminar.</b> ${e.error}</div>` : ""}
<section class="card ed-avance"><h3>Avance · <span id="ed-pct">${e.pct}</span>%</h3>
<div class="ed-prog"><i id="ed-bar" style="width:${e.pct}%"></i></div>
<div id="ed-pasos">${e.pasos.map((p, i) => html`<div class="ed-st ${p.estado}" data-paso="${p.id}"><div class="ed-ic">${ICONO[p.estado] || i + 1}</div><div><b>${p.nombre}</b><span>${p.detalle}</span></div></div>`)}</div></section>
<div class="actions">${
      corriendo
        ? html`<p class="muted">Puedes dejar esta pantalla abierta: se actualiza sola. Si la cierras, sigo trabajando.</p>`
        : d.ocupado
          ? html`<p class="card capture-ask">Ahora estoy estudiando otro video. Cuando termine podrás intentar este otra vez.</p>`
          : html`<form method="post" action="/editor/referencias/${enc(d.id)}/estudiar">${csrfField(d.csrf)}<button type="submit" class="dark">Intentar otra vez</button></form> <a class="btn" href="/editor/referencias/nuevo">Subir otro video</a>`
    }</div>
<p class="small"><a href="/editor/referencias">← Copiar un estilo</a> · <a href="/editor">Mis videos</a></p>
${
  corriendo
    ? html`<script nonce="${d.nonce}">${raw(`(function(){var url="/editor/referencias/${enc(d.id)}/estado";var icon={hecho:"\\u2713",haciendo:"\\u2026",pendiente:""};
function paint(e){document.getElementById("ed-pct").textContent=e.pct;document.getElementById("ed-bar").style.width=e.pct+"%";
e.pasos.forEach(function(p,i){var el=document.querySelector('[data-paso="'+p.id+'"]');if(!el)return;el.className="ed-st "+p.estado;el.querySelector(".ed-ic").textContent=icon[p.estado]||String(i+1);});}
function tick(){fetch(url,{cache:"no-store"}).then(function(r){return r.json();}).then(function(e){paint(e);if(e.estado!=="estudiando"){location.reload();}else{setTimeout(tick,2000);}}).catch(function(){setTimeout(tick,4000);});}
setTimeout(tick,1500);})();`)}</script>`
    : ""
}`,
  );
}

/** A CSS font stack for a family of the style: the family itself when the computer has it, else the closest generic one. */
function pila(familia: string): string {
  const limpia = familia.replace(/[^\p{L}\p{N} _-]/gu, "").trim() || "sans-serif";
  const serif = /serif|garamond|playfair|georgia|times|bodoni|didot|caslon|baskerville|lora|merriweather|cormorant/i.test(limpia) && !/sans/i.test(limpia);
  return `'${limpia}', ${serif ? "Georgia, 'Times New Roman', serif" : "'Poppins', -apple-system, 'Segoe UI', Helvetica, Arial, sans-serif"}`;
}

const transformar = (letras: string): string => (letras === "mayusculas" ? "uppercase" : letras === "minusculas" ? "lowercase" : "none");

function hexARgba(hex: string, opacidad: number): string {
  const h = color(hex, "#000000");
  const n = (i: number) => parseInt(h.slice(i, i + 2), 16);
  return `rgba(${n(1)},${n(3)},${n(5)},${Math.min(1, Math.max(0, opacidad)).toFixed(2)})`;
}

/** A small phone drawn with CSS: the big words and the subtitles the way this style draws them. */
function vistaPrevia(e: EstiloVideo, m: Medidas): Raw {
  const g = e.graficos;
  const s = e.subtitulos;
  const fondo = m.colores.filter((c) => HEX.test(c)).slice(0, 2);
  const lienzo = fondo.length === 2 ? `background:linear-gradient(165deg, ${fondo[0]}, ${fondo[1]})` : "background:linear-gradient(160deg,#4A3F38,#1F1A17)";
  const gancho = `font-family:${pila(g.gancho.pesada.familia)};font-weight:${g.gancho.pesada.peso};font-style:${g.gancho.pesada.cursiva ? "italic" : "normal"};text-transform:${transformar(g.gancho.letras)};letter-spacing:${g.gancho.espaciadoEm}em;color:${color(g.texto)}`;
  const chica = `font-family:${pila(g.gancho.chica.familia)};font-weight:${g.gancho.chica.peso};font-style:${g.gancho.chica.cursiva ? "italic" : "normal"};color:${color(g.texto)}`;
  const sombra = s.sombra ? `text-shadow:0 ${Math.max(1, Math.round(s.sombra.y / 3))}px ${Math.max(2, Math.round(s.sombra.desenfoquePx / 3))}px ${hexARgba(s.sombra.color, s.sombra.opacidad + 0.2)}` : "text-shadow:none";
  const contorno = s.contorno ? `;-webkit-text-stroke:${Math.max(0.5, s.contorno.anchoPx / 5).toFixed(1)}px ${color(s.contorno.color, "#000000")};paint-order:stroke fill` : "";
  const caja = s.caja ? `;background:${hexARgba(s.caja.color, s.caja.opacidad)};padding:${Math.round(s.caja.padYPx / 3)}px ${Math.round(s.caja.padXPx / 3)}px;border-radius:${Math.round(s.caja.radioPx / 3)}px` : "";
  const sub = `font-family:${pila(s.tipografia.familia)};font-weight:${s.tipografia.peso};text-transform:${transformar(s.tipografia.letras)};color:${color(s.color)};font-size:${Math.max(11, Math.min(22, Math.round(s.tipografia.tamanoPx / 3.6)))}px;${sombra}${contorno}`;
  const acento = s.acento ? color(s.acento.color) : null;
  return html`<div class="rf-prev an-${g.animacionTexto}" style="${lienzo}" role="img" aria-label="Vista previa de las palabras grandes y los subtítulos con este estilo">
<div class="ed-w" style="${gancho}"><small style="${chica}">así se ve</small><big style="color:${color(g.acento.principal)}">tu video</big><big>con este</big><big style="color:${color(g.acento.lujo)}">estilo</big></div>
<div class="rf-sub" style="${sub}"><span style="${caja.replace(/^;/, "")}">los subtítulos ${acento ? html`<span style="color:${acento}">van así</span>` : "van así"}</span></div></div>`;
}

export interface ResultadoData {
  id: string;
  csrf: string;
  ficha: Ficha;
  estilo: EstiloVideo;
  medidas: Medidas;
  /** How many contact sheets of the whole video there are. */
  hojas: number;
  hayVideo: boolean;
  proyectos: readonly { id: string; nombre: string }[];
  guia: { tomas: readonly { id: string; nombre: string; encuadre: string; duracion: string; consejo: string }[]; apoyo: readonly { id: string; texto: string }[] };
  hechos: readonly string[];
  enMisEstilos: boolean;
  guardado: boolean;
  nonce: string;
}

export function referenciaResultadoView(d: ResultadoData): string {
  const f = d.ficha;
  const m = d.medidas;
  const base = `/editor/referencias/${enc(d.id)}`;
  const hechos = new Set(d.hechos);
  const total = d.guia.tomas.length + d.guia.apoyo.length;
  const listos = [...d.guia.tomas, ...d.guia.apoyo].filter((x) => hechos.has(x.id)).length;
  const marcado = (id: string): Raw | string => (hechos.has(id) ? raw(" checked") : "");
  const letraEditor = d.estilo.graficos.gancho.pesada.familia === d.estilo.subtitulos.tipografia.familia ? d.estilo.subtitulos.tipografia.familia : `${d.estilo.graficos.gancho.pesada.familia} y ${d.estilo.subtitulos.tipografia.familia}`;
  return editorPage(
    `Estilo: ${f.nombre}`,
    html`${css()}<p class="ed-eyebrow">Copiar un estilo · Estilo copiado</p>
<h1>${f.nombre}</h1>
<p class="lead-in">${f.enUnaFrase}</p>
${d.guardado ? html`<p class="card ed-ok" role="status">Guardado ✓ Ya está en tus estilos: lo encuentras en el paso «Tu estilo» de cualquier video.</p>` : ""}
<div class="rf-top">
<div class="ed-stage">${d.hayVideo ? html`<video src="${base}/video" poster="${base}/cuadro" controls playsinline preload="metadata"></video>` : ""}<p class="small" style="text-align:center">El video que estudié</p></div>
<div class="rf-col">
<section class="card rf-card"><h3>Los colores</h3>
<div class="rf-pal">${f.paleta.slice(0, 6).map((p) => html`<div class="rf-sw"><i style="background:${p.hex}"></i><div><b>${p.hex}</b><span>${p.uso}</span></div></div>`)}</div></section>
<section class="card rf-card"><h3>El ritmo</h3>
<div class="rf-nums"><div class="rf-num"><b>${numero(m.cortesPorMinuto)}</b><span>cortes por minuto</span></div><div class="rf-num"><b>${numero(m.tomaPromedioS)} s</b><span>dura cada toma, en promedio</span></div><div class="rf-num"><b>${numero(m.tomaMasLargaS)} s</b><span>la toma más larga</span></div></div>
<p class="rf-txt">${f.ritmo.resumen} ${f.ritmo.capas}</p></section>
</div></div>
<div class="rf-two">
<section class="card rf-card"><h3>La letra y los textos</h3>
<dl class="rf-dl"><div><dt>Letra</dt><dd>${f.letra.descripcion} Se parece a ${f.letra.parecidaA}.</dd></div><div><dt>Subtítulos</dt><dd>${f.subtitulos}</dd></div><div><dt>Detrás del texto</dt><dd>${f.formas}</dd></div><div><dt>Dónde va cada cosa</dt><dd>${f.disposicion.donde} ${f.disposicion.tamanoTexto}</dd></div></dl></section>
<section class="card rf-card"><h3>Así queda en tus videos</h3>
<div class="rf-prev-wrap">${vistaPrevia(d.estilo, m)}<p class="rf-prev-note">Las palabras grandes y los subtítulos, con los colores y la letra de este estilo. En el editor uso <b>${letraEditor}</b>, la letra más parecida que tengo.</p></div></section>
</div>
<p class="ed-eyebrow ed-eyebrow-sec">Lo que lo hace reconocible</p>
<div class="rf-moves">${f.movimientos.slice(0, 3).map((x, i) => html`<div class="rf-move"><span class="n">${i + 1}</span><b>${x.nombre}</b><span>${x.comoEs}</span></div>`)}</div>
<div class="rf-two" style="margin-top:18px">
<section class="card rf-card"><h3>Cómo se mueve</h3>
<dl class="rf-dl"><div><dt>Cómo entran los textos</dt><dd>${f.movimiento.entran}</dd></div><div><dt>Cómo salen</dt><dd>${f.movimiento.salen}</dd></div><div><dt>La cámara</dt><dd>${f.movimiento.camara}</dd></div><div><dt>Entre una toma y otra</dt><dd>${f.movimiento.entreTomas}</dd></div></dl></section>
<section class="card rf-card"><h3>Lo que este estilo no hace</h3>
${f.nuncaHace.length === 0 ? html`<p class="muted small">Nada que anotar.</p>` : html`<ul class="rf-nunca">${f.nuncaHace.slice(0, 6).map((x) => html`<li>${x}</li>`)}</ul>`}
<p class="rf-txt"><b>La persona:</b> ${f.disposicion.persona}</p></section>
</div>
${
  d.hojas > 0
    ? html`<details class="rf-hojas"><summary>Ver el video cuadro por cuadro</summary>${Array.from({ length: Math.min(d.hojas, 4) }, (_, i) => html`<img src="${base}/hoja/${i + 1}" alt="Cuadros del video de referencia, uno por segundo" loading="lazy">`)}</details>`
    : ""
}
<section class="rf-use"><h2>Usar este estilo en <em class="hl">un video</em></h2>
<p>Elige el video y queda con este estilo. El editor copia los colores, la letra más parecida, el tamaño y el lugar de los textos; el resto depende de cómo grabes, por eso la guía de abajo.</p>
${
  d.proyectos.length === 0
    ? html`<p>Todavía no tienes videos en el editor. <a href="/editor">Crea uno en «Mis videos»</a> y vuelve aquí.</p>`
    : html`<form method="post" data-usar>${csrfField(d.csrf)}<input type="hidden" name="preset" value="ref:${d.id}">
<div class="rf-proy" role="group" aria-label="Usar este estilo en un video">${d.proyectos.map((p) => html`<button type="submit" formaction="/editor/${enc(p.id)}/estilo" data-nombre="${p.nombre}">${p.nombre}${d.proyectos.filter((o) => o.nombre === p.nombre).length > 1 ? html` <span class="muted small">(${p.id})</span>` : ""}</button>`)}</div></form>`
}
<div class="rf-use-foot">${
      d.enMisEstilos
        ? html`<span class="badge ok">Ya está en tus estilos ✓</span><span class="muted small">Lo encuentras en el paso «Tu estilo» de cualquier video.</span>`
        : html`<form method="post" action="${base}/guardar">${csrfField(d.csrf)}<button type="submit" class="dark">Guárdalo en mis estilos</button></form><span class="muted small">Queda como un estilo listo para elegir en cualquier video.</span>`
    }</div></section>
<section class="rf-guia" id="guia"><p class="ed-eyebrow">Guía de grabación</p>
<h2>Cómo grabar para que se vea así<em class="hl">, toma por toma.</em></h2>
<p class="lead-in">El estilo se copia con un clic; el look también depende de tus tomas. Graba esto y marca lo que ya tienes.</p>
<div class="rf-gancho"><p class="ed-eyebrow">Los primeros 3 segundos</p><p>${f.grabar.gancho}</p></div>
<div class="rf-two">
<section class="card rf-card"><h3>Qué decir</h3><ol class="rf-decir">${f.grabar.queDecir.slice(0, 8).map((x) => html`<li><span>${x}</span></li>`)}</ol></section>
<section class="card rf-card"><h3>Para que salga bien</h3>${f.grabar.consejos.length === 0 ? html`<p class="muted small">Luz de día, celular quieto y sin ruido de fondo.</p>` : html`<ul class="rf-nunca">${f.grabar.consejos.slice(0, 6).map((x) => html`<li>${x}</li>`)}</ul>`}</section>
</div>
<form method="post" action="${base}/lista" data-lista>${csrfField(d.csrf)}
<p class="ed-eyebrow ed-eyebrow-sec">Tomas para grabar · <span class="rf-cuenta" data-cuenta>${listos} de ${total} listas</span></p>
<div class="rf-checks">${d.guia.tomas.map(
      (t) => html`<label class="rf-check"><input type="checkbox" name="hecho" value="${t.id}"${marcado(t.id)}><span><b>${t.nombre}<span class="rf-dur">${t.duracion}</span></b><span class="rf-enc">${t.encuadre}</span><span class="rf-tip">${t.consejo}</span></span></label>`,
    )}</div>
<p class="ed-eyebrow ed-eyebrow-sec">Tomas de apoyo (sin hablar, van sobre tu voz)</p>
<div class="rf-checks rf-apoyo">${d.guia.apoyo.map((a) => html`<label class="rf-check"><input type="checkbox" name="hecho" value="${a.id}"${marcado(a.id)}><span><b>${a.texto}</b></span></label>`)}</div>
<div class="actions"><button type="submit" data-guardar-lista>Guardar lo que marqué</button> <span class="muted small" data-lista-ok role="status"></span></div></form>
</section>
<div class="ed-foot"><a href="/editor/referencias">← Copiar un estilo</a><a class="btn" href="/editor/referencias/nuevo">Estudiar otro video</a></div>
<script nonce="${d.nonce}">${raw(`(function(){var u=document.querySelector("[data-usar]");if(u){[].slice.call(u.querySelectorAll("button[formaction]")).forEach(function(b){b.addEventListener("click",function(e){if(!window.confirm("¿Usar este estilo en «"+b.getAttribute("data-nombre")+"»? Si ese video ya estaba editado, habrá que editarlo otra vez para verlo con el estilo nuevo."))e.preventDefault();});});}
var f=document.querySelector("[data-lista]");if(!f)return;var btn=f.querySelector("[data-guardar-lista]"),ok=f.querySelector("[data-lista-ok]"),cu=f.querySelector("[data-cuenta]"),cs=[].slice.call(f.querySelectorAll('input[type="checkbox"]'));btn.hidden=true;var t=null;
function cuenta(){cu.textContent=cs.filter(function(c){return c.checked;}).length+" de "+cs.length+" listas";}
function guardar(){ok.textContent="Guardando…";fetch(f.getAttribute("action"),{method:"POST",body:new URLSearchParams(new FormData(f)),redirect:"manual",headers:{"Content-Type":"application/x-www-form-urlencoded"}}).then(function(){ok.textContent="Guardado ✓";}).catch(function(){ok.textContent="No se pudo guardar. Revisa que el panel siga abierto.";btn.hidden=false;});}
cs.forEach(function(c){c.addEventListener("change",function(){cuenta();clearTimeout(t);t=setTimeout(guardar,400);});});})();`)}</script>`,
  );
}
