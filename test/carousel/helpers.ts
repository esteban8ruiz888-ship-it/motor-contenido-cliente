import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Resvg } from "@resvg/resvg-js";
import { afterEach, expect } from "vitest";
import type { Carousel, Slide, Structure, VisualCards, VisualChat, VisualFlow, VisualScreenshot, VisualSheet } from "../../src/carousel/schema.ts";

export { completeKit, lesson, NOW } from "../scripting/helpers.ts";

/** Handy builders for one slide of each kind. */
export const slides = {
  cover: (over: Partial<Slide> = {}): Slide => ({
    kind: "cover",
    chip: "Automatización",
    heading: "El error que *te cuesta horas* cada semana",
    teaser: "Mira lo que pasa en tu día",
    ...over,
  }),
  problem: (over: Partial<Slide> = {}): Slide => ({
    kind: "problem",
    heading: "Respondes lo *mismo* una y otra vez",
    body: "Abres el chat, copias la misma respuesta y sientes que el día se te va en lo repetitivo.",
    teaser: "Y no es culpa tuya",
    ...over,
  }),
  solution: (over: Partial<Slide> = {}): Slide => ({
    kind: "solution",
    heading: "Automatizar no es *reemplazarte*",
    body: "Es dejar que una máquina haga lo repetitivo para que tú atiendas lo que de verdad importa.",
    teaser: "Mira por dónde empezar",
    ...over,
  }),
  list: (over: Partial<Slide> = {}): Slide => ({
    kind: "list",
    heading: "Qué automatizar primero",
    items: ["Las respuestas que repites a diario con ManyChat", "El seguimiento a clientes con Zapier", "Los reportes que armas a mano en Excel"],
    teaser: "Ahora, un caso concreto",
    ...over,
  }),
  proof: (over: Partial<Slide> = {}): Slide => ({
    kind: "proof",
    chip: "Caso real",
    heading: "Esto pasó con una *automatización*",
    stat: { value: "5 horas", label: "ahorradas por semana" },
    teaser: "Y esto es lo que sigue",
    ...over,
  }),
  cta: (over: Partial<Slide> = {}): Slide => ({
    kind: "cta",
    heading: "¿Quieres el *recorrido completo*?",
    giftTitle: "Guía para automatizar",
    body: "Te envío la guía con los pasos para empezar",
    ...over,
  }),
  step: (over: Partial<Slide> = {}): Slide => ({
    kind: "step",
    stepNumber: 1,
    heading: "Conecta tu *WhatsApp* al agente",
    visual: {
      type: "flow",
      nodes: [{ label: "WhatsApp" }, { label: "Agente" }, { label: "Hoja de precios" }],
    },
    teaser: "Sigue el paso dos",
    ...over,
  }),
  compare: (over: Partial<Slide> = {}): Slide => ({
    kind: "compare",
    heading: "Lo que *cambió*",
    compare: { before: "Revisabas cada propuesta a mano", after: "El agente te dice el mejor precio" },
    teaser: "Y esto es lo que aprendí",
    ...over,
  }),
  infographic: (over: Partial<Slide> = {}): Slide => ({
    kind: "infographic",
    chip: "Guárdalo",
    heading: "5 tareas que *un agente* hace por ti",
    shape: "ranking",
    items: ["ManyChat: responder las preguntas de siempre", "Agendar citas con Calendly", "Claude: enviar cotizaciones", "Avisar cuando falta inventario", "Zapier: hacer seguimiento a clientes"],
    ...over,
  }),
  mistake: (over: Partial<Slide> = {}): Slide => ({
    kind: "mistake",
    heading: "Automatizar *todo* de una vez",
    fix: "Empieza por una sola tarea que repitas a diario",
    teaser: "El siguiente es peor",
    ...over,
  }),
};

/** A step slide numbered `n` with the default flow visual. */
export const stepN = (n: number, over: Partial<Slide> = {}): Slide => slides.step({ stepNumber: n, heading: `Haz el *paso* número ${["uno", "dos", "tres", "cuatro", "cinco"][n - 1]}`, ...over });

/** A valid carousel (no gift: keyword CURSO) for each narrative structure. */
export function validCarouselFor(structure: Structure, over: Partial<Carousel> = {}): Carousel {
  const cta = (() => {
    const { giftTitle: _g, ...rest } = slides.cta();
    return rest as Slide;
  })();
  const bodies: Record<Structure, Slide[]> = {
    problema_solucion: [slides.cover(), slides.problem(), slides.solution(), slides.proof()],
    paso_a_paso: [slides.cover({ heading: "Cómo dejar de *comparar precios* en 3 pasos" }), stepN(1), stepN(2), stepN(3)],
    historia: [slides.cover(), slides.problem(), slides.solution(), slides.compare(), slides.solution({ chip: "La lección", heading: "Empieza por *una tarea*" })],
    errores: [slides.cover({ heading: "3 errores al *automatizar*" }), slides.mistake(), slides.mistake({ heading: "Copiar lo que hace *otro*" }), slides.mistake({ heading: "No medir el *resultado*" })],
    antes_despues: [slides.cover(), slides.problem(), slides.compare(), slides.compare({ heading: "Tus *respuestas*", compare: { before: "Respondes lo mismo a mano", after: "El agente responde por ti" } })],
    venta: [
      slides.cover({ heading: "Deja de *perder ventas* por responder tarde" }),
      slides.compare({ heading: "Lo que antes hacía *falta*", compare: { before: "Contratar a alguien solo para el chat", after: "Un agente que responde a toda hora", beforeLabel: "Antes", afterLabel: "Hoy" } }),
      slides.problem({ heading: "Lo que te cuesta *hacerlo a mano*" }),
      slides.proof(),
      slides.mistake({ heading: "Comprar un *bot genérico*", fix: "Un agente hecho con tus precios y tus reglas" }),
      slides.list({ chip: "Cómo funciona", heading: "Así funciona en *3 pasos*", items: ["Me cuentas qué preguntan tus clientes", "Lo conecto a tu WhatsApp", "Responde mientras tú vendes"] }),
    ],
    infografia: [slides.infographic()],
  };
  if (structure === "infografia") {
    return { ...validCarousel(), keyword: "CURSO", structure, style: "premium", caption: "Guárdala para cuando la necesites. Comenta CURSO y te escribo.", slides: bodies.infografia, ...over };
  }
  return { ...validCarousel(), keyword: "CURSO", structure, slides: [...bodies[structure], cta], ...over };
}

/** Handy builders for the window visuals. */
export const visuals = {
  flow: (over: Partial<VisualFlow> = {}): VisualFlow => ({
    type: "flow",
    nodes: [{ label: "WhatsApp", detail: "Llegan las propuestas" }, { label: "Agente" }, { label: "Hoja de precios" }],
    ...over,
  }),
  sheet: (over: Partial<VisualSheet> = {}): VisualSheet => ({
    type: "sheet",
    title: "Propuestas de proveedores",
    columns: ["Proveedor", "Pañales", "Toallitas"],
    rows: [
      ["Proveedor A", "Más caro", "Mejor precio"],
      ["Proveedor B", "Mejor precio", "Más caro"],
      ["Proveedor C", "Sin stock", "Igual"],
    ],
    ...over,
  }),
  screenshot: (over: Partial<VisualScreenshot> = {}): VisualScreenshot => ({ type: "screenshot", file: "panel.png", ...over }),
  chat: (over: Partial<VisualChat> = {}): VisualChat => ({
    type: "chat",
    title: "Asistente del conjunto",
    messages: [
      { from: "in", text: "Hola, ¿hasta qué hora está abierta la piscina?" },
      { from: "out", text: "¡Hola! Hoy está abierta hasta que cierre el horario." },
      { from: "in", text: "Gracias" },
    ],
    ...over,
  }),
  cards: (over: Partial<VisualCards> = {}): VisualCards => ({
    type: "cards",
    title: "Inventario en tiempo real",
    subtitle: "Cotización lista en segundos",
    cards: [
      { label: "Producto A", detail: "Con stock" },
      { label: "Producto B", detail: "Se agota pronto" },
    ],
    ...over,
  }),
};

// ---- tag helpers: read attributes without depending on their order

/** Every opening tag that carries the given data-role, in document order. */
export function tagsOf(svg: string, role: string): string[] {
  return [...svg.matchAll(new RegExp(`<[a-z]+ [^>]*data-role="${role}"[^>]*>`, "g"))].map((m) => m[0]);
}

export function attr(tag: string | undefined, name: string): string | undefined {
  if (!tag) return undefined;
  return new RegExp(`(?:^|\\s)${name}="([^"]*)"`).exec(tag)?.[1];
}

/** Text content of every <text> with the role, tspans flattened. */
export function textsOf(svg: string, role: string): string[] {
  return [...svg.matchAll(new RegExp(`<text [^>]*data-role="${role}"[^>]*>(.*?)</text>`, "g"))].map((m) => m[1]!.replace(/<[^>]+>/g, ""));
}

/**
 * Ink bounding box of the content group alone (header, footer and background left out),
 * measured by resvg, independent from the layout's own bookkeeping.
 */
export function contentBox(svg: string): { y: number; height: number; width: number } {
  const defs = /<defs[\s\S]*?<\/defs>/.exec(svg)?.[0] ?? "";
  const start = svg.indexOf('<g data-role="content"');
  const end = svg.indexOf('<g data-role="footer"');
  expect(start).toBeGreaterThan(-1);
  expect(end).toBeGreaterThan(start);
  const probe = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="1080" height="1350" viewBox="0 0 1080 1350">${defs}${svg.slice(start, end)}</svg>`;
  const box = new Resvg(probe, { font: { loadSystemFonts: true } }).getBBox();
  expect(box).toBeDefined();
  return { y: box!.y, height: box!.height, width: box!.width };
}

export function validCarousel(over: Partial<Carousel> = {}): Carousel {
  return {
    title: "Automatiza lo repetitivo",
    pillar: "herramientas-ia",
    slides: [
      slides.cover(),
      slides.problem(),
      slides.solution(),
      slides.list(),
      slides.proof(),
      slides.solution({ heading: "Empieza *pequeño*", body: "Elige una sola tarea y automatízala esta semana." }),
      slides.cta(),
    ],
    caption: "Desliza y guarda este carrusel para cuando lo necesites.",
    ctaType: "comment_keyword",
    keyword: "CURSO",
    ...over,
  };
}

/**
 * A valid carousel whose cta has no giftTitle: what writeCarousel accepts for a keyword without a gift
 * (the keyword CURSO has none in brand/carrusel.json).
 */
export function validCarouselNoGift(over: Partial<Carousel> = {}): Carousel {
  const base = validCarousel(over);
  const { giftTitle: _gift, ...cta } = base.slides.at(-1)!;
  return { ...base, slides: [...base.slides.slice(0, -1), cta] };
}

/** Same carousel with the slide list replaced. */
export function withSlides(list: Slide[], base: Carousel = validCarousel()): Carousel {
  return { ...base, slides: list };
}

/** Same carousel with one slide replaced. */
export function patchSlide(index: number, slide: Slide, base: Carousel = validCarousel()): Carousel {
  const list = [...base.slides];
  list[index] = slide;
  return withSlides(list, base);
}

/** Registers a temp dir factory that is removed after each test. */
export function useTempDirs(): () => Promise<string> {
  const dirs: string[] = [];
  afterEach(async () => {
    await Promise.all(dirs.splice(0).map((d) => rm(d, { recursive: true, force: true })));
  });
  return async () => {
    const d = await mkdtemp(join(tmpdir(), "carousel-test-"));
    dirs.push(d);
    return d;
  };
}

/**
 * Rough line-count estimate from a flat average glyph width (fraction of the font size).
 * Independent of the layout's own wrapping, so it works as a sanity bound.
 */
export function estimateLines(text: string, fontSize: number, maxWidth: number, avgGlyph = 0.62): number {
  return Math.max(1, Math.ceil((text.length * fontSize * avgGlyph) / maxWidth));
}

/** Measuring loads the system fonts every time, so identical probes are measured once. */
const probeCache = new Map<string, { width: number }>();

/** Number of <text> lines with the given data-role and the font size they use (0 when absent). */
export function linesOf(svg: string, role: string): { count: number; size: number } {
  const found = [...svg.matchAll(new RegExp(`<text [^>]*data-role="${role}"[^>]*>`, "g"))];
  const size = Number(/font-size="(\d+(?:\.\d+)?)"/.exec(found[0]?.[0] ?? "")?.[1] ?? 0);
  return { count: found.length, size };
}

/**
 * Asserts that no text overflows. Every <text> element carries data-maxw (the width it may use);
 * each one is re-rendered alone with resvg and its real bounding box must fit.
 */
export function expectNoOverflow(svg: string): void {
  const texts = [...svg.matchAll(/<text ([^>]*)>(.*?)<\/text>/g)];
  expect(texts.length).toBeGreaterThan(0);
  for (const [, attrs, inner] of texts) {
    const maxw = Number(/data-maxw="(\d+(?:\.\d+)?)"/.exec(attrs!)?.[1]);
    const role = /data-role="([^"]+)"/.exec(attrs!)?.[1] ?? "";
    const size = Number(/font-size="(\d+(?:\.\d+)?)"/.exec(attrs!)?.[1]);
    expect(Number.isFinite(maxw), `text without data-maxw: ${attrs}`).toBe(true);
    const own = attrs!.replace(/\s(x|y|text-anchor)="[^"]*"/g, "");
    const probe = `<svg xmlns="http://www.w3.org/2000/svg" width="3000" height="400" viewBox="0 0 3000 400"><text ${own} x="0" y="200">${inner}</text></svg>`;
    let box = probeCache.get(probe);
    if (!box) {
      box = new Resvg(probe, { font: { loadSystemFonts: true } }).getBBox();
      if (box) probeCache.set(probe, box);
    }
    expect(box, `no bbox for ${role}`).toBeDefined();
    expect(box!.width, `"${inner}" (${role}, ${size}px) is ${box!.width}px wide, limit ${maxw}`).toBeLessThanOrEqual(maxw);
  }
}

/** A 1x1 transparent PNG, base64. */
export const TINY_PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
