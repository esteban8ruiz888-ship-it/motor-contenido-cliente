import { CambioSchema } from "../edit/edicion-fina.ts";
import type { ApoyoEditable, Cambio, ClaveEditable, FraseSubtitulo, GanchoEditable } from "../edit/edicion-fina.ts";
import { html, raw } from "./html.ts";
import type { Raw } from "./html.ts";

export interface FinoData {
  frases: FraseSubtitulo[];
  claves: ClaveEditable[];
  apoyos: ApoyoEditable[];
  /** The house takes the person can choose from (file name and the label they see). */
  tomasCasa: { name: string; etiqueta: string }[];
  gancho: GanchoEditable | null;
}

export interface LecturaFino {
  ok: true;
  cambio: Cambio;
  /** The caption word that was heard, when the form asks to remember the fix. */
  recordar: { oyo: string; correcto: string } | null;
}

const entero = (v: string | null): number => (v !== null && /^\d+$/.test(v.trim()) ? Number(v) : Number.NaN);
/** A second typed by a person («2,5» or «2.5»). An empty field is not a number: `Number("")` is 0 and would move the hook to the start. */
const segundo = (v: string | null): number => (v !== null && /^\d+([.,]\d+)?$/.test(v.trim()) ? Number(v.trim().replace(",", ".")) : Number.NaN);

/** What the form sent, as a change the editor understands, or the plain reason it cannot be used. */
export function leerFormFino(form: URLSearchParams): LecturaFino | { ok: false; mensaje: string } {
  const tipo = form.get("tipo") ?? "";
  const campo = (k: string) => form.get(k) ?? "";
  let crudo: unknown;
  switch (tipo) {
    case "palabra":
      crudo = { tipo, evento: entero(form.get("evento")), posicion: entero(form.get("posicion")), texto: campo("texto").trim() };
      break;
    case "clave-quitar":
      crudo = { tipo, pieza: campo("pieza") };
      break;
    case "clave-cambiar":
      crudo = { tipo, pieza: campo("pieza"), i: entero(form.get("i")) };
      break;
    case "clave-subtitulo":
      crudo = { tipo, evento: entero(form.get("evento")) };
      break;
    case "apoyo":
      crudo = { tipo, n: entero(form.get("n")), toma: campo("toma") };
      break;
    case "gancho-palabras":
      crudo = { tipo, opcion: entero(form.get("opcion")), desde: entero(form.get("desde")), cuantas: entero(form.get("cuantas")) };
      break;
    case "gancho-cuando":
      crudo = { tipo, opcion: entero(form.get("opcion")), inicio: segundo(form.get("inicio")) };
      break;
    default:
      return { ok: false, mensaje: "No entendí qué quieres cambiar. Recarga la página e inténtalo otra vez." };
  }
  const r = CambioSchema.safeParse(crudo);
  if (!r.success) {
    const mensaje = tipo === "palabra" ? "Escribe la palabra correcta (hasta 40 letras)." : tipo === "gancho-cuando" ? "Escribe en qué segundo quieres que aparezca el gancho. Por ejemplo: 1,5" : "Eso no se puede cambiar así. Revisa lo que elegiste.";
    return { ok: false, mensaje };
  }
  const recordar = r.data.tipo === "palabra" && form.get("recordar") === "1" ? { oyo: campo("antes"), correcto: r.data.texto } : null;
  return { ok: true, cambio: r.data, recordar };
}

const seg = (n: number) => n.toFixed(1).replace(".", ",");

export function finoView(d: FinoData, a: { base: string; csrf: string; ocupado: boolean }): Raw {
  const f = (cuerpo: Raw | Raw[], tipo: string, confirmar: string, boton: string, extra: Raw | string = "") =>
    html`<form method="post" action="${a.base}/fino" data-confirm="${confirmar}" style="display:inline-flex;gap:6px;flex-wrap:wrap;align-items:center"><input type="hidden" name="_csrf" value="${a.csrf}"><input type="hidden" name="tipo" value="${tipo}">${cuerpo}${extra}<button type="submit" class="sm"${a.ocupado ? raw(" disabled") : ""}>${boton}</button></form>`;
  const MIN = "Se dibuja otra vez solo lo que cambia; tarda unos minutos y no vuelvo a pedirle nada a Claude.";
  const hid = (k: string, v: string | number) => html`<input type="hidden" name="${k}" value="${v}">`;

  const subs =
    d.frases.length === 0
      ? html`<p class="muted small">Todavía no hay subtítulos.</p>`
      : html`<p class="small">Toca la palabra que quieres corregir.</p><div id="fino-frases" style="max-height:240px;overflow:auto;line-height:2">${d.frases.map(
          (fr) => html`<span class="muted small">${seg(fr.inicio)}s</span> ${fr.palabras.map((p, k) => html`<button type="button" class="sm" data-fino-p data-evento="${fr.id}" data-pos="${k}" data-palabra="${p}" style="min-height:26px;padding:0 6px">${p}</button> `)}<br>`,
        )}</div>
<form id="fino-pal" method="post" action="${a.base}/fino" style="display:none" data-confirm="¿Corregir esa palabra? ${MIN}"><input type="hidden" name="_csrf" value="${a.csrf}"><input type="hidden" name="tipo" value="palabra"><input type="hidden" name="evento" id="fino-ev"><input type="hidden" name="posicion" id="fino-po"><input type="hidden" name="antes" id="fino-antes">
<label class="small">Escribe cómo debe decir <b id="fino-vieja"></b>: <input name="texto" id="fino-texto" maxlength="40" required></label>
<label class="small"><input type="checkbox" name="recordar" value="1"> Recordar esta corrección: se guarda en tu marca y se aplica sola en todos tus videos futuros.</label>
<button type="submit" class="sm"${a.ocupado ? raw(" disabled") : ""}>Corregir</button></form>
<p class="small muted">Corrige el subtítulo. Las palabras grandes del gráfico no cambian; para eso usa «Palabras clave».</p>`;

  const claves =
    d.claves.length === 0
      ? html`<p class="muted small">Este video no tiene palabras clave en pantalla.</p>`
      : d.claves.map(
          (k) => html`<div class="ed-row" style="gap:8px;flex-wrap:wrap"><b>${k.texto}</b> <span class="muted small">${seg(k.inicio)}s</span>
${f(hid("pieza", k.pieza), "clave-quitar", `¿Quitar la palabra clave «${k.texto}»? ${MIN}`, "Quitar")}
${k.otras.length === 0 ? "" : f([hid("pieza", k.pieza), html`<select name="i" class="ed-sel" aria-label="Otra palabra">${k.otras.map((o) => html`<option value="${o.i}">${o.texto}</option>`)}</select>`], "clave-cambiar", `¿Cambiar la palabra grande? ${MIN}`, "Poner esta")}</div>`,
        );

  const apoyos =
    d.apoyos.length === 0 || d.tomasCasa.length < 2
      ? html`<p class="muted small">No hay otras tomas de la casa para cambiar.</p>`
      : d.apoyos.map(
          (p) => html`<div class="ed-row" style="gap:8px;flex-wrap:wrap"><span>${seg(p.ini)}–${seg(p.fin)}s: <b>${d.tomasCasa.find((t) => t.name === p.toma)?.etiqueta ?? p.toma}</b></span>
${f([hid("n", p.n), html`<select name="toma" class="ed-sel" aria-label="Otra toma">${d.tomasCasa.filter((t) => t.name !== p.toma).map((t) => html`<option value="${t.name}">${t.etiqueta}</option>`)}</select>`], "apoyo", `¿Cambiar esta toma de la casa? Se dibuja otra vez desde las tomas de apoyo; tarda varios minutos.`, "Cambiar toma")}</div>`,
        );

  const g = d.gancho;
  const gancho =
    g === null
      ? html`<p class="muted small">Este video no tiene gancho.</p>`
      : html`<p>Gancho: <b>${g.texto}</b> <span class="muted small">(de ${seg(g.inicio)} a ${seg(g.fin)} s)</span></p>
${f([hid("opcion", g.opcion), html`<label class="small">Aparece desde el segundo <input name="inicio" value="${seg(g.inicio)}" size="4" inputmode="decimal"></label>`], "gancho-cuando", `¿Mover el gancho? ${MIN}`, "Mover")}
<br>${f(
        [
          hid("opcion", g.opcion),
          html`<label class="small">Empieza en <select name="desde" class="ed-sel">${g.primeras.map((p) => html`<option value="${p.i}">${p.texto}</option>`)}</select></label>`,
          html`<label class="small">con <select name="cuantas" class="ed-sel"><option>3</option><option>4</option><option>5</option></select> palabras</label>`,
        ],
        "gancho-palabras",
        `¿Cambiar las palabras del gancho? ${MIN}`,
        "Cambiar palabras",
      )}`;

  return html`<h3>Arreglos finos</h3>
<details class="card" id="fino"><summary><b>Corregir una palabra, una palabra clave, una toma o el gancho</b></summary>
<h4>Subtítulos</h4>${subs}<h4>Palabras clave</h4>${claves}<h4>Tomas de la casa</h4>${apoyos}<h4>Gancho</h4>${gancho}</details>`;
}

/** The little script of the caption list: a click on a word fills the form. */
export const FINO_SCRIPT = `[].slice.call(document.querySelectorAll("[data-fino-p]")).forEach(function(b){b.addEventListener("click",function(){var f=document.getElementById("fino-pal");f.style.display="block";document.getElementById("fino-ev").value=b.getAttribute("data-evento");document.getElementById("fino-po").value=b.getAttribute("data-pos");document.getElementById("fino-antes").value=b.getAttribute("data-palabra");document.getElementById("fino-vieja").textContent="«"+b.getAttribute("data-palabra")+"»";var t=document.getElementById("fino-texto");t.value=b.getAttribute("data-palabra");t.focus();t.select();});});`;
