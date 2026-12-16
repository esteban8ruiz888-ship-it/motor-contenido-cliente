import { ETIQUETAS_COLOR, FUENTES_MARCA, type CierreForm } from "../brand/marca.ts";
import { editorPage } from "./editor-views.ts";
import { html, raw, type Raw } from "./html.ts";

// «Mi marca»: logo, colours, letter, proper names and the closing card, loaded from the panel without touching files.
// Drawn with the panel's own design system (html.ts), like the rest of the editor.

const MARCA_CSS = `
.mc-grid { display: grid; gap: 22px; grid-template-columns: minmax(0, 1fr); align-items: start; margin: 22px 0 0; }
@media (min-width: 900px) { .mc-grid { grid-template-columns: minmax(0, 1fr) 300px; } .mc-side { position: sticky; top: 16px; } }
.mc-card { background: var(--card); border: 1px solid var(--line); border-radius: 16px; padding: 18px; margin: 0 0 14px; }
.mc-card h2 { font: 700 19px/1.2 var(--display); margin: 0 0 4px; }
.mc-card > p.sub { color: var(--muted); font-size: 14.5px; margin: 0 0 16px; max-width: 58ch; }
.mc-logo { display: flex; flex-wrap: wrap; gap: 18px; align-items: center; }
.mc-logo-box { width: 120px; height: 120px; border-radius: 14px; border: 1.5px dashed var(--faint); background: var(--paper); display: grid; place-items: center; overflow: hidden; }
.mc-logo-box img { max-width: 100%; max-height: 100%; object-fit: contain; }
.mc-logo-box span { color: var(--muted); font-size: 13px; text-align: center; padding: 8px; }
.mc-logo form { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; }
.mc-cols { display: grid; gap: 14px 18px; grid-template-columns: repeat(auto-fit, minmax(190px, 1fr)); }
.mc-col { display: flex; align-items: center; gap: 12px; background: var(--card); border: 1px solid var(--line); border-radius: 14px; padding: 10px 14px; }
.mc-col input[type=color] { width: 54px; height: 54px; border: 0; padding: 0; background: none; border-radius: 50%; cursor: pointer; flex: none; }
.mc-col input[type=color]::-webkit-color-swatch-wrapper { padding: 0; }
.mc-col input[type=color]::-webkit-color-swatch { border: 1px solid #00000026; border-radius: 50%; }
.mc-col b { display: block; font-size: 14px; }
.mc-col label.chk { display: flex; gap: 6px; align-items: center; font-size: 13px; color: var(--muted); margin-top: 2px; }
.mc-fonts { display: grid; gap: 12px; grid-template-columns: repeat(auto-fill, minmax(190px, 1fr)); }
.mc-font { position: relative; display: block; cursor: pointer; }
.mc-font input { position: absolute; opacity: 0; inset: 0; }
.mc-font span { display: block; background: var(--card); border: 1.5px solid var(--line); border-radius: 14px; padding: 14px 16px; transition: border-color .12s ease; }
.mc-font:hover span { border-color: var(--faint); }
.mc-font input:checked + span { border-color: var(--ph); box-shadow: 0 0 0 4px #2563eb22; }
.mc-font input:focus-visible + span { outline: 3px solid var(--ph); outline-offset: 2px; }
.mc-font i { display: block; font-style: normal; font-size: 26px; line-height: 1.15; margin: 0 0 4px; }
.mc-font small { color: var(--muted); font-size: 12.5px; }
.mc-fields { display: grid; gap: 14px 18px; grid-template-columns: repeat(auto-fit, minmax(230px, 1fr)); }
.mc-fields label, .mc-card label.reply-label { display: block; font-size: 13px; font-weight: 700; margin: 0 0 6px; }
.mc-fields .ed-input, .mc-card textarea { width: 100%; }
.mc-card textarea { font: 16px/1.45 var(--body); padding: 12px 16px; border-radius: 14px; border: 1.5px solid var(--line); background: var(--card); color: var(--ink); min-height: 120px; }
.mc-switch { display: flex; gap: 10px; align-items: center; font-weight: 700; margin: 0 0 14px; }
.mc-ok { background: #E7F5EE; border: 1px solid #BFE3D0; color: var(--ok); border-radius: 14px; padding: 12px 18px; margin: 18px 0 0; font-weight: 600; }
.mc-aviso { background: #FBEDEC; border: 1px solid #F1C9BF; color: var(--bad); border-radius: 14px; padding: 12px 18px; margin: 18px 0 0; }
.mc-save { display: flex; flex-wrap: wrap; gap: 14px; align-items: center; margin: 6px 0 0; }
.mc-prev { position: relative; width: 100%; max-width: 270px; aspect-ratio: 9 / 16; border-radius: 22px; overflow: hidden; background: #14161b; border: 5px solid var(--ink); margin: 0 auto; }
.mc-prev::before { content: ""; position: absolute; inset: 0; background: linear-gradient(180deg, #4A5160, #14161b); }
.mc-prev > * { position: absolute; left: 7%; right: 7%; text-align: center; }
.mc-prev .p-hook { top: 12%; font-size: 34px; line-height: .98; font-weight: 800; text-transform: uppercase; color: var(--p1); text-shadow: 0 3px 12px #0008; }
.mc-prev .p-hook small { display: block; color: var(--p2); font-size: 15px; font-weight: 500; font-style: italic; text-transform: none; margin: 0 0 4px; }
.mc-prev .p-sub { top: 62%; font-size: 17px; font-weight: 600; color: var(--p3); text-shadow: 0 2px 8px #000a; }
.mc-prev .p-sub b { color: var(--p4); }
.mc-prev .p-card { bottom: 5%; background: #0009; border-radius: 16px; padding: 10px 8px; color: var(--p3); }
.mc-prev .p-card img { max-height: 46px; max-width: 60%; display: block; margin: 0 auto 6px; }
.mc-prev .p-card img[hidden] { display: none; }
.mc-prev .p-card div { line-height: 1.2; }
.mc-prev .p-card .l1 { font-size: 20px; font-weight: 800; color: var(--p1); text-transform: uppercase; }
.mc-prev .p-card .l2, .mc-prev .p-card .l3 { font-size: 12px; }
.mc-note { color: var(--muted); font-size: 12.5px; text-align: center; margin: 12px 0 0; }
`;

const css = (): Raw => html`<style>${raw(MARCA_CSS)}</style>`;
const fuenteCss = (): string => FUENTES_MARCA.map((f, i) => `@font-face{font-family:"mc-f${i}";font-weight:100 900;font-display:swap;src:url(/marca/fuente/${encodeURIComponent(f.archivo)})}`).join("\n");

export interface MarcaVista {
  csrf: string;
  colores: string[];
  fuente: string | null;
  nombres: string[];
  cierre: CierreForm;
  hayLogo: boolean;
  guardado: boolean;
  aviso: string | null;
  logoMaxKb: number;
  nonce: string;
}

const csrfField = (csrf: string): Raw => html`<input type="hidden" name="_csrf" value="${csrf}">`;

const SCRIPT = `(function(){
var q=function(s){return document.querySelector(s);},all=function(s){return [].slice.call(document.querySelectorAll(s));};
var pv=q(".mc-prev");if(!pv)return;
function val(n){var e=q('[name="'+n+'"]');return e?e.value.trim():"";}
function paint(){
 ["1","2","3","4"].forEach(function(k){var on=k==="1"||k==="2"||(q('[name="usar'+k+'"]')&&q('[name="usar'+k+'"]').checked);
  var c=q('[name="color'+k+'"]').value;
  pv.style.setProperty("--p"+k,on?c:(k==="3"?"#FFFFFF":q('[name="color1"]').value));});
 var f=q('[name="fuente"]:checked');pv.style.fontFamily=f?f.getAttribute("data-css"):"";
 var l=[val("lema"),val("nombre"),val("telefono"),val("instagram")].filter(Boolean);
 var card=q(".p-card");card.hidden=!(q('[name="activo"]').checked&&l.length>0);
 var c=l.length===4?[l[0],l[1],l[2]+"  \\u00b7  "+l[3]]:l;
 ["l1","l2","l3"].forEach(function(k,i){var e=q(".p-card ."+k);e.textContent=c[i]||"";e.hidden=!c[i];});
}
all("input,textarea").forEach(function(e){e.addEventListener("input",paint);e.addEventListener("change",paint);});
var fi=q('input[type="file"][name="logo"]'),img=q(".p-card img"),box=q(".mc-logo-box");
if(fi)fi.addEventListener("change",function(){var f=fi.files&&fi.files[0];var b=q("[data-logo-btn]");if(b)b.disabled=!f;if(!f)return;
 var r=new FileReader();r.onload=function(){img.src=r.result;img.hidden=false;if(box){box.innerHTML="";var i=document.createElement("img");i.src=r.result;i.alt="";box.appendChild(i);}};r.readAsDataURL(f);});
var up=q("[data-logo-form]");if(up)up.addEventListener("submit",function(){var b=q("[data-logo-btn]");setTimeout(function(){if(b){b.disabled=true;b.textContent="Subiendo\\u2026";}},0);});
paint();
})();`;

export function marcaView(d: MarcaVista): string {
  const [c1 = "#F2A99C", c2 = "#E8C77A", c3, c4] = d.colores;
  const color = (n: 1 | 2 | 3 | 4, valor: string | undefined, opcional: boolean): Raw => {
    const sugerido = n === 3 ? "#FFFFFF" : "#FFD84A";
    return html`<div class="mc-col"><input type="color" name="color${n}" value="${valor ?? sugerido}" aria-label="${ETIQUETAS_COLOR[n - 1]}"><div><b>${ETIQUETAS_COLOR[n - 1]}</b>${
      opcional
        ? html`<label class="chk"><input type="checkbox" name="usar${n}"${valor !== undefined ? raw(" checked") : ""}> Usar este color</label>`
        : html`<span class="muted small">${n === 1 ? "Gráficos y palabras grandes" : "Segundo color de los gráficos"}</span>`
    }</div></div>`;
  };
  const c = d.cierre;
  return editorPage(
    "Mi marca",
    html`${css()}<style>${raw(fuenteCss())}</style><p class="ed-eyebrow">Mi marca</p>
<h1>Tu marca, <em class="hl">en tus videos.</em></h1>
<p class="lead-in">Carga tu logo, tus colores y tu letra una sola vez. El editor los usa en todos tus videos nuevos. No necesitas tocar ningún archivo.</p>
${d.guardado ? html`<p class="mc-ok" role="status">Listo, guardé tu marca. Se usa desde tu próximo video.</p>` : ""}
${d.aviso ? html`<p class="mc-aviso" role="alert">${d.aviso}</p>` : ""}
<div class="mc-grid"><div>
<section class="mc-card"><h2>Tu logo</h2><p class="sub">Sale en la tarjeta final de tus videos. Mejor un PNG con fondo transparente, de hasta ${d.logoMaxKb} KB.</p>
<div class="mc-logo"><div class="mc-logo-box">${d.hayLogo ? html`<img src="/marca/logo?v=${Date.now()}" alt="Tu logo">` : html`<span>Aún sin logo</span>`}</div>
<div><form method="post" action="/marca/logo?csrf=${d.csrf}" enctype="multipart/form-data" data-logo-form><input type="file" name="logo" accept="image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp" required><button type="submit" class="dark" data-logo-btn disabled>Subir logo</button></form>
${d.hayLogo ? html`<form method="post" action="/marca/logo/quitar" style="margin-top:10px">${csrfField(d.csrf)}<button type="submit" class="sm">Quitar el logo</button></form>` : ""}</div></div></section>
<form method="post" action="/marca">${csrfField(d.csrf)}
<section class="mc-card"><h2>Tus colores</h2><p class="sub">Elige dos y, si quieres, hasta dos más. Se usan en los gráficos, las palabras grandes y los subtítulos.</p>
<div class="mc-cols">${color(1, c1, false)}${color(2, c2, false)}${color(3, c3, true)}${color(4, c4, true)}</div></section>
<section class="mc-card"><h2>Tu letra</h2><p class="sub">Son las letras que ya sabe usar el editor. Elige la que más se parezca a tu marca.</p>
<div class="mc-fonts">${FUENTES_MARCA.map(
      (f, i) => html`<label class="mc-font"><input type="radio" name="fuente" value="${f.archivo}" data-css="&quot;mc-f${i}&quot;, sans-serif"${d.fuente === f.archivo ? raw(" checked") : ""}><span><i style="font-family:&quot;mc-f${i}&quot;, sans-serif">${f.familia}</i><small>Así se ve tu texto</small></span></label>`,
    )}</div></section>
<section class="mc-card"><h2>Nombres propios</h2><p class="sub">Tu marca, los lugares y tus productos: uno por línea. Así el editor los escribe bien en los subtítulos.</p>
<label class="reply-label" for="nombres">Nombres (uno por línea)</label><textarea id="nombres" name="nombres" maxlength="4000" placeholder="Casa La Pradera">${d.nombres.join("\n")}</textarea></section>
<section class="mc-card"><h2>Tarjeta final</h2><p class="sub">Una tarjeta corta al final del video con tus datos. Solo sale lo que llenes: lo que dejes vacío no aparece.</p>
<label class="mc-switch"><input type="checkbox" name="activo"${c.activo ? raw(" checked") : ""}> Poner la tarjeta final en mis videos</label>
<div class="mc-fields">
<div><label for="lema">Frase corta</label><input class="ed-input" id="lema" name="lema" maxlength="40" value="${c.lema}"></div>
<div><label for="nombre">Nombre de tu marca</label><input class="ed-input" id="nombre" name="nombre" maxlength="40" value="${c.nombre}"></div>
<div><label for="telefono">Teléfono o WhatsApp</label><input class="ed-input" id="telefono" name="telefono" maxlength="24" inputmode="tel" value="${c.telefono}"></div>
<div><label for="instagram">Tu Instagram</label><input class="ed-input" id="instagram" name="instagram" maxlength="60" placeholder="@tumarca" value="${c.instagram}"></div></div></section>
<div class="mc-save"><button type="submit" class="dark">Guardar mi marca</button><a href="/editor">Ir al editor de video</a></div>
</form></div>
<aside class="mc-side"><div class="mc-prev" style="--p1:${c1};--p2:${c2};--p3:#FFFFFF;--p4:${c1}" aria-hidden="true">
<div class="p-hook"><small>Un ejemplo</small>Así se ve</div><div class="p-sub">tus <b>palabras</b> en el video</div>
<div class="p-card" hidden>${d.hayLogo ? html`<img src="/marca/logo" alt="">` : html`<img alt="" hidden>`}<div class="l1"></div><div class="l2"></div><div class="l3"></div></div></div>
<p class="mc-note">Vista de ejemplo: así se combinan tus colores, tu letra y tu tarjeta final.</p></aside></div>
<script nonce="${d.nonce}">${raw(SCRIPT)}</script>`,
  );
}
