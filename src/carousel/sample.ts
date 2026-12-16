import { join } from "node:path";
import { loadRenderConfig } from "./config.ts";
import type { Screenshot } from "./chrome.ts";
import { renderCarousel, type RenderedCarousel } from "./render.ts";
import type { Carousel } from "./schema.ts";

/**
 * Obvious placeholder carousel used to check the renderer without any LLM call.
 * It follows the approved narrative (cover, problem, solution, list, proof, solution, cta) but never goes
 * through the brand validation: it has no real-looking numbers and its stat is a clearly fake placeholder.
 */
export const SAMPLE_CAROUSEL: Carousel = {
  title: "Agentes de IA para tu conjunto",
  pillar: "ia-propiedad-horizontal",
  slides: [
    {
      kind: "cover",
      chip: "Administradores",
      heading: "Cómo un agente de IA atiende a tus *residentes*",
      visual: {
        type: "chat",
        title: "Asistente del conjunto",
        messages: [
          { from: "in", text: "Hola, ¿hasta qué hora está abierta la piscina hoy?" },
          { from: "out", text: "¡Hola! Hoy está abierta hasta que termine el horario del conjunto." },
          { from: "in", text: "Gracias" },
        ],
      },
      teaser: "Mira cómo funciona",
    },
    {
      kind: "problem",
      heading: "Le respondes lo *mismo* a cada residente, todos los días",
      body: "Abres el chat, repites la misma respuesta y al final del día sientes que la administración se te fue en lo repetitivo.",
      teaser: "Y no es culpa tuya",
    },
    {
      kind: "solution",
      heading: "Un agente no es un chat: responde con *datos reales*",
      visual: {
        type: "cards",
        title: "Preguntas de los residentes",
        subtitle: "Respuestas listas al instante",
        cards: [
          { label: "Ejemplo A", detail: "Resuelto solo" },
          { label: "Ejemplo B", detail: "Resuelto solo" },
          { label: "Ejemplo C", detail: "Pasa a una persona" },
          { label: "Ejemplo D", detail: "Resuelto solo" },
        ],
      },
      teaser: "Empieza por estas tareas",
    },
    {
      kind: "list",
      heading: "Tareas que *sí* puedes delegar hoy",
      items: [
        "Responder las preguntas que repites cada día",
        "Avisar de reuniones y comunicados a todos",
        "Ordenar las solicitudes por prioridad",
        "Resumir lo que pasó en la semana",
      ],
      teaser: "Mira un caso de ejemplo",
    },
    {
      kind: "proof",
      chip: "Caso de ejemplo",
      heading: "Lo que pasó al *automatizar* una sola tarea",
      stat: { value: "X horas", label: "ejemplo" },
      teaser: "Ahora, cómo replicarlo",
    },
    {
      kind: "solution",
      heading: "Empieza *pequeño* y mide el resultado",
      body: "Elige una sola tarea, automatízala esta semana y revisa cuánto tiempo te devuelve antes de pasar a la siguiente.",
      teaser: "Falta un último paso",
    },
    {
      kind: "cta",
      heading: "¿Quieres la *guía* para empezar?",
      giftTitle: "Guía de ejemplo para empezar",
      body: "Te envío la guía con las tareas que puedes delegar a un agente de IA esta semana.",
    },
  ],
  caption: "Texto de relleno para el pie de la publicación.",
  ctaType: "comment_keyword",
  keyword: "PH",
};

/** The sample as if it belonged to another pillar, so its accent color can be compared. */
export function sampleFor(pillar: string): Carousel {
  return { ...SAMPLE_CAROUSEL, pillar };
}

export interface RenderSampleArgs {
  /** Render the sample with this pillar's accent into `sample-<pillar>`; without it, the default sample into `sample`. */
  pillar?: string;
  /** Folder that holds the sample folders. Defaults to `out/carousels`. */
  outRoot?: string;
  /** Brand folder with carrusel.json and fonts/. Defaults to `brand`. */
  brandDir?: string;
}

/** Renders the placeholder carousel without calling any model. */
export async function renderSample(args: RenderSampleArgs = {}): Promise<RenderedCarousel & { outDir: string }> {
  const look = await loadRenderConfig(args.brandDir ?? "brand");
  if (args.pillar !== undefined && !(args.pillar in look.accents)) {
    throw new Error(`El pilar "${args.pillar}" no tiene color de acento. Pilares con color: ${Object.keys(look.accents).join(", ")}.`);
  }
  const outDir = join(args.outRoot ?? "out/carousels", args.pillar === undefined ? "sample" : `sample-${args.pillar}`);
  const carousel = args.pillar === undefined ? SAMPLE_CAROUSEL : sampleFor(args.pillar);
  const rendered = await renderCarousel(carousel, outDir, {
    handle: look.handle,
    avatar: look.avatar,
    topicMaxChars: look.topicMaxChars,
    accents: look.accents,
    fontsDir: look.fontsDir,
  });
  return { ...rendered, outDir };
}

/* ---------------------------------------------------------------- format samples (structure × style) */

const PH_GIFT_TITLE = "Tareas que un agente de IA le quita a un administrador";
const PH_GIFT_BODY = "La guía en PDF con las tareas que puedes delegar, lo que no, y cómo empezar en 3 pasos.";
const AGENTE_GIFT_TITLE = "Las 7 tareas que un agente de IA puede hacer por ti";
const SOFTWARE_GIFT_TITLE = "¿Comprar una herramienta o construir la tuya?";

/** The pañalera story, told once and drawn in two looks (with and without a photo). */
const HISTORIA_PANALERA: Carousel = {
  title: "La pañalera que comparaba precios a mano",
  pillar: "construir-con-ia",
  structure: "historia",
  style: "noche",
  slides: [
    {
      kind: "cover",
      chip: "Caso pañalera",
      heading: "Una pañalera y *15 proveedores* escribiéndole por WhatsApp",
      teaser: "Mira lo que le pasaba",
    },
    {
      kind: "problem",
      chip: "El problema",
      heading: "Revisar *propuesta por propuesta* para saber quién vende más barato",
      body: "Cada proveedor manda su lista a su manera. Compararlas una por una se comía horas del día.",
      teaser: "Entonces construí esto",
    },
    {
      kind: "solution",
      chip: "Lo que hicimos",
      heading: "Un agente que *lee y compara* cada propuesta",
      visual: {
        type: "flow",
        nodes: [
          { label: "15 proveedores", detail: "Escriben por WhatsApp" },
          { label: "Agente de IA", detail: "Compara las propuestas" },
          { label: "Bodega", detail: "Pide al mejor precio" },
        ],
      },
      teaser: "El antes y el después",
    },
    {
      kind: "compare",
      heading: "Lo que *cambió*",
      compare: {
        before: "Abrir cada chat y anotar los precios a mano",
        after: "Un mensaje con el mejor precio de cada producto que falta",
      },
      teaser: "Y la lección",
    },
    {
      kind: "solution",
      chip: "La lección",
      heading: "Automatiza primero *la tarea que más odias*",
      body: "No empieces por lo más vistoso. Empieza por lo que repites y te quita el día.",
      teaser: "¿Cuál sería la tuya?",
    },
    {
      kind: "cta",
      giftTitle: AGENTE_GIFT_TITLE,
      heading: "¿Qué tarea te quita *el día* a ti?",
      body: "Escríbeme y te digo si se puede automatizar.",
    },
  ],
  caption: "Así un agente de IA le ahorra a una pañalera revisar propuesta por propuesta.",
  ctaType: "comment_keyword",
  keyword: "AGENTE",
};

/** The pañalera story in the premium look: icon tiles, overlapping windows and, with a photo, dark photo slides. */
const HISTORIA_PANALERA_PREMIUM: Carousel = {
  ...HISTORIA_PANALERA,
  style: "premium",
  slides: [
    {
      kind: "cover",
      chip: "Caso pañalera",
      heading: "Una pañalera y *15 proveedores* escribiéndole por WhatsApp",
      visual: { type: "icons", icons: ["shopping_cart", "robot", "speech_balloon"] },
      teaser: "Mira lo que le pasaba",
    },
    {
      kind: "problem",
      chip: "El problema",
      heading: "Revisar *propuesta por propuesta* para saber quién vende más barato",
      body: "Cada proveedor manda su lista a su manera. Compararlas una por una se comía horas del día.",
      teaser: "Entonces construí esto",
    },
    {
      kind: "solution",
      chip: "Lo que hicimos",
      heading: "Un agente que *lee y compara* cada propuesta",
      visual: {
        type: "flow",
        nodes: [
          { label: "15 proveedores", detail: "Escriben por WhatsApp" },
          { label: "Agente de IA", detail: "Compara las propuestas" },
          { label: "Bodega", detail: "Pide al mejor precio" },
        ],
      },
      teaser: "El antes y el después",
    },
    {
      kind: "compare",
      heading: "Lo que *cambió*",
      compare: {
        before: "Abrir cada chat y anotar los precios a mano",
        after: "Un mensaje con el mejor precio de cada producto que falta",
      },
      teaser: "Y la lección",
    },
    {
      kind: "solution",
      chip: "La lección",
      heading: "Un buen agente *no hace todo*.",
      body: "Resuelve la tarea que más tiempo te quita. Empieza por una sola.",
      teaser: "¿Cuál sería la tuya?",
    },
    {
      kind: "cta",
      giftTitle: AGENTE_GIFT_TITLE,
      heading: "¿Qué tarea te quita *el día* a ti?",
      body: "Escríbeme y te digo si se puede automatizar.",
    },
  ],
};

/** The sales carousel for the buyer: what the business stops losing, Antes / Hoy, the cost, a real case, the usual mistake, 3 steps. */
const VENTA_SLIDES: Carousel["slides"] = [
  {
    kind: "cover",
    chip: "Para tu negocio",
    heading: "Deja de *perder clientes* por responder tarde",
    visual: { type: "icons", icons: ["mobile_phone", "robot", "money_bag"] },
    teaser: "Mira lo que cambió",
  },
  {
    kind: "compare",
    heading: "Lo que antes *costaba un empleado*",
    compare: {
      before: "Una persona pegada al WhatsApp todo el día",
      after: "Un agente que responde 24/7 con tus precios",
      beforeLabel: "Antes",
      afterLabel: "Hoy",
    },
    teaser: "¿Y hoy qué te cuesta?",
  },
  {
    kind: "problem",
    chip: "Lo que pierdes",
    heading: "Cada mensaje sin responder es *una venta que se va*",
    body: "El cliente pregunta, espera y le compra al que contestó primero. Y tú ni te enteras.",
    teaser: "Mira un caso",
  },
  {
    kind: "proof",
    chip: "Caso cloro",
    heading: "Una empresa de cloro que *atiende 24/7*",
    body: "Construí dos agentes de IA: uno atiende a sus clientes por WhatsApp 24/7 y el otro genera cotizaciones en tiempo real.",
    teaser: "Pero ojo con esto",
  },
  {
    kind: "mistake",
    heading: "Comprar un *bot genérico* que no conoce tu negocio",
    fix: "Un agente hecho con tus precios, tu inventario y tus reglas",
    teaser: "Así se hace bien",
  },
  {
    kind: "list",
    chip: "Cómo funciona",
    heading: "Así funciona en *3 pasos*",
    items: ["Me cuentas qué te preguntan tus clientes", "Lo conecto a tu WhatsApp y tus precios", "Responde y cotiza mientras tú vendes"],
    teaser: "Te cuento cómo empezar",
  },
  {
    kind: "cta",
    giftTitle: AGENTE_GIFT_TITLE,
    heading: "¿Lo quieres *en tu negocio*?",
    body: "Escríbeme y te digo qué tareas puede hacer por ti.",
    commentPrompt: "Comenta cuántos mensajes respondes al día",
  },
];

const VENTA: Carousel = {
  title: "Deja de perder clientes por responder tarde",
  pillar: "automatizacion",
  structure: "venta",
  style: "premium",
  slides: VENTA_SLIDES,
  caption: "Si tus clientes esperan respuesta, ya los estás perdiendo. Comenta AGENTE y te cuento cómo sería en tu negocio.",
  ctaType: "comment_keyword",
  keyword: "AGENTE",
};

const INFOGRAFIA: Carousel = {
  title: "5 tareas que tu negocio puede dejar de hacer a mano",
  pillar: "automatizacion",
  structure: "infografia",
  style: "premium",
  slides: [
    {
      kind: "infographic",
      chip: "Guía rápida",
      heading: "5 tareas que tu negocio puede *dejar de hacer a mano*",
      body: "Empieza por la que más tiempo te quita.",
      shape: "ranking",
      items: [
        "ManyChat: responde las preguntas de siempre",
        "Claude: arma tus cotizaciones en minutos",
        "Calendly: agenda citas y reservas sola",
        "Zapier: avisa cuando se acaba un producto",
        "ChatGPT: compara precios de proveedores",
      ],
      itemIcons: ["speech_balloon", "money_bag", "calendar", "package", "magnifying_glass_tilted_left"],
    },
  ],
  caption: "Guárdala y empieza por la primera. Comenta AGENTE y te digo cuál automatizar primero en tu negocio.",
  ctaType: "comment_keyword",
  keyword: "AGENTE",
};

export interface FormatSample {
  /** Folder name under muestras/. */
  name: string;
  carousel: Carousel;
}

/**
 * Hand-written carousels, one per structure × style pair worth reviewing. They use only numbers from
 * brand/proof.md and the real gifts (PH, AGENTE, SOFTWARE), so they pass the brand validation like a generated carousel would.
 */
export const FORMAT_SAMPLES: readonly FormatSample[] = [
  { name: "venta-premium", carousel: VENTA },
  { name: "venta-foto", carousel: { ...VENTA, style: "foto" } },
  { name: "historia-foto", carousel: { ...HISTORIA_PANALERA, style: "foto" } },
  { name: "infografia-premium", carousel: INFOGRAFIA },
  {
    name: "paso_a_paso-claro",
    carousel: {
      title: "Cómo dejar de comparar precios a mano",
      pillar: "automatizacion",
      structure: "paso_a_paso",
      style: "claro",
      slides: [
        {
          kind: "cover",
          chip: "Paso a paso",
          heading: "Cómo dejar de comparar *15 proveedores* a mano en 3 pasos",
          visual: {
            type: "chat",
            title: "Proveedores",
            messages: [
              { from: "in", text: "Buenos días, le comparto la lista de precios de esta semana" },
              { from: "out", text: "Recibida. Ya la sumé a la comparación." },
            ],
          },
          teaser: "Así lo armé para una pañalera",
        },
        {
          kind: "step",
          stepNumber: 1,
          heading: "Recibe todas las propuestas en *un solo WhatsApp*",
          visual: {
            type: "chat",
            title: "WhatsApp de compras",
            messages: [
              { from: "in", text: "Hola, te paso la lista de precios de esta semana" },
              { from: "in", text: "Buenos días, ¿qué te falta en bodega?" },
              { from: "out", text: "Recibido. Lo sumo a la comparación de hoy." },
            ],
          },
          teaser: "Ahora entra el agente",
        },
        {
          kind: "step",
          stepNumber: 2,
          heading: "El agente *lee cada propuesta* por ti",
          visual: {
            type: "flow",
            nodes: [
              { label: "WhatsApp", detail: "Llegan las propuestas" },
              { label: "Agente de IA", detail: "Lee y compara" },
              { label: "Hoja de precios", detail: "Mejor precio por producto" },
            ],
          },
          teaser: "Fíjate en esto",
        },
        {
          kind: "step",
          stepNumber: 3,
          heading: "Tú solo miras *el mejor precio*",
          visual: {
            type: "sheet",
            title: "Lo que falta en bodega",
            columns: ["Producto", "Proveedor", "Precio"],
            rows: [
              ["Pañales etapa 3", "Proveedor B", "El mejor"],
              ["Toallitas húmedas", "Proveedor A", "El mejor"],
              ["Crema antipañalitis", "Proveedor D", "El mejor"],
              ["Pañitos de tela", "Proveedor C", "Igual en dos"],
            ],
            highlight: 0,
          },
          teaser: "Esto ya funciona",
        },
        {
          kind: "proof",
          chip: "Caso pañalera",
          heading: "Una pañalera ya compara *sin abrir cada chat*",
          stat: { value: "15", label: "proveedores comparados por WhatsApp" },
          teaser: "Te cuento cómo empezar",
        },
        {
          kind: "cta",
          giftTitle: AGENTE_GIFT_TITLE,
          heading: "¿Lo quieres *para tu negocio*?",
          body: "Escríbeme y te cuento cómo armarlo con tus proveedores.",
        },
      ],
      caption: "Tres pasos para que un agente de IA compare las propuestas de tus proveedores por ti.",
      ctaType: "comment_keyword",
      keyword: "AGENTE",
    },
  },
  {
    name: "paso_a_paso-noche",
    carousel: {
      title: "Cómo responder a tus residentes sin vivir pegado al celular",
      pillar: "ia-propiedad-horizontal",
      structure: "paso_a_paso",
      style: "noche",
      slides: [
        {
          kind: "cover",
          chip: "Administradores",
          heading: "Cómo dejar de responder *lo mismo* a tus residentes en 3 pasos",
          teaser: "Paso uno, sin código",
        },
        {
          kind: "step",
          stepNumber: 1,
          heading: "Junta las preguntas que *más te repiten*",
          visual: {
            type: "cards",
            title: "Lo que más preguntan",
            subtitle: "Ejemplos típicos de un conjunto",
            cards: [
              { label: "Horario de la piscina", detail: "Todos los días" },
              { label: "Cuota de administración", detail: "Cada mes" },
              { label: "Reservar el salón", detail: "Cada semana" },
              { label: "Paquetes en portería", detail: "Todo el día" },
            ],
          },
          teaser: "Fíjate en esto",
        },
        {
          kind: "step",
          stepNumber: 2,
          heading: "Dale esas respuestas *a tu agente*",
          visual: {
            type: "flow",
            nodes: [
              { label: "Reglamento", detail: "Horarios, cuotas y normas" },
              { label: "Agente de IA", detail: "Aprende tus respuestas" },
              { label: "WhatsApp", detail: "Responde a los residentes" },
            ],
          },
          teaser: "Y deja que trabaje",
        },
        {
          kind: "step",
          stepNumber: 3,
          heading: "Deja que responda *por ti*",
          visual: {
            type: "chat",
            title: "Conjunto · Residentes",
            messages: [
              { from: "in", text: "Buenas, ¿hasta qué hora está abierta la piscina?" },
              { from: "out", text: "¡Hola! Te comparto el horario que dice el reglamento." },
              { from: "in", text: "Gracias. ¿Y cómo reservo el salón?" },
              { from: "out", text: "Te envío el formulario para reservarlo ahora." },
            ],
          },
          teaser: "Esto ya está en uso",
        },
        {
          kind: "proof",
          chip: "En uso hoy",
          heading: "Ya lo usan *15 administradores*",
          stat: { value: "45", label: "conjuntos atendidos por el agente" },
          teaser: "Te paso la guía completa",
        },
        {
          kind: "cta",
          heading: "¿Quieres la guía para *empezar hoy*?",
          giftTitle: PH_GIFT_TITLE,
          body: PH_GIFT_BODY,
        },
      ],
      caption: "Tres pasos para que un agente de IA responda las preguntas de siempre en tu conjunto.",
      ctaType: "comment_keyword",
      keyword: "PH",
    },
  },
  { name: "historia-noche", carousel: HISTORIA_PANALERA },
  { name: "historia-premium", carousel: HISTORIA_PANALERA_PREMIUM },
  {
    name: "paso_a_paso-premium",
    carousel: {
      title: "Cómo dejar de comparar precios a mano con un agente",
      pillar: "automatizacion",
      structure: "paso_a_paso",
      style: "premium",
      slides: [
        {
          kind: "cover",
          chip: "Nuevo",
          heading: "Cómo dejar de comparar precios *a mano* con un agente de IA",
          visual: { type: "icons", icons: ["speech_balloon", "robot", "money_bag"] },
          teaser: "Así lo armé para una pañalera",
        },
        {
          kind: "step",
          stepNumber: 1,
          heading: "Tus proveedores te escriben *por WhatsApp*, como siempre",
          visual: {
            type: "chat",
            title: "WhatsApp de compras",
            messages: [
              { from: "in", text: "Hola, te paso la lista de precios de esta semana" },
              { from: "in", text: "Pañales etapa 3: precio especial por caja" },
              { from: "out", text: "Recibido. Lo sumo a la comparación de hoy." },
            ],
          },
          teaser: "Ahora entra el agente",
        },
        {
          kind: "step",
          stepNumber: 2,
          heading: "El agente *lee cada propuesta* por ti",
          visual: {
            type: "flow",
            nodes: [
              { label: "WhatsApp", detail: "Llegan las propuestas" },
              { label: "Agente de IA", detail: "Lee y compara" },
              { label: "Hoja de precios", detail: "Mejor precio por producto" },
            ],
          },
          teaser: "Fíjate en el resultado",
        },
        {
          kind: "step",
          stepNumber: 3,
          heading: "Tú solo miras *el mejor precio*",
          visual: {
            type: "sheet",
            title: "Lo que falta en bodega",
            columns: ["Producto", "Proveedor", "Precio"],
            rows: [
              ["Pañales etapa 3", "Proveedor B", "El mejor"],
              ["Toallitas húmedas", "Proveedor A", "El mejor"],
              ["Crema antipañalitis", "Proveedor D", "El mejor"],
            ],
            highlight: 0,
          },
          teaser: "Esto ya funciona",
        },
        {
          kind: "proof",
          chip: "Caso pañalera",
          heading: "Una pañalera ya compara *sin abrir cada chat*",
          stat: { value: "15", label: "proveedores comparados por WhatsApp" },
          teaser: "Te cuento cómo empezar",
        },
        {
          kind: "cta",
          giftTitle: AGENTE_GIFT_TITLE,
          heading: "¿Lo quieres *para tu negocio*?",
          body: "Escríbeme y te cuento cómo armarlo con tus proveedores.",
        },
      ],
      caption: "Tres pasos para que un agente de IA compare las propuestas de tus proveedores por ti.",
      ctaType: "comment_keyword",
      keyword: "AGENTE",
    },
  },
  {
    name: "problema_solucion-premium",
    carousel: {
      title: "Un agente de IA para tu conjunto",
      pillar: "ia-propiedad-horizontal",
      structure: "problema_solucion",
      style: "premium",
      slides: [
        {
          kind: "cover",
          chip: "Administradores",
          heading: "Cómo un agente de IA atiende a *tus residentes* por ti",
          visual: { type: "icons", icons: ["office_building", "robot", "speech_balloon"] },
          teaser: "Te pasa esto, ¿cierto?",
        },
        {
          kind: "problem",
          heading: "Respondes lo *mismo* a cada residente, todos los días",
          body: "Abres el chat, repites el horario de la piscina y al final del día la administración se te fue en lo repetitivo.",
          teaser: "No es culpa tuya",
        },
        {
          kind: "solution",
          heading: "Un agente responde *con tu reglamento*",
          visual: {
            type: "chat",
            title: "Conjunto · Residentes",
            messages: [
              { from: "in", text: "Buenas, ¿hasta qué hora está abierta la piscina?" },
              { from: "out", text: "¡Hola! Te comparto el horario que dice el reglamento." },
              { from: "in", text: "Gracias. ¿Y cómo reservo el salón?" },
              { from: "out", text: "Te envío el formulario para reservarlo ahora." },
            ],
          },
          teaser: "¿Qué más puede hacer?",
        },
        {
          kind: "list",
          heading: "Lo que *sí* puedes delegar hoy",
          items: [
            "Responder las preguntas de siempre",
            "Recibir las reservas del salón",
            "Enviar los comunicados a todos",
          ],
          teaser: "Esto ya está en uso",
        },
        {
          kind: "proof",
          chip: "En uso hoy",
          heading: "Ya lo usan *15 administradores*",
          stat: { value: "45", label: "conjuntos atendidos por el agente" },
          teaser: "Te paso la guía",
        },
        {
          kind: "cta",
          heading: "¿Quieres la guía para *empezar hoy*?",
          giftTitle: PH_GIFT_TITLE,
          body: PH_GIFT_BODY,
        },
      ],
      caption: "Así un agente de IA responde a tus residentes con tu reglamento, sin que vivas pegado al celular.",
      ctaType: "comment_keyword",
      keyword: "PH",
    },
  },
  {
    name: "errores-nota",
    carousel: {
      title: "3 errores al automatizar con IA",
      pillar: "automatizacion",
      structure: "errores",
      style: "nota",
      slides: [
        {
          kind: "cover",
          chip: "Automatización",
          heading: "3 errores que hacen que tu *agente de IA* no sirva",
          teaser: "El primero es el más común",
        },
        {
          kind: "mistake",
          heading: "Querer *automatizar todo* de una vez",
          fix: "Empieza por una sola tarea que repites todos los días.",
          teaser: "El segundo cuesta más",
        },
        {
          kind: "mistake",
          heading: "Usar un chat genérico *sin tus datos*",
          fix: "Conecta el agente a tus precios, tu inventario y tus reglas.",
          teaser: "El tercero no se nota",
        },
        {
          kind: "mistake",
          heading: "No medir *cuánto tiempo* te devuelve",
          fix: "Antes de empezar, anota cuánto te toma hoy esa tarea.",
          teaser: "Así lo hago yo",
        },
        {
          kind: "proof",
          heading: "Así trabajan *mis agentes* hoy",
          body: "Para una empresa de cloro para piscinas, un agente atiende a sus clientes por WhatsApp 24/7 y otro ayuda a su equipo a cotizar en tiempo real.",
          teaser: "¿Armamos el tuyo?",
        },
        {
          kind: "cta",
          giftTitle: AGENTE_GIFT_TITLE,
          heading: "¿Quieres uno *que sí te sirva*?",
          body: "Escríbeme y revisamos juntos qué tarea automatizar primero.",
        },
      ],
      caption: "Tres errores que veo cuando alguien quiere automatizar su negocio con IA, y qué hacer en su lugar.",
      ctaType: "comment_keyword",
      keyword: "AGENTE",
    },
  },
  {
    name: "antes_despues-poster",
    carousel: {
      title: "Administrar un conjunto antes y después de un agente",
      pillar: "ia-propiedad-horizontal",
      structure: "antes_despues",
      style: "poster",
      slides: [
        {
          kind: "cover",
          chip: "Administradores",
          heading: "Tu conjunto antes y después de *un agente de IA*",
          teaser: "Desliza y compara",
        },
        {
          kind: "problem",
          heading: "Tu WhatsApp *no para* de sonar",
          body: "Residentes, proveedores y el consejo escribiéndote a la vez, todos con algo urgente.",
          teaser: "Mira la diferencia",
        },
        {
          kind: "compare",
          heading: "Las *preguntas* de siempre",
          compare: {
            before: "Respondes a mano el horario de la piscina, otra vez",
            after: "El agente responde al instante con el reglamento",
          },
          teaser: "Ahora las reservas",
        },
        {
          kind: "compare",
          heading: "Las *reservas*",
          compare: {
            before: "Anotas en un cuaderno quién reservó el salón",
            after: "El residente reserva por WhatsApp y tú ves la lista",
          },
          teaser: "Y los comunicados",
        },
        {
          kind: "compare",
          heading: "Los *comunicados*",
          compare: {
            before: "Copias y pegas el mismo aviso en cada grupo",
            after: "Lo escribes una vez y el agente lo envía a todos",
          },
          teaser: "Esto ya está en uso",
        },
        {
          kind: "proof",
          heading: "Hoy lo usan *15 administradores*",
          stat: { value: "45", label: "conjuntos con el agente" },
          teaser: "Te paso la guía",
        },
        {
          kind: "cta",
          heading: "¿Quieres la guía *para empezar*?",
          giftTitle: PH_GIFT_TITLE,
          body: PH_GIFT_BODY,
        },
      ],
      caption: "Así cambia el día de un administrador cuando un agente de IA atiende lo repetitivo.",
      ctaType: "comment_keyword",
      keyword: "PH",
    },
  },
  {
    name: "problema_solucion-poster",
    carousel: {
      title: "Cuándo pedir software a la medida",
      pillar: "software-a-la-medida",
      structure: "problema_solucion",
      style: "poster",
      slides: [
        {
          kind: "cover",
          chip: "Emprendedores",
          heading: "Tu negocio no cabe en *un Excel más*",
          teaser: "Te pasa esto, ¿cierto?",
        },
        {
          kind: "problem",
          heading: "Tienes *cinco hojas* para una sola tarea",
          body: "Una para pedidos, otra para inventario, otra para clientes. Y ninguna habla con la otra.",
          teaser: "No es desorden tuyo",
        },
        {
          kind: "solution",
          heading: "El software se hace *a tu medida*, no al revés",
          visual: {
            type: "sheet",
            title: "Tus pedidos en un solo lugar",
            columns: ["Pedido", "Cliente", "Estado"],
            rows: [
              ["Pedido de hoy", "Cliente A", "Listo"],
              ["Pedido de ayer", "Cliente B", "Falta stock"],
              ["Pedido nuevo", "Cliente C", "Cotizado"],
            ],
            highlight: 1,
          },
          teaser: "¿Cuándo lo necesitas?",
        },
        {
          kind: "list",
          heading: "Señales de que *ya lo necesitas*",
          items: [
            "Copias datos de una hoja a otra cada día",
            "Tu equipo pregunta lo mismo por WhatsApp",
            "Sabes qué falta en bodega cuando ya faltó",
          ],
          teaser: "Lo he hecho antes",
        },
        {
          kind: "proof",
          heading: "Software para negocios como *el tuyo*",
          stat: { value: "+40", label: "proyectos entregados en 5 años" },
          teaser: "¿Hablamos del tuyo?",
        },
        {
          kind: "cta",
          giftTitle: SOFTWARE_GIFT_TITLE,
          heading: "¿Armamos *el tuyo*?",
          body: "Escríbeme y me cuentas qué tarea quieres resolver primero.",
        },
      ],
      caption: "Si tu negocio vive en cinco hojas de Excel, quizá ya es hora de un software a tu medida.",
      ctaType: "comment_keyword",
      keyword: "SOFTWARE",
    },
  },
];

export interface RenderFormatSamplesArgs {
  /** Folder that holds `muestras/`. Defaults to `out/carousels`. */
  outRoot?: string;
  /** Brand folder with carrusel.json and fonts/. Defaults to `brand`. */
  brandDir?: string;
  /** Only these sample names (for example `historia-noche`). */
  only?: readonly string[];
  /** A photo for the extra photo samples (`historia-noche-foto`, `historia-premium-foto`); never copied into the brand folder. */
  photo?: string;
  /** Premium only: how each slide's HTML becomes a PNG. Defaults to the local headless Chrome. */
  screenshot?: Screenshot;
}

/** The samples that get an extra `-foto` variant when a photo is given. */
const PHOTO_SAMPLES: ReadonlySet<string> = new Set(["historia-noche", "historia-premium"]);

/** Renders the format samples into `<outRoot>/muestras/<structure>-<style>/` without calling any model. */
export async function renderFormatSamples(args: RenderFormatSamplesArgs = {}): Promise<(RenderedCarousel & { outDir: string })[]> {
  const look = await loadRenderConfig(args.brandDir ?? "brand");
  const root = join(args.outRoot ?? "out/carousels", "muestras");
  const base = {
    handle: look.handle,
    avatar: look.avatar,
    accents: look.accents,
    fontsDir: look.fontsDir,
    capturesDir: join(args.brandDir ?? "brand", "capturas"),
    mascot: look.mascot,
    name: look.name,
    ...(args.screenshot && { screenshot: args.screenshot }),
  };
  const out: (RenderedCarousel & { outDir: string })[] = [];
  for (const sample of FORMAT_SAMPLES) {
    if (args.only && !args.only.includes(sample.name)) continue;
    const outDir = join(root, sample.name);
    // The plain samples never pick photos up from brand/fotos: they show the look without a photo. The foto samples
    // use the --foto photo (and a dark background without one).
    const photos = sample.carousel.style === "foto" && args.photo ? [args.photo] : [];
    out.push({ ...(await renderCarousel(sample.carousel, outDir, { ...base, photos })), outDir });
    if (args.photo && PHOTO_SAMPLES.has(sample.name)) {
      const photoDir = join(root, `${sample.name}-foto`);
      out.push({ ...(await renderCarousel(sample.carousel, photoDir, { ...base, photos: [args.photo] })), outDir: photoDir });
    }
  }
  return out;
}
