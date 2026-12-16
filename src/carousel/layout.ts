import { FALLBACK_ACCENT } from "./config.ts";
import {
  DEFAULT_STYLE,
  parseAccent,
  type Slide,
  type Style,
  type Visual,
  type VisualCards,
  type VisualChat,
  type VisualFlow,
  type VisualScreenshot,
  type VisualSheet,
} from "./schema.ts";

export const SLIDE_WIDTH = 1080;
export const SLIDE_HEIGHT = 1350;

export interface Theme {
  /** Slide background. */
  paper: string;
  /** Headings, handle and grid lines. */
  ink: string;
  /** Body text under the heading. */
  body: string;
  /** Footer teaser. */
  mutedInk: string;
  /** Secondary text inside cards. */
  subtle: string;
  white: string;
  /** Inactive progress dots. */
  dot: string;
  /** Avatar circle when no image is configured. */
  avatarFill: string;
  /** Shadow color of the cards. */
  shadow: string;
  /** Title bar of the windows. */
  windowBar: string;
  chatBg: string;
  bubbleIn: string;
  bubbleOut: string;
  fontFamily: string;
}

export const DEFAULT_THEME: Theme = {
  paper: "#F7F5F0",
  ink: "#15181D",
  body: "#4B5563",
  mutedInk: "#3A4048",
  subtle: "#6B7280",
  white: "#FFFFFF",
  dot: "#C4C8CF",
  avatarFill: "#C9CED6",
  shadow: "#101828",
  windowBar: "#F1F2F4",
  chatBg: "#EFEAE2",
  bubbleIn: "#FFFFFF",
  bubbleOut: "#D9FDD3",
  fontFamily: "Sora, Inter, 'Helvetica Neue', Helvetica, Arial, sans-serif",
};

/** macOS-style window buttons. */
const TRAFFIC_LIGHTS = ["#FF5F57", "#FEBC2E", "#28C840"] as const;

export interface SlideOptions {
  /** Zero-based position of the slide. */
  index: number;
  total: number;
  theme?: Theme;
  /** Accent color of the slide's pillar (#RRGGBB). Defaults to the fallback accent. */
  accent?: string;
  /** Instagram handle; the leading @ is optional. */
  handle?: string;
  /** Avatar image as a data URI. Without it the handle's initials are drawn. */
  avatar?: string | null;
  /** Not drawn any more (v2 has no counter); kept so older callers still compile. */
  topic?: string;
  /** Comment keyword of the offer, shown on the cta slide. */
  keyword?: string;
  /** Visual style; defaults to claro (the original look). */
  style?: Style;
  /** Background photo (data URI) for the noche style; ignored by the other styles. */
  photo?: string | null;
  /** Images a screenshot visual may show, by file name. */
  images?: Readonly<Record<string, ImageRef>>;
  /** 1-based number of this slide among the slides of its kind (the "ERROR 02" of a mistake). */
  ordinal?: number;
}

export interface SlideLayout {
  svg: string;
  /** Highest y used by the content block (header excluded). */
  top: number;
  /** Lowest y used by the content block (footer excluded). */
  bottom: number;
  /** Size step used: 0 is the largest type, higher steps are smaller. */
  level: number;
}

const MARGIN = 72;
const CENTER_X = SLIDE_WIDTH / 2;
const CONTENT_WIDTH = SLIDE_WIDTH - 2 * MARGIN;
const HEADING_WIDTH = 920;
const BODY_WIDTH = 840;
const HEADER_Y = 112;
const AVATAR_R = 32;
/** The content block is centered between these two lines (header above, footer below). */
export const AREA_TOP = 176;
export const AREA_BOTTOM = 1170;
const AREA_CENTER = (AREA_TOP + AREA_BOTTOM) / 2;
const AREA_HEIGHT = AREA_BOTTOM - AREA_TOP;
/** Kept for callers that used the old name. */
export const CONTENT_TOP = AREA_TOP;
export const CONTENT_BOTTOM = AREA_BOTTOM;
const FOOTER_Y = 1250;

const VIS_W = 900;
const VIS_X = (SLIDE_WIDTH - VIS_W) / 2;
const BAR_H = 56;

/* ---------------------------------------------------------------- color helpers */

function rgbOf(hex: string): [number, number, number] {
  return [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
}

/** `hex` mixed with `other`; `t` is the share of `other` (0 to 1). */
export function mix(hex: string, other: string, t: number): string {
  const a = rgbOf(hex);
  const b = rgbOf(other);
  const channel = (i: number) =>
    Math.round(a[i]! * (1 - t) + b[i]! * t)
      .toString(16)
      .padStart(2, "0");
  return `#${channel(0)}${channel(1)}${channel(2)}`.toUpperCase();
}

/** The accent at about 10% over white: the fill of the tiles. */
export const accentTint = (hex: string): string => mix(hex, "#FFFFFF", 0.9);

/** A darker shade of the accent: text on top of the tinted tiles. */
export const accentInk = (hex: string): string => mix(hex, "#000000", 0.4);

/* ---------------------------------------------------------------- text measuring */

/** Width of one glyph as a fraction of the font size, bold, Helvetica-like. */
function glyphWidth(ch: string): number {
  const base = ch.normalize("NFD")[0] ?? ch;
  if (base === " ") return 0.28;
  if ("ijl.,:;!|'’‘“”·".includes(base)) return 0.3;
  if ("tfr()[]/-".includes(base)) return 0.38;
  if (base === "m") return 0.93;
  if (base === "w") return 0.8;
  if (base === "M") return 0.96;
  if (base === "W" || base === "@" || base === "→") return 1;
  if (base === "%") return 0.9;
  if (/[A-Z]/.test(base)) return 0.72;
  if (/\d/.test(base)) return 0.6;
  return 0.6;
}

const REGULAR_FACTOR = 0.94;
/** Margin of error for fonts wider than the estimate (Sora is wider than Helvetica). */
const SAFETY = 1.06;

/** Estimated rendered width in px. `safe` adds the safety margin used for wrapping. */
export function textWidth(text: string, size: number, bold: boolean, safe = true): number {
  let units = 0;
  for (const ch of text) units += glyphWidth(ch);
  return units * size * (bold ? 1 : REGULAR_FACTOR) * (safe ? SAFETY : 1);
}

/** Largest font size (down to `min`) at which the text fits on one line. */
function fitSize(text: string, size: number, min: number, bold: boolean, maxWidth: number): number {
  let s = size;
  while (s > min && textWidth(text, s, bold) > maxWidth) s -= 1;
  return s;
}

/** Word wrap by estimated pixel width. A word is split only when it alone is wider than the line. */
export function wrapText(text: string, maxWidth: number, size: number, bold: boolean): string[] {
  const lines: string[] = [];
  let current = "";
  for (const word of text.split(/\s+/).filter((w) => w !== "")) {
    let rest = word;
    while (textWidth(rest, size, bold) > maxWidth && [...rest].length > 1) {
      let cut = [...rest].length - 1;
      while (cut > 1 && textWidth([...rest].slice(0, cut).join(""), size, bold) > maxWidth) cut--;
      if (current !== "") {
        lines.push(current);
        current = "";
      }
      lines.push([...rest].slice(0, cut).join(""));
      rest = [...rest].slice(cut).join("");
    }
    if (current === "") current = rest;
    else if (textWidth(`${current} ${rest}`, size, bold) <= maxWidth) current += ` ${rest}`;
    else {
      lines.push(current);
      current = rest;
    }
  }
  if (current !== "") lines.push(current);
  return lines;
}

export function escapeXml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

/* ---------------------------------------------------------------- small helpers */

const pad2 = (n: number) => String(n).padStart(2, "0");

/** `01 / 07 · topic`. `index` is zero-based. */
export function counterText(index: number, total: number, topic?: string): string {
  const base = `${pad2(index + 1)} / ${pad2(total)}`;
  return topic ? `${base} · ${topic}` : base;
}

/** The title cut to at most `max` characters, at a word boundary when possible, with an ellipsis. */
export function shortTopic(title: string, max: number): string {
  const t = title.trim();
  if (t.length <= max) return t;
  const head = t.slice(0, Math.max(1, max - 1));
  const space = head.lastIndexOf(" ");
  return `${(space >= max / 2 ? head.slice(0, space) : head).trimEnd()}…`;
}

/** Two-letter avatar initials from a handle. */
export function initialsOf(handle: string): string {
  const parts = handle
    .replace(/^@/, "")
    .split(/[^\p{L}\d]+/u)
    .filter((p) => p !== "");
  if (parts.length === 0) return "?";
  const letters = parts.length >= 2 ? `${[...parts[0]!][0]}${[...parts[1]!][0]}` : [...parts[0]!].slice(0, 2).join("");
  return letters.toUpperCase();
}

/* ---------------------------------------------------------------- svg builders */

interface TextSpec {
  role: string;
  x: number;
  y: number;
  size: number;
  weight: number;
  fill: string;
  /** Width this text may use; checked by the overflow test. */
  maxWidth: number;
  /** Already-escaped content. */
  inner: string;
  anchor?: "middle" | "end";
  letterSpacing?: number;
}

function textEl(family: string, t: TextSpec): string {
  const anchor = t.anchor ? ` text-anchor="${t.anchor}"` : "";
  const spacing = t.letterSpacing ? ` letter-spacing="${t.letterSpacing}"` : "";
  return (
    `<text data-role="${t.role}" data-maxw="${Math.round(t.maxWidth)}" x="${Math.round(t.x)}" y="${Math.round(t.y)}" ` +
    `font-family="${escapeXml(family)}" font-size="${t.size}" font-weight="${t.weight}" fill="${t.fill}"${spacing}${anchor}>${t.inner}</text>`
  );
}

/** Baseline of line `i` in a block of `lh`-high lines that starts at `top`. */
const baseOf = (top: number, i: number, lh: number, size: number): number => top + i * lh + Math.round(lh / 2) + Math.round(size * 0.34);

/** Path of a rectangle with only its top corners rounded. */
const topRounded = (x: number, y: number, w: number, h: number, r: number): string =>
  `M${x} ${y + r}A${r} ${r} 0 0 1 ${x + r} ${y}H${x + w - r}A${r} ${r} 0 0 1 ${x + w} ${y + r}V${y + h}H${x}Z`;

/** Path of a rectangle with only its bottom corners rounded. */
const bottomRounded = (x: number, y: number, w: number, h: number, r: number): string =>
  `M${x} ${y}H${x + w}V${y + h - r}A${r} ${r} 0 0 1 ${x + w - r} ${y + h}H${x + r}A${r} ${r} 0 0 1 ${x} ${y + h - r}Z`;

interface Char {
  ch: string;
  accent: boolean;
}

function headingWords(heading: string): Char[][] {
  const chars: Char[] = parseAccent(heading).parts.flatMap((p) => [...p.text].map((ch) => ({ ch, accent: p.accent })));
  const words: Char[][] = [];
  let current: Char[] = [];
  for (const c of chars) {
    if (/\s/.test(c.ch)) {
      if (current.length > 0) words.push(current);
      current = [];
    } else current.push(c);
  }
  if (current.length > 0) words.push(current);
  return words;
}

const charsText = (chars: readonly Char[]) => chars.map((c) => c.ch).join("");

function wrapHeading(words: Char[][], maxWidth: number, size: number): Char[][] {
  const lines: Char[][] = [];
  let line: Char[] = [];
  for (const word of words) {
    if (line.length === 0) {
      line = word;
      continue;
    }
    const space: Char = { ch: " ", accent: line.at(-1)!.accent && word[0]!.accent };
    const candidate = [...line, space, ...word];
    if (textWidth(charsText(candidate), size, true) <= maxWidth) line = candidate;
    else {
      lines.push(line);
      line = word;
    }
  }
  if (line.length > 0) lines.push(line);
  return lines;
}

interface Run {
  text: string;
  accent: boolean;
}

function toRuns(chars: readonly Char[]): Run[] {
  const runs: Run[] = [];
  for (const c of chars) {
    const last = runs.at(-1);
    if (last && last.accent === c.accent) last.text += c.ch;
    else runs.push({ text: c.ch, accent: c.accent });
  }
  return runs;
}

/* ---------------------------------------------------------------- type scale */

/** Size steps from the largest (0) to the smallest; the first step at which everything fits wins. */
const LEVELS = 6;
const COVER_HEADING = [88, 80, 72, 64, 56, 50];
const HEADING = [76, 68, 62, 56, 50, 44];
/** A heading wrapping past this many lines pushes the slide to the next, smaller step. */
const HEADING_MAX_LINES = [3, 3, 3, 4, 4, 5];
const BODY = [36, 33, 30, 28, 26, 24];
const CHAT = [32, 30, 28, 26, 24, 22];
const CARDS_TITLE = [38, 36, 34, 32, 30, 28];
const CARDS_SUBTITLE = [30, 28, 26, 25, 23, 21];
const TILE = [32, 30, 28, 26, 24, 22];
const ITEM = [34, 31, 28, 26, 24, 22];
const STAT = [200, 180, 160, 140, 125, 110];
const STAT_LABEL = [36, 34, 31, 29, 27, 25];
const GIFT_TITLE = [50, 46, 42, 38, 35, 32];
const GIFT_BODY = [32, 30, 28, 26, 24, 22];
const KEYWORD = [120, 110, 100, 92, 84, 76];
/** Vertical spacing multiplier per step. */
const GAP = [1, 1, 0.9, 0.85, 0.75, 0.65];

/** Poster cover headings: huge, filling the width in 2 to 4 lines. */
const POSTER_COVER = [136, 124, 112, 100, 90, 80];
const POSTER_COVER_MAX_LINES = [4, 4, 4, 4, 5, 5];
const COMPARE = [46, 43, 40, 37, 34, 31];
const FIX = [42, 39, 36, 33, 30, 27];
const FLOW = [34, 32, 30, 28, 26, 24];
const SHEET = [30, 28, 27, 26, 24, 22];
/** A step's window is at least this high (45% of the slide and more), per size step. */
const STEP_WINDOW = [620, 620, 600, 590, 580, 560];

const WRONG = "#E5484D";
const RIGHT = "#2F9E5B";

/* ---------------------------------------------------------------- looks (one per style) */

/** Everything a style changes: colors of the slide-level text, alignment, the area and the chrome. */
interface Look {
  style: Style;
  background: string;
  ink: string;
  body: string;
  muted: string;
  /** Color of the *accent* words and of the big numbers. */
  accentText: string;
  chip: "solid" | "outline" | "label";
  chipInk: string;
  align: "middle" | "start";
  /** x of start-aligned text. */
  left: number;
  headingWidth: number;
  bodyWidth: number;
  areaTop: number;
  areaBottom: number;
  header: { mode: "center" | "left" | "card"; y: number; ink: string; avatarFill: string };
  /** Cards drawn straight on the slide (list items, stat, fix, before side). */
  card: { fill: string; opacity: number; stroke: string | null; shadow: boolean; ink: string; sub: string };
  pill: { fill: string; text: string };
  dot: string;
  dotOpacity: number;
  dotActive: string;
  arrow: string;
  /** Box of the windows and wide cards. */
  vx: number;
  vw: number;
  bigNumber: boolean;
  dropVisual: boolean;
  headingSizes: readonly number[];
  headingMaxLines: readonly number[];
}

/** Relative luminance of a #RRGGBB color (WCAG). */
export function luminance(hex: string): number {
  const c = rgbOf(hex).map((v) => v / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!;
}

/** WCAG contrast ratio between two colors (1 to 21). */
export function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}

/** The accent, darkened only as much as white text needs to read on it (contrast 4.5). */
export function posterBackground(accent: string): string {
  let t = 0;
  let bg = accent.toUpperCase();
  while (contrastRatio("#FFFFFF", bg) < 4.5 && t < 0.9) {
    t += 0.04;
    bg = mix(accent, "#000000", t);
  }
  return bg;
}

/** Deep, almost black color of the accent family: the noche background. */
export const nightBackground = (accent: string): string => mix(accent, "#04060B", 0.84);

/** A bright tint of the accent that reads on `bg` (contrast at least `min`). */
export function brightTint(accent: string, bg: string, start: number, min: number): string {
  let t = start;
  let c = mix(accent, "#FFFFFF", t);
  while (contrastRatio(c, bg) < min && t < 0.95) {
    t += 0.05;
    c = mix(accent, "#FFFFFF", t);
  }
  return c;
}

/** A slide whose only content is its text (no window, list, stat, comparison or fix). */
const isTextOnly = (slide: Slide): boolean =>
  !slide.visual && !slide.items && !slide.stat && !slide.compare && !slide.fix && slide.kind !== "cta";

const scaled = (sizes: readonly number[], k: number): number[] => sizes.map((s) => Math.round(s * k));

function lookFor(style: Style, slide: Slide, theme: Theme, accent: string): Look {
  const claro: Look = {
    style,
    background: theme.paper,
    ink: theme.ink,
    body: theme.body,
    muted: theme.mutedInk,
    accentText: accent,
    chip: "solid",
    chipInk: theme.white,
    align: "middle",
    left: MARGIN,
    headingWidth: HEADING_WIDTH,
    bodyWidth: BODY_WIDTH,
    areaTop: AREA_TOP,
    areaBottom: AREA_BOTTOM,
    header: { mode: "center", y: HEADER_Y, ink: theme.mutedInk, avatarFill: theme.avatarFill },
    card: { fill: theme.white, opacity: 1, stroke: null, shadow: true, ink: theme.ink, sub: theme.body },
    pill: { fill: accent, text: theme.white },
    dot: theme.dot,
    dotOpacity: 1,
    dotActive: accent,
    arrow: accent,
    vx: VIS_X,
    vw: VIS_W,
    bigNumber: false,
    dropVisual: false,
    headingSizes: slide.kind === "cover" ? COVER_HEADING : HEADING,
    headingMaxLines: HEADING_MAX_LINES,
  };
  switch (style) {
    case "claro":
    // premium is drawn by premium.ts; when Chrome is missing it falls back to claro.
    case "premium":
      return claro;
    // foto is mapped to noche by layoutSlide; listed so the switch stays exhaustive.
    case "foto":
    case "noche": {
      const bg = nightBackground(accent);
      const bright = brightTint(accent, bg, 0.45, 6);
      return {
        ...claro,
        background: bg,
        ink: theme.white,
        body: mix(theme.white, bg, 0.2),
        muted: mix(theme.white, bg, 0.12),
        accentText: bright,
        chip: "outline",
        chipInk: theme.white,
        header: { ...claro.header, ink: mix(theme.white, bg, 0.08), avatarFill: mix(accent, bg, 0.35) },
        card: { fill: theme.white, opacity: 0.07, stroke: theme.white, shadow: false, ink: theme.white, sub: mix(theme.white, bg, 0.2) },
        pill: { fill: posterBackground(accent), text: theme.white },
        dot: theme.white,
        dotOpacity: 0.3,
        dotActive: bright,
        arrow: bright,
        // Over a dark photo, a lone heading has to carry the slide.
        ...(isTextOnly(slide) && { headingSizes: scaled(claro.headingSizes, 1.2), headingMaxLines: [4, 4, 4, 5, 5, 5] }),
      };
    }
    case "poster": {
      if (slide.kind === "cover" || slide.kind === "cta") {
        const bg = posterBackground(accent);
        const cover = slide.kind === "cover";
        return {
          ...claro,
          background: bg,
          ink: theme.white,
          body: mix(theme.white, bg, 0.12),
          muted: mix(theme.white, bg, 0.08),
          accentText: brightTint(bg, bg, 0.68, 3),
          chip: "label",
          chipInk: mix(theme.white, bg, 0.15),
          align: cover ? "start" : "middle",
          headingWidth: CONTENT_WIDTH,
          bodyWidth: CONTENT_WIDTH - 60,
          header: { mode: cover ? "left" : "center", y: HEADER_Y, ink: theme.white, avatarFill: mix(theme.white, bg, 0.7) },
          card: { ...claro.card, shadow: false },
          pill: { fill: theme.white, text: bg },
          dot: theme.white,
          dotOpacity: 0.4,
          dotActive: theme.white,
          arrow: theme.white,
          dropVisual: cover,
          headingSizes: cover ? POSTER_COVER : HEADING,
          headingMaxLines: cover ? POSTER_COVER_MAX_LINES : HEADING_MAX_LINES,
        };
      }
      return {
        ...claro,
        background: theme.white,
        chip: "label",
        chipInk: accent,
        align: "start",
        headingWidth: CONTENT_WIDTH,
        bodyWidth: CONTENT_WIDTH - 60,
        header: { ...claro.header, mode: "left" },
        card: { fill: "#F2F3F5", opacity: 1, stroke: null, shadow: false, ink: theme.ink, sub: theme.body },
        vx: MARGIN,
        vw: CONTENT_WIDTH,
        bigNumber: ["problem", "solution", "step", "mistake"].includes(slide.kind),
        headingSizes: HEADING.map((s) => Math.round(s * 1.08)),
      };
    }
    case "nota": {
      const left = NOTE.x + NOTE.pad;
      const width = NOTE.w - 2 * NOTE.pad;
      return {
        ...claro,
        background: mix(accent, "#ECEEF2", 0.9),
        body: "#374151",
        chip: "label",
        chipInk: accent,
        align: slide.kind === "cta" ? "middle" : "start",
        left,
        headingWidth: width,
        bodyWidth: width,
        areaTop: NOTE.y + 176,
        areaBottom: NOTE.y + NOTE.h - 56,
        header: { mode: "card", y: NOTE.y + 84, ink: theme.ink, avatarFill: theme.avatarFill },
        card: { fill: "#F3F4F6", opacity: 1, stroke: null, shadow: false, ink: theme.ink, sub: theme.body },
        vx: left,
        vw: width,
        // A note is big text: everything but the cta is set larger than in claro.
        ...(slide.kind !== "cta" && { headingSizes: scaled(claro.headingSizes, isTextOnly(slide) ? 1.28 : 1.15), headingMaxLines: [4, 4, 4, 5, 5, 6] }),
      };
    }
  }
}

/** The note card of the nota style. */
const NOTE = { x: 44, y: 40, w: SLIDE_WIDTH - 88, h: 1160, pad: 72, r: 48 };

interface Palette {
  /** Colors inside the windows (always the light theme: windows are white mockups). */
  theme: Theme;
  accent: string;
  look: Look;
}

interface Built {
  /** Content drawn from y = 0 down to `height`; it is shifted into place afterwards. */
  content: string[];
  height: number;
  ok: boolean;
}

interface Win {
  els: string[];
  h: number;
}

/** A window (white rounded card, soft shadow, three traffic-light dots) and the pieces of its title bar. */
function windowFrame(p: Palette, y: number, bodyH: number, title?: string): string[] {
  const { theme } = p;
  const { vx, vw } = p.look;
  const family = theme.fontFamily;
  const h = BAR_H + bodyH;
  const cx = vx + vw / 2;
  const out = [
    `<rect data-role="window" x="${vx}" y="${y}" width="${vw}" height="${h}" rx="32" fill="${theme.white}" filter="url(#window-shadow)"/>`,
    `<path data-role="window-bar" d="${topRounded(vx, y, vw, BAR_H, 32)}" fill="${theme.windowBar}"/>`,
  ];
  TRAFFIC_LIGHTS.forEach((color, i) => out.push(`<circle data-role="window-dot" cx="${vx + 40 + i * 36}" cy="${y + BAR_H / 2}" r="10" fill="${color}"/>`));
  if (title) {
    const maxW = vw - 2 * 170;
    const size = fitSize(title, 24, 14, true, maxW);
    out.push(textEl(family, { role: "visual-title", x: cx, y: y + BAR_H / 2 + Math.round(size * 0.35), size, weight: 600, fill: theme.subtle, anchor: "middle", maxWidth: maxW, inner: escapeXml(title) }));
  }
  return out;
}

function chatWindow(v: VisualChat, p: Palette, y: number, level: number, minH = 0): Win {
  const { theme } = p;
  const { vx, vw } = p.look;
  const family = theme.fontFamily;
  const size = CHAT[level]! + (minH > 0 ? 4 : 0); // a step shows its chat larger
  const padX = Math.round(size * 0.75);
  const padY = Math.round(size * 0.5);
  const lh = Math.round(size * 1.32);
  const side = 28;
  const edge = 26;
  const gap = Math.round(size * 0.7);
  const maxBubble = Math.round(0.8 * (vw - 2 * side));
  const textW = maxBubble - 2 * padX;
  const measured = v.messages.map((m) => {
    const lines = wrapText(m.text, textW, size, false);
    return { m, lines, w: Math.ceil(Math.max(...lines.map((l) => textWidth(l, size, false)), 0)) + 2 * padX, h: lines.length * lh + 2 * padY };
  });
  const natural = edge + measured.reduce((s, b) => s + b.h + gap, 0) - gap + edge;
  // Like a real chat, the messages sit at the bottom when the window is taller than they need.
  const bodyH = Math.max(natural, minH - BAR_H);
  const bubbles: string[] = [];
  let c = edge + (bodyH - natural);
  for (const { m, lines, w, h } of measured) {
    const x = m.from === "in" ? vx + side : vx + vw - side - w;
    const top = y + BAR_H + c;
    bubbles.push(
      `<rect data-role="chat-bubble" data-from="${m.from}" x="${x}" y="${top}" width="${w}" height="${h}" rx="${Math.round(size * 0.8)}" fill="${m.from === "in" ? theme.bubbleIn : theme.bubbleOut}" stroke="${theme.ink}" stroke-opacity="0.06" stroke-width="2"/>`,
    );
    lines.forEach((l, i) => bubbles.push(textEl(family, { role: "chat-text", x: x + padX, y: baseOf(top + padY, i, lh, size), size, weight: 400, fill: theme.ink, maxWidth: textW, inner: escapeXml(l) })));
    c += h + gap;
  }
  return {
    els: [...windowFrame(p, y, bodyH, v.title), `<path data-role="chat-bg" d="${bottomRounded(vx, y + BAR_H, vw, bodyH, 32)}" fill="${theme.chatBg}"/>`, ...bubbles],
    h: BAR_H + bodyH,
  };
}

function cardsWindow(v: VisualCards, p: Palette, y: number, level: number, minH = 0): Win {
  const { theme, accent } = p;
  const { vx, vw } = p.look;
  const family = theme.fontFamily;
  const pad = 36;
  const inner = vw - 2 * pad;
  const left = vx + pad;
  const tSize = CARDS_TITLE[level]!;
  const sSize = CARDS_SUBTITLE[level]!;
  const lSize = TILE[level]! + (minH > 0 ? 2 : 0);
  const dSize = lSize - 4;
  const body: string[] = [];
  let c = BAR_H + 30;

  const titleLines = wrapText(v.title, inner, tSize, true);
  const tlh = Math.round(tSize * 1.2);
  titleLines.forEach((l, i) => body.push(textEl(family, { role: "visual-title", x: left, y: baseOf(y + c, i, tlh, tSize), size: tSize, weight: 800, fill: theme.ink, maxWidth: inner, inner: escapeXml(l) })));
  c += titleLines.length * tlh;
  if (v.subtitle) {
    const lines = wrapText(v.subtitle, inner, sSize, false);
    const slh = Math.round(sSize * 1.3);
    c += 6;
    lines.forEach((l, i) => body.push(textEl(family, { role: "visual-subtitle", x: left, y: baseOf(y + c, i, slh, sSize), size: sSize, weight: 400, fill: theme.subtle, maxWidth: inner, inner: escapeXml(l) })));
    c += lines.length * slh;
  }
  c += 28;

  const colGap = 20;
  const tileW = Math.floor((inner - colGap) / 2);
  const tp = Math.round(lSize * 0.75);
  const tileText = tileW - 2 * tp;
  const labelLh = Math.round(lSize * 1.25);
  const detailLh = Math.round(dSize * 1.25);
  const measured = v.cards.map((card) => ({
    label: wrapText(card.label, tileText, lSize, true),
    detail: card.detail ? wrapText(card.detail, tileText, dSize, false) : [],
  }));
  const tileH = (m: (typeof measured)[number]) => 2 * tp + m.label.length * labelLh + (m.detail.length > 0 ? 6 + m.detail.length * detailLh : 0);
  const rows: (typeof measured)[] = [];
  for (let i = 0; i < measured.length; i += 2) rows.push(measured.slice(i, i + 2));
  const naturalRows = rows.map((pair) => Math.max(...pair.map(tileH)));
  const natural = c + naturalRows.reduce((s, h) => s + h, 0) + colGap * (rows.length - 1) + pad;
  // A taller window (a step) grows the tiles, not the empty space.
  const extra = Math.max(0, minH - natural);
  rows.forEach((pair, r) => {
    const rowH = naturalRows[r]! + Math.floor(extra / rows.length);
    pair.forEach((m, j) => {
      const x = left + j * (tileW + colGap);
      const top = y + c;
      const textH = tileH(m) - 2 * tp;
      const inset = Math.round((rowH - textH) / 2);
      body.push(`<rect data-role="tile" x="${x}" y="${top}" width="${tileW}" height="${rowH}" rx="24" fill="${accentTint(accent)}"/>`);
      m.label.forEach((l, k) => body.push(textEl(family, { role: "tile-label", x: x + tp, y: baseOf(top + (extra > 0 ? inset : tp), k, labelLh, lSize), size: lSize, weight: 700, fill: accentInk(accent), maxWidth: tileText, inner: escapeXml(l) })));
      const detailTop = top + (extra > 0 ? inset : tp) + m.label.length * labelLh + 6;
      m.detail.forEach((l, k) => body.push(textEl(family, { role: "tile-detail", x: x + tp, y: baseOf(detailTop, k, detailLh, dSize), size: dSize, weight: 500, fill: theme.subtle, maxWidth: tileText, inner: escapeXml(l) })));
    });
    c += rowH + (r + 1 < rows.length ? colGap : 0);
  });
  c += pad;
  c = Math.max(c, minH);
  return { els: [...windowFrame(p, y, c - BAR_H), ...body], h: c };
}

/** Draws a ✗ or ✓ mark in a filled circle. */
function markEl(kind: "wrong" | "right", cx: number, cy: number, r: number, fill: string, stroke = "#FFFFFF"): string {
  const s = r * 0.42;
  const d =
    kind === "wrong"
      ? `M${cx - s} ${cy - s}L${cx + s} ${cy + s}M${cx + s} ${cy - s}L${cx - s} ${cy + s}`
      : `M${cx - s * 1.05} ${cy + s * 0.05}L${cx - s * 0.25} ${cy + s * 0.8}L${cx + s * 1.1} ${cy - s * 0.75}`;
  return `<g data-role="mark-${kind}"><circle cx="${round1(cx)}" cy="${round1(cy)}" r="${r}" fill="${fill}"/><path d="${d}" fill="none" stroke="${stroke}" stroke-width="${Math.max(3, Math.round(r * 0.22))}" stroke-linecap="round" stroke-linejoin="round"/></g>`;
}

const round1 = (n: number) => Math.round(n * 10) / 10;

/** Is this flow node the agent (drawn in the accent)? */
const isAgentNode = (label: string) => /\b(agente|ia|bot|asistente)\b/i.test(label);

function flowWindow(v: VisualFlow, p: Palette, y: number, level: number, minH = 0): Win {
  const { theme, accent } = p;
  const { vx, vw } = p.look;
  const family = theme.fontFamily;
  const pad = 48;
  const boxX = vx + pad;
  const boxW = vw - 2 * pad;
  const lSize = FLOW[level]! + (minH > 0 ? 4 : 0);
  const dSize = lSize - 6;
  const iconR = Math.round(lSize * 0.85);
  const textX = boxX + 28 + 2 * iconR + 24;
  const textW = boxX + boxW - 28 - textX;
  const llh = Math.round(lSize * 1.2);
  const dlh = Math.round(dSize * 1.25);
  const nodes = v.nodes.map((n) => {
    const label = wrapText(n.label, textW, lSize, true);
    const detail = n.detail ? wrapText(n.detail, textW, dSize, false) : [];
    const textH = label.length * llh + (detail.length > 0 ? 4 + detail.length * dlh : 0);
    return { label, detail, textH, h: Math.max(2 * iconR + 40, textH + 44), agent: isAgentNode(n.label) };
  });
  if (!nodes.some((n) => n.agent) && nodes.length >= 3) nodes[1]!.agent = true;
  const baseGap = 64;
  const top0 = 40;
  const natural = top0 + nodes.reduce((s, n) => s + n.h, 0) + baseGap * (nodes.length - 1) + top0;
  const bodyMin = minH - BAR_H;
  const extra = Math.max(0, bodyMin - natural);
  const gap = baseGap + Math.min(Math.floor(extra / Math.max(1, nodes.length - 1)), 70);
  const used = top0 * 2 + nodes.reduce((s, n) => s + n.h, 0) + gap * (nodes.length - 1);
  const bodyH = Math.max(natural, bodyMin);
  const els: string[] = [];
  els.push(
    `<defs><pattern id="flow-dots" width="28" height="28" patternUnits="userSpaceOnUse"><circle cx="2" cy="2" r="2" fill="${theme.ink}" fill-opacity="0.09"/></pattern></defs>`,
    `<path data-role="flow-bg" d="${bottomRounded(vx, y + BAR_H, vw, bodyH, 32)}" fill="#F7F8FA"/>`,
    `<path d="${bottomRounded(vx, y + BAR_H, vw, bodyH, 32)}" fill="url(#flow-dots)"/>`,
  );
  let c = y + BAR_H + top0 + Math.floor((bodyH - used) / 2);
  nodes.forEach((n, i) => {
    const fill = n.agent ? posterBackground(accent) : theme.white;
    const ink = n.agent ? theme.white : theme.ink;
    const sub = n.agent ? mix(theme.white, fill, 0.15) : theme.subtle;
    els.push(
      `<rect data-role="flow-node" x="${boxX}" y="${c}" width="${boxW}" height="${n.h}" rx="26" fill="${fill}" stroke="${n.agent ? fill : "#E3E6EA"}" stroke-width="2" filter="url(#item-shadow)"/>`,
      `<circle data-role="flow-icon" cx="${boxX + 28 + iconR}" cy="${c + n.h / 2}" r="${iconR}" fill="${n.agent ? theme.white : accentTint(accent)}" ${n.agent ? 'fill-opacity="0.18"' : ""}/>`,
      textEl(family, { role: "flow-index", x: boxX + 28 + iconR, y: c + n.h / 2 + Math.round(lSize * 0.36), size: lSize, weight: 800, fill: n.agent ? theme.white : accentInk(accent), anchor: "middle", maxWidth: 2 * iconR, inner: String(i + 1) }),
    );
    const tTop = c + (n.h - n.textH) / 2;
    n.label.forEach((l, k) => els.push(textEl(family, { role: "flow-label", x: textX, y: baseOf(tTop, k, llh, lSize), size: lSize, weight: 800, fill: ink, maxWidth: textW, inner: escapeXml(l) })));
    const dTop = tTop + n.label.length * llh + 4;
    n.detail.forEach((l, k) => els.push(textEl(family, { role: "flow-detail", x: textX, y: baseOf(dTop, k, dlh, dSize), size: dSize, weight: 500, fill: sub, maxWidth: textW, inner: escapeXml(l) })));
    c += n.h;
    if (i < nodes.length - 1) {
      const ax = boxX + 28 + iconR;
      const y1 = c + 8;
      const y2 = c + gap - 8;
      els.push(
        `<g data-role="flow-arrow"><path d="M${ax} ${y1}V${y2 - 14}" stroke="${accent}" stroke-width="5" stroke-linecap="round"/><path d="M${ax - 13} ${y2 - 16}L${ax} ${y2}L${ax + 13} ${y2 - 16}Z" fill="${accent}"/></g>`,
      );
      c += gap;
    }
  });
  return { els: [...windowFrame(p, y, bodyH, v.title), ...els], h: BAR_H + bodyH };
}

function sheetWindow(v: VisualSheet, p: Palette, y: number, level: number, minH = 0): Win {
  const { theme, accent } = p;
  const { vx, vw } = p.look;
  const family = theme.fontFamily;
  const pad = 32;
  const inner = vw - 2 * pad;
  const left = vx + pad;
  const tSize = CARDS_TITLE[level]!;
  const size = SHEET[level]! + (minH > 0 ? 2 : 0);
  const lh = Math.round(size * 1.25);
  const els: string[] = [];
  let c = BAR_H + 30;
  const titleLines = wrapText(v.title, inner, tSize, true);
  const tlh = Math.round(tSize * 1.2);
  titleLines.forEach((l, i) => els.push(textEl(family, { role: "visual-title", x: left, y: baseOf(y + c, i, tlh, tSize), size: tSize, weight: 800, fill: theme.ink, maxWidth: inner, inner: escapeXml(l) })));
  c += titleLines.length * tlh + 24;

  const cols = v.columns.length;
  const shares = cols === 3 ? [0.38, 0.31, 0.31] : cols === 2 ? [0.5, 0.5] : Array.from({ length: cols }, () => 1 / cols);
  const widths = shares.map((s) => Math.floor(inner * s));
  const xs = widths.map((_, i) => left + widths.slice(0, i).reduce((a, b) => a + b, 0));
  const cellPad = 18;
  const wrapRow = (cells: readonly string[], bold: boolean) => cells.map((cell, i) => wrapText(cell, widths[i]! - 2 * cellPad, size, bold));
  const head = wrapRow(v.columns, true);
  const rows = v.rows.map((r, i) => wrapRow(r, i === v.highlight));
  const padY = Math.round(size * 0.55);
  const rowH = (cells: string[][]) => Math.max(...cells.map((l) => l.length)) * lh + 2 * padY;
  const headH = rowH(head);
  const naturalRows = rows.map(rowH);
  const natural = c + headH + naturalRows.reduce((s, h) => s + h, 0) + pad;
  const extra = Math.max(0, minH - natural);
  const grow = Math.min(Math.floor(extra / Math.max(1, rows.length)), 60);

  const tableTop = y + c;
  els.push(`<path data-role="sheet-header" d="${topRounded(left, tableTop, inner, headH, 16)}" fill="${accentTint(accent)}"/>`);
  head.forEach((lines, i) =>
    lines.forEach((l, k) => els.push(textEl(family, { role: "sheet-head", x: xs[i]! + cellPad, y: baseOf(tableTop + (headH - lines.length * lh) / 2, k, lh, size), size, weight: 800, fill: accentInk(accent), maxWidth: widths[i]! - 2 * cellPad, inner: escapeXml(l) }))),
  );
  let r = tableTop + headH;
  rows.forEach((cells, i) => {
    const h = naturalRows[i]! + grow;
    const hl = i === v.highlight;
    els.push(`<rect data-role="sheet-row" x="${left}" y="${r}" width="${inner}" height="${h}" fill="${hl ? mix(accent, "#FFFFFF", 0.82) : i % 2 === 0 ? theme.white : "#FAFAFB"}"/>`);
    if (hl) els.push(`<rect data-role="sheet-highlight" x="${left}" y="${r}" width="8" height="${h}" fill="${accent}"/>`);
    cells.forEach((lines, j) =>
      lines.forEach((l, k) =>
        els.push(textEl(family, { role: "sheet-cell", x: xs[j]! + cellPad, y: baseOf(r + (h - lines.length * lh) / 2, k, lh, size), size, weight: hl ? 700 : j === 0 ? 600 : 400, fill: hl ? accentInk(accent) : theme.ink, maxWidth: widths[j]! - 2 * cellPad, inner: escapeXml(l) })),
      ),
    );
    r += h;
    els.push(`<path d="M${left} ${r}H${left + inner}" stroke="#E5E7EB" stroke-width="2"/>`);
  });
  const tableH = r - tableTop;
  els.push(`<rect data-role="sheet-frame" x="${left}" y="${tableTop}" width="${inner}" height="${tableH}" rx="16" fill="none" stroke="#E5E7EB" stroke-width="2"/>`);
  const total = Math.max(r - y + pad, minH);
  return { els: [...windowFrame(p, y, total - BAR_H), ...els], h: total };
}

/** Pixel size and data URI of an image that a screenshot visual may show. */
export interface ImageRef {
  uri: string;
  width: number;
  height: number;
}

function screenshotWindow(v: VisualScreenshot, p: Palette, y: number, level: number, minH: number, image: ImageRef | undefined): Win {
  const { theme } = p;
  const { vx, vw } = p.look;
  const family = theme.fontFamily;
  const maxBody = [720, 680, 640, 600, 560, 520][level]!;
  if (!image) {
    const bodyH = Math.max(320, minH - BAR_H);
    const size = 26;
    return {
      els: [
        ...windowFrame(p, y, bodyH, v.title),
        `<path data-role="screenshot-missing" d="${bottomRounded(vx, y + BAR_H, vw, bodyH, 32)}" fill="${theme.windowBar}"/>`,
        textEl(family, { role: "screenshot-note", x: vx + vw / 2, y: y + BAR_H + bodyH / 2, size, weight: 600, fill: theme.subtle, anchor: "middle", maxWidth: vw - 80, inner: escapeXml(`Captura no encontrada: ${v.file}`.slice(0, 48)) }),
      ],
      h: BAR_H + bodyH,
    };
  }
  const natural = Math.round((vw * image.height) / image.width);
  const bodyH = Math.min(Math.max(natural, minH - BAR_H), maxBody);
  const id = "shot-clip";
  // Taller than the room: crop from the top, like scrolling the screen. Shorter: show it whole.
  const ratio = natural > bodyH ? "xMidYMin slice" : "xMidYMid meet";
  return {
    els: [
      ...windowFrame(p, y, bodyH, v.title),
      `<defs><clipPath id="${id}"><path d="${bottomRounded(vx, y + BAR_H, vw, bodyH, 32)}"/></clipPath></defs>`,
      `<path d="${bottomRounded(vx, y + BAR_H, vw, bodyH, 32)}" fill="${theme.windowBar}"/>`,
      `<image data-role="screenshot" x="${vx}" y="${y + BAR_H}" width="${vw}" height="${bodyH}" preserveAspectRatio="${ratio}" clip-path="url(#${id})" xlink:href="${escapeXml(image.uri)}"/>`,
    ],
    h: BAR_H + bodyH,
  };
}

function visualWindow(v: Visual, p: Palette, y: number, level: number, minH: number, images: Readonly<Record<string, ImageRef>>): Win {
  switch (v.type) {
    case "chat":
      return chatWindow(v, p, y, level, minH);
    case "cards":
      return cardsWindow(v, p, y, level, minH);
    case "flow":
      return flowWindow(v, p, y, level, minH);
    case "sheet":
      return sheetWindow(v, p, y, level, minH);
    case "screenshot":
      return screenshotWindow(v, p, y, level, minH, images[v.file]);
    case "icons":
      // Icon tiles are premium-only (drawn in HTML); the resvg fallback leaves them out.
      return { els: [], h: 0 };
  }
}

interface ContentOptions extends Palette {
  keyword?: string;
  index: number;
  ordinal?: number;
  images: Readonly<Record<string, ImageRef>>;
}

/** Attributes of a card drawn on the slide in the look's card style. */
function cardPaint(look: Look, shadow: string): string {
  const c = look.card;
  return (
    `fill="${c.fill}"` +
    (c.opacity < 1 ? ` fill-opacity="${c.opacity}"` : "") +
    (c.stroke ? ` stroke="${c.stroke}" stroke-opacity="0.14" stroke-width="2"` : "") +
    (c.shadow ? ` filter="url(#${shadow})"` : "")
  );
}

function buildContent(slide: Slide, o: ContentOptions, level: number): Built {
  const { theme, accent, look } = o;
  const family = theme.fontFamily;
  const g = GAP[level]!;
  const out: string[] = [];
  let ok = true;
  let y = 0;
  const space = (n: number): void => {
    if (y > 0) y += Math.round(n * g);
  };
  const mid = look.align === "middle";
  const tx = mid ? CENTER_X : look.left;
  const anchor = mid ? ("middle" as const) : undefined;
  /** x of a box of width `w`: centered, or at the left margin. */
  const boxX = (w: number) => (mid ? (SLIDE_WIDTH - w) / 2 : look.left);
  const boxW = Math.min(840, look.headingWidth);

  // Poster: one oversized number on the inner slides.
  if (look.bigNumber) {
    const n = slide.kind === "step" ? (slide.stepNumber ?? o.index) : slide.kind === "mistake" ? (o.ordinal ?? o.index) : o.index + 1;
    const size = slide.visual ? 150 : 230;
    const label = slide.kind === "step" ? "PASO" : slide.kind === "mistake" ? "ERROR" : null;
    out.push(textEl(family, { role: "big-number", x: look.left - Math.round(size * 0.04), y: Math.round(size * 0.74), size, weight: 800, fill: slide.kind === "mistake" ? WRONG : accent, letterSpacing: -Math.round(size * 0.04), maxWidth: Math.round(textWidth("00", size, true)) + 10, inner: pad2(n) }));
    if (label) {
      const lx = look.left + Math.round(textWidth("00", size, true, false)) + 24;
      out.push(textEl(family, { role: "big-number-label", x: lx, y: Math.round(size * 0.74), size: 34, weight: 800, fill: look.muted, letterSpacing: 4, maxWidth: 220, inner: label }));
    }
    y = Math.round(size * 0.78);
  }

  // Chip: "Paso N" on steps; the mistake label on mistakes; otherwise the slide's chip.
  const chipText = slide.kind === "step" && slide.stepNumber !== undefined && !look.bigNumber ? `Paso ${slide.stepNumber}` : slide.kind === "step" || slide.kind === "mistake" ? undefined : slide.chip;
  if (chipText) {
    space(28);
    const label = chipText.toUpperCase();
    const count = [...label].length;
    if (look.chip === "label") {
      const size = fitSize(label, 30, 18, true, CONTENT_WIDTH - 20);
      const spacing = Math.round(size * 0.14);
      const h = Math.round(size * 1.5);
      out.push(textEl(family, { role: "chip-text", x: mid ? CENTER_X + spacing / 2 : look.left, y: y + Math.round(size * 1.05), size, weight: 800, fill: look.chipInk, anchor, letterSpacing: spacing, maxWidth: CONTENT_WIDTH - 20 + count * spacing, inner: escapeXml(label) }));
      y += h;
    } else {
      let size = 30;
      const widthOf = (s: number) => textWidth(label, s, true, false) + Math.round(s * 0.12) * count;
      while (size > 16 && widthOf(size) + size * 1.7 > CONTENT_WIDTH) size -= 1;
      const spacing = Math.round(size * 0.12);
      const w = Math.round(widthOf(size) + size * 1.7);
      const h = Math.round(size * 2.3);
      const x0 = mid ? CENTER_X - w / 2 : look.left;
      const paint = look.chip === "solid" ? `fill="${accent}" filter="url(#pill-shadow)"` : `fill="${theme.white}" fill-opacity="0.08" stroke="${theme.white}" stroke-opacity="0.4" stroke-width="2"`;
      out.push(
        `<rect data-role="chip" x="${x0}" y="${y}" width="${w}" height="${h}" rx="${Math.round(h * 0.3)}" ${paint}/>`,
        textEl(family, { role: "chip-text", x: x0 + w / 2 + spacing / 2, y: y + h / 2 + Math.round(size * 0.35), size, weight: 800, fill: look.chipInk, anchor: "middle", letterSpacing: spacing, maxWidth: CONTENT_WIDTH - 20, inner: escapeXml(label) }),
      );
      y += h;
    }
  }

  // Mistake label: a ✗ mark and "ERROR 0N".
  if (slide.kind === "mistake") {
    space(28);
    const label = `ERROR ${pad2(o.ordinal ?? o.index)}`;
    const size = 30;
    const r = 30;
    const spacing = 4;
    const w = 2 * r + 18 + textWidth(label, size, true, false) + spacing * label.length;
    const x0 = mid ? CENTER_X - w / 2 : look.left;
    out.push(
      markEl("wrong", x0 + r, y + r, r, WRONG),
      textEl(family, { role: "mistake-label", x: x0 + 2 * r + 18, y: y + r + Math.round(size * 0.36), size, weight: 800, fill: look.style === "noche" ? mix(WRONG, "#FFFFFF", 0.35) : WRONG, letterSpacing: spacing, maxWidth: 400, inner: escapeXml(label) }),
    );
    y += 2 * r;
  }

  // Heading: one <text> per line; accent words are tspans that the renderer places itself.
  space(40);
  const hSize = look.headingSizes[level]!;
  const lines = wrapHeading(headingWords(slide.heading), look.headingWidth, hSize);
  if (lines.length > look.headingMaxLines[level]!) ok = false;
  const lineH = Math.round(hSize * (hSize > 100 ? 1.04 : 1.12));
  const firstBase = y + Math.round(hSize * 0.82);
  lines.forEach((line, i) => {
    if (textWidth(charsText(line), hSize, true) > look.headingWidth) ok = false;
    const inner = toRuns(line)
      .map((r) => (r.accent ? `<tspan fill="${look.accentText}">${escapeXml(r.text)}</tspan>` : escapeXml(r.text)))
      .join("");
    out.push(textEl(family, { role: "heading", x: tx, y: firstBase + i * lineH, size: hSize, weight: 800, fill: look.ink, anchor, letterSpacing: hSize > 100 ? -2 : undefined, maxWidth: look.headingWidth, inner }));
  });
  y = firstBase + (lines.length - 1) * lineH + Math.round(hSize * 0.22);

  const pushBody = (): void => {
    if (!slide.body) return;
    space(32);
    const size = BODY[level]!;
    const bodyLines = wrapText(slide.body, look.bodyWidth, size, false);
    const lh = Math.round(size * 1.4);
    bodyLines.forEach((l, i) => out.push(textEl(family, { role: "body", x: tx, y: baseOf(y, i, lh, size), size, weight: 400, fill: look.body, anchor, maxWidth: look.bodyWidth, inner: escapeXml(l) })));
    y += bodyLines.length * lh;
  };

  switch (slide.kind) {
    case "list": {
      pushBody();
      space(46);
      const items = slide.items ?? [];
      const size = ITEM[level]!;
      const numSize = size + 8;
      const cardW = boxW;
      const cardX = boxX(cardW);
      const numX = cardX + 36;
      const textX = numX + Math.round(textWidth("00", numSize, true)) + 30;
      const maxW = cardX + cardW - 36 - textX;
      const lh = Math.round(size * 1.3);
      const padY = Math.round(size * 0.6);
      const gap = Math.round(16 * g);
      items.forEach((item, i) => {
        const itemLines = wrapText(item, maxW, size, false);
        const h = Math.max(Math.round(size * 2.4), itemLines.length * lh + 2 * padY);
        out.push(
          `<rect data-role="item-card" x="${cardX}" y="${y}" width="${cardW}" height="${h}" rx="28" ${cardPaint(look, "item-shadow")}/>`,
          textEl(family, { role: "item-number", x: numX, y: y + h / 2 + Math.round(numSize * 0.35), size: numSize, weight: 800, fill: look.accentText, maxWidth: textX - numX - 12, inner: pad2(i + 1) }),
        );
        const blockTop = y + (h - itemLines.length * lh) / 2;
        itemLines.forEach((l, j) => out.push(textEl(family, { role: "item", x: textX, y: baseOf(blockTop, j, lh, size), size, weight: 600, fill: look.card.ink, maxWidth: maxW, inner: escapeXml(l) })));
        y += h + gap;
      });
      y -= items.length > 0 ? gap : 0;
      break;
    }
    case "proof": {
      pushBody();
      if (slide.stat) {
        space(46);
        const inner = look.vw - 80;
        const cx = look.vx + look.vw / 2;
        const unit = textWidth(slide.stat.value, 1, true);
        const vSize = Math.floor(Math.min(STAT[level]!, inner / unit));
        const lSize = STAT_LABEL[level]!;
        const labelLines = wrapText(slide.stat.label, inner, lSize, false);
        const lh = Math.round(lSize * 1.3);
        const pad = Math.round(48 * g);
        const valueBase = y + pad + Math.round(vSize * 0.78);
        const labelTop = valueBase + Math.round(vSize * 0.12);
        const cardH = labelTop - y + labelLines.length * lh + pad;
        out.push(
          `<rect data-role="stat-card" x="${look.vx}" y="${y}" width="${look.vw}" height="${cardH}" rx="36" ${cardPaint(look, "window-shadow")}/>`,
          textEl(family, { role: "stat-value", x: cx, y: valueBase, size: vSize, weight: 800, fill: look.accentText, anchor: "middle", maxWidth: inner, inner: escapeXml(slide.stat.value) }),
        );
        labelLines.forEach((l, i) => out.push(textEl(family, { role: "stat-label", x: cx, y: baseOf(labelTop, i, lh, lSize), size: lSize, weight: 500, fill: look.card.sub, anchor: "middle", maxWidth: inner, inner: escapeXml(l) })));
        y += cardH;
      }
      break;
    }
    case "compare": {
      pushBody();
      if (slide.compare) {
        space(46);
        const gap = 24;
        const w = Math.floor((look.vw - gap) / 2);
        const pad = 36;
        const textW = w - 2 * pad;
        const size = COMPARE[level]!;
        const lh = Math.round(size * 1.25);
        const labelSize = 26;
        const sides = [
          { label: (slide.compare.beforeLabel ?? "Antes").toUpperCase(), text: slide.compare.before, role: "compare-before", after: false },
          { label: (slide.compare.afterLabel ?? "Después").toUpperCase(), text: slide.compare.after, role: "compare-after", after: true },
        ].map((s) => ({ ...s, lines: wrapText(s.text, textW, size, true) }));
        const markR = 22;
        const head = 2 * markR + 26;
        const h = pad + head + Math.max(...sides.map((s) => s.lines.length)) * lh + pad;
        sides.forEach((s, i) => {
          const x = look.vx + i * (w + gap);
          // White text sits on it: the accent darkened just enough to read (gold and green need it).
          const fill = s.after ? posterBackground(accent) : look.card.fill;
          const ink = s.after ? theme.white : look.card.ink;
          const paint = s.after ? `fill="${fill}" filter="url(#window-shadow)"` : cardPaint(look, "item-shadow");
          out.push(`<rect data-role="compare-side" x="${x}" y="${y}" width="${w}" height="${h}" rx="32" ${paint}/>`);
          out.push(markEl(s.after ? "right" : "wrong", x + pad + markR, y + pad + markR, markR, s.after ? theme.white : WRONG, s.after ? fill : "#FFFFFF"));
          out.push(textEl(family, { role: "compare-label", x: x + pad + 2 * markR + 14, y: y + pad + markR + Math.round(labelSize * 0.36), size: labelSize, weight: 800, fill: s.after ? mix(theme.white, fill, 0.1) : look.card.sub, letterSpacing: 3, maxWidth: textW - 2 * markR - 14 + 3 * s.label.length, inner: escapeXml(s.label) }));
          s.lines.forEach((l, k) => out.push(textEl(family, { role: s.role, x: x + pad, y: baseOf(y + pad + head, k, lh, size), size, weight: 700, fill: ink, maxWidth: textW, inner: escapeXml(l) })));
        });
        y += h;
      }
      break;
    }
    case "mistake": {
      pushBody();
      if (slide.fix) {
        space(46);
        const w = boxW;
        const x = boxX(w);
        const pad = 36;
        const r = 26;
        const textX = x + pad + 2 * r + 22;
        const textW = x + w - pad - textX;
        const size = FIX[level]!;
        const lh = Math.round(size * 1.3);
        const fixLines = wrapText(slide.fix, textW, size, false);
        const labelSize = 24;
        const labelH = Math.round(labelSize * 1.6);
        const h = pad + labelH + fixLines.length * lh + pad;
        const dark = look.style === "noche";
        out.push(
          `<rect data-role="fix-box" x="${x}" y="${y}" width="${w}" height="${h}" rx="28" fill="${dark ? RIGHT : "#EAF6EE"}"${dark ? ' fill-opacity="0.16"' : ""}/>`,
          markEl("right", x + pad + r, y + pad + r, r, RIGHT),
          textEl(family, { role: "fix-label", x: textX, y: y + pad + Math.round(labelSize * 0.9), size: labelSize, weight: 800, fill: dark ? mix(RIGHT, "#FFFFFF", 0.45) : "#1F7A45", letterSpacing: 3, maxWidth: textW + 60, inner: "MEJOR ASÍ" }),
        );
        fixLines.forEach((l, k) => out.push(textEl(family, { role: "fix", x: textX, y: baseOf(y + pad + labelH, k, lh, size), size, weight: 600, fill: dark ? theme.white : theme.ink, maxWidth: textW, inner: escapeXml(l) })));
        y += h;
      }
      break;
    }
    case "cta": {
      if (slide.giftTitle || slide.body) {
        space(44);
        const cardW = 720;
        const cardX = (SLIDE_WIDTH - cardW) / 2;
        const pad = 44;
        const inner = cardW - 2 * pad;
        const bandH = 44;
        const tilt = 20; // room for the -3 degree rotation above and below
        const top = y + tilt;
        const parts: string[] = [];
        let c = bandH + Math.round(38 * g);
        if (slide.giftTitle) {
          const size = GIFT_TITLE[level]!;
          const titleLines = wrapText(slide.giftTitle, inner, size, true);
          const lh = Math.round(size * 1.18);
          titleLines.forEach((l, i) => parts.push(textEl(family, { role: "gift-title", x: CENTER_X, y: baseOf(top + c, i, lh, size), size, weight: 800, fill: theme.ink, anchor: "middle", maxWidth: inner, inner: escapeXml(l) })));
          c += titleLines.length * lh + Math.round(8 * g);
          // Only a real gift (a giftTitle) is a PDF guide; without one the card is just the CTA text.
          const pdfSize = 26;
          parts.push(textEl(family, { role: "gift-pdf", x: CENTER_X, y: baseOf(top + c, 0, Math.round(pdfSize * 1.3), pdfSize), size: pdfSize, weight: 700, fill: accent, anchor: "middle", letterSpacing: 1, maxWidth: inner, inner: "PDF · Guía" }));
          c += Math.round(pdfSize * 1.3);
        }
        if (slide.body) {
          c += Math.round(22 * g);
          const size = GIFT_BODY[level]!;
          const bodyLines = wrapText(slide.body, inner, size, false);
          const lh = Math.round(size * 1.38);
          bodyLines.forEach((l, i) => parts.push(textEl(family, { role: "gift-text", x: CENTER_X, y: baseOf(top + c, i, lh, size), size, weight: 400, fill: theme.body, anchor: "middle", maxWidth: inner, inner: escapeXml(l) })));
          c += bodyLines.length * lh;
        }
        c += pad;
        out.push(
          `<g data-role="gift" transform="rotate(-3 ${CENTER_X} ${top + c / 2})">`,
          `<rect data-role="gift-card" x="${cardX}" y="${top}" width="${cardW}" height="${c}" rx="28" fill="${theme.white}" filter="url(#window-shadow)"/>`,
          `<path data-role="gift-band" d="${topRounded(cardX, top, cardW, bandH, 28)}" fill="${accent}"/>`,
          ...parts,
          "</g>",
        );
        y = top + c + tilt;
      }
      if (o.keyword) {
        space(44);
        const kw = o.keyword.toUpperCase();
        const size = Math.floor(Math.min(KEYWORD[level]!, (CONTENT_WIDTH - 100) / (textWidth(kw, 1, true) + 1.1)));
        const w = Math.min(CONTENT_WIDTH, Math.round(textWidth(kw, size, true) + size * 1.1));
        const h = Math.round(size * 1.5);
        out.push(
          `<rect data-role="keyword-pill" x="${Math.round((SLIDE_WIDTH - w) / 2)}" y="${y}" width="${w}" height="${h}" rx="${Math.round(h * 0.3)}" fill="${look.pill.fill}" filter="url(#pill-shadow)"/>`,
          textEl(family, { role: "keyword", x: CENTER_X, y: y + h / 2 + Math.round(size * 0.36), size, weight: 800, fill: look.pill.text, anchor: "middle", maxWidth: w, inner: escapeXml(kw) }),
        );
        y += h;
        const line = `Comenta ${kw}`;
        const lSize = fitSize(line, 46, 24, true, CONTENT_WIDTH);
        y += Math.round(30 * g);
        out.push(textEl(family, { role: "comment-line", x: CENTER_X, y: baseOf(y, 0, Math.round(lSize * 1.3), lSize), size: lSize, weight: 700, fill: look.ink, anchor: "middle", maxWidth: CONTENT_WIDTH, inner: escapeXml(line) }));
        y += Math.round(lSize * 1.3);
      }
      break;
    }
    default: {
      pushBody();
      const v = look.dropVisual ? undefined : slide.visual;
      if (v) {
        space(46);
        const minH = slide.kind === "step" ? STEP_WINDOW[level]! : 0;
        const win = visualWindow(v, o, y, level, minH, o.images);
        out.push(...win.els);
        y += win.h;
      }
    }
  }

  return { content: out, height: y, ok };
}

function header(o: Palette & { handle?: string; avatar?: string | null }): { defs: string; els: string[] } {
  const { theme, look } = o;
  const family = theme.fontFamily;
  const hy = look.header.y;
  const shown = o.handle ? `@${o.handle.replace(/^@/, "")}` : "";
  const size = shown ? fitSize(shown, 30, 18, true, 520) : 30;
  const handleW = shown ? textWidth(shown, size, true, false) : 0;
  const groupW = 2 * AVATAR_R + (shown ? 18 + handleW : 0);
  const cx =
    look.header.mode === "center" ? Math.round(CENTER_X - groupW / 2 + AVATAR_R) : look.header.mode === "left" ? MARGIN + AVATAR_R : look.left + AVATAR_R;
  const defs = `<clipPath id="avatar-clip"><circle cx="${cx}" cy="${hy}" r="${AVATAR_R}"/></clipPath>`;
  const els: string[] = ['<g data-role="header">'];
  if (o.avatar) {
    els.push(
      `<image data-role="avatar-image" x="${cx - AVATAR_R}" y="${hy - AVATAR_R}" width="${2 * AVATAR_R}" height="${2 * AVATAR_R}" preserveAspectRatio="xMidYMid slice" clip-path="url(#avatar-clip)" xlink:href="${escapeXml(o.avatar)}"/>`,
    );
  } else {
    els.push(
      `<circle data-role="avatar" cx="${cx}" cy="${hy}" r="${AVATAR_R}" fill="${look.header.avatarFill}"/>`,
      textEl(family, { role: "avatar-initials", x: cx, y: hy + 9, size: 26, weight: 800, fill: theme.white, anchor: "middle", maxWidth: 60, inner: escapeXml(initialsOf(o.handle ?? "")) }),
    );
  }
  if (shown) {
    els.push(textEl(family, { role: "handle", x: cx + AVATAR_R + 18, y: hy + 10, size, weight: 700, fill: look.header.ink, maxWidth: 520, inner: escapeXml(shown) }));
  }
  els.push("</g>");
  return { defs, els };
}

const DOT_GAP = 30;

function footer(slide: Slide, o: Palette & { index: number; total: number }): string[] {
  const { theme, look } = o;
  const family = theme.fontFamily;
  const out: string[] = ['<g data-role="footer">'];
  const firstX = CENTER_X - ((o.total - 1) * DOT_GAP) / 2;
  for (let i = 0; i < o.total; i++) {
    const active = i === o.index;
    const opacity = !active && look.dotOpacity < 1 ? ` fill-opacity="${look.dotOpacity}"` : "";
    out.push(`<circle data-role="progress-dot" data-active="${active}" cx="${firstX + i * DOT_GAP}" cy="${FOOTER_Y}" r="${active ? 9 : 7}" fill="${active ? look.dotActive : look.dot}"${opacity}/>`);
  }
  if (slide.kind !== "cta") {
    if (slide.teaser) {
      // Left of the dots, wrapped over up to three lines so a long teaser never reaches them.
      const maxW = Math.floor(firstX - 9 - 28 - MARGIN);
      let size = 16;
      let teaserLines = [slide.teaser];
      search: for (const maxLines of [2, 3]) {
        for (let s = 32; s >= 16; s--) {
          const wrapped = wrapText(slide.teaser, maxW, s, true);
          if (wrapped.length <= maxLines) {
            size = s;
            teaserLines = wrapped;
            break search;
          }
        }
      }
      const lh = Math.round(size * 1.2);
      const top = FOOTER_Y - (teaserLines.length * lh) / 2;
      teaserLines.forEach((l, i) => out.push(textEl(family, { role: "teaser", x: MARGIN, y: baseOf(top, i, lh, size), size, weight: 700, fill: look.muted, maxWidth: maxW, inner: escapeXml(l) })));
    }
    out.push(textEl(family, { role: "arrow", x: SLIDE_WIDTH - MARGIN, y: FOOTER_Y + 17, size: 50, weight: 700, fill: look.arrow, anchor: "end", maxWidth: 80, inner: "→" }));
  }
  out.push("</g>");
  return out;
}

function background(theme: Theme, look: Look, photo: string | null): { defs: string; els: string[] } {
  const bg = `<rect data-role="background" width="${SLIDE_WIDTH}" height="${SLIDE_HEIGHT}" fill="${look.background}"/>`;
  switch (look.style) {
    case "claro":
    case "premium": {
      const step = 60;
      const path: string[] = [];
      for (let x = step; x < SLIDE_WIDTH; x += step) path.push(`M${x} 0V${SLIDE_HEIGHT}`);
      for (let y = step; y < SLIDE_HEIGHT; y += step) path.push(`M0 ${y}H${SLIDE_WIDTH}`);
      return { defs: "", els: [bg, `<path data-role="grid" d="${path.join("")}" fill="none" stroke="${theme.ink}" stroke-opacity="0.045" stroke-width="2"/>`] };
    }
    case "foto":
    case "noche": {
      const c = look.background;
      if (photo) {
        const defs =
          `<linearGradient id="night-shade" x1="0" y1="0" x2="0" y2="1">` +
          `<stop offset="0" stop-color="${c}" stop-opacity="0.55"/><stop offset="0.42" stop-color="${c}" stop-opacity="0.15"/>` +
          `<stop offset="0.7" stop-color="${c}" stop-opacity="0.35"/><stop offset="1" stop-color="${c}" stop-opacity="0.92"/></linearGradient>`;
        return {
          defs,
          els: [
            bg,
            `<image data-role="photo" x="0" y="0" width="${SLIDE_WIDTH}" height="${SLIDE_HEIGHT}" preserveAspectRatio="xMidYMid slice" xlink:href="${escapeXml(photo)}"/>`,
            `<rect data-role="photo-shade" width="${SLIDE_WIDTH}" height="${SLIDE_HEIGHT}" fill="${c}" fill-opacity="0.66"/>`,
            `<rect data-role="photo-shade" width="${SLIDE_WIDTH}" height="${SLIDE_HEIGHT}" fill="url(#night-shade)"/>`,
          ],
        };
      }
      const accent = look.accentText;
      const defs =
        `<radialGradient id="night-glow" cx="0.82" cy="0.16" r="0.62"><stop offset="0" stop-color="${accent}" stop-opacity="0.30"/><stop offset="1" stop-color="${accent}" stop-opacity="0"/></radialGradient>` +
        `<radialGradient id="night-glow-2" cx="0.1" cy="0.92" r="0.55"><stop offset="0" stop-color="${accent}" stop-opacity="0.14"/><stop offset="1" stop-color="${accent}" stop-opacity="0"/></radialGradient>`;
      return {
        defs,
        els: [bg, `<rect data-role="glow" width="${SLIDE_WIDTH}" height="${SLIDE_HEIGHT}" fill="url(#night-glow)"/>`, `<rect data-role="glow" width="${SLIDE_WIDTH}" height="${SLIDE_HEIGHT}" fill="url(#night-glow-2)"/>`],
      };
    }
    case "poster":
      return { defs: "", els: [bg] };
    case "nota":
      return {
        defs: "",
        els: [bg, `<rect data-role="note-card" x="${NOTE.x}" y="${NOTE.y}" width="${NOTE.w}" height="${NOTE.h}" rx="${NOTE.r}" fill="${theme.white}" filter="url(#note-shadow)"/>`],
      };
  }
}

function shadowFilters(theme: Theme, style: Style): string {
  const shadow = (id: string, dy: number, blur: number, opacity: number) =>
    `<filter id="${id}" x="-20%" y="-20%" width="140%" height="160%"><feDropShadow dx="0" dy="${dy}" stdDeviation="${blur}" flood-color="${theme.shadow}" flood-opacity="${opacity}"/></filter>`;
  const base = [shadow("window-shadow", 16, 20, 0.16), shadow("pill-shadow", 6, 8, 0.14), shadow("item-shadow", 8, 11, 0.1)];
  if (style === "nota") base.push(shadow("note-shadow", 18, 26, 0.12));
  if (style === "noche") base[0] = shadow("window-shadow", 20, 28, 0.45);
  return base.join("");
}

/** One 1080x1350 slide: the SVG plus where its content block sits. */
export function layoutSlide(slide: Slide, opts: SlideOptions): SlideLayout {
  const theme = opts.theme ?? DEFAULT_THEME;
  const asked = opts.style ?? DEFAULT_STYLE;
  // foto is drawn by foto.ts in Chrome; without Chrome it falls back to noche, which also lays the photo behind the text.
  const style: Style = asked === "foto" ? "noche" : asked;
  const accent = opts.accent ?? FALLBACK_ACCENT;
  const look = lookFor(style, slide, theme, accent);
  const palette: Palette = { theme, accent, look };
  const content: ContentOptions = { ...palette, keyword: opts.keyword, index: opts.index, ordinal: opts.ordinal, images: opts.images ?? {} };
  const areaH = look.areaBottom - look.areaTop;

  let level = 0;
  let built = buildContent(slide, content, level);
  while ((built.height > areaH || !built.ok) && level < LEVELS - 1) {
    level++;
    built = buildContent(slide, content, level);
  }

  // The block is centered between the header and the footer.
  const top = Math.round((look.areaTop + look.areaBottom) / 2 - built.height / 2);
  const head = header({ ...palette, handle: opts.handle, avatar: opts.avatar });
  const bg = background(theme, look, style === "noche" ? (opts.photo ?? null) : null);

  const svg = [
    `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${SLIDE_WIDTH}" height="${SLIDE_HEIGHT}" viewBox="0 0 ${SLIDE_WIDTH} ${SLIDE_HEIGHT}" data-style="${asked}">`,
    `<defs>${shadowFilters(theme, style)}${head.defs}${bg.defs}</defs>`,
    ...bg.els,
    ...head.els,
    `<g data-role="content" transform="translate(0 ${top})">`,
    ...built.content,
    "</g>",
    ...footer(slide, { ...palette, index: opts.index, total: opts.total }),
    "</svg>",
  ].join("\n");
  return { svg, top, bottom: top + built.height, level };
}

export function slideToSvg(slide: Slide, opts: SlideOptions): string {
  return layoutSlide(slide, opts).svg;
}
