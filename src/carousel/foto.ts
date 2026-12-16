import { escapeXml, SLIDE_HEIGHT, SLIDE_WIDTH, type ImageRef } from "./layout.ts";
import { FONT_INTER, FONT_SERIF_ITALIC, FONT_SORA, fileUrl, iconUrl, mascotFor } from "./premium.ts";
import { ICON_NAMES, MAX_FOTO_POINTS, parseAccent, plainHeading, type IconName, type Slide, type Visual } from "./schema.ts";

/**
 * The foto style: the owner's photo fills every slide under a dark scrim, a small tracked label on top, a big white
 * heading (Sora 800) whose accent phrase is a warm yellow italic serif, and the rest inside ONE frosted card.
 * Drawn by headless Chrome like premium. Every model text goes through `esc`.
 */

const esc = escapeXml;
const YELLOW = "#FFC83D";
const INK = "#14171C";
const NIGHT = "#0B1220";
const WRONG = "#E5484D";
const RIGHT = "#2F9E5B";

export interface FotoSlideOptions {
  /** Zero-based position of the slide. */
  index: number;
  total: number;
  handle?: string;
  /** The owner's name, shown before the handle in the footer. */
  name?: string | null;
  /** Comment keyword of the offer, shown on the cta. */
  keyword?: string;
  /** Owner photo (data URI); without one the slide is a dark gradient. */
  photo?: string | null;
  /** Captures a screenshot visual may show, by file name. */
  images?: Readonly<Record<string, ImageRef>>;
  /** 1-based number of this slide among the slides of its kind. */
  ordinal?: number;
  /** The signature 3D icon on covers and ctas; null or absent draws none. */
  mascot?: string | null;
  /** The label of mistake slides instead of "Error 0N" (venta: "El error de la mayoría"). */
  mistakeLabel?: string;
}

const pad2 = (n: number): string => String(n).padStart(2, "0");

function headingHtml(heading: string): string {
  return parseAccent(heading)
    .parts.map((p) => (p.accent ? `<em class="accent">${esc(p.text)}</em>` : esc(p.text)))
    .join("");
}

function labelText(s: Slide, o: FotoSlideOptions): string | undefined {
  if (s.kind === "step" && s.stepNumber !== undefined) return `Paso ${s.stepNumber}`;
  if (s.chip) return s.chip;
  switch (s.kind) {
    case "mistake":
      return o.mistakeLabel ?? `Error ${pad2(o.ordinal ?? o.index)}`;
    case "problem":
      return "El problema";
    case "proof":
      return "Resultado";
    case "compare":
      return "Antes / Ahora";
    case "cta":
      return "Tu turno";
    default:
      return undefined;
  }
}

function headingSize(s: Slide): number {
  const n = [...plainHeading(s.heading)].length;
  const sizes = s.kind === "cover" ? [100, 88, 76] : [74, 66, 58];
  return n <= 34 ? sizes[0]! : n <= 52 ? sizes[1]! : sizes[2]!;
}

const points = (texts: readonly string[]): string =>
  `<div class="pts">${texts
    .slice(0, MAX_FOTO_POINTS)
    .map((t, i) => `<div class="pt"><b>${i + 1}</b><span>${esc(t)}</span></div>`)
    .join("")}</div>`;

const mark = (ok: boolean): string => `<i class="mk ${ok ? "ok" : "no"}">${ok ? "✓" : "✗"}</i>`;

/** A visual drawn small inside the card. */
function visualHtml(v: Visual, o: FotoSlideOptions): string {
  switch (v.type) {
    case "chat":
      return `<div class="chat" data-visual="chat">${v.messages
        .slice(0, 3)
        .map((m) => `<div class="b ${m.from === "out" ? "out" : "in"}">${esc(m.text)}</div>`)
        .join("")}</div>`;
    case "flow":
      return `<div class="flow" data-visual="flow">${v.nodes.map((n) => `<span class="node">${esc(n.label)}</span>`).join('<span class="arr">→</span>')}</div>`;
    case "sheet": {
      const head = `<tr>${v.columns.map((c) => `<th>${esc(c)}</th>`).join("")}</tr>`;
      const rows = v.rows
        .slice(0, 3)
        .map((r, i) => `<tr${v.highlight === i ? ' class="best"' : ""}>${r.map((c) => `<td>${esc(c)}</td>`).join("")}</tr>`)
        .join("");
      return `<table data-visual="sheet">${head}${rows}</table>`;
    }
    case "cards":
      return `<div class="tiles" data-visual="cards">${v.cards
        .slice(0, 4)
        .map((c) => `<div class="tl"><b>${esc(c.label)}</b>${c.detail ? `<span>${esc(c.detail)}</span>` : ""}</div>`)
        .join("")}</div>`;
    case "icons": {
      const names = v.icons.filter((i): i is IconName => (ICON_NAMES as readonly string[]).includes(i)).slice(0, 3);
      return `<div class="icons" data-visual="icons">${names.map((n) => `<img src="${iconUrl(n)}" alt="">`).join("")}</div>`;
    }
    case "screenshot": {
      const image = o.images?.[v.file];
      return image ? `<img class="shot" data-visual="screenshot" src="${esc(image.uri)}" alt="">` : "";
    }
  }
}

/** Everything under the heading: the cover's lead line, or ONE frosted card (plus the keyword pill on the cta). */
function belowHeading(s: Slide, o: FotoSlideOptions): string {
  const body = s.body ? `<p>${esc(s.body)}</p>` : "";
  const card = (inner: string): string => (inner ? `<div class="card">${inner}</div>` : "");
  switch (s.kind) {
    case "cover":
      return s.body ? `<p class="lead">${esc(s.body)}</p>` : "";
    case "cta": {
      const gift = s.giftTitle ? `<div class="gift"><img src="${iconUrl("page_facing_up")}" alt=""><div><b>${esc(s.giftTitle)}</b><span>PDF · Guía</span></div></div>` : "";
      const kw = o.keyword ? `<div class="kw">Comenta ${esc(o.keyword.toUpperCase())}</div>` : "";
      const ask = s.commentPrompt ? `<div class="ask">${esc(s.commentPrompt)}</div>` : "";
      return `${card(gift + body)}${kw}${ask}`;
    }
    case "list":
      return card(body + points(s.items ?? []));
    case "proof":
      return card(s.stat ? `<div class="stat"><b>${esc(s.stat.value)}</b><span>${esc(s.stat.label)}</span></div>${body}` : body);
    case "compare": {
      const c = s.compare;
      if (!c) return card(body);
      return card(
        `<div class="cmp">${mark(false)}<div><small>${esc(c.beforeLabel ?? "Antes")}</small><span>${esc(c.before)}</span></div></div>` +
          `<div class="cmp">${mark(true)}<div><small>${esc(c.afterLabel ?? "Después")}</small><span>${esc(c.after)}</span></div></div>`,
      );
    }
    case "mistake":
      return card(`${body}${s.fix ? `<div class="cmp">${mark(true)}<div><small>Mejor así</small><span>${esc(s.fix)}</span></div></div>` : ""}`);
    default:
      return card(body + (s.visual ? visualHtml(s.visual, o) : ""));
  }
}

function css(hSize: number, zoom: number, shiftX: number): string {
  return [
    `@font-face{font-family:"Sora";src:url("${fileUrl(FONT_SORA)}");font-weight:100 800}`,
    `@font-face{font-family:"Inter";src:url("${fileUrl(FONT_INTER)}");font-weight:100 900}`,
    `@font-face{font-family:"Instrument Serif";src:url("${fileUrl(FONT_SERIF_ITALIC)}");font-style:italic;font-weight:400}`,
    `*{box-sizing:border-box;margin:0;padding:0}`,
    `html,body{width:${SLIDE_WIDTH}px;height:${SLIDE_HEIGHT}px;overflow:hidden;background:${NIGHT}}`,
    `body{font-family:"Inter",sans-serif;-webkit-font-smoothing:antialiased}`,
    `.slide{position:relative;width:${SLIDE_WIDTH}px;height:${SLIDE_HEIGHT}px;overflow:hidden;` +
      `background:${NIGHT};background-image:radial-gradient(ellipse 80% 50% at 70% 20%,#1E2A44 0,#1E2A4400 100%)}`,
    `.photo{position:absolute;inset:0;background-size:cover;background-position:${shiftX}% 32%;transform:scale(${zoom});transform-origin:${shiftX}% 85%}`,
    // Light at the top for the label, clear over the face, then dark where the text sits.
    `.scrim{position:absolute;inset:0;background:linear-gradient(180deg,#06080CB0 0,#06080C30 15%,#06080C00 28%,#06080C40 44%,#06080CC8 64%,#06080CF2 84%,#06080CFA 100%)}`,
    `.top{position:absolute;left:64px;right:64px;top:58px;display:flex;align-items:center;gap:16px}`,
    `.label{display:flex;align-items:center;gap:16px;font:700 23px "Inter";letter-spacing:.24em;text-transform:uppercase;color:#fff;text-shadow:0 2px 10px #0009}`,
    `.label::before{content:"";width:34px;height:4px;border-radius:2px;background:${YELLOW}}`,
    `.main{position:absolute;left:64px;bottom:130px;width:952px;display:flex;flex-direction:column;gap:30px;transform-origin:0 100%}`,
    // A local shade that follows the text block: a tall heading over a bright part of the photo still reads.
    `.main::before{content:"";position:absolute;left:-64px;right:-64px;top:-170px;bottom:-140px;z-index:-1;background:linear-gradient(180deg,#06080C00 0,#06080C80 170px,#06080CB8 100%)}`,
    `h1{font:800 ${hSize}px/1.04 "Sora";color:#fff;letter-spacing:-.03em;text-wrap:balance;text-shadow:0 4px 28px #0008}`,
    `h1 .accent{font-family:"Instrument Serif",serif;font-style:italic;font-weight:400;color:${YELLOW};font-size:1.14em;letter-spacing:-.005em;line-height:.9}`,
    `.lead{font:500 34px/1.38 "Inter";color:#E8ECF2;text-shadow:0 2px 14px #000A;max-width:880px}`,
    `.card{background:rgba(255,255,255,.84);-webkit-backdrop-filter:blur(22px) saturate(1.3);backdrop-filter:blur(22px) saturate(1.3);` +
      `border:1px solid rgba(255,255,255,.55);border-radius:34px;padding:34px 38px;color:${INK};box-shadow:0 30px 70px -24px #000C;display:flex;flex-direction:column;gap:22px}`,
    `.card p{font:500 31px/1.42 "Inter";color:#23272F}`,
    `.pts{display:flex;flex-direction:column;gap:20px}`,
    `.pt{display:flex;align-items:center;gap:22px;font:600 31px/1.3 "Inter"}`,
    `.pt b{flex-shrink:0;width:54px;height:54px;border-radius:50%;background:${INK};color:${YELLOW};display:grid;place-items:center;font:800 26px "Sora"}`,
    `.cmp{display:flex;gap:20px;align-items:flex-start}`,
    `.cmp small{display:block;font:800 20px "Sora";letter-spacing:.14em;text-transform:uppercase;color:#5B6270;margin-bottom:6px}`,
    `.cmp span{font:600 31px/1.32 "Inter"}`,
    `.mk{flex-shrink:0;width:50px;height:50px;border-radius:50%;display:grid;place-items:center;font:800 26px "Inter";font-style:normal;color:#fff}`,
    `.mk.no{background:${WRONG}}`,
    `.mk.ok{background:${RIGHT}}`,
    `.stat b{display:block;font:800 104px/1 "Sora";letter-spacing:-.04em;color:${INK}}`,
    `.stat span{display:block;font:600 30px/1.3 "Inter";color:#3A404A;margin-top:10px}`,
    `.chat{display:flex;flex-direction:column;gap:14px}`,
    `.b{font:500 27px/1.34 "Inter";padding:14px 20px;border-radius:22px;max-width:86%;color:#111B21}`,
    `.b.in{background:#fff;align-self:flex-start;border-top-left-radius:6px;box-shadow:0 2px 4px #0001}`,
    `.b.out{background:#D9FDD3;align-self:flex-end;border-top-right-radius:6px}`,
    `.flow{display:flex;flex-wrap:wrap;align-items:center;gap:12px 14px}`,
    `.node{background:${INK};color:#fff;font:700 26px "Inter";padding:14px 22px;border-radius:18px}`,
    `.arr{font:800 30px "Inter";color:#6B7280}`,
    `table{border-collapse:collapse;width:100%;font:500 25px/1.25 "Inter"}`,
    `th,td{padding:12px 14px;border-bottom:1px solid #0000001A;text-align:left}`,
    `th{font:700 19px "Inter";letter-spacing:.06em;text-transform:uppercase;color:#5B6270}`,
    `tr:last-child td{border-bottom:0}`,
    `tr.best td{background:#FFC83D55;font-weight:700}`,
    `.tiles{display:grid;grid-template-columns:1fr 1fr;gap:14px}`,
    `.tl{background:#FFFFFFB0;border-radius:20px;padding:18px 20px;border-left:6px solid ${YELLOW};display:flex;flex-direction:column;gap:4px}`,
    `.tl b{font:700 26px/1.2 "Sora"}`,
    `.tl span{font:500 22px/1.3 "Inter";color:#5B6270}`,
    `.icons{display:flex;gap:30px;justify-content:center}`,
    `.icons img{width:130px;height:130px;object-fit:contain;filter:drop-shadow(0 12px 14px #0003)}`,
    `.shot{display:block;width:100%;max-height:380px;object-fit:cover;object-position:top;border-radius:18px}`,
    `.gift{display:flex;gap:22px;align-items:center}`,
    `.gift img{width:96px;height:96px;flex-shrink:0}`,
    `.gift b{display:block;font:700 31px/1.22 "Sora"}`,
    `.gift span{display:block;margin-top:6px;font:700 22px "Inter";letter-spacing:.06em;color:#5B6270}`,
    `.kw{align-self:flex-start;background:${YELLOW};color:${INK};font:800 50px/1 "Sora";letter-spacing:.01em;padding:24px 40px;border-radius:26px;box-shadow:0 24px 50px -16px ${YELLOW}88}`,
    `.ask{font:600 32px/1.35 "Inter";color:#fff;text-shadow:0 2px 12px #000A;padding-left:24px;border-left:5px solid ${YELLOW}}`,
    `.foot{position:absolute;left:64px;right:64px;bottom:0;height:110px;display:flex;align-items:center;justify-content:space-between;font:600 24px "Inter";color:#FFFFFFD0}`,
    `.who{display:flex;align-items:center;gap:14px}`,
    `.count{letter-spacing:.14em;font-weight:700}`,
    `.mascot{width:58px;height:58px;object-fit:contain;filter:drop-shadow(0 6px 10px #0008)}`,
  ].join("\n");
}

/** Shrinks the text block (heading and card together) until it clears the label at the top. */
const FIT_SCRIPT = `(function(){
function fit(){
var m=document.querySelector(".main");
if(m){var k=1;m.style.transform="none";
while(m.getBoundingClientRect().top<150&&k>0.6){k-=0.03;m.style.width=(952/k)+"px";m.style.transform="scale("+k.toFixed(3)+")";}}
document.documentElement.setAttribute("data-fit","1");
}
(document.fonts&&document.fonts.ready?document.fonts.ready:Promise.resolve()).then(function(){Promise.all(Array.from(document.images).map(function(i){return i.complete?0:new Promise(function(r){i.onload=i.onerror=r;});})).then(fit);});
})();`;

// Zooming from near the bottom lifts the subject a little instead of pushing the face under the text.
const ZOOMS = [1, 1.07, 1.14] as const;
const SHIFTS = [50, 40, 60] as const;

/** One foto slide as a self-contained HTML page (1080x1350) for headless Chrome. */
export function fotoSlideHtml(slide: Slide, o: FotoSlideOptions): string {
  const label = labelText(slide, o);
  const handle = o.handle ? `@${o.handle.replace(/^@/, "")}` : "";
  const who = [o.name ?? "", handle].filter((x) => x !== "").join(" · ");
  const mascot = mascotFor(slide, o.mascot);
  // The same photo on several slides still varies: a little zoom and a sideways shift per slide.
  const variant = (o.index % ZOOMS.length) as 0 | 1 | 2;
  return [
    "<!doctype html>",
    '<html lang="es"><head><meta charset="utf-8">',
    `<style>\n${css(headingSize(slide), ZOOMS[variant], SHIFTS[variant])}\n</style></head><body>`,
    `<div class="slide foto" data-kind="${slide.kind}">`,
    o.photo ? `<div class="photo" style="background-image:url('${esc(o.photo)}')"></div>` : "",
    `<div class="scrim"></div>`,
    label ? `<div class="top"><span class="label">${esc(label.toUpperCase())}</span></div>` : "",
    `<div class="main"><h1>${headingHtml(slide.heading)}</h1>${belowHeading(slide, o)}</div>`,
    `<div class="foot"><span class="who">${mascot ? `<img class="mascot" src="${iconUrl(mascot)}" alt="">` : ""}${esc(who)}</span><span class="count">${pad2(o.index + 1)} / ${pad2(o.total)}</span></div>`,
    `</div>`,
    `<script>${FIT_SCRIPT}</script>`,
    "</body></html>",
  ].join("\n");
}
