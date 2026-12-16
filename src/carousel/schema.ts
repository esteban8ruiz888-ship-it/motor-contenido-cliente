import { z } from "zod";
import { CtaType } from "../classify/taxonomy.ts";
import { giftFor, type Gifts } from "./config.ts";

export const MIN_SLIDES = 5;
export const MAX_SLIDES = 8;
export const MAX_CHIP_CHARS = 18;
export const MAX_HEADING_CHARS = 70;
export const MAX_BODY_CHARS = 220;
export const MIN_ITEMS = 3;
export const MAX_ITEMS = 6;
export const MAX_ITEM_CHARS = 48;
export const MAX_STAT_VALUE_CHARS = 12;
export const MAX_STAT_LABEL_CHARS = 40;
export const MAX_TEASER_CHARS = 40;
/** The "mándame esta captura" request the model may attach to a carousel. */
export const MAX_CAPTURE_REQUEST_CHARS = 140;
export const MAX_GIFT_TITLE_CHARS = 40;
export const MIN_MESSAGES = 2;
export const MAX_MESSAGES = 4;
export const MAX_CHAT_TITLE_CHARS = 30;
export const MAX_MESSAGE_CHARS = 80;
export const MIN_CARDS = 2;
export const MAX_CARDS = 4;
export const MAX_CARDS_TITLE_CHARS = 34;
export const MAX_CARDS_SUBTITLE_CHARS = 44;
export const MAX_CARD_LABEL_CHARS = 24;
export const MAX_CARD_DETAIL_CHARS = 28;
export const MIN_STEPS = 3;
export const MAX_STEPS = 5;
export const MIN_MISTAKES = 3;
export const MAX_MISTAKES = 5;
export const MIN_COMPARES = 2;
export const MAX_COMPARES = 4;
export const MAX_COMPARE_CHARS = 80;
export const MAX_COMPARE_LABEL_CHARS = 16;
export const MAX_FIX_CHARS = 90;
export const MIN_FLOW_NODES = 3;
export const MAX_FLOW_NODES = 4;
export const MAX_FLOW_LABEL_CHARS = 18;
export const MAX_FLOW_DETAIL_CHARS = 26;
export const MIN_SHEET_COLUMNS = 2;
export const MAX_SHEET_COLUMNS = 3;
export const MIN_SHEET_ROWS = 2;
export const MAX_SHEET_ROWS = 5;
export const MAX_SHEET_TITLE_CHARS = 34;
export const MAX_SHEET_CELL_CHARS = 22;
export const MAX_SCREENSHOT_TITLE_CHARS = 30;
export const MIN_ICONS = 2;
export const MAX_ICONS = 3;
/** venta: a sales carousel aimed at the buyer. */
export const MIN_VENTA_SLIDES = 7;
export const MAX_VENTA_SLIDES = 8;
/** venta: the "cómo funciona" list has exactly this many steps. */
export const VENTA_STEPS = 3;
/** infografia: one image with 4 to 7 short rows. */
export const MIN_INFO_ROWS = 4;
export const MAX_INFO_ROWS = 7;
/** "Tool: concrete use" rows wrap to two lines in the premium page, which auto-fits them. */
export const MAX_INFO_ROW_CHARS = 70;
/** The cta's optional ask for an answer in the comments ("Comenta cuántos mensajes respondes al día"). */
export const MAX_COMMENT_PROMPT_CHARS = 70;
/** foto: little text over the photo. */
export const MAX_FOTO_POINTS = 3;
export const MAX_FOTO_BODY_CHARS = 150;

/** The 3D icons in assets/iconos3d (Microsoft Fluent Emoji, MIT) a premium slide may show, with what each means. */
export const ICON_NAMES = [
  "robot",
  "speech_balloon",
  "money_bag",
  "alarm_clock",
  "office_building",
  "house",
  "mobile_phone",
  "laptop",
  "page_facing_up",
  "clipboard",
  "chart_increasing",
  "rocket",
  "light_bulb",
  "gear",
  "package",
  "magnifying_glass_tilted_left",
  "envelope",
  "shopping_cart",
  "check_mark_button",
  "cross_mark",
  "calendar",
  "hourglass_not_done",
  "key",
  "brain",
] as const;
export type IconName = (typeof ICON_NAMES)[number];

export const ICON_MEANINGS: Readonly<Record<IconName, string>> = {
  robot: "agente de IA, asistente, bot",
  speech_balloon: "mensajes, chat, WhatsApp, preguntas",
  money_bag: "dinero, precios, cuotas, ventas",
  alarm_clock: "tiempo, horas, urgencia",
  office_building: "conjunto, edificio, empresa",
  house: "hogar, residentes, apartamento",
  mobile_phone: "celular, WhatsApp en el teléfono",
  laptop: "software, computador, aplicación",
  page_facing_up: "documento, propuesta, guía, PDF",
  clipboard: "tareas, lista de pendientes, reglamento",
  chart_increasing: "crecimiento, resultados, reportes",
  rocket: "empezar, lanzar, ir rápido",
  light_bulb: "idea, lección, aprendizaje",
  gear: "automatización, proceso, configuración",
  package: "pedidos, inventario, bodega, productos",
  magnifying_glass_tilted_left: "buscar, comparar, revisar",
  envelope: "correo, comunicados, avisos",
  shopping_cart: "compras, tienda, pedidos de clientes",
  check_mark_button: "hecho, aprobado, lo correcto",
  cross_mark: "error, lo que no funciona",
  calendar: "agenda, reservas, fechas",
  hourglass_not_done: "espera, demora, lo que tarda",
  key: "acceso, seguridad, la clave",
  brain: "pensar, memoria, entender",
};

export const isIconName = (name: string): name is IconName => (ICON_NAMES as readonly string[]).includes(name);

/**
 * Narrative structures: the order and kind of slides. `problema_solucion` is the original one. `venta` sells to the
 * buyer; `infografia` is a single-image post (one slide) made on its own schedule, outside the daily rotation.
 */
export const STRUCTURES = ["problema_solucion", "paso_a_paso", "historia", "errores", "antes_despues", "venta", "infografia"] as const;
export const Structure = z.enum(STRUCTURES);
export type Structure = z.infer<typeof Structure>;
/** The structures the daily carousel rotates through. */
export const ROTATION_STRUCTURES: readonly Structure[] = STRUCTURES.filter((s) => s !== "infografia");
export const DEFAULT_STRUCTURE: Structure = "problema_solucion";

/** Visual styles. `claro` is the original look; premium and foto are HTML pages drawn by headless Chrome. */
export const STYLES = ["claro", "noche", "poster", "nota", "premium", "foto"] as const;
export const Style = z.enum(STYLES);
export type Style = z.infer<typeof Style>;
export const DEFAULT_STYLE: Style = "claro";

const text = z.string().trim().min(1, "empty text");

export const SlideKind = z.enum(["cover", "problem", "solution", "list", "proof", "cta", "step", "compare", "mistake", "infographic"]);
export type SlideKind = z.infer<typeof SlideKind>;

/** Slide kinds that may carry a visual. */
export const VISUAL_KINDS: readonly SlideKind[] = ["cover", "problem", "solution", "step"];

/** A WhatsApp-like conversation inside a window. */
export const VisualChatSchema = z.object({
  type: z.literal("chat"),
  title: text.optional(),
  messages: z.array(z.object({ from: z.enum(["in", "out"]), text })),
});
export type VisualChat = z.infer<typeof VisualChatSchema>;

/** A 2-column grid of tiles inside a window. */
export const VisualCardsSchema = z.object({
  type: z.literal("cards"),
  title: text,
  subtitle: text.optional(),
  cards: z.array(z.object({ label: text, detail: text.optional() })),
});
export type VisualCards = z.infer<typeof VisualCardsSchema>;

/** 3 or 4 connected boxes with arrows: how the pieces of an agent talk to each other. */
export const VisualFlowSchema = z.object({
  type: z.literal("flow"),
  title: text.optional(),
  nodes: z.array(z.object({ label: text, detail: text.optional() })),
});
export type VisualFlow = z.infer<typeof VisualFlowSchema>;

/** A small spreadsheet or app table: a header row and a few rows; `highlight` marks one row (zero-based). */
export const VisualSheetSchema = z.object({
  type: z.literal("sheet"),
  title: text,
  columns: z.array(text),
  rows: z.array(z.array(text)),
  highlight: z.number().int().min(0).optional(),
});
export type VisualSheet = z.infer<typeof VisualSheetSchema>;

/** A real capture from brand/capturas, shown in a window frame. */
export const VisualScreenshotSchema = z.object({
  type: z.literal("screenshot"),
  file: text,
  title: text.optional(),
});
export type VisualScreenshot = z.infer<typeof VisualScreenshotSchema>;

/** Premium only: 2 or 3 glossy 3D icon tiles (names from ICON_NAMES, checked by structureProblems). */
export const VisualIconsSchema = z.object({
  type: z.literal("icons"),
  icons: z.array(text),
});
export type VisualIcons = z.infer<typeof VisualIconsSchema>;

export const VisualSchema = z.discriminatedUnion("type", [VisualChatSchema, VisualCardsSchema, VisualFlowSchema, VisualSheetSchema, VisualScreenshotSchema, VisualIconsSchema]);
export type Visual = z.infer<typeof VisualSchema>;

/** The proof stat: a big number with its label. It keeps its own slide field. */
export interface VisualStat {
  value: string;
  label: string;
}

/**
 * Length limits are not enforced here: an over-long slide is reported as `too_dense` by
 * validateCarousel so the model gets one corrective retry.
 */
export const SlideSchema = z.object({
  kind: SlideKind,
  chip: text.optional(),
  /** Words wrapped in *asterisks* are the accent phrase (at most one). */
  heading: text,
  body: text.optional(),
  /** `list` and `infographic` slides only. */
  items: z.array(text).optional(),
  /** `infographic` only: one 3D icon name per row (from ICON_NAMES); without them the rows are numbered. */
  itemIcons: z.array(text).optional(),
  /** `infographic` only: how the rows are drawn. Defaults to ranking. */
  shape: z.enum(["ranking", "checklist", "piramide"]).optional(),
  /** `proof` slides only. */
  stat: z.object({ value: text, label: text }).optional(),
  /** `cover`, `problem`, `solution` and `step` slides only: a window with a chat, cards, a flow, a sheet or a screenshot. */
  visual: VisualSchema.optional(),
  /** `step` only: 1, 2, 3... in order. */
  stepNumber: z.number().int().min(1).optional(),
  /** `compare` only: the two sides of a before/after. Labels default to "Antes" and "Después". */
  compare: z.object({ before: text, after: text, beforeLabel: text.optional(), afterLabel: text.optional() }).optional(),
  /** `mistake` only: what to do instead (the heading is the mistake). */
  fix: text.optional(),
  /** `cta` only (required there when the keyword has a gift): the title of the gift the reader receives. */
  giftTitle: text.optional(),
  /** `cta` only, optional: asks for an answer in the comments, next to the keyword pill ("Comenta cuántos mensajes respondes al día"). */
  commentPrompt: text.optional(),
  /** The bottom line that pulls to the next slide. Every slide except the cta has one. */
  teaser: text.optional(),
});
export type Slide = z.infer<typeof SlideSchema>;

export interface AccentPart {
  text: string;
  accent: boolean;
}

export interface AccentParse {
  parts: AccentPart[];
  /** Number of accent phrases (`*like this*`). */
  count: number;
  /** False when an asterisk is left open. */
  balanced: boolean;
}

/** Splits a heading into plain and accent parts. Asterisks never appear in the parts. */
export function parseAccent(heading: string): AccentParse {
  const parts: AccentPart[] = [];
  const push = (value: string, accent: boolean) => {
    if (value !== "") parts.push({ text: value, accent });
  };
  const re = /\*([^*]+)\*/g;
  let last = 0;
  let count = 0;
  for (const m of heading.matchAll(re)) {
    push(heading.slice(last, m.index), false);
    push(m[1]!, true);
    count++;
    last = m.index + m[0].length;
  }
  const rest = heading.slice(last);
  const balanced = !rest.includes("*");
  push(rest.replaceAll("*", ""), false);
  return { parts, count, balanced };
}

/** The heading as plain text, without the accent asterisks. */
export function plainHeading(heading: string): string {
  return parseAccent(heading)
    .parts.map((p) => p.text)
    .join("");
}

export interface StructureOptions {
  /** Whether the cta must carry a giftTitle. True unless the keyword is known to have no gift. */
  giftRequired?: boolean;
  /** Narrative structure to check against. Defaults to problema_solucion (carousels stored before structures). */
  structure?: Structure;
}

/** Kinds each structure may use; cover and cta are always allowed. */
const ALLOWED_KINDS: Record<Structure, readonly SlideKind[]> = {
  problema_solucion: ["cover", "problem", "solution", "list", "proof", "cta"],
  paso_a_paso: ["cover", "step", "solution", "proof", "cta"],
  historia: ["cover", "problem", "solution", "compare", "proof", "list", "cta"],
  errores: ["cover", "mistake", "problem", "proof", "cta"],
  antes_despues: ["cover", "problem", "compare", "solution", "proof", "cta"],
  venta: ["cover", "compare", "problem", "proof", "mistake", "list", "solution", "cta"],
  infografia: ["infographic"],
};

function countProblem(n: number, min: number, max: number, what: string): string | null {
  return n < min || n > max ? `The carousel has ${n} ${what} slides; it needs ${min} to ${max} ${what} slides.` : null;
}

function narrativeProblems(list: readonly Slide[], structure: Structure): string[] {
  const problems: string[] = [];
  const count = (k: SlideKind) => list.filter((s) => s.kind === k).length;
  const push = (p: string | null) => {
    if (p) problems.push(p);
  };
  switch (structure) {
    case "problema_solucion":
      if (list[1]?.kind !== "problem") problems.push('The second slide must have kind "problem".');
      if (count("solution") === 0) problems.push('At least one slide must have kind "solution".');
      if (count("proof") === 0) problems.push('At least one slide must have kind "proof".');
      break;
    case "paso_a_paso": {
      push(countProblem(count("step"), MIN_STEPS, MAX_STEPS, "step"));
      const numbers = list.filter((s) => s.kind === "step").map((s) => s.stepNumber);
      if (numbers.some((n, i) => n !== i + 1)) {
        problems.push("Step slides need a stepNumber 1, 2, 3... in the order they appear.");
      }
      if (list[1]?.kind !== "step") problems.push('The second slide must have kind "step" (step 1).');
      break;
    }
    case "historia":
      if (list[1]?.kind !== "problem") problems.push('The second slide must have kind "problem".');
      if (count("solution") === 0) problems.push('At least one slide must have kind "solution" (what was done).');
      if (count("compare") === 0) problems.push('At least one slide must have kind "compare" (the before and after).');
      break;
    case "errores":
      push(countProblem(count("mistake"), MIN_MISTAKES, MAX_MISTAKES, "mistake"));
      if (list[1]?.kind !== "mistake" && list[1]?.kind !== "problem") problems.push('The second slide must have kind "mistake" (or "problem").');
      break;
    case "antes_despues":
      push(countProblem(count("compare"), MIN_COMPARES, MAX_COMPARES, "compare"));
      break;
    case "venta": {
      if (list[1]?.kind !== "compare") problems.push('The second slide must have kind "compare" (Antes / Hoy: what used to be needed and what is possible now).');
      for (const k of ["problem", "proof", "mistake", "list"] as const) {
        if (count(k) !== 1) problems.push(`A venta carousel needs exactly one "${k}" slide; it has ${count(k)}.`);
      }
      const steps = list.find((s) => s.kind === "list");
      if (steps && (steps.items?.length ?? 0) !== VENTA_STEPS) problems.push(`The "list" slide of a venta carousel is how it works in simple steps: exactly ${VENTA_STEPS} items.`);
      const at = (k: SlideKind) => list.findIndex((s) => s.kind === k);
      const order = (["problem", "proof", "mistake", "list"] as const).map(at);
      if (order.every((i) => i >= 0) && order.some((i, j) => j > 0 && i < order[j - 1]!)) {
        problems.push('The venta slides go in this order: "problem" (what it costs today), "proof" (a real case), "mistake" (el error de la mayoría), "list" (how it works).');
      }
      break;
    }
    case "infografia": {
      const s = list[0];
      if (s && s.kind !== "infographic") problems.push('The only slide of an infografia must have kind "infographic".');
      if (s?.kind === "infographic") {
        const rows = s.items?.length ?? 0;
        if (rows < MIN_INFO_ROWS || rows > MAX_INFO_ROWS) problems.push(`The infographic has ${rows} rows; it needs ${MIN_INFO_ROWS} to ${MAX_INFO_ROWS} rows (items).`);
        if (s.itemIcons) {
          if (s.itemIcons.length !== rows) problems.push(`The infographic has ${s.itemIcons.length} itemIcons for ${rows} rows; give one icon per row, or none.`);
          const unknown = s.itemIcons.filter((i) => !isIconName(i));
          if (unknown.length > 0) problems.push(`The infographic uses unknown icons (${unknown.join(", ")}); use only: ${ICON_NAMES.join(", ")}.`);
        }
      }
      break;
    }
  }
  const allowed = ALLOWED_KINDS[structure];
  list.forEach((s, i) => {
    if (!allowed.includes(s.kind)) problems.push(`Slide ${i + 1} has kind "${s.kind}", which is not used in a ${structure} carousel (use ${allowed.join(", ")}).`);
  });
  return problems;
}

function visualProblems(s: Slide, n: number): string[] {
  const v = s.visual;
  if (!v) return [];
  if (!VISUAL_KINDS.includes(s.kind)) {
    return [`Slide ${n} has kind "${s.kind}" and a visual; only ${VISUAL_KINDS.join(", ")} slides may have a visual.`];
  }
  const out: string[] = [];
  switch (v.type) {
    case "chat": {
      const count = v.messages.length;
      if (count < MIN_MESSAGES || count > MAX_MESSAGES) out.push(`Slide ${n} chat has ${count} messages; a chat needs ${MIN_MESSAGES} to ${MAX_MESSAGES} messages.`);
      break;
    }
    case "cards": {
      const count = v.cards.length;
      if (count < MIN_CARDS || count > MAX_CARDS) out.push(`Slide ${n} cards visual has ${count} cards; it needs ${MIN_CARDS} to ${MAX_CARDS} cards.`);
      break;
    }
    case "flow": {
      const count = v.nodes.length;
      if (count < MIN_FLOW_NODES || count > MAX_FLOW_NODES) out.push(`Slide ${n} flow has ${count} nodes; it needs ${MIN_FLOW_NODES} to ${MAX_FLOW_NODES} nodes.`);
      break;
    }
    case "sheet": {
      const cols = v.columns.length;
      if (cols < MIN_SHEET_COLUMNS || cols > MAX_SHEET_COLUMNS) out.push(`Slide ${n} sheet has ${cols} columns; it needs ${MIN_SHEET_COLUMNS} to ${MAX_SHEET_COLUMNS} columns.`);
      const rows = v.rows.length;
      if (rows < MIN_SHEET_ROWS || rows > MAX_SHEET_ROWS) out.push(`Slide ${n} sheet has ${rows} rows; it needs ${MIN_SHEET_ROWS} to ${MAX_SHEET_ROWS} rows.`);
      if (v.rows.some((r) => r.length !== cols)) out.push(`Slide ${n} sheet rows need exactly ${cols} cells each, one per column.`);
      if (v.highlight !== undefined && v.highlight >= rows) out.push(`Slide ${n} sheet highlight ${v.highlight} is not a row (rows are numbered from 0).`);
      break;
    }
    case "screenshot":
      break;
    case "icons": {
      const count = v.icons.length;
      if (count < MIN_ICONS || count > MAX_ICONS) out.push(`Slide ${n} icons visual has ${count} icons; it needs ${MIN_ICONS} to ${MAX_ICONS} icons.`);
      const unknown = v.icons.filter((i) => !isIconName(i));
      if (unknown.length > 0) out.push(`Slide ${n} icons visual uses unknown icons (${unknown.join(", ")}); use only: ${ICON_NAMES.join(", ")}.`);
      break;
    }
  }
  return out;
}

/** Structural problems of a slide list (no brand data needed). */
export function structureProblems(list: readonly Slide[], { giftRequired = true, structure = DEFAULT_STRUCTURE }: StructureOptions = {}): string[] {
  const problems: string[] = [];
  const single = structure === "infografia";
  if (single) {
    if (list.length !== 1) problems.push(`An infografia is a single image: it needs exactly 1 slide; it has ${list.length}.`);
  } else {
    const [min, max] = structure === "venta" ? [MIN_VENTA_SLIDES, MAX_VENTA_SLIDES] : [MIN_SLIDES, MAX_SLIDES];
    if (list.length < min || list.length > max) problems.push(`The carousel has ${list.length} slides; it needs ${min} to ${max}.`);
    if (list[0]?.kind !== "cover") problems.push('The first slide must have kind "cover".');
    if (list.at(-1)?.kind !== "cta") problems.push('The last slide must have kind "cta".');
  }
  problems.push(...narrativeProblems(list, structure));

  list.forEach((s, i) => {
    const n = i + 1;
    if (s.commentPrompt !== undefined && s.kind !== "cta") problems.push(`Slide ${n} has a commentPrompt; only the cta may have a commentPrompt.`);
    if (s.kind !== "cta" && s.kind !== "infographic" && !s.teaser) problems.push(`Slide ${n} needs a teaser: every slide except the cta ends with a line that pulls to the next one.`);
    if (s.kind === "list") {
      const count = s.items?.length ?? 0;
      if (count === 0) problems.push(`Slide ${n} has kind "list" but no items; a list needs ${MIN_ITEMS} to ${MAX_ITEMS} items.`);
      else if (count < MIN_ITEMS || count > MAX_ITEMS) problems.push(`Slide ${n} has ${count} items; a list needs ${MIN_ITEMS} to ${MAX_ITEMS} items.`);
    }
    if (s.kind === "cta" && giftRequired && !s.giftTitle) problems.push(`Slide ${n} is the cta and needs a giftTitle: the title of the document the reader receives.`);
    if (s.kind === "step" && !s.visual) problems.push(`Slide ${n} is a step and a step needs a visual that shows it (a chat, cards, a flow, a sheet or a screenshot).`);
    if (s.kind === "compare" && !s.compare) problems.push(`Slide ${n} has kind "compare" and needs compare: { before, after }.`);
    if (s.kind === "mistake" && !s.fix) problems.push(`Slide ${n} is a mistake and needs a fix: what to do instead.`);
    problems.push(...visualProblems(s, n));
    const accent = parseAccent(s.heading);
    if (accent.count > 1) problems.push(`Slide ${n} heading has ${accent.count} accent phrases; use at most one *accent phrase*.`);
    if (!accent.balanced) problems.push(`Slide ${n} heading has an unclosed asterisk; wrap the accent phrase as *like this*.`);
  });
  return problems;
}

const CarouselShape = z.object({
  title: text,
  pillar: text,
  slides: z.array(SlideSchema),
  caption: text,
  ctaType: CtaType,
  /** Comment keyword of the offer; must equal an offer keyword (checked by validateCarousel). */
  keyword: text,
  /** Optional ask to the owner: the real screenshot or video of his systems that would make this carousel better. Empty means none. */
  captureRequest: z
    .string()
    .trim()
    .transform((v) => (v === "" ? undefined : v))
    .optional(),
  /** Narrative structure; absent on carousels stored before structures existed (they are problema_solucion). */
  structure: Structure.optional(),
  /** Visual style; absent means claro. */
  style: Style.optional(),
});
export type Carousel = z.infer<typeof CarouselShape>;

/**
 * The carousel schema for a gifts configuration: the cta's giftTitle is optional only when the keyword has no gift.
 * Without a configuration (`undefined`) the giftTitle is always required. `structure` is the structure that was
 * asked for: the model's answer does not carry it, so it is checked against the request.
 */
export function carouselSchemaFor(gifts?: Gifts, structure?: Structure) {
  return CarouselShape.superRefine((c, ctx) => {
    const giftRequired = gifts === undefined || giftFor(gifts, c.keyword) !== undefined;
    const wanted = structure ?? c.structure ?? DEFAULT_STRUCTURE;
    for (const message of structureProblems(c.slides, { giftRequired, structure: wanted })) ctx.addIssue({ code: "custom", path: ["slides"], message });
  });
}

export const CarouselSchema = carouselSchemaFor();

/**
 * For parsing a model answer: the shape only. The structural rules run in validateCarousel instead, so a structural
 * problem gets the corrective retry prompt like any other validation error, rather than an output-format failure.
 */
export const CarouselAnswerSchema = CarouselShape;
