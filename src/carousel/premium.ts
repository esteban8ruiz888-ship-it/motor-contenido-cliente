import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { brightTint, contrastRatio, escapeXml, initialsOf, mix, posterBackground, SLIDE_HEIGHT, SLIDE_WIDTH, type ImageRef } from "./layout.ts";
import { ICON_NAMES, parseAccent, plainHeading, type IconName, type Slide, type Visual, type VisualCards, type VisualChat, type VisualFlow, type VisualScreenshot, type VisualSheet } from "./schema.ts";

/**
 * The premium style: each slide is an HTML page (real fonts, soft layered shadows, glossy 3D icons) that headless
 * Chrome screenshots at 1080x1350. Every model text goes through `esc`.
 */

const ASSETS = fileURLToPath(new URL("../../assets/", import.meta.url));
export const FONT_SORA = join(ASSETS, "fonts", "Sora-Variable.ttf");
export const FONT_INTER = join(ASSETS, "fonts", "Inter-Variable.ttf");
/** The accent serif of the foto style (OFL, google/fonts). */
export const FONT_SERIF_ITALIC = join(ASSETS, "fonts", "InstrumentSerif-Italic.ttf");
const ICONS_DIR = join(ASSETS, "iconos3d");

export const fileUrl = (path: string): string => pathToFileURL(path).href;
export const iconUrl = (name: IconName): string => fileUrl(join(ICONS_DIR, `${name}.png`));
const esc = escapeXml;

/** The mascot icon to draw, or null: only a known 3D icon name, only on covers and ctas. */
export function mascotFor(slide: Slide, mascot: string | null | undefined): IconName | null {
  if (!mascot || !(ICON_NAMES as readonly string[]).includes(mascot)) return null;
  return slide.kind === "cover" || slide.kind === "cta" || slide.kind === "infographic" ? (mascot as IconName) : null;
}

const INK = "#14171C";
const PAPER = "#F6F7F9";
const MUTED = "#5B6270";
const FALLBACK_ACCENT = "#2563EB";
const RIGHT = "#2F9E5B";
const WRONG = "#E5484D";

export interface PremiumSlideOptions {
  /** Zero-based position of the slide. */
  index: number;
  total: number;
  /** Accent color of the carousel's pillar. */
  accent?: string;
  handle?: string;
  /** Avatar image as a data URI; without it the handle's initials are drawn. */
  avatar?: string | null;
  /** Comment keyword of the offer, shown on the cta. */
  keyword?: string;
  /** Owner photo (data URI); a text-only inner slide becomes the dark photo variant. */
  photo?: string | null;
  /** Captures a screenshot visual may show, by file name. */
  images?: Readonly<Record<string, ImageRef>>;
  /** 1-based number of this slide among the slides of its kind ("ERROR 02"). */
  ordinal?: number;
  /** The signature 3D icon on covers and ctas (from carrusel.json `mascot`); null or absent draws none. */
  mascot?: string | null;
  /** The pill of mistake slides instead of "ERROR 0N" (venta: "El error de la mayoría"). */
  mistakeLabel?: string;
}

/* ---------------------------------------------------------------- icons picked from Spanish text */

/** Lowercase without accents, so "límite" matches "limite". */
const fold = (text: string): string =>
  text
    .normalize("NFD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase();

const ICON_RULES: readonly (readonly [IconName, RegExp])[] = [
  ["robot", /\b(agentes?|ia|bot|asistente|automatic[oa]s?)\b/],
  ["speech_balloon", /\b(whatsapp|chats?|mensajes?|escrib\w*|respond\w*|respuestas?|pregunt\w*|conversa\w*)\b/],
  ["money_bag", /\b(precios?|dinero|cobr\w*|pagos?|cuotas?|vend\w*|plata|barat\w*|costos?|ahorr\w*)\b/],
  ["alarm_clock", /\b(tiempo|horas?|minutos?|rapid\w*|al instante|24\/7|todo el dia)\b/],
  ["office_building", /\b(conjuntos?|edificios?|administra\w*|empresas?|propiedad horizontal)\b/],
  ["house", /\b(residentes?|hogar|casas?|apartamentos?|vecinos?)\b/],
  ["mobile_phone", /\b(celular\w*|telefono)\b/],
  ["laptop", /\b(software|computador\w*|apps?|aplicaci\w*|sistema)\b/],
  ["page_facing_up", /\b(documentos?|guias?|pdf|propuestas?|listas? de precios)\b/],
  ["clipboard", /\b(tareas?|reglamento|pendientes|checklist|formulario)\b/],
  ["chart_increasing", /\b(crec\w*|resultados?|reportes?|mide|medir|clientes nuevos)\b/],
  ["rocket", /\b(empiez\w*|empieza|lanz\w*|arranc\w*|despeg\w*)\b/],
  ["light_bulb", /\b(ideas?|leccion|aprend\w*|truco|secreto)\b/],
  ["gear", /\b(automatiz\w*|procesos?|configur\w*|conect\w*|integra\w*)\b/],
  ["package", /\b(bodega|inventario|pedidos?|productos?|proveedor\w*|paquetes?|stock)\b/],
  ["magnifying_glass_tilted_left", /\b(compar\w*|busc\w*|revis\w*|encuentr\w*|lee)\b/],
  ["envelope", /\b(correos?|email|comunicados?|avisos?)\b/],
  ["shopping_cart", /\b(compras?|tiendas?|carrito|panal\w*|pañal\w*)\b/],
  ["calendar", /\b(reserv\w*|agenda\w*|calendario|semana\w*|citas?)\b/],
  ["hourglass_not_done", /\b(espera\w*|demora\w*|tarda\w*|lento)\b/],
  ["key", /\b(acceso|clave|seguridad|contrasena)\b/],
  ["brain", /\b(piens\w*|pensar|memoria|entiende\w*|recuerda\w*)\b/],
  ["check_mark_button", /\b(listo|resuelto|aprobad\w*|hecho)\b/],
  ["cross_mark", /\b(errores?|falla\w*|mal)\b/],
];

const DEFAULT_ICONS: readonly IconName[] = ["robot", "speech_balloon", "gear", "light_bulb", "rocket"];

/** `n` distinct icons for a text: those its words suggest (in the order they appear), then defaults. */
export function iconsFor(text: string, n: number, exclude: readonly IconName[] = []): IconName[] {
  const t = fold(text);
  const hits = ICON_RULES.map(([name, re]) => [name, t.search(re)] as const)
    .filter(([name, at]) => at >= 0 && !exclude.includes(name))
    .sort((a, b) => a[1] - b[1])
    .map(([name]) => name);
  const out: IconName[] = [];
  for (const name of [...hits, ...DEFAULT_ICONS, ...ICON_NAMES]) {
    if (out.length >= n) break;
    if (!out.includes(name) && !exclude.includes(name)) out.push(name);
  }
  return out;
}

/* ---------------------------------------------------------------- pieces */

const pad2 = (n: number): string => String(n).padStart(2, "0");

const isTextOnly = (s: Slide): boolean => !s.visual && !s.items && !s.stat && !s.compare && !s.fix && s.kind !== "cta" && s.kind !== "cover";

function pillText(s: Slide, o: PremiumSlideOptions): string | undefined {
  if (s.kind === "step" && s.stepNumber !== undefined) return `PASO ${s.stepNumber}`;
  if (s.kind === "mistake") return o.mistakeLabel ? o.mistakeLabel.toUpperCase() : `ERROR ${pad2(o.ordinal ?? o.index)}`;
  if (s.kind === "cover") return (s.chip ?? "Nuevo").toUpperCase();
  return s.chip?.toUpperCase();
}

function headingHtml(heading: string): string {
  return parseAccent(heading)
    .parts.map((p) => (p.accent ? `<b class="accent">${esc(p.text)}</b>` : esc(p.text)))
    .join("");
}

function headingSize(s: Slide): number {
  const n = [...plainHeading(s.heading)].length;
  const sizes = s.kind === "cover" ? [84, 76, 68] : [76, 68, 62];
  return n <= 36 ? sizes[0]! : n <= 54 ? sizes[1]! : sizes[2]!;
}

const bar = (title?: string): string =>
  `<div class="bar"><i style="background:#FF5F57"></i><i style="background:#FEBC2E"></i><i style="background:#28C840"></i>${title ? `<span>${esc(title)}</span>` : ""}</div>`;

/** Icons too pale to float on the paper without a tile. */
const PALE: readonly IconName[] = ["speech_balloon"];

const floatIcon = (name: IconName, style: string): string => `<img class="float" style="${style}" src="${iconUrl(name)}" alt="">`;

/** A hand-drawn-looking curved arrow (from the top-left to the bottom-right of its box). */
function curve(style: string, w = 150, h = 150, flip = false): string {
  const d = flip
    ? `M${w - 16} 14 C ${w - 6} ${h * 0.62}, ${w * 0.5} ${h - 6}, 18 ${h - 18}`
    : `M16 14 C 6 ${h * 0.62}, ${w * 0.5} ${h - 6}, ${w - 18} ${h - 18}`;
  const head = flip ? `M34 ${h - 34} L16 ${h - 18} L36 ${h - 4}` : `M${w - 36} ${h - 34} L${w - 17} ${h - 18} L${w - 38} ${h - 4}`;
  return `<svg class="curve" style="${style}" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><path d="${d}"/><path d="${head}"/></svg>`;
}

function tile(name: IconName, cls: string, style: string): string {
  const pale = PALE.includes(name) && !cls.includes("hero");
  const classes = [cls, pale ? "pale" : ""].filter(Boolean).join(" ");
  return `<div class="tile${classes ? ` ${classes}` : ""}" style="${style}"><img src="${iconUrl(name)}" alt=""></div>`;
}

/** Glossy icon tiles: the hero (the robot when present) in the accent gradient, the others white and tilted. */
function tilesComp(icons: readonly IconName[]): string {
  const list = icons.slice(0, 3);
  const heroIndex = Math.max(0, list.indexOf("robot"));
  const hero = list[heroIndex]!;
  const rest = list.filter((_, i) => i !== heroIndex);
  const parts: string[] = [];
  if (rest.length >= 2) {
    parts.push(
      tile(rest[0]!, "", "left:100px;top:160px;transform:rotate(-10deg)"),
      tile(hero, "hero", "left:340px;top:40px"),
      tile(rest[1]!, "", "left:640px;top:175px;transform:rotate(9deg)"),
    );
  } else {
    parts.push(tile(hero, "hero", "left:240px;top:40px"), ...(rest[0] ? [tile(rest[0], "", "left:560px;top:170px;transform:rotate(9deg)")] : []));
  }
  return `<div class="comp icons-comp" data-max="1.12"><div class="ground"></div>${parts.join("")}</div>`;
}

function chatWin(v: VisualChat, cls = ""): string {
  const bubbles = v.messages.map((m) => `<div class="${m.from === "out" ? "out" : "in"}">${esc(m.text)}</div>`).join("");
  return `<div class="win chat${cls ? ` ${cls}` : ""}">${bar(v.title)}<div class="chat-body">${bubbles}</div></div>`;
}

/** A chat window with grey bars instead of words: where the data comes from, without inventing any text. */
function skeletonChat(): string {
  return (
    `<div class="win chat skeleton">${bar()}<div class="chat-body">` +
    `<div class="in"><s style="width:300px"></s><s style="width:200px"></s></div>` +
    `<div class="in"><s style="width:260px"></s></div>` +
    `<div class="out"><s style="width:150px"></s></div>` +
    `</div></div>`
  );
}

function sheetWin(v: VisualSheet): string {
  const head = `<tr>${v.columns.map((c) => `<th>${esc(c)}</th>`).join("")}</tr>`;
  const rows = v.rows
    .map((r, i) => {
      const best = v.highlight === i;
      return `<tr${best ? ' class="best"' : ""}>${r.map((c, j) => `<td>${esc(c)}${best && j === 0 ? " <em>★</em>" : ""}</td>`).join("")}</tr>`;
    })
    .join("");
  return `<div class="win sheet">${bar(v.title)}<table>${head}${rows}</table></div>`;
}

function cardsWin(v: VisualCards): string {
  const cells = v.cards.map((c) => `<div class="cell"><b>${esc(c.label)}</b>${c.detail ? `<span>${esc(c.detail)}</span>` : ""}</div>`).join("");
  return `<div class="win cards">${bar()}<div class="cards-body"><h3>${esc(v.title)}</h3>${v.subtitle ? `<p>${esc(v.subtitle)}</p>` : ""}<div class="grid">${cells}</div></div></div>`;
}

function screenshotWin(v: VisualScreenshot, image: ImageRef | undefined): string {
  const body = image ? `<img class="shot" src="${esc(image.uri)}" alt="">` : `<div class="shot missing"></div>`;
  return `<div class="win screenshot">${bar(v.title)}${body}</div>`;
}

function flowComp(v: VisualFlow): string {
  const n = v.nodes.length;
  const w = 600;
  const step = n > 1 ? Math.round((SLIDE_WIDTH - 140 - w) / (n - 1)) : 0;
  const used: IconName[] = [];
  const nodes = v.nodes.map((node, i) => {
    const agent = /\b(agente|ia|bot|asistente)\b/i.test(fold(node.label));
    const icon = agent && !used.includes("robot") ? "robot" : iconsFor(`${node.label} ${node.detail ?? ""}`, 1, used)[0]!;
    used.push(icon);
    const arrow = i > 0 ? curve(`left:${-step + 40}px;top:-104px`, step, 128) : "";
    return (
      `<div class="node-wrap" style="margin-left:${70 + i * step}px">${arrow}` +
      `<div class="win node${agent ? " agent" : ""}"><div class="node-icon"><img src="${iconUrl(icon)}" alt=""></div>` +
      `<div class="node-text"><b>${esc(node.label)}</b>${node.detail ? `<span>${esc(node.detail)}</span>` : ""}</div></div></div>`
    );
  });
  const title = v.title ? `<div class="flow-title">${esc(v.title)}</div>` : "";
  const spare = iconsFor(v.nodes.map((x) => x.label).join(" "), 1, [...used, ...PALE])[0]!;
  return `<div class="comp flow-comp">${title}${floatIcon(spare, "right:70px;top:0;width:170px;transform:rotate(10deg)")}${nodes.join("")}</div>`;
}

/** The visual of a slide drawn as overlapping windows plus a floating 3D icon. */
function visualComp(v: Visual, s: Slide, o: PremiumSlideOptions): string {
  const text = `${plainHeading(s.heading)} ${s.body ?? ""}`;
  switch (v.type) {
    case "icons":
      return tilesComp(v.icons.filter((i): i is IconName => (ICON_NAMES as readonly string[]).includes(i)));
    case "chat":
      return `<div class="comp single">${floatIcon(iconsFor(`agente ${text}`, 1, PALE)[0]!, "right:100px;top:0;width:190px;transform:rotate(8deg)")}${chatWin(v)}</div>`;
    case "sheet":
      return (
        `<div class="comp pair">${floatIcon(iconsFor(`compara ${text}`, 1, PALE)[0]!, "right:80px;top:0;width:180px;transform:rotate(10deg)")}` +
        `${skeletonChat()}<div class="second">${curve("left:-175px;top:-40px")}${sheetWin(v)}</div></div>`
      );
    case "flow":
      return flowComp(v);
    case "cards":
      return `<div class="comp single">${floatIcon(iconsFor(text, 1, PALE)[0]!, "right:90px;top:0;width:180px;transform:rotate(10deg)")}${cardsWin(v)}</div>`;
    case "screenshot":
      return `<div class="comp single">${floatIcon(iconsFor(`software ${text}`, 1, PALE)[0]!, "right:90px;top:0;width:180px;transform:rotate(10deg)")}${screenshotWin(v, o.images?.[v.file])}</div>`;
  }
}

function listComp(s: Slide): string {
  const rows = (s.items ?? []).map((item, i) => `<li><span class="num">${i + 1}</span><span>${esc(item)}</span></li>`).join("");
  return `<div class="comp single">${floatIcon("clipboard", "right:90px;top:0;width:180px;transform:rotate(10deg)")}<div class="win list">${bar()}<ol>${rows}</ol></div></div>`;
}

function proofComp(s: Slide): string {
  const stat = s.stat!;
  const chars = [...stat.value].length;
  const size = chars <= 3 ? 230 : chars <= 6 ? 170 : 120;
  return (
    `<div class="comp single">${floatIcon("chart_increasing", "left:60px;top:10px;width:190px;transform:rotate(-10deg)")}` +
    `${floatIcon("check_mark_button", "right:70px;bottom:0;width:150px;transform:rotate(10deg)")}` +
    `<div class="win stat">${bar()}<div class="stat-body"><div class="stat-value" style="font-size:${size}px">${esc(stat.value)}</div><div class="stat-label">${esc(stat.label)}</div></div></div></div>`
  );
}

function compareComp(s: Slide): string {
  const c = s.compare!;
  return (
    `<div class="comp pair">` +
    `<div class="win side before">${bar()}<div class="side-body"><div class="side-label"><img src="${iconUrl("cross_mark")}" alt="">${esc((c.beforeLabel ?? "Antes").toUpperCase())}</div><p>${esc(c.before)}</p></div></div>` +
    `<div class="second">${curve("left:-175px;top:-40px")}<div class="win side after">${bar()}<div class="side-body"><div class="side-label"><img src="${iconUrl("check_mark_button")}" alt="">${esc((c.afterLabel ?? "Después").toUpperCase())}</div><p>${esc(c.after)}</p></div></div></div></div>`
  );
}

function mistakeComp(s: Slide): string {
  return (
    `<div class="comp single">${floatIcon("cross_mark", "right:100px;top:0;width:170px;transform:rotate(10deg)")}` +
    `<div class="win fix">${bar()}<div class="side-body"><div class="side-label"><img src="${iconUrl("check_mark_button")}" alt="">MEJOR ASÍ</div><p>${esc(s.fix ?? "")}</p></div></div></div>`
  );
}

function ctaComp(s: Slide, o: PremiumSlideOptions): string {
  const kw = o.keyword?.toUpperCase();
  const gift = s.giftTitle
    ? `<div class="win gift">${bar()}<div class="gift-body"><img src="${iconUrl("page_facing_up")}" alt=""><div><b>${esc(s.giftTitle)}</b><span>PDF · Guía</span></div></div></div>`
    : "";
  const body = s.body ? `<p class="cta-body">${esc(s.body)}</p>` : "";
  const pill = kw ? `<div class="kw">${esc(kw)}</div><div class="comment">Comenta ${esc(kw)}</div>` : "";
  const ask = s.commentPrompt ? `<div class="ask"><img src="${iconUrl("speech_balloon")}" alt=""><span>${esc(s.commentPrompt)}</span></div>` : "";
  const art = gift || tile("speech_balloon", "hero", "");
  return `<div class="comp cta-comp">${art}${pill}${body}${ask}</div>`;
}

function stageComp(s: Slide, o: PremiumSlideOptions): string {
  const text = `${plainHeading(s.heading)} ${s.chip ?? ""} ${s.body ?? ""}`;
  if (s.kind === "cover") return tilesComp(s.visual?.type === "icons" ? (s.visual.icons.filter((i) => (ICON_NAMES as readonly string[]).includes(i)) as IconName[]) : iconsFor(text, 3));
  if (s.kind === "cta") return ctaComp(s, o);
  if (s.visual) return visualComp(s.visual, s, o);
  if (s.kind === "list" && s.items?.length) return listComp(s);
  if (s.kind === "proof" && s.stat) return proofComp(s);
  if (s.compare) return compareComp(s);
  if (s.kind === "mistake" && s.fix) return mistakeComp(s);
  return tilesComp(iconsFor(text, 3));
}

/** The body text of the dark variant: the last sentence of a longer body is set in the accent, like a punchline. */
function darkBody(body: string): string {
  const sentences = body.match(/[^.!?]+[.!?]+|[^.!?]+$/g)?.map((x) => x.trim()) ?? [body];
  if (sentences.length < 2) return esc(body);
  const last = sentences.pop()!;
  return `${esc(sentences.join(" "))}<br><b>${esc(last)}</b>`;
}

/** The accent darkened only as much as big bold text needs to read on the paper (gold and green need it). */
function readableOn(accent: string, bg: string, min: number): string {
  let t = 0;
  let c = accent;
  while (contrastRatio(c, bg) < min && t < 0.8) {
    t += 0.04;
    c = mix(accent, "#000000", t);
  }
  return c;
}

/* ---------------------------------------------------------------- page */

function css(accent: string, dark: boolean, hSize: number): string {
  // `a` carries white text (pills, keyword, hero tiles); `aText` is the accent as text on the paper.
  const a = posterBackground(accent);
  const aText = readableOn(accent, PAPER, 3.6);
  const tint = mix(accent, "#FFFFFF", 0.88);
  const glow = mix(accent, "#FFFFFF", 0.8);
  // Hero tiles carry no text: they keep the bright accent.
  const heroTop = mix(accent, "#FFFFFF", 0.22);
  const heroBottom = mix(accent, "#000000", 0.18);
  const ink = mix(a, "#000000", 0.3);
  const tileEdge = mix(accent, "#DCE2EA", 0.82);
  const light = brightTint(accent, "#0B1220", 0.4, 6);
  const rules = [
    `@font-face{font-family:"Sora";src:url("${fileUrl(FONT_SORA)}");font-weight:100 800}`,
    `@font-face{font-family:"Inter";src:url("${fileUrl(FONT_INTER)}");font-weight:100 900}`,
    `*{box-sizing:border-box;margin:0;padding:0}`,
    `html,body{width:${SLIDE_WIDTH}px;height:${SLIDE_HEIGHT}px;overflow:hidden;background:${PAPER}}`,
    `body{font-family:"Inter",sans-serif;color:${INK};-webkit-font-smoothing:antialiased}`,
    `.slide{position:relative;width:${SLIDE_WIDTH}px;height:${SLIDE_HEIGHT}px;overflow:hidden;background:${PAPER};` +
      `background-image:radial-gradient(ellipse 70% 45% at 50% 74%,${glow} 0,${glow}00 100%),radial-gradient(ellipse 60% 38% at 100% 0,${tint} 0,${tint}00 100%)}`,
    `.col{position:absolute;left:0;right:0;top:0;bottom:118px;display:flex;flex-direction:column;align-items:center;padding-top:46px}`,
    `.h{display:flex;gap:14px;align-items:center;justify-content:center;font:600 27px "Inter";color:#2B2F36}`,
    `.av{width:46px;height:46px;border-radius:50%;background:#C9CED6;display:grid;place-items:center;overflow:hidden;font:700 18px "Sora";color:#fff}`,
    `.av img{width:100%;height:100%;object-fit:cover}`,
    `.pill{margin-top:34px;background:${a};color:#fff;font:700 25px "Sora";letter-spacing:.13em;padding:15px 34px 15px 38px;border-radius:16px;box-shadow:0 12px 28px ${a}55,0 2px 0 ${heroTop} inset}`,
    `h1{font:800 ${hSize}px/1.1 "Sora";color:${INK};text-align:center;margin:30px 64px 0;letter-spacing:-.025em;text-wrap:balance}`,
    `h1 .accent{color:${aText};font-weight:800}`,
    `.body{font:500 33px/1.42 "Inter";color:${MUTED};text-align:center;margin:24px 96px 0;text-wrap:pretty}`,
    `.stage{flex:1 1 auto;min-height:0;width:100%;display:flex;align-items:center;justify-content:center;margin-top:18px}`,
    `.comp{position:relative;flex-shrink:0;width:${SLIDE_WIDTH}px;transform-origin:50% 50%}`,
    // icon tiles
    `.icons-comp{height:600px}`,
    `.ground{position:absolute;left:190px;right:190px;bottom:10px;height:70px;border-radius:50%;background:${a};opacity:.13;filter:blur(30px)}`,
    `.tile{position:absolute;width:340px;height:340px;border-radius:86px;display:grid;place-items:center;` +
      `background:linear-gradient(155deg,#FFFFFF 0,${tileEdge} 100%);box-shadow:0 50px 90px -20px #0F1C2E40,0 14px 30px #0F1C2E14,inset 0 4px 0 #FFFFFF,inset 0 -14px 28px #0F1C2E14}`,
    `.tile img{width:250px;height:250px;object-fit:contain;filter:drop-shadow(0 16px 20px #0F1C2E40)}`,
    `.tile.pale{background:linear-gradient(155deg,${mix(accent, "#FFFFFF", 0.7)} 0,${mix(accent, "#FFFFFF", 0.45)} 100%)}`,
    `.tile.hero{width:400px;height:400px;border-radius:100px;z-index:2;background:linear-gradient(160deg,${heroTop} 0,${heroBottom} 100%);` +
      `box-shadow:0 60px 100px -24px ${a}88,0 18px 36px #0F1C2E26,inset 0 5px 0 #FFFFFF55,inset 0 -18px 34px #00000026}`,
    `.tile.hero img{width:290px;height:290px}`,
    // windows
    `.win{position:relative;background:#fff;border-radius:34px;overflow:hidden;box-shadow:0 50px 90px -24px #0F1C2E45,0 14px 32px #0F1C2E14}`,
    `.bar{height:58px;background:#F1F2F4;display:flex;gap:12px;align-items:center;padding:0 26px;border-bottom:1px solid #E6E8EC}`,
    `.bar i{width:17px;height:17px;border-radius:50%;display:block;flex-shrink:0}`,
    `.bar span{margin-left:14px;font:600 23px "Inter";color:#6B7280;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}`,
    `.float{position:absolute;z-index:5;height:auto;filter:drop-shadow(0 24px 26px #0F1C2E38)}`,
    `.curve{position:absolute;z-index:6;overflow:visible}`,
    `.curve path{fill:none;stroke:${a};stroke-width:7;stroke-linecap:round;stroke-linejoin:round}`,
    `.single{padding:120px 0 10px}`,
    `.single>.win{margin:0 auto;width:840px}`,
    `.single>.win.chat{margin-left:120px;width:740px}`,
    // chat
    `.chat-body{background:#EFEAE2;padding:30px;display:flex;flex-direction:column;gap:18px}`,
    `.in,.out{font:500 30px/1.36 "Inter";padding:18px 24px;border-radius:24px;max-width:82%;box-shadow:0 2px 2px #0000000F;color:#111B21}`,
    `.in{background:#fff;align-self:flex-start;border-top-left-radius:8px}`,
    `.out{background:#D9FDD3;align-self:flex-end;border-top-right-radius:8px}`,
    `.skeleton .in,.skeleton .out{display:flex;flex-direction:column;gap:12px;padding:22px 24px}`,
    `.skeleton s{display:block;height:16px;border-radius:8px;background:#D7DBE1;max-width:100%}`,
    `.skeleton .out s{background:#B5E5AE}`,
    // two overlapping windows: the first keeps empty room at its bottom so the second never hides its text
    `.pair{padding:110px 0 10px}`,
    `.pair>.win{margin-left:60px;width:540px;padding-bottom:150px}`,
    `.pair>.win .chat-body{padding-bottom:40px}`,
    `.pair .second{position:relative;z-index:3;margin:-120px 60px 0 auto;width:760px}`,
    // sheet
    `table{border-collapse:collapse;width:100%;font:500 29px/1.25 "Inter"}`,
    `th,td{padding:20px 26px;border-bottom:1px solid #EEF0F3;text-align:left;vertical-align:top}`,
    `tr:last-child td{border-bottom:0}`,
    `th{font:600 22px "Inter";color:#6B7280;letter-spacing:.02em;background:#FAFBFC}`,
    `tr.best td{background:${tint};font-weight:700;color:${ink}}`,
    `tr.best em{font-style:normal;color:${a}}`,
    // cards
    `.cards-body{padding:34px}`,
    `.cards-body h3{font:700 36px/1.2 "Sora";letter-spacing:-.01em}`,
    `.cards-body>p{font:500 26px/1.35 "Inter";color:${MUTED};margin-top:8px}`,
    `.grid{display:grid;grid-template-columns:1fr 1fr;gap:18px;margin-top:26px}`,
    `.cell{background:#F4F6F9;border-radius:24px;padding:24px;display:flex;flex-direction:column;gap:8px;border-left:6px solid ${a}}`,
    `.cell b{font:700 29px/1.2 "Sora";color:${INK}}`,
    `.cell span{font:500 24px/1.3 "Inter";color:${MUTED}}`,
    // screenshot
    `.shot{display:block;width:100%;max-height:640px;object-fit:cover;object-position:top}`,
    `.shot.missing{height:420px;background:#EEF0F3}`,
    // flow
    `.flow-comp{padding:20px 0 10px}`,
    `.flow-title{position:absolute;left:70px;top:0;font:700 26px "Inter";color:${MUTED};letter-spacing:.04em;text-transform:uppercase}`,
    `.node-wrap{position:relative;width:600px;margin-top:84px}`,
    `.node-wrap:first-of-type{margin-top:60px}`,
    `.node{display:flex;align-items:center;gap:26px;padding:24px 30px 24px 24px;border-radius:32px}`,
    `.node-icon{width:118px;height:118px;flex-shrink:0;border-radius:32px;display:grid;place-items:center;background:linear-gradient(160deg,#fff,#EEF1F6);box-shadow:inset 0 -8px 16px #0F1C2E10,0 8px 18px #0F1C2E14}`,
    `.node-icon img{width:88px;height:88px;object-fit:contain}`,
    `.node.agent .node-icon{background:linear-gradient(160deg,${heroTop},${heroBottom});box-shadow:0 14px 26px ${a}66}`,
    `.node.agent{outline:4px solid ${a}}`,
    `.node-text{display:flex;flex-direction:column;gap:6px;min-width:0}`,
    `.node-text b{font:700 36px/1.15 "Sora";letter-spacing:-.01em}`,
    `.node-text span{font:500 26px/1.3 "Inter";color:${MUTED}}`,
    // list
    `.list ol{list-style:none;padding:20px 34px}`,
    `.list li{display:flex;gap:24px;align-items:center;padding:20px 0;border-bottom:1px solid #EEF0F3;font:600 31px/1.3 "Inter"}`,
    `.list li:last-child{border-bottom:0}`,
    `.num{flex-shrink:0;width:58px;height:58px;border-radius:18px;display:grid;place-items:center;background:linear-gradient(160deg,${heroTop},${heroBottom});color:#fff;font:800 28px "Sora";box-shadow:0 8px 16px ${a}55}`,
    // proof
    `.win.stat{width:760px}`,
    `.stat-body{padding:40px 50px 54px;text-align:center}`,
    `.stat-value{font-family:"Sora";font-weight:800;line-height:1;color:${aText};letter-spacing:-.04em}`,
    `.stat-label{font:500 34px/1.35 "Inter";color:${MUTED};margin-top:14px}`,
    // compare and fix
    `.side-body{padding:30px 34px 36px}`,
    `.side-label{display:flex;align-items:center;gap:14px;font:800 24px "Sora";letter-spacing:.12em;color:#6B7280}`,
    `.side-label img{width:56px;height:56px}`,
    `.side-body p{font:600 34px/1.32 "Inter";margin-top:16px}`,
    `.before .side-label{color:${WRONG}}`,
    `.after{outline:5px solid ${a}}`,
    `.after .side-label{color:${aText}}`,
    `.win.fix{width:840px}`,
    `.fix .side-label{color:${RIGHT}}`,
    // cta
    `.cta-comp{display:flex;flex-direction:column;align-items:center;padding:40px 0 0}`,
    `.win.gift{width:760px;transform:rotate(-2deg)}`,
    `.gift-body{display:flex;gap:28px;align-items:center;padding:30px 36px 36px}`,
    `.gift-body img{width:130px;height:130px;flex-shrink:0;filter:drop-shadow(0 12px 14px #0F1C2E30)}`,
    `.gift-body b{display:block;font:700 37px/1.2 "Sora";letter-spacing:-.01em}`,
    `.gift-body span{display:block;margin-top:10px;font:700 25px "Inter";color:${aText};letter-spacing:.04em}`,
    `.cta-comp .tile.hero{position:relative;width:300px;height:300px;border-radius:78px}`,
    `.cta-comp .tile.hero img{width:210px;height:210px}`,
    `.kw{margin-top:60px;background:${a};color:#fff;font:800 96px/1 "Sora";letter-spacing:.02em;padding:26px 60px;border-radius:34px;box-shadow:0 30px 60px -12px ${a}88,inset 0 4px 0 ${heroTop}}`,
    `.comment{margin-top:26px;font:700 42px "Sora";color:${INK}}`,
    `.cta-body{margin:22px 170px 0;font:500 31px/1.4 "Inter";color:${MUTED};text-align:center}`,
    `.ask{margin:26px 150px 0;display:flex;gap:18px;align-items:center;background:#fff;border-radius:26px;padding:20px 30px;box-shadow:0 18px 40px -16px #0F1C2E40;font:600 30px/1.3 "Inter";color:${INK}}`,
    `.ask img{width:60px;height:60px;flex-shrink:0}`,
    `.mascot{position:absolute;left:50px;bottom:22px;width:80px;height:80px;object-fit:contain;z-index:8;filter:drop-shadow(0 10px 14px #0F1C2E40)}`,
    `.has-mascot .dots{left:150px}`,
    // footer
    `.foot{position:absolute;left:0;right:0;bottom:0;height:118px}`,
    `.dots{position:absolute;left:64px;top:52px;display:flex;gap:14px;align-items:center}`,
    `.dots i{width:12px;height:12px;border-radius:50%;background:${a};opacity:.28}`,
    `.dots i.on{width:34px;border-radius:8px;opacity:1}`,
    `.teaser{position:absolute;right:136px;top:30px;width:560px;height:66px;display:flex;align-items:center;justify-content:flex-end;text-align:right;font:600 25px/1.25 "Inter";color:${MUTED}}`,
    `.arrow{position:absolute;right:64px;top:34px;width:54px;height:40px}`,
    `.arrow path{fill:none;stroke:${INK};stroke-width:5;stroke-linecap:round;stroke-linejoin:round}`,
  ];
  if (dark) {
    rules.push(
      `.slide.dark{background:#0B1220}`,
      `.photo{position:absolute;inset:0;background-size:cover;background-position:center 30%}`,
      `.shade{position:absolute;inset:0;background:linear-gradient(180deg,#0B1220D9 0,#0B122059 30%,#0B122026 50%,#0B1220B3 74%,#0B1220F2 92%)}`,
      `.dark .h{color:#fff}`,
      `.dark h1{color:#fff;text-shadow:0 4px 30px #0008}`,
      `.dark h1 .accent{color:${light}}`,
      `.dark .stage{display:none}`,
      `.dark .body{position:absolute;left:0;right:0;bottom:30px;margin:0 90px;color:#E2E8F2;font-size:36px;text-shadow:0 2px 16px #000A}`,
      `.dark .body b{color:${light};font-weight:700}`,
      `.dark .dots i{background:${light}}`,
      `.dark .teaser{color:#C9D2E0}`,
      `.dark .arrow path{stroke:#fff}`,
    );
  }
  return rules.join("\n");
}

/** Shrinks the heading if it runs past 4 lines and scales each composition down to fit its stage. */
const FIT_SCRIPT = `(function(){
function fit(){
var h=document.querySelector("h1");
if(h){var cs=getComputedStyle(h),s=parseFloat(cs.fontSize);while(h.offsetHeight>4.3*s*1.1&&s>44){s-=2;h.style.fontSize=s+"px";}}
var st=document.querySelector(".stage"),c=st&&st.firstElementChild;
if(c&&st.clientHeight>0){c.style.transform="none";
var r=c.getBoundingClientRect(),cx=r.left+r.width/2,half=1;
c.querySelectorAll(".win,.tile,.float,.kw,.comment,.cta-body,.ask").forEach(function(e){var b=e.getBoundingClientRect();half=Math.max(half,cx-b.left,b.right-cx);});
var k=Math.min(parseFloat(c.getAttribute("data-max")||"1.25"),st.clientHeight/c.offsetHeight,(st.clientWidth/2-36)/half);c.style.transform="scale("+k.toFixed(3)+")";}
document.documentElement.setAttribute("data-fit","1");
}
(document.fonts&&document.fonts.ready?document.fonts.ready:Promise.resolve()).then(function(){Promise.all(Array.from(document.images).map(function(i){return i.complete?0:new Promise(function(r){i.onload=i.onerror=r;});})).then(fit);});
})();`;

/** One premium slide as a self-contained HTML page (1080x1350) for headless Chrome. */
export function premiumSlideHtml(slide: Slide, o: PremiumSlideOptions): string {
  if (slide.kind === "infographic") return infographicHtml(slide, o);
  const a = (o.accent ?? FALLBACK_ACCENT).toUpperCase();
  const mascot = mascotFor(slide, o.mascot);
  const dark = Boolean(o.photo) && isTextOnly(slide);
  const pill = pillText(slide, o);
  const shown = o.handle ? `@${o.handle.replace(/^@/, "")}` : "";
  const avatar = o.avatar ? `<img src="${esc(o.avatar)}" alt="">` : esc(initialsOf(o.handle ?? ""));
  const dots = Array.from({ length: o.total }, (_, i) => `<i${i === o.index ? ' class="on"' : ""}></i>`).join("");
  const last = slide.kind === "cta";
  const body = slide.body && slide.kind !== "cta" ? `<p class="body">${dark ? darkBody(slide.body) : esc(slide.body)}</p>` : "";
  return [
    "<!doctype html>",
    '<html lang="es"><head><meta charset="utf-8">',
    `<style>\n${css(a, dark, headingSize(slide))}\n</style></head><body>`,
    `<div class="slide${dark ? " dark" : ""}${mascot ? " has-mascot" : ""}" data-kind="${slide.kind}">`,
    dark ? `<div class="photo" style="background-image:url('${esc(o.photo!)}')"></div><div class="shade"></div>` : "",
    `<div class="col">`,
    `<div class="h"><span class="av">${avatar}</span>${shown ? `<span>${esc(shown)}</span>` : ""}</div>`,
    pill ? `<div class="pill">${esc(pill)}</div>` : "",
    `<h1>${headingHtml(slide.heading)}</h1>`,
    body,
    dark ? "" : `<div class="stage">${stageComp(slide, o)}</div>`,
    `</div>`,
    `<div class="foot">${mascot ? `<img class="mascot" src="${iconUrl(mascot)}" alt="">` : ""}<div class="dots">${dots}</div>`,
    !last && slide.teaser ? `<div class="teaser">${esc(slide.teaser)}</div>` : "",
    !last ? `<svg class="arrow" viewBox="0 0 54 40"><path d="M4 20 H48 M32 5 L49 20 L32 35"/></svg>` : "",
    `</div></div>`,
    `<script>${FIT_SCRIPT}</script>`,
    "</body></html>",
  ].join("\n");
}

/* ---------------------------------------------------------------- infographic (a single-image post) */

/** Shrinks the rows until the title and every row fit between the header and the footer. */
const INFO_FIT_SCRIPT = `(function(){
function fit(){
var h=document.querySelector("h1"),rows=document.querySelector(".rows"),root=document.documentElement;
if(h){var s=parseFloat(getComputedStyle(h).fontSize);while(h.offsetHeight>3.3*s*1.1&&s>50){s-=2;h.style.fontSize=s+"px";}}
var k=1;while(rows&&rows.scrollHeight>rows.clientHeight+1&&k>0.6){k-=0.04;root.style.setProperty("--k",k.toFixed(2));}
root.setAttribute("data-fit","1");
}
(document.fonts&&document.fonts.ready?document.fonts.ready:Promise.resolve()).then(function(){Promise.all(Array.from(document.images).map(function(i){return i.complete?0:new Promise(function(r){i.onload=i.onerror=r;});})).then(fit);});
})();`;

/** "Claude: resume un PDF" → the tool name in bold before the colon, the use in regular weight. A row without a short head stays plain. */
function toolRowHtml(item: string): string {
  const at = item.indexOf(":");
  const head = at > 0 ? item.slice(0, at).trim() : "";
  if (head === "" || head.length > 30 || item.slice(at + 1).trim() === "") return esc(item);
  return `<b>${esc(head)}</b>: ${esc(item.slice(at + 1).trim())}`;
}

/** One infographic: title, 4 to 7 rows (ranking, checklist or pyramid) and a "Guárdalo" footer, at 1080x1350. */
export function infographicHtml(slide: Slide, o: PremiumSlideOptions): string {
  const accent = (o.accent ?? FALLBACK_ACCENT).toUpperCase();
  const a = posterBackground(accent);
  const aText = readableOn(accent, PAPER, 3.6);
  const heroTop = mix(accent, "#FFFFFF", 0.22);
  const heroBottom = mix(accent, "#000000", 0.18);
  const tint = mix(accent, "#FFFFFF", 0.88);
  const glow = mix(accent, "#FFFFFF", 0.8);
  const shape = slide.shape ?? "ranking";
  const items = slide.items ?? [];
  const icons = (slide.itemIcons ?? []).filter((i): i is IconName => (ICON_NAMES as readonly string[]).includes(i));
  const withIcons = icons.length === items.length && items.length > 0;
  const n = items.length;
  const shown = o.handle ? `@${o.handle.replace(/^@/, "")}` : "";
  const avatar = o.avatar ? `<img src="${esc(o.avatar)}" alt="">` : esc(initialsOf(o.handle ?? ""));
  const mascot = mascotFor(slide, o.mascot);
  const rows = items
    .map((item, i) => {
      const badge = withIcons
        ? `<span class="badge icon"><img src="${iconUrl(icons[i]!)}" alt=""></span>`
        : shape === "checklist"
          ? `<span class="badge icon"><img src="${iconUrl("check_mark_button")}" alt=""></span>`
          : `<span class="badge num">${i + 1}</span>`;
      // The pyramid widens from the top row to the base; the other shapes use the full width.
      const width = shape === "piramide" && n > 1 ? Math.round(58 + (42 * i) / (n - 1)) : 100;
      const lead = (shape === "ranking" && i === 0) || (shape === "piramide" && i === n - 1);
      // A ranking drawn with icons still shows its order, as a small number at the end of the row.
      const rank = shape === "ranking" && withIcons ? `<span class="rk">${pad2(i + 1)}</span>` : "";
      return `<div class="row${lead ? " lead" : ""}" style="width:${width}%">${badge}<span class="t">${toolRowHtml(item)}</span>${rank}</div>`;
    })
    .join("");
  const css = [
    `@font-face{font-family:"Sora";src:url("${fileUrl(FONT_SORA)}");font-weight:100 800}`,
    `@font-face{font-family:"Inter";src:url("${fileUrl(FONT_INTER)}");font-weight:100 900}`,
    `:root{--k:1}`,
    `*{box-sizing:border-box;margin:0;padding:0}`,
    `html,body{width:${SLIDE_WIDTH}px;height:${SLIDE_HEIGHT}px;overflow:hidden;background:${PAPER}}`,
    `body{font-family:"Inter",sans-serif;color:${INK};-webkit-font-smoothing:antialiased}`,
    `.slide{position:relative;width:${SLIDE_WIDTH}px;height:${SLIDE_HEIGHT}px;overflow:hidden;display:flex;flex-direction:column;align-items:center;padding:46px 70px 0;` +
      `background:${PAPER};background-image:radial-gradient(ellipse 80% 40% at 50% 100%,${glow} 0,${glow}00 100%),radial-gradient(ellipse 60% 38% at 100% 0,${tint} 0,${tint}00 100%)}`,
    `.h{display:flex;gap:14px;align-items:center;font:600 27px "Inter";color:#2B2F36}`,
    `.av{width:46px;height:46px;border-radius:50%;background:#C9CED6;display:grid;place-items:center;overflow:hidden;font:700 18px "Sora";color:#fff}`,
    `.av img{width:100%;height:100%;object-fit:cover}`,
    `.pill{margin-top:30px;background:${a};color:#fff;font:700 24px "Sora";letter-spacing:.13em;padding:14px 32px 14px 36px;border-radius:16px;box-shadow:0 12px 28px ${a}55}`,
    `h1{font:800 72px/1.08 "Sora";text-align:center;margin-top:26px;letter-spacing:-.025em;text-wrap:balance}`,
    `h1 .accent{color:${aText}}`,
    `.sub{font:500 30px/1.4 "Inter";color:${MUTED};text-align:center;margin-top:16px;text-wrap:pretty}`,
    `.rows{flex:1 1 auto;min-height:0;width:100%;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:calc(var(--k)*20px);margin:30px 0 20px}`,
    `.row{display:flex;align-items:center;gap:calc(var(--k)*24px);background:#fff;border-radius:28px;padding:calc(var(--k)*20px) 30px calc(var(--k)*20px) 22px;` +
      `box-shadow:0 22px 44px -22px #0F1C2E40,0 4px 12px #0F1C2E0D;font:650 calc(var(--k)*34px)/1.25 "Inter";color:${INK}}`,
    `.piramide .row{justify-content:center;text-align:center;padding-left:26px}`,
    `.badge{flex-shrink:0;width:calc(var(--k)*72px);height:calc(var(--k)*72px);border-radius:22px;display:grid;place-items:center}`,
    `.badge.num{background:linear-gradient(160deg,${heroTop},${heroBottom});color:#fff;font:800 calc(var(--k)*32px) "Sora";box-shadow:0 10px 20px ${a}55}`,
    `.badge.icon{background:linear-gradient(160deg,#fff,#EEF1F6);box-shadow:inset 0 -6px 12px #0F1C2E10,0 6px 14px #0F1C2E14}`,
    `.badge.icon img{width:78%;height:78%;object-fit:contain}`,
    `.t{flex:1 1 auto;min-width:0;font-weight:500;overflow-wrap:anywhere}`,
    `.t b{font-weight:800}`,
    `.piramide .t{flex:0 1 auto}`,
    `.rk{flex-shrink:0;font:800 calc(var(--k)*30px) "Sora";color:${mix(accent, "#FFFFFF", 0.45)};letter-spacing:.02em}`,
    `.row.lead .rk{color:#FFFFFFB0}`,
    `.row.lead{background:linear-gradient(160deg,${heroTop},${heroBottom});color:#fff;box-shadow:0 26px 50px -20px ${a}AA}`,
    `.row.lead .badge.num{background:#fff;color:${a};box-shadow:none}`,
    `.foot{flex-shrink:0;width:100%;height:118px;display:flex;align-items:center;justify-content:space-between;border-top:2px solid #E3E6EB}`,
    `.save{display:flex;align-items:center;gap:16px;font:800 30px "Sora";color:${INK}}`,
    `.save svg{width:34px;height:40px}`,
    `.save path{fill:${a}}`,
    `.foot .who{font:600 26px "Inter";color:${MUTED}}`,
    `.mascot{width:70px;height:70px;object-fit:contain;filter:drop-shadow(0 8px 12px #0F1C2E40)}`,
  ].join("\n");
  return [
    "<!doctype html>",
    '<html lang="es"><head><meta charset="utf-8">',
    `<style>\n${css}\n</style></head><body>`,
    `<div class="slide ${shape}" data-kind="infographic" data-shape="${shape}">`,
    `<div class="h"><span class="av">${avatar}</span>${shown ? `<span>${esc(shown)}</span>` : ""}</div>`,
    slide.chip ? `<div class="pill">${esc(slide.chip.toUpperCase())}</div>` : "",
    `<h1>${headingHtml(slide.heading)}</h1>`,
    slide.body ? `<p class="sub">${esc(slide.body)}</p>` : "",
    `<div class="rows">${rows}</div>`,
    `<div class="foot"><span class="save">${mascot ? `<img class="mascot" src="${iconUrl(mascot)}" alt="">` : ""}<svg viewBox="0 0 34 40"><path d="M3 3h28v34L17 27 3 37z"/></svg>Guárdalo para después</span>${shown ? `<span class="who">${esc(shown)}</span>` : ""}</div>`,
    `</div>`,
    `<script>${INFO_FIT_SCRIPT}</script>`,
    "</body></html>",
  ].join("\n");
}
