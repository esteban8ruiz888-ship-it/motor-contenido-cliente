import { IDIOMAS } from "../edit/idioma.ts";
import type { Nota } from "../edit/notas.ts";
import type { EstadoEdicion, LineaDeTiempo, Tramo } from "./editor.ts";
import { FINO_SCRIPT, finoView, type FinoData } from "./editor-fino.ts";
import { html, raw, type Raw } from "./html.ts";
import { page } from "./views.ts";
import type { SonidoProyecto } from "../edit/sonido-proyecto.ts";
import { COLUMNAS, type Columna, type TarjetaTablero } from "./editor-tablero.ts";

import { ESTILOS_BASE } from "../edit/estilos.ts";
import { ANIMACIONES_UI, LETRAS_UI, PALETAS_UI, TRANSICIONES_UI } from "./editor-opciones.ts";
import { BIBLIOTECA_CSS, bibliotecaSubtitulosHtml, estilosCompletosHtml, fuentesCss, type EstiloCompletoUi } from "./editor-biblioteca.ts";

// The visual language of the static mock (steps on top, option cards, progress list, review screen) on the panel's own colors.

const EDITOR_CSS = `
.ed-steps { display: flex; flex-wrap: wrap; gap: 6px; margin: 0 0 22px; padding: 0; list-style: none; }
.ed-steps a, .ed-steps span { display: inline-flex; align-items: center; gap: 8px; min-height: 40px; padding: 0 14px 0 8px; border-radius: 99px; border: 1px solid var(--line); background: var(--card); font-size: 14px; font-weight: 600; text-decoration: none; color: var(--muted); }
.ed-steps .n { flex: none; width: 24px; height: 24px; min-height: 0; padding: 0; background: transparent; color: inherit; border-radius: 50%; border: 1.5px solid currentColor; display: grid; place-items: center; font: 700 12px var(--display); }
.ed-steps .ok { color: var(--ok); }
.ed-steps .on { background: var(--ink); border-color: var(--ink); color: #fff; }
.ed-steps .on .n { background: #fff; border-color: #fff; color: var(--ink); }
.ed-drop { border: 2px dashed var(--line); border-radius: 18px; padding: 26px 20px; text-align: center; background: var(--card); margin: 0 0 22px; }
.ed-drop b { display: block; font: 700 17px var(--display); margin: 0 0 4px; }
.ed-takes { display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: 12px; margin: 0 0 22px; }
.ed-take { background: var(--card); border: 1px solid var(--line); border-radius: 14px; overflow: hidden; }
.ed-take video { width: 100%; aspect-ratio: 9 / 16; object-fit: cover; display: block; background: #000; }
.ed-take > div { padding: 8px 10px 10px; font-size: 12.5px; color: var(--muted); display: flex; flex-direction: column; gap: 6px; }
.ed-take-top { display: flex; justify-content: space-between; align-items: baseline; gap: 6px; }
.ed-take-top b { color: var(--ink); font-size: 13.5px; }
.ed-take select { width: 100%; }
.ed-prev { position: relative; width: 100%; aspect-ratio: 9 / 16; overflow: hidden; background: #000; }
.ed-take .ed-prev video { position: absolute; inset: 0; width: 100%; height: 100%; aspect-ratio: auto; }
.ed-prev.ed-lado-si video { inset: auto; top: 50%; left: 50%; width: 177.78%; height: 56.25%; transform: translate(-50%, -50%) rotate(90deg); }
.ed-lado { display: flex; flex-direction: column; gap: 4px; }
.ed-ok { color: #1a7f37; font-weight: 600; }
.ed-foot { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 12px; margin: 18px 0 0; }
.ed-sec { margin: 0 0 30px; }
.ed-sec h2 { margin: 0 0 4px; }
.ed-opts { display: grid; grid-template-columns: repeat(auto-fill, minmax(190px, 1fr)); gap: 14px; margin: 12px 0 0; }
.ed-preset { display: flex; flex-direction: column; gap: 4px; text-align: left; width: 100%; padding: 14px 16px; border-radius: 14px; border: 1.5px solid var(--faint); background: var(--card); color: inherit; font: inherit; cursor: pointer; }
.ed-preset span { font-size: 13px; opacity: .7; }
.ed-opt { position: relative; display: block; cursor: pointer; }
.ed-opt input { position: absolute; opacity: 0; inset: 0; }
.ed-card { background: var(--card); border: 2px solid var(--line); border-radius: 16px; overflow: hidden; transition: border-color .15s; height: 100%; }
.ed-opt:hover .ed-card { border-color: var(--faint); }
.ed-opt input:checked + .ed-card { border-color: var(--ph); box-shadow: 0 0 0 4px #2563eb22; }
.ed-opt input:focus-visible + .ed-card { outline: 3px solid var(--ph); outline-offset: 2px; }
.ed-opt input:checked + .ed-card .ed-lb b::after { content: " ✓"; color: var(--ph); }
.ed-pv { height: 150px; position: relative; overflow: hidden; display: grid; place-items: center; background: linear-gradient(160deg, #3b4a2e, #1b2430); }
.ed-lb { padding: 10px 12px; }
.ed-lb b { display: block; font-size: 14px; }
.ed-lb span { color: var(--muted); font-size: 12.5px; }
.ed-w { position: relative; font-family: -apple-system, "Poppins", sans-serif; font-weight: 700; letter-spacing: -.04em; color: #fff; text-shadow: 0 4px 18px #0008; text-align: center; line-height: .95; }
.ed-w small { display: block; font-size: 15px; color: #F2F56A; letter-spacing: -.02em; }
.ed-w big { display: block; font-size: 38px; }
.an-suave-abajo .ed-w { animation: an1 2.4s cubic-bezier(.16, 1, .3, 1) infinite; }
@keyframes an1 { 0% { opacity: 0; transform: translateY(24px); } 18%, 80% { opacity: 1; transform: none; } 92%, 100% { opacity: 0; } }
.an-golpe-rebote .ed-w { animation: an2 2.4s cubic-bezier(.34, 1.8, .5, 1) infinite; }
@keyframes an2 { 0% { transform: scale(0); } 20%, 80% { transform: scale(1); } 92%, 100% { transform: scale(0); } }
.an-letra-por-letra .ed-w big span { display: inline-block; animation: an3 2.4s infinite both; }
@keyframes an3 { 0%, 5% { opacity: 0; transform: translateY(-14px); } 15%, 80% { opacity: 1; transform: none; } 92%, 100% { opacity: 0; } }
.an-barrido-texto .ed-w { animation: an4 2.4s infinite; }
@keyframes an4 { 0% { clip-path: inset(0 100% 0 0); } 25%, 80% { clip-path: inset(0); } 95%, 100% { clip-path: inset(0 0 0 100%); } }
.an-maquina-escribir .ed-w big { overflow: hidden; white-space: nowrap; border-right: 3px solid #fff; animation: an5 2.4s steps(7) infinite; }
@keyframes an5 { 0% { width: 0; } 45%, 85% { width: 100%; } 100% { width: 0; } }
.an-resaltado .ed-w big { display: inline-block; background: linear-gradient(#F2F56A, #F2F56A) no-repeat left center / 0 90%; color: #111; text-shadow: none; padding: 0 8px; animation: an6 2.4s infinite; }
@keyframes an6 { 0%, 10% { background-size: 0 90%; } 40%, 85% { background-size: 100% 90%; } 100% { background-size: 0 90%; } }
.tr-pv { background: #1b1a18; }
.tr-f { position: absolute; inset: 0; display: block; overflow: hidden; }
.tr-f.tr-a { background: linear-gradient(135deg, #E8B98E, #8A5A34); }
.tr-f.tr-b { background: linear-gradient(135deg, #7FB8A8, #1F5A57); }
.tr-f.tr-a::after, .tr-f.tr-b::after { content: ""; position: absolute; width: 46px; height: 46px; border-radius: 50%; background: #ffffff55; left: 50%; top: 50%; margin: -23px 0 0 -23px; }
.tr-f.tr-b::after { border-radius: 10px; }
.tr-f video { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; pointer-events: none; }
.tr-f.de-lado video { inset: auto; top: 50%; left: 50%; width: 520px; height: 292px; transform: translate(-50%, -50%) rotate(90deg); }
.tr-f.tr-a, .tr-f.tr-b { will-change: transform, opacity, filter; }
.tr-barrido .tr-a { animation: tr1a 3.6s infinite; }
.tr-barrido .tr-b { animation: tr1 3.6s infinite; }
@keyframes tr1a { 0%, 38% { transform: none; filter: blur(0); } 50%, 92% { transform: translateX(-22%); filter: blur(5px); } 100% { transform: none; filter: blur(0); } }
@keyframes tr1 { 0%, 36% { transform: translateX(101%); filter: blur(0); } 44% { transform: translateX(38%); filter: blur(9px); } 52%, 90% { transform: none; filter: blur(0); } 97%, 100% { transform: translateX(101%); filter: blur(0); } }
.tr-corte .tr-b { animation: tr2 3.6s steps(1) infinite; }
@keyframes tr2 { 0%, 45% { opacity: 0; } 45.1%, 90% { opacity: 1; } 90.1%, 100% { opacity: 0; } }
.tr-zoom .tr-a { animation: tr3a 3.6s infinite; }
.tr-zoom .tr-b { animation: tr3 3.6s infinite; }
@keyframes tr3a { 0%, 30% { transform: scale(1); } 46%, 92% { transform: scale(1.35); } 100% { transform: scale(1); } }
@keyframes tr3 { 0%, 36% { opacity: 0; transform: scale(1.5); } 56%, 90% { opacity: 1; transform: scale(1); } 96%, 100% { opacity: 0; transform: scale(1.5); } }
.tr-fundido .tr-b { animation: tr4 3.6s infinite; }
@keyframes tr4 { 0%, 25% { opacity: 0; } 65%, 88% { opacity: 1; } 100% { opacity: 0; } }
.ed-pal { background: #14161b; display: flex; gap: 8px; padding: 0 18px; align-items: center; }
.ed-pal i { flex: 1; height: 80px; border-radius: 10px; border: 1px solid #0004; }
.ed-ty { background: #14161b; }
.ed-prog { height: 8px; background: var(--line); border-radius: 99px; overflow: hidden; margin: 6px 0 18px; }
.ed-prog i { display: block; height: 100%; width: 0; background: var(--ph); transition: width .6s; }
.ed-st { display: flex; gap: 14px; align-items: flex-start; padding: 12px 0; border-bottom: 1px solid var(--line); }
.ed-st:last-child { border: 0; }
.ed-ic { width: 28px; height: 28px; border-radius: 50%; display: grid; place-items: center; font-weight: 800; font-size: 13px; flex: none; background: var(--line); color: var(--muted); }
.ed-st.hecho .ed-ic { background: var(--ok); color: #fff; }
.ed-st.haciendo .ed-ic { background: var(--ph); color: #fff; animation: edp 1s infinite alternate; }
@keyframes edp { to { box-shadow: 0 0 0 7px #2563eb22; } }
.ed-st b { display: block; font-size: 15px; }
.ed-st span { color: var(--muted); font-size: 13px; }
.ed-err { border-left: 4px solid var(--bad); background: #FBEDEC; }
.ed-rev { display: grid; gap: 18px; grid-template-columns: minmax(0, 1fr); margin: 0 0 18px; }
.ed-stage video { display: block; width: 100%; max-width: 340px; aspect-ratio: 9 / 16; margin: 0 auto; border-radius: 18px; background: #000; border: 5px solid #000; }
.ed-kw { display: flex; flex-wrap: wrap; gap: 6px; margin: 0 0 14px; }
.ed-kw button { min-height: 32px; padding: 0 10px; font-size: 13px; font-weight: 600; border-radius: 99px; border: 1px solid var(--line); background: var(--card); cursor: pointer; }
.ed-kw button.on { background: var(--ink); color: #fff; border-color: var(--ink); }
.ed-row { display: flex; justify-content: space-between; gap: 10px; padding: 5px 0; color: var(--muted); font-size: 14px; }
.ed-row b { color: var(--ink); font-weight: 600; text-align: right; }
.ed-sw { display: flex; gap: 8px; margin: 8px 0 0; }
.ed-sw i { width: 28px; height: 28px; border-radius: 8px; border: 1px solid #0003; }
.ed-chk { display: flex; gap: 8px; align-items: center; padding: 4px 0; font-size: 14px; }
.ed-chk span { width: 18px; height: 18px; border-radius: 50%; background: var(--ok); color: #fff; display: grid; place-items: center; font-size: 11px; flex: none; }
.ed-tl { background: var(--card); border: 1px solid var(--line); border-radius: 16px; padding: 14px 16px; position: relative; display: grid; grid-template-columns: 64px minmax(0, 1fr); row-gap: 8px; column-gap: 10px; align-items: center; margin: 0 0 18px; }
.ed-lab { color: var(--muted); font-size: 12px; text-align: right; }
.ed-track { position: relative; height: 36px; background: var(--paper); border-radius: 8px; overflow: hidden; cursor: pointer; }
.ed-track.s { height: 26px; }
.ed-seg { position: absolute; top: 3px; bottom: 3px; border-radius: 6px; font-size: 11px; padding: 4px 6px; overflow: hidden; white-space: nowrap; color: #111; font-weight: 600; }
.ed-seg.voz { background: #E4CBA9; } .ed-seg.apoyo { background: #A9CBE4; }
.ed-seg.clave { background: #F2F56A; } .ed-seg.cifra { background: #C8EE82; } .ed-seg.gancho { background: #fff; border: 1px solid var(--line); }
.ed-mk { position: absolute; top: 4px; bottom: 4px; width: 3px; border-radius: 2px; background: #E5484D; }
.ed-wave { position: absolute; inset: 0; display: flex; align-items: center; gap: 2px; padding: 0 4px; }
.ed-wave i { flex: 1; background: #6B8F5E; border-radius: 2px; }
.ed-ph { position: absolute; top: 8px; bottom: 8px; width: 2px; background: var(--ph); pointer-events: none; left: 0; }
textarea.ed-nota { display: block; width: 100%; margin: 0 0 8px; padding: 10px 12px; font: 14px/1.45 var(--body); color: var(--ink); background: var(--paper); border: 1px solid var(--line); border-radius: 12px; resize: vertical; min-height: 80px; }
select.ed-sel { font: 14px var(--body); padding: 8px; border-radius: 10px; border: 1px solid var(--line); background: var(--card); margin: 0 0 8px; max-width: 100%; }
.ed-notas { margin: 10px 0 0; padding-left: 18px; font-size: 14px; }
.ed-gancho { margin: 0 0 34px; }
textarea.ed-nombres { min-height: 12.5em; }
@media (min-width: 64rem) { .ed-rev { grid-template-columns: 250px minmax(0, 1fr) 290px; align-items: start; } }
/* Lo que el editor suma al sistema visual del panel (html.ts): mismos colores, misma letra y mismas tarjetas que Hoy, Grabar y Leads. */
input[type=checkbox], input[type=radio], input[type=range] { accent-color: var(--ph); }
.ed-eyebrow { margin: 0 0 10px; font: 700 11px/1.2 var(--body); letter-spacing: .08em; text-transform: uppercase; color: var(--muted); }
.ed-eyebrow-sec { margin: 34px 0 12px; }
.ed-sec .ed-eyebrow { margin-bottom: 4px; }
.ed-input { font: 16px var(--body); padding: 0 16px; min-height: 48px; border-radius: 14px; border: 1.5px solid var(--line); background: var(--card); color: var(--ink); width: min(100%, 26rem); transition: border-color .12s ease; }
.ed-input:hover { border-color: var(--faint); }
.ed-input:focus { border-color: var(--ink); }
.ed-input::placeholder { color: var(--faint); }
.ed-hero { background: var(--card); border: 1.5px solid var(--ink); border-radius: 22px; padding: 22px 20px; margin: 0 6px 22px 0; box-shadow: 6px 6px 0 var(--ink); }
.ed-hero h1 { margin: 0 0 10px; }
.ed-hero .lead-in { margin: 0 0 20px; max-width: 58ch; }
.ed-hero .lead-in:last-child { margin-bottom: 0; }
.ed-hero label { display: block; font-size: 13px; font-weight: 700; color: var(--ink); margin: 0 0 8px; }
.ed-new-row { display: flex; flex-wrap: wrap; gap: 10px; }
.ed-new-row .ed-input { flex: 1 1 14rem; width: auto; }
.actions { margin: 18px 0 14px; }
.ed-subir { display: flex; flex-direction: column; align-items: flex-start; gap: 14px; margin: 0 0 26px; }
.ed-drop { position: relative; display: flex; flex-direction: column; align-items: center; gap: 4px; width: 100%; padding: 36px 20px 30px; border: 2px dashed var(--faint); border-radius: 22px; text-align: center; cursor: pointer; margin: 0; transition: border-color .15s, background-color .15s, transform .15s; }
.ed-drop:hover, .ed-drop.over { border-color: var(--ink); }
.ed-drop.over { transform: scale(1.01); background: #EEF1F7; }
.ed-drop:focus-within { outline: 3px solid var(--ph); outline-offset: 3px; }
.ed-drop input { position: absolute; width: 1px; height: 1px; opacity: 0; overflow: hidden; clip-path: inset(50%); }
.ed-drop-ic { width: 54px; height: 54px; border-radius: 50%; background: var(--ink); color: #fff; display: grid; place-items: center; font-size: 24px; margin: 0 0 12px; }
.ed-drop b { font: 800 22px/1.15 var(--display); letter-spacing: -.01em; margin: 0; color: var(--ink); }
.ed-drop-sub { color: var(--muted); font-size: 15px; }
.ed-drop-sub u { color: var(--ink); text-underline-offset: 3px; font-weight: 600; }
.ed-drop small { color: var(--faint); font-size: 12.5px; margin-top: 8px; }
.ed-drop-sel { font-style: normal; font-weight: 700; font-size: 13.5px; color: var(--ink); background: #EEF1F7; padding: 6px 16px; border-radius: 99px; margin-top: 12px; }
.ed-drop.ok { border-style: solid; border-color: var(--ink); }
.ed-drop[hidden], .ed-drop-sel[hidden] { display: none; }
.ed-takes { gap: 14px; }
.ed-take { border-radius: 16px; padding: 8px; }
.ed-take .ed-prev { border-radius: 10px; }
.ed-take > div { padding: 10px 4px 4px; gap: 10px; }
.ed-take-top b { font: 700 15px/1.2 var(--display); }
.ed-take-top span { font-size: 12px; font-weight: 600; }
.ed-lado { font-size: 12.5px; gap: 6px; }
.ed-seg-sel[hidden] { display: none; }
.ed-seg-sel { font: 14px var(--body); padding: 8px 10px; border-radius: 10px; border: 1px solid var(--line); background: var(--card); color: var(--ink); }
.ed-pills { min-width: 0; display: flex; flex-wrap: wrap; padding: 3px; gap: 2px; background: var(--grid); border-radius: 12px; }
.ed-pills .ed-pill { flex: 1 1 auto; min-width: 0; white-space: nowrap; min-height: 34px; padding: 0 8px; border: 0; border-radius: 9px; background: transparent; color: var(--muted); font-size: 12px; font-weight: 700; }
.ed-pills .ed-pill:hover { color: var(--ink); }
.ed-pills .ed-pill.on { background: var(--ink); color: #fff; }
.ed-pills .ed-pill:focus-visible { outline: 3px solid var(--ph); outline-offset: 1px; }
form > .ed-pills, form > .ed-seg-sel { margin: 0 0 12px; }
.table-wrap .badge { white-space: nowrap; }
.ed-foot { margin: 28px 0 0; padding-top: 20px; border-top: 1px solid var(--line); }
.ed-copiar { position: relative; display: flex; align-items: center; margin: 12px 0 0; padding: 16px 66px 16px 18px; border-radius: 16px; background: var(--card); border: 1px solid var(--line); text-decoration: none; transition: transform .12s ease, border-color .12s ease; }
.ed-arch { text-align: right; width: 1%; white-space: nowrap; }
.ed-arch form { margin: 0; }
.link-btn { background: none; border: 0; min-height: 32px; padding: 4px 6px; border-radius: 8px; color: var(--muted); font: inherit; font-size: 13px; text-decoration: underline; text-underline-offset: 3px; cursor: pointer; }
.link-btn:hover { color: var(--ink); }
.ed-copiar:hover { transform: translateY(-1px); border-color: var(--ink); }
.ed-copiar b { display: block; font: 700 17px/1.2 var(--display); margin: 0 0 3px; }
.ed-copiar span span { display: block; color: var(--muted); font-size: 14px; line-height: 1.45; max-width: 62ch; }
.ed-copiar::after { content: "→"; position: absolute; right: 16px; top: 50%; margin-top: -18px; width: 36px; height: 36px; border-radius: 50%; background: var(--ink); color: #fff; display: grid; place-items: center; font-size: 16px; font-weight: 700; }
.ed-or { display: flex; align-items: center; gap: 14px; margin: 8px 0 30px; font: 700 11px/1 var(--body); letter-spacing: .08em; text-transform: uppercase; color: var(--muted); }
.ed-or::before, .ed-or::after { content: ""; height: 1px; flex: 1; background: var(--line); }
.ed-preset { position: relative; align-items: flex-start; justify-content: center; min-height: 0; margin: 12px 0 0; padding: 16px 66px 16px 18px; border: 1px solid var(--line); border-radius: 16px; line-height: 1.4; font-weight: 400; transition: transform .12s ease, border-color .12s ease; }
.ed-preset:hover { border-color: var(--ink); transform: translateY(-1px); }
.ed-preset b { font: 700 17px/1.2 var(--display); color: var(--ink); }
.ed-preset span { font-size: 14px; opacity: 1; color: var(--muted); }
.ed-preset::after { content: "→"; position: absolute; right: 16px; bottom: 16px; width: 36px; height: 36px; border-radius: 50%; background: var(--ink); color: #fff; display: grid; place-items: center; font-size: 16px; font-weight: 700; }
.ed-card { border-width: 1.5px; padding: 6px; }
.ed-pv { border-radius: 10px; }
.ed-lb { padding: 10px 8px 8px; }
.ed-lb b { font: 700 15px/1.25 var(--display); }
.ed-prog { height: 10px; }
.ed-prog i { border-radius: 99px; }
.ed-avance { padding: 20px; }
.ed-avance h3 { margin: 0 0 8px; }
.ed-st b { font: 700 16px/1.25 var(--display); }
.ed-ok { color: var(--ok); background: #E7F5EE; border-color: #BFE3D0; }
.ed-stage { background: var(--ink); border-radius: 22px; padding: 20px 16px 14px; }
.ed-stage video { border: 0; border-radius: 14px; }
.ed-stage p { color: #B1ACA0; margin: 12px 0 0; font-size: 12.5px; font-weight: 600; }
.ed-kw button { min-height: 34px; padding: 0 14px; }
.ed-sw i { border-radius: 50%; }
.ed-tl { padding: 16px 18px; }
.ed-lab { font: 700 10.5px/1.2 var(--body); letter-spacing: .08em; text-transform: uppercase; }
.ed-track { background: var(--grid); border-radius: 10px; }
textarea.ed-nota { background: var(--card); border: 1.5px solid var(--line); border-radius: 14px; font-size: 16px; }
.ed-sel, select.ed-sel { min-height: 44px; padding: 8px 12px; border-radius: 12px; border: 1.5px solid var(--line); }
textarea.ed-nota:focus, .ed-sel:focus, .ed-seg-sel:focus { border-color: var(--ink); }
@media (min-width: 64rem) { .ed-hero { padding: 28px; } }
`;

const css = (): Raw => html`<style>${raw(EDITOR_CSS)}</style>`;

const fmtSize = (bytes: number): string => (bytes >= 1024 ** 3 ? `${(bytes / 1024 ** 3).toFixed(1)} GB` : `${Math.max(1, Math.round(bytes / 1024 ** 2))} MB`);
const plural = (n: number, uno: string, varios: string): string => `${n} ${n === 1 ? uno : varios}`;
const csrfField = (csrf: string): Raw => html`<input type="hidden" name="_csrf" value="${csrf}">`;
const enc = encodeURIComponent;

interface Pasos {
  id: string;
  /** 1 subir, 2 estilo, 3 editando, 4 revisar */
  actual: 1 | 2 | 3 | 4;
  /** How far the project got: the steps up to this one show a check. */
  hecho: 0 | 1 | 2 | 3 | 4;
}

function pasosNav(p: Pasos): Raw {
  const enlaces: readonly (readonly [1 | 2 | 3 | 4, string, string])[] = [
    [1, "", "Subir tomas"],
    [2, "/estilo", "Tu estilo"],
    [3, "/proceso", "Editando"],
    [4, "/revisar", "Revisar"],
  ];
  return html`<ol class="ed-steps" aria-label="Pasos del editor">${enlaces.map(
    ([n, ruta, label]) =>
      html`<li><a href="/editor/${enc(p.id)}${ruta}" class="${n === p.actual ? "on" : n <= p.hecho ? "ok" : ""}"${n === p.actual ? raw(' aria-current="step"') : ""}><span class="n">${n <= p.hecho && n !== p.actual ? "✓" : n}</span>${label}</a></li>`,
  )}</ol>`;
}

const titulo = (nombre: string, etiqueta?: string): Raw => html`${etiqueta ? html`<p class="ed-eyebrow">${etiqueta}</p>` : ""}<h1 class="sm">${nombre}</h1>`;

export const editorPage = (title: string, body: Raw): string => page(title, html`${css()}${body}`, { active: "editor" });

export interface ProyectoItem {
  id: string;
  nombre: string;
  estado: string;
}

export function editorListView(d: { csrf: string; proyectos: readonly ProyectoItem[]; ocupado: string | null; archivados?: number }): string {
  return editorPage(
    "Editor de video",
    html`<section class="ed-hero"><p class="ed-eyebrow">Editor de video</p>
<h1>Tus <em class="hl">videos.</em></h1>
<p class="lead-in">Sube las tomas tal como salieron del celular, elige tu estilo y el editor corta, pone la casa sobre tu voz, agrega palabras grandes y sonido. Tú revisas y apruebas: yo nunca publico solo.</p>
<form method="post" action="/editor/nuevo" class="ed-new">${csrfField(d.csrf)}<label class="reply-label" for="nombre">¿Cómo se llama este video?</label>
<div class="ed-new-row"><input type="text" id="nombre" name="nombre" maxlength="80" required placeholder="Casa La Pradera" class="ed-input">
<button type="submit" class="dark">Crear y subir tomas</button></div></form></section>
${d.ocupado !== null ? html`<p class="card capture-ask">Ahora estoy editando «${d.ocupado}». Los demás videos esperan su turno: se edita uno a la vez.</p>` : ""}
<a class="ed-copiar" href="/editor/referencias"><span><b>Copiar un estilo</b><span>¿Viste un reel que te encanta? Súbelo: lo estudio y te dejo ese estilo listo para tus videos, con una guía para grabar.</span></span></a>
<a class="ed-copiar" href="/marca"><span><b>Mi marca</b><span>Carga tu logo, tus colores, tu letra y tus datos de contacto una sola vez: el editor los usa en todos tus videos.</span></span></a>
<a class="ed-copiar" href="/editor/tablero"><span><b>Tablero</b><span>Mira todos tus videos en columnas: por editar, editando, para revisar y terminados. Desde ahí también puedes duplicar uno.</span></span></a>
<p class="ed-eyebrow ed-eyebrow-sec">Tus videos</p>
${
  d.proyectos.length === 0
    ? html`<p class="muted">Todavía no tienes videos aquí. Crea el primero arriba.</p>`
    : html`<div class="table-wrap"><table><thead><tr><th>Video</th><th>Estado</th><th></th></tr></thead><tbody>${d.proyectos.map(
        (p) => html`<tr><td><a href="/editor/${enc(p.id)}">${p.nombre}</a> <span class="muted small">${p.id === p.nombre ? "" : p.id}</span></td><td><span class="badge">${p.estado}</span></td>
<td class="ed-arch"><form method="post" action="/editor/${enc(p.id)}/archivar">${csrfField(d.csrf)}<button type="submit" class="link-btn">Archivar</button></form></td></tr>`,
      )}</tbody></table></div>`
}
${d.archivados ? html`<p class="small"><a href="/editor/_archivados">Ver archivados (${d.archivados})</a></p>` : ""}`,
  );
}

const TABLERO_CSS = `
.tb { display: grid; grid-template-columns: repeat(auto-fit, minmax(230px, 1fr)); gap: 16px; align-items: start; margin: 18px 0 0; }
.tb-col { background: var(--card); border: 1px solid var(--line); border-radius: 16px; padding: 14px; min-height: 120px; }
.tb-col h2 { font: 700 17px/1.2 var(--display); margin: 0 0 2px; }
.tb-col h2 span { font: 600 12px var(--body); color: var(--muted); margin-left: 6px; }
.tb-col > p { margin: 0 0 12px; font-size: 12.5px; color: var(--muted); }
.tb-card { background: var(--card); border: 1px solid var(--line); border-radius: 14px; overflow: hidden; margin: 0 0 12px; }
.tb-card video, .tb-card .tb-vacio { width: 100%; aspect-ratio: 9 / 12; object-fit: cover; display: block; background: #1c1b1a; }
.tb-card .tb-vacio { display: grid; place-items: center; color: #B1ACA0; font-size: 12.5px; }
.tb-card > div { padding: 10px 12px 12px; display: flex; flex-direction: column; gap: 6px; }
.tb-card a.tb-nombre { font-weight: 700; color: var(--ink); text-decoration: none; }
.tb-card .tb-fecha { font-size: 12px; color: var(--muted); }
.tb-card form { margin: 0; }
.tb-acciones { display: flex; gap: 10px; align-items: center; }
`;

/** «hace 3 horas»-style text is avoided on purpose (the page is static): a plain date. */
function fechaCorta(ms: number | null): string {
  if (ms === null) return "Sin fecha";
  const d = new Date(ms);
  return `${d.getDate()} de ${MESES[d.getMonth()]}, ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

export function editorTableroView(d: { csrf: string; columnas: Record<Columna, readonly TarjetaTablero[]> }): string {
  const total = COLUMNAS.reduce((n, c) => n + d.columnas[c.id].length, 0);
  return editorPage(
    "Tablero de videos",
    html`<style>${raw(TABLERO_CSS)}</style><section class="ed-hero"><p class="ed-eyebrow">Editor de video</p><h1>Tu <em class="hl">tablero.</em></h1>
<p class="lead-in">Todos tus videos, cada uno en la columna donde va. «Duplicar» te deja una copia con las mismas tomas y el mismo estilo, lista para editar de nuevo; el original no se toca.</p></section>
${total === 0 ? html`<p class="muted">Todavía no tienes videos. <a href="/editor">Crea el primero.</a></p>` : ""}
<div class="tb">${COLUMNAS.map(
      (c) => html`<section class="tb-col" data-columna="${c.id}"><h2>${c.nombre}<span>${String(d.columnas[c.id].length)}</span></h2><p>${c.ayuda}</p>${d.columnas[c.id].map(
        (t) => html`<article class="tb-card">${t.miniatura !== null ? html`<video src="${t.miniatura}" preload="metadata" muted playsinline></video>` : html`<div class="tb-vacio">Sin tomas todavía</div>`}<div>
<a class="tb-nombre" href="/editor/${enc(t.id)}">${t.nombre}</a><span class="tb-fecha">${fechaCorta(t.actualizadoMs)}</span>
<div class="tb-acciones"><a href="/editor/${enc(t.id)}">Abrir</a><form method="post" action="/editor/${enc(t.id)}/duplicar">${csrfField(d.csrf)}<button type="submit" class="link-btn">Duplicar</button></form></div></div></article>`,
      )}</section>`,
    )}</div>
<p class="small"><a href="/editor">← Volver a tus videos</a></p>`,
  );
}

export function editorArchivadosView(d: { csrf: string; proyectos: readonly { id: string; nombre: string }[] }): string {
  return editorPage(
    "Videos archivados",
    html`<section class="ed-hero"><p class="ed-eyebrow">Editor de video</p><h1>Videos <em class="hl">archivados.</em></h1>
<p class="lead-in">Aquí quedan los videos que archivaste. No se borró nada: puedes restaurarlos cuando quieras.</p></section>
${
  d.proyectos.length === 0
    ? html`<p class="muted">No tienes videos archivados.</p>`
    : html`<div class="table-wrap"><table><thead><tr><th>Video</th><th></th></tr></thead><tbody>${d.proyectos.map(
        (p) => html`<tr><td>${p.nombre} <span class="muted small">${p.id === p.nombre ? "" : p.id}</span></td><td class="ed-arch"><form method="post" action="/editor/_archivados/${enc(p.id)}/restaurar">${csrfField(d.csrf)}<button type="submit" class="dark">Restaurar</button></form></td></tr>`,
      )}</tbody></table></div>`
}
<p class="small"><a href="/editor">← Volver a tus videos</a></p>`,
  );
}

const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];

/** «2026-12-14T…» as «14 de diciembre de 2026». */
function fechaEnPalabras(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  const mes = m ? MESES[Number(m[2]) - 1] : undefined;
  return m && mes ? `${Number(m[3])} de ${mes} de ${m[1]}` : iso.slice(0, 10);
}

/** «toma-3-ab12cd.mp4» is how the file is stored; the person sees «Toma 3». */
function etiquetaToma(name: string): string {
  const m = /^toma-(\d+)-/.exec(name);
  return m ? `Toma ${m[1]}` : name;
}

/** What a reel lasts at most (seconds); above that the person is told before editing. */
export const REEL_MAX_S = 90;

export function editorTomasView(d: { id: string; nombre: string; csrf: string; tomas: readonly { name: string; sizeBytes: number; tipo?: "hablando" | "apoyo" | null; lado?: "si" | "no" | "encajar" | null; /** Why the editor is not sure what this take is (it shows «Revisa esta toma»), or null. */ duda?: string | null }[]; editando: boolean; guardado?: boolean; nombres?: readonly string[]; /** The language chosen for the voice (a code of IDIOMAS), or null for the default. */ idioma?: string | null; /** A take was deleted over approved work: the next edit starts again from the first pass. */ rehacer?: boolean; nonce: string }): string {
  const total = d.tomas.reduce((acc, t) => acc + t.sizeBytes, 0);
  return editorPage(
    `Subir tomas: ${d.nombre}`,
    html`${pasosNav({ id: d.id, actual: 1, hecho: d.tomas.length > 0 ? 1 : 0 })}
${titulo(d.nombre, "Paso 1 · Subir tomas")}
<p class="lead-in">Sube las tomas como salieron de la cámara o del celular. No hace falta ordenarlas ni cortarlas.</p>
${d.guardado ? html`<p class="card ed-ok" role="status">Guardado ✓</p>` : ""}
${d.editando ? html`<p class="card capture-ask">Este video se está editando ahora. Podrás subir más tomas y borrarlas cuando termine.</p>` : ""}
${d.tomas.some((t) => t.duda) ? html`<p class="card capture-ask" role="status">Hay ${plural(d.tomas.filter((t) => t.duda).length, "toma que no supe clasificar con seguridad", "tomas que no supe clasificar con seguridad")}. Búscala${d.tomas.filter((t) => t.duda).length === 1 ? "" : "s"} abajo con el aviso «Revisa esta toma» y marca lo que es. Si cambias alguna, la edición se hace de nuevo con tu respuesta.</p>` : ""}
${d.rehacer ? html`<p class="card capture-ask">Cambiaste las tomas de un video que ya estaba editado. Hay que rehacer la edición desde el principio: cuando estés lista o listo, dale a «Editar» y el editor empieza de nuevo con las tomas que quedan.</p>` : ""}
<form method="post" action="/editor/${enc(d.id)}/tomas?csrf=${d.csrf}" enctype="multipart/form-data" class="ed-subir">
<label class="ed-drop" data-drop><input type="file" name="tomas" accept="video/*" multiple required${d.editando ? raw(" disabled") : ""}><span class="ed-drop-ic" aria-hidden="true">↑</span><b>Arrastra tus videos aquí</b><span class="ed-drop-sub">o <u>elígelos desde tu equipo</u></span><small>MP4, MOV o M4V. Hasta 2 GB por video y 4 GB por envío; se guardan en tu equipo.</small><em class="ed-drop-sel" data-drop-sel hidden></em></label>
<button type="submit" class="dark"${d.editando ? raw(" disabled") : ""}>Subir tomas</button></form>
<p class="card capture-ask" data-largo role="status" hidden>Estas tomas suman <b data-largo-min></b>. Un reel de Instagram dura hasta ${raw(String(REEL_MAX_S))} segundos: el editor puede trabajar con un video así de largo, pero tarda bastante más y el resultado no cabría en un reel. Si buscas un reel, sube solo los mejores tramos.</p>
<h2>${d.tomas.length === 0 ? "Todavía no has subido tomas" : `${plural(d.tomas.length, "toma subida", "tomas subidas")} · ${fmtSize(total)}`}</h2>
${
  d.tomas.length === 0
    ? ""
    : html`<form method="post" action="/editor/${enc(d.id)}/tipos">${csrfField(d.csrf)}<p class="muted">Marca qué es cada toma: <b>Hablando</b> es tú frente a la cámara; <b>Casa</b> son las imágenes de la propiedad. Si no marcas nada, el editor lo decide solo.</p>
<div class="ed-takes">${d.tomas.map(
        (t, i) => html`<div class="ed-take"><div class="ed-prev${t.lado === "si" ? " ed-lado-si" : ""}"><video src="/editor/${enc(d.id)}/toma/${enc(t.name)}#t=0.1" preload="metadata" muted playsinline></video></div><div><div class="ed-take-top"><b>${etiquetaToma(t.name)}</b><span>${fmtSize(t.sizeBytes)}</span></div>
<select name="tipo:${t.name}" class="ed-seg-sel" data-seg="Sin elegir" aria-label="¿Qué es ${etiquetaToma(t.name)}?"${d.editando ? raw(" disabled") : ""}><option value=""${t.tipo ? "" : raw(" selected")}>Sin elegir</option><option value="hablando"${t.tipo === "hablando" ? raw(" selected") : ""}>Hablando</option><option value="apoyo"${t.tipo === "apoyo" ? raw(" selected") : ""}>Casa</option></select>
${t.duda ? html`<p class="card capture-ask ed-duda" role="status"><b>Revisa esta toma.</b> ${t.duda} Mírala y deja marcado lo que es: «Hablando» si eres tú frente a la cámara, «Casa» si son imágenes de la propiedad.</p>` : ""}
<div class="ed-lado" data-lado><span>¿Grabaste con la cámara de lado?</span><select name="lado:${t.name}" class="ed-seg-sel" aria-label="¿Grabaste con la cámara de lado? ${etiquetaToma(t.name)}"${d.editando ? raw(" disabled") : ""}><option value=""${t.lado ? "" : raw(" selected")}>No sé</option><option value="si"${t.lado === "si" ? raw(" selected") : ""}>Sí, de lado</option><option value="no"${t.lado === "no" ? raw(" selected") : ""}>No, recortar al centro</option><option value="encajar"${t.lado === "encajar" ? raw(" selected") : ""}>Encajar completo</option></select><small class="muted">«No» recorta el cuadro al centro; «Encajar completo» muestra todo el cuadro horizontal sobre un fondo borroso, sin cortar a nadie.</small></div>
<button type="submit" form="borrar-${i}" class="sm" aria-label="Borrar ${etiquetaToma(t.name).toLowerCase()}"${d.editando ? raw(" disabled") : ""}>Borrar</button></div></div>`,
      )}</div><button type="submit" class="dark"${d.editando ? raw(" disabled") : ""}>Guardar</button></form>
${d.tomas.map(
        (t, i) => html`<form id="borrar-${i}" method="post" action="/editor/${enc(d.id)}/tomas/borrar" data-confirm="¿Borrar la ${etiquetaToma(t.name).toLowerCase()}? La guardo en una carpeta «papelera» dentro del proyecto, pero deja de usarse en el video.">${csrfField(d.csrf)}<input type="hidden" name="toma" value="${t.name}"></form>`,
      )}`
}
<p class="ed-eyebrow ed-eyebrow-sec">Idioma del video</p>
<form method="post" action="/editor/${enc(d.id)}/idioma">${csrfField(d.csrf)}<p class="muted">¿En qué idioma hablas en este video? Si no lo eliges, el editor escucha en español. Con otro idioma, elígelo aquí o los subtítulos saldrán mal escritos.</p>
<select name="idioma" class="ed-seg-sel" aria-label="Idioma del video"${d.editando ? raw(" disabled") : ""}>${IDIOMAS.map((i) => html`<option value="${i.id}"${(d.idioma ?? "es") === i.id ? raw(" selected") : ""}>${i.nombre}</option>`)}</select>
<button type="submit" class="dark"${d.editando ? raw(" disabled") : ""}>Guardar idioma</button></form>
<p class="ed-eyebrow ed-eyebrow-sec">Nombres propios</p>
<form method="post" action="/editor/${enc(d.id)}/nombres">${csrfField(d.csrf)}<p class="muted">Escribe, uno por línea, los nombres que se dicen en el video: lugares, marcas y tu propio nombre. Así los escucho y los escribo bien («La Pradera», «Ruitoque Golf»).</p>
<textarea name="nombres" rows="8" maxlength="4000" class="ed-nota ed-nombres" placeholder="La Pradera&#10;Ruitoque Golf&#10;Ariston"${d.editando ? raw(" disabled") : ""}>${(d.nombres ?? []).join("\n")}</textarea>
<button type="submit" class="dark"${d.editando ? raw(" disabled") : ""}>Guardar nombres</button></form>
<div class="ed-foot"><a href="/editor">← Mis videos</a>${d.tomas.length > 0 ? html`<a class="btn dark" href="/editor/${enc(d.id)}/estilo">Siguiente: elegir estilo</a>` : html`<span class="muted">Sube al menos una toma para seguir.</span>`}</div>
<script nonce="${d.nonce}">${raw(`(function(){[].slice.call(document.querySelectorAll("form[data-confirm]")).forEach(function(g){g.addEventListener("submit",function(e){if(!window.confirm(g.getAttribute("data-confirm")))e.preventDefault();});});[].slice.call(document.querySelectorAll(".ed-take")).forEach(function(c){var v=c.querySelector("video"),p=c.querySelector(".ed-prev"),r=c.querySelector("[data-lado]"),s=r&&r.querySelector("select");if(!v||!p||!s)return;s.addEventListener("change",function(){p.classList.toggle("ed-lado-si",s.value==="si");});v.addEventListener("loadedmetadata",function(){if(v.videoHeight>=v.videoWidth&&s.value!=="si")r.hidden=true;});});[].slice.call(document.querySelectorAll("select.ed-seg-sel")).forEach(function(s){var w=document.createElement("div");w.className="ed-pills";w.setAttribute("role","group");w.setAttribute("aria-label",s.getAttribute("aria-label"));var bs=[];function paint(){bs.forEach(function(b){var on=s.value===b.getAttribute("data-v");b.setAttribute("aria-pressed",on?"true":"false");b.className="ed-pill"+(on?" on":"");});}[].slice.call(s.options).forEach(function(o){if(o.value==="")return;var b=document.createElement("button");b.type="button";b.textContent=o.textContent.split(",")[0];b.setAttribute("data-v",o.value);b.disabled=s.disabled;b.addEventListener("click",function(){s.value=s.value===o.value?"":o.value;s.dispatchEvent(new Event("change"));paint();});w.appendChild(b);bs.push(b);});paint();s.hidden=true;s.parentNode.insertBefore(w,s.nextSibling);});var dz=document.querySelector("[data-drop]");if(dz){var inp=dz.querySelector("input"),sel=dz.querySelector("[data-drop-sel]");var show=function(){var n=inp.files?inp.files.length:0;sel.hidden=n===0;sel.textContent=n===0?"":n===1?inp.files[0].name:n+" videos elegidos";dz.classList.toggle("ok",n>0);};inp.addEventListener("change",show);["dragenter","dragover"].forEach(function(t){dz.addEventListener(t,function(e){e.preventDefault();if(!inp.disabled)dz.classList.add("over");});});["dragleave","drop"].forEach(function(t){dz.addEventListener(t,function(e){e.preventDefault();dz.classList.remove("over");});});dz.addEventListener("drop",function(e){if(inp.disabled||!e.dataTransfer||!e.dataTransfer.files.length)return;inp.files=e.dataTransfer.files;show();});}var lg=document.querySelector("[data-largo]");if(lg){var vs=[].slice.call(document.querySelectorAll(".ed-take video"));var suma=function(){var t=0;vs.forEach(function(x){if(isFinite(x.duration)&&x.duration>0)t+=x.duration;});if(t>${REEL_MAX_S}){var m=Math.floor(t/60),s=Math.round(t%60);lg.querySelector("[data-largo-min]").textContent=(m>0?m+" min ":"")+s+" s";lg.hidden=false;}else lg.hidden=true;};vs.forEach(function(x){x.addEventListener("loadedmetadata",suma);if(x.readyState>=1)suma();});}var f=document.querySelector('form[enctype="multipart/form-data"]');if(!f)return;var b=f.querySelector('button[type="submit"]');f.addEventListener("submit",function(){setTimeout(function(){if(b){b.disabled=true;b.textContent="Subiendo… no cierres esta página";}},0);});window.addEventListener("pageshow",function(){if(b){b.disabled=false;b.textContent="Subir tomas";}});})();`)}</script>`,
  );
}

type Actual = { animacion: string; transicion: string; paleta: string | null; letra: string | null };

const opcion = (grupo: string, id: string, actual: string | null, claseExtra: string, preview: Raw, nombre: string, desc: string): Raw =>
  html`<label class="ed-opt ${claseExtra}"><input type="radio" name="${grupo}" value="${id}" ${actual === id ? raw("checked") : ""} required><div class="ed-card">${preview}<div class="ed-lb"><b>${nombre}</b><span>${desc}</span></div></div></label>`;

const palabras = (letras: boolean): Raw =>
  html`<div class="ed-w"><small>espectacular</small><big>${letras ? [..."cabaña"].map((c, i) => html`<span style="animation-delay:${(i * 0.06).toFixed(2)}s">${c}</span>`) : "cabaña"}</big></div>`;

export interface EstiloVista {
  id: string;
  nombre: string;
  csrf: string;
  actual: Actual;
  propio: boolean;
  hayTomas: boolean;
  /** The colours the style has now, shown as their own card when they are not one of the palettes. */
  colores?: { principal: string; lujo: string; texto: string };
  /** The subtitles of the library the style has on, or null. */
  subtitulo?: string | null;
  completos?: readonly EstiloCompletoUi[];
  /** The full style the video has on, or null. */
  completo?: string | null;
  /** A take of the project (a URL of the panel) to show behind the subtitle previews. */
  foto?: string | null;
  fotoDeLado?: boolean;
  /** Two frames (takes of the project) for the previews of the changes between takes. */
  cuadros?: readonly { url: string; deLado: boolean; t: number }[];
  /** The sound of this video: the audio files in the client's music folder and what is chosen now. */
  sonido?: { archivos: readonly string[]; elegido: SonidoProyecto };
}

/** «Música y sonido» of the style screen: its own form (it is saved apart from the style), with a player on every music option. */
function sonidoHtml(id: string, csrf: string, s: NonNullable<EstiloVista["sonido"]>): Raw {
  const m = s.elegido.musica;
  const marca = (c: boolean) => (c ? raw(" checked") : raw(""));
  const opcionMusica = (valor: string, titulo: string, desc: string, audio: string | null, activa: boolean): Raw =>
    html`<label class="ed-snd"><input type="radio" name="musica" value="${valor}"${marca(activa)}><span><b>${titulo}</b><small>${desc}</small></span>${audio !== null ? html`<audio controls preload="none" src="${audio}"></audio>` : ""}</label>`;
  const volumenes: [string, string][] = [["", "La del estilo"], ["baja", "Baja"], ["media", "Media"], ["alta", "Alta"]];
  return html`<style>${raw(".ed-snd { display: grid; grid-template-columns: auto 1fr; gap: 6px 10px; align-items: center; padding: 10px 12px; border: 1px solid var(--line); border-radius: 14px; background: var(--card); margin: 0 0 8px; } .ed-snd small { display: block; color: var(--muted); font-size: 12.5px; } .ed-snd audio { grid-column: 2; width: 100%; height: 34px; } .ed-snd-fila { display: flex; flex-wrap: wrap; gap: 14px; margin: 0 0 12px; }")}</style>
<form method="post" action="/editor/${enc(id)}/sonido" class="ed-sec">${csrfField(csrf)}<p class="ed-eyebrow">Música y sonido</p>
<p class="muted">Dale play para escuchar antes de elegir. La música tuya va en la carpeta <code>brand/recursos/musica</code> (mp3, wav, m4a, aac, flac u ogg) y tiene que ser tuya o con licencia.</p>
${opcionMusica("estilo", "La de tu estilo", "Usa tu primera canción de la carpeta o, si no hay, la del editor.", null, m.modo === "estilo")}
${opcionMusica("sintetizada", "La del editor", "Una base sencilla con energía, hecha por el editor.", `/editor/${enc(id)}/musica-sintetizada.wav`, m.modo === "sintetizada")}
${s.archivos.map((a) => opcionMusica(`archivo:${a}`, a, "De tu carpeta de música.", `/editor/${enc(id)}/musica/${enc(a)}`, m.modo === "archivo" && m.archivo === a))}
${s.archivos.length === 0 ? html`<p class="muted small">Todavía no hay canciones tuyas: pon los archivos en <code>brand/recursos/musica</code> y recarga esta página.</p>` : ""}
${opcionMusica("ninguna", "Sin música", "Solo tu voz y los efectos.", null, m.modo === "ninguna")}
<p class="ed-eyebrow ed-eyebrow-sec">Volumen de la música</p>
<div class="ed-snd-fila">${volumenes.map(([v, n]) => html`<label><input type="radio" name="volumen" value="${v}"${marca((s.elegido.volumen ?? "") === v)}> ${n}</label>`)}</div>
<p class="ed-eyebrow ed-eyebrow-sec">Efectos de sonido</p>
<div class="ed-snd-fila"><label><input type="radio" name="efectos" value="si"${marca(s.elegido.efectos)}> Con efectos (los swoosh y golpes del editor)</label><label><input type="radio" name="efectos" value="no"${marca(!s.elegido.efectos)}> Sin efectos</label></div>
<button type="submit" class="dark">Guardar el sonido</button> <span class="muted small">Si el video ya está editado, solo se rehace el sonido.</span></form>`;
}

/** One frame of a transition preview: a still of a take of the project when there is one, else a coloured panel (CSS only). */
const cuadro = (cual: "a" | "b", c?: { url: string; deLado: boolean; t: number }): Raw =>
  html`<span class="tr-f tr-${cual}${c?.deLado ? " de-lado" : ""}">${c ? html`<video src="${c.url}#t=${String(c.t)}" preload="metadata" muted playsinline tabindex="-1" aria-hidden="true"></video>` : ""}</span>`;

export function editorEstiloView(d: EstiloVista): string {
  const completos = d.completos ?? [];
  // The colours of the style are not one of the palettes: they get their own card, marked, so the row always shows what is in use.
  const paletaPropia = d.actual.paleta === null && d.colores !== undefined;
  const paletaActual = paletaPropia ? "actual" : d.actual.paleta;
  return editorPage(
    `Estilo: ${d.nombre}`,
    html`<style>${raw(`${fuentesCss(d.id)}\n${BIBLIOTECA_CSS}`)}</style>${pasosNav({ id: d.id, actual: 2, hecho: d.hayTomas ? 1 : 0 })}
<p class="ed-eyebrow">Paso 2 · ${d.nombre}</p>
<h1>Elige <em class="hl">tu estilo.</em></h1>
<p class="lead-in">${d.propio ? "Esto es lo que tiene este video ahora." : "Marqué lo que ya usas en tus reels."} Cambia lo que quieras: se guarda solo para este video.</p>
<form method="post" action="/editor/${enc(d.id)}/estilo">${csrfField(d.csrf)}
<div class="ed-sec"><p class="ed-eyebrow">Estilos completos · ${completos.length || ESTILOS_BASE.length}</p><p class="muted">Un clic y queda todo: letra, colores, subtítulos y cambio entre tomas. El primero es el del reel de La Pradera.</p>
${completos.length > 0 ? estilosCompletosHtml(completos, d.completo ?? null) : ESTILOS_BASE.map((b) => html`<button type="submit" name="preset" value="${b.id}" formnovalidate class="ed-preset"><b>${b.nombre}</b><span>${b.desc}</span></button>`)}</div>
<p class="ed-or"><span>O arma el tuyo, opción por opción</span></p>
${bibliotecaSubtitulosHtml({ actual: d.subtitulo ?? null, foto: d.foto ?? null, fotoDeLado: d.fotoDeLado === true })}
<div class="ed-sec"><p class="ed-eyebrow">Cómo entran las palabras</p><p class="muted">Las palabras grandes que aparecen sobre la casa.</p>
<div class="ed-opts">${ANIMACIONES_UI.map((a) => opcion("animacion", a.id, d.actual.animacion, `an-${a.id}`, html`<div class="ed-pv">${palabras(a.id === "letra-por-letra")}</div>`, a.nombre, a.desc))}</div></div>
<div class="ed-sec"><p class="ed-eyebrow">Cambio entre tomas</p><p class="muted">Cómo pasa de una parte de la casa a otra.</p>
<div class="ed-opts">${TRANSICIONES_UI.map((t) => opcion("transicion", t.id, d.actual.transicion, "", html`<div class="ed-pv tr-pv tr-${t.id}">${cuadro("a", d.cuadros?.[0])}${cuadro("b", d.cuadros?.[1])}</div>`, t.nombre, t.desc))}</div></div>
<div class="ed-sec"><p class="ed-eyebrow">Colores</p><p class="muted">Para las palabras clave y las cifras.</p>
<div class="ed-opts">${paletaPropia ? opcion("paleta", "actual", paletaActual, "", html`<div class="ed-pv ed-pal"><i style="background:${d.colores!.principal}"></i><i style="background:${d.colores!.lujo}"></i><i style="background:${d.colores!.texto}"></i></div>`, "Los de ahora", "Los colores que ya tiene este video") : ""}${PALETAS_UI.map((p) => opcion("paleta", p.id, paletaActual, "", html`<div class="ed-pv ed-pal"><i style="background:${p.principal}"></i><i style="background:${p.lujo}"></i><i style="background:${p.extra}"></i></div>`, p.nombre, p.desc))}</div></div>
<div class="ed-sec"><p class="ed-eyebrow">Letra</p><p class="muted">La tipografía de las palabras grandes. Los subtítulos también la usan si no eliges unos de la biblioteca.</p>
<div class="ed-opts">${LETRAS_UI.map((l) => opcion("letra", l.id, d.actual.letra, "", html`<div class="ed-pv ed-ty"><div class="ed-w" style="${l.css}"><small>la</small><big style="font-size:34px">pradera</big></div></div>`, l.nombre, l.desc))}</div></div>
<div class="ed-foot"><a href="/editor/${enc(d.id)}">← Tomas</a><button type="submit" class="dark">Guardar y seguir</button></div>
</form>
${d.sonido ? sonidoHtml(d.id, d.csrf, d.sonido) : ""}`,
  );
}

const ESTADO_ICONO: Record<string, string> = { hecho: "✓", haciendo: "…", pendiente: "" };

function listaDePasos(estado: EstadoEdicion): Raw {
  return html`${estado.pasos.map(
    (p, i) => html`<div class="ed-st ${p.estado}" data-paso="${p.id}"><div class="ed-ic">${ESTADO_ICONO[p.estado] || i + 1}</div><div><b>${p.nombre}</b><span>${p.detalle}</span></div></div>`,
  )}`;
}

export function editorProcesoView(d: { id: string; nombre: string; csrf: string; estado: EstadoEdicion; hayTomas: boolean; hayProgreso: boolean; otro: string | null; nonce: string }): string {
  const e = d.estado;
  const accion = e.corriendo
    ? html`<p class="muted">Puedes dejar esta pantalla abierta: se actualiza sola. Si la cierras, el editor sigue trabajando.</p>`
    : !d.hayTomas
      ? html`<p class="card capture-ask">Todavía no hay tomas en este video. <a href="/editor/${enc(d.id)}">Sube las tomas</a> y vuelve aquí.</p>`
      : d.otro !== null
        ? html`<p class="card capture-ask">Ahora estoy editando «${d.otro}». Cuando termine, podrás editar este video.</p>`
        : html`<form method="post" action="/editor/${enc(d.id)}/editar">${csrfField(d.csrf)}<button type="submit" class="dark">${e.listo ? "Editar otra vez" : d.hayProgreso ? "Seguir editando" : "Editar con este estilo"}</button></form>`;
  return editorPage(
    `Editando: ${d.nombre}`,
    html`${pasosNav({ id: d.id, actual: 3, hecho: e.listo ? 3 : d.hayTomas ? 2 : 0 })}
${titulo(d.nombre, "Paso 3 · Editando")}
<p class="lead-in">${e.corriendo ? "Estoy editando tu video. Puede tardar varios minutos." : e.listo ? "Listo. Ya puedes revisar tu video." : "Cuando le des a «Editar», el editor hace cada paso y los aprueba en orden. Al final tú revisas todo."}</p>
${e.error !== null ? html`<div class="card ed-err" role="alert"><b>El editor se detuvo.</b> ${e.error}</div>` : ""}
<section class="card ed-avance"><h3>Avance · <span id="ed-pct">${e.pct}</span>%</h3>
<div class="ed-prog"><i id="ed-bar" style="width:${e.pct}%"></i></div>
<div id="ed-pasos">${listaDePasos(e)}</div></section>
<div class="actions" id="ed-accion">${accion}${e.listo || e.tieneFinal ? html` <a class="btn" id="ed-ver" href="/editor/${enc(d.id)}/revisar">Ver el video</a>` : ""}</div>
<p class="small"><a href="/editor/${enc(d.id)}/estilo">← Estilo</a> · <a href="/editor">Mis videos</a></p>
${
  e.corriendo
    ? html`<script nonce="${d.nonce}">${raw(`(function(){var url="/editor/${enc(d.id)}/estado";var icon={hecho:"\\u2713",haciendo:"\\u2026",pendiente:""};
function paint(e){document.getElementById("ed-pct").textContent=e.pct;document.getElementById("ed-bar").style.width=e.pct+"%";
e.pasos.forEach(function(p,i){var el=document.querySelector('[data-paso="'+p.id+'"]');if(!el)return;el.className="ed-st "+p.estado;el.querySelector(".ed-ic").textContent=icon[p.estado]||String(i+1);});}
function tick(){fetch(url,{cache:"no-store"}).then(function(r){return r.json();}).then(function(e){paint(e);if(!e.corriendo){location.reload();}else{setTimeout(tick,2000);}}).catch(function(){setTimeout(tick,4000);});}
setTimeout(tick,1500);})();`)}</script>`
    : ""
}`,
  );
}

const pct = (t: number, total: number): string => `${Math.min(100, Math.max(0, (t / total) * 100)).toFixed(3)}%`;
const mmss = (t: number): string => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, "0")}`;

function pista(clase: string, etiqueta: string, total: number, tramos: readonly Tramo[], extra?: Raw): Raw {
  return html`<div class="ed-lab">${etiqueta}</div><div class="ed-track ${clase}" data-pista>${tramos.map(
    (t) => html`<div class="ed-seg ${t.tipo}" style="left:${pct(t.ini, total)};width:calc(${pct(Math.max(0.05, t.fin - t.ini), total)} - 2px)" title="${t.texto}">${t.texto}</div>`,
  )}${extra ?? ""}</div>`;
}

export interface RevisarData {
  id: string;
  nombre: string;
  csrf: string;
  estado: EstadoEdicion;
  linea: LineaDeTiempo | null;
  notas: readonly Nota[];
  aprobadoEn: string | null;
  estilo: { animacion: string; transicion: string; letra: string; colores: string[] };
  tomas: number;
  apoyos: number;
  guardado?: boolean;
  /** The hooks the plan offers and the one in use. */
  ganchos?: { textos: readonly string[]; elegido: number };
  /** Fine edits (a caption word, a keyword, a house take, the hook): only when the video is finished. */
  fino?: FinoData;
  nonce: string;
}

const PASADAS_NOTA: readonly (readonly [string, string])[] = [
  ["", "No sé, que lo decida el editor"],
  ["1", "Los cortes"],
  ["4", "Las palabras grandes y cifras"],
  ["3", "Los subtítulos (tamaño, altura)"],
  ["5", "El sonido (música, efectos)"],
];

export function editorRevisarView(d: RevisarData): string {
  const base = `/editor/${enc(d.id)}`;
  const cabecera = html`${pasosNav({ id: d.id, actual: 4, hecho: d.estado.tieneFinal ? 3 : 1 })}${titulo(d.nombre, "Paso 4 · Revisar")}`;
  const aprobado = d.aprobadoEn !== null;
  if (d.linea === null) {
    return editorPage(
      `Revisar: ${d.nombre}`,
      html`${cabecera}<p class="card capture-ask">Todavía no hay video para revisar. <a href="${base}/proceso">Edítalo primero</a>.</p>`,
    );
  }
  const l = d.linea;
  const claves = l.claves;
  const marcas = html`${l.efectos.map((t) => html`<div class="ed-mk" style="left:${pct(t, l.duracionS)}"></div>`)}`;
  const onda = html`<div class="ed-wave">${l.voz.map((v) => html`<i style="height:${v === 1 ? "60%" : "2px"}"></i>`)}</div>`;
  const hechos = [
    d.tomas > 0 ? `${plural(d.tomas, "toma unida", "tomas unidas")}, silencios cortados` : null,
    d.apoyos > 0 ? `${plural(d.apoyos, "toma de la casa", "tomas de la casa")} sobre la voz` : null,
    claves.length > 0 ? `${plural(claves.length, "palabra clave", "palabras clave")} en pantalla` : null,
    l.datos.some((x) => x.etiqueta.startsWith("Cifra")) ? "Cifras grandes en pantalla" : null,
    l.efectos.length > 0 ? `${plural(l.efectos.length, "efecto de sonido", "efectos de sonido")}` : null,
  ].filter((x): x is string => x !== null);
  const resumenNotas =
    d.notas.length === 0
      ? ""
      : html`<ul class="ed-notas">${d.notas.map((n) => html`<li>${n.texto} <span class="muted small">(${n.estado === "aplicada" ? "ya aplicada" : n.pasada === null ? (n.motivo ?? "sin parte elegida") : "pendiente"})</span></li>`)}</ul>`;
  return editorPage(
    `Revisar: ${d.nombre}`,
    html`${cabecera}
${d.guardado ? html`<p class="card ed-ok" role="status">Guardado ✓</p>` : ""}
<p class="lead-in">${aprobado ? `Aprobado el ${fechaEnPalabras(d.aprobadoEn!)}.` : "Mira el video completo. Si te gusta, apruébalo."} Yo nunca publico solo: publicar es un paso aparte que haces tú.</p>
<div class="ed-rev">
<div>
<h3>Tu estilo</h3>
<div class="card"><div class="ed-row"><span>Palabras</span><b>${d.estilo.animacion}</b></div><div class="ed-row"><span>Cambio de toma</span><b>${d.estilo.transicion}</b></div><div class="ed-row"><span>Letra</span><b>${d.estilo.letra}</b></div>
<div class="ed-sw">${d.estilo.colores.map((c) => html`<i style="background:${c}"></i>`)}</div></div>
<h3>Lo que hizo el editor</h3>
<div class="card">${hechos.length === 0 ? html`<p class="muted small">Todavía no hay nada que contar.</p>` : hechos.map((h) => html`<div class="ed-chk"><span>✓</span>${h}</div>`)}</div>
</div>
<div class="ed-stage"><video id="ed-v" src="${base}/video" controls playsinline preload="metadata"></video>
<p class="small" style="text-align:center"><span id="ed-tc">0:00</span> / ${mmss(l.duracionS)}</p></div>
<div>
<h3>Palabras clave (toca para ir)</h3>
<div class="ed-kw">${claves.length === 0 ? html`<span class="muted small">Este video no tiene palabras clave marcadas.</span>` : claves.map((k) => html`<button type="button" data-t="${k.ini}" data-fin="${k.fin}">${k.texto}</button>`)}</div>
<h3>Datos a confirmar</h3>
<div class="card">${l.datos.length === 0 ? html`<p class="muted small">No hay cifras ni números en este video.</p>` : html`<p class="small">Revisa que cada dato sea correcto antes de aprobar.</p>${l.datos.map((x) => html`<div class="ed-row"><span>${x.etiqueta}</span><b>${x.valor}</b></div>`)}`}</div>
${d.ganchos && d.ganchos.textos.length > 1 ? html`<h3>Elige el gancho</h3>
<form method="post" action="${base}/gancho" class="ed-gancho" data-confirm="¿Cambiar el gancho? Se dibujan otra vez los gráficos y lo que viene después; tarda unos minutos.">${csrfField(d.csrf)}<div class="card">${d.ganchos.textos.map((t, i) => html`<label class="ed-row" style="gap:8px;justify-content:flex-start"><input type="radio" name="gancho" value="${i + 1}"${i + 1 === d.ganchos!.elegido ? raw(" checked") : ""}> <span>${t}</span></label>`)}</div>
<button type="submit" class="sm"${d.estado.corriendo ? raw(" disabled") : ""}>Usar este gancho</button></form>` : ""}
${d.fino ? finoView(d.fino, { base, csrf: d.csrf, ocupado: d.estado.corriendo }) : ""}
<h3>Notas para el editor</h3>
<form method="post" action="${base}/nota">${csrfField(d.csrf)}
<textarea class="ed-nota" name="texto" maxlength="500" required placeholder="Ej: que el precio salga más tiempo"></textarea>
<select class="ed-sel" name="pasada" aria-label="¿Sobre qué parte?">${PASADAS_NOTA.map(([v, label]) => html`<option value="${v}">${label}</option>`)}</select>
<button type="submit" class="sm">Guardar nota</button></form>
${resumenNotas}
${d.notas.some((n) => n.estado === "pendiente" || n.estado === "sin-pasada") ? html`<form method="post" action="${base}/rehacer-notas" data-confirm="¿Rehacer el video con tus notas? Vuelve a editar desde la parte más temprana que elegiste y tarda unos minutos.">${csrfField(d.csrf)}<button type="submit" class="dark"${d.estado.corriendo ? raw(" disabled") : ""}>Rehacer con mis notas</button></form>
<p class="small">Vuelvo a editar desde la parte más temprana que elegiste, con tus notas aplicadas.</p>` : html`<p class="small">Guarda una nota y, cuando termines, aparece el botón para rehacer el video con ellas.</p>`}
</div>
</div>
<div class="ed-tl" id="ed-tl">
${pista("s", "Textos", l.duracionS, l.textos)}
${pista("", "Video", l.duracionS, l.video)}
<div class="ed-lab">Voz</div><div class="ed-track s" data-pista>${onda}</div>
<div class="ed-lab">Efectos</div><div class="ed-track s" data-pista>${marcas}</div>
<div class="ed-ph" id="ed-ph"></div>
</div>
<div class="actions">${
      aprobado
        ? html`<span class="badge ok">Aprobado</span> <span class="muted">Publicar sigue siendo un paso tuyo, en su propia pantalla: yo nunca publico solo.</span>`
        : d.estado.completo
          ? html`<form method="post" action="${base}/aprobar">${csrfField(d.csrf)}<button type="submit" class="dark">Aprobar reel</button></form>`
          : html`<span class="muted">El editor no terminó todas las pasadas de este video, así que este todavía no es el final. Dale a «Volver al avance» y luego «Seguir editando».</span>`
    } ${d.estado.completo ? html` <a class="btn" href="${base}/descargar">Descargar video</a>` : ""} <a class="btn" href="${base}/proceso">Volver al avance</a></div>
<script nonce="${d.nonce}">${raw(`(function(){var T=${JSON.stringify(Number(l.duracionS.toFixed(3)))};var v=document.getElementById("ed-v"),ph=document.getElementById("ed-ph"),tl=document.getElementById("ed-tl"),tc=document.getElementById("ed-tc");
[].slice.call(document.querySelectorAll("form[data-confirm]")).forEach(function(g){g.addEventListener("submit",function(e){if(!window.confirm(g.getAttribute("data-confirm")))e.preventDefault();});});var kw=[].slice.call(document.querySelectorAll(".ed-kw button"));${FINO_SCRIPT}
kw.forEach(function(b){b.addEventListener("click",function(){v.currentTime=Number(b.getAttribute("data-t"));v.play();});});
[].slice.call(document.querySelectorAll("[data-pista]")).forEach(function(el){el.addEventListener("click",function(e){var r=el.getBoundingClientRect();v.currentTime=(e.clientX-r.left)/r.width*T;});});
function f(t){return Math.floor(t/60)+":"+("0"+Math.floor(t%60)).slice(-2);}
function loop(){var p=tl.querySelector("[data-pista]");if(p){var r=p.getBoundingClientRect(),o=tl.getBoundingClientRect();ph.style.left=(r.left-o.left+r.width*Math.min(1,v.currentTime/T))+"px";}
tc.textContent=f(v.currentTime);kw.forEach(function(b){var a=Number(b.getAttribute("data-t")),z=Number(b.getAttribute("data-fin"));b.className=v.currentTime>=a&&v.currentTime<z?"on":"";});requestAnimationFrame(loop);}
loop();})();`)}</script>`,
  );
}
