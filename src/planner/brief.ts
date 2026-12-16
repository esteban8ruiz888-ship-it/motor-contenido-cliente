/** What the script writer is told for one plan slot: the planner's picks plus two audience-facing dimensions. */

export const AWARENESS_LEVELS = ["unaware", "problem_aware", "solution_aware", "product_aware", "most_aware"] as const;
export type Awareness = (typeof AWARENESS_LEVELS)[number];

export const VIDEO_STYLES = ["quick", "story", "demo", "opinion", "narrado", "dialogo"] as const;
export type VideoStyle = (typeof VIDEO_STYLES)[number];

/** Styles the planner may pick freely. `narrado` and `dialogo` are scheduled by the daily mix instead. */
export const PICKABLE_VIDEO_STYLES = ["quick", "story", "demo", "opinion"] as const satisfies readonly VideoStyle[];

/**
 * Role of a slot in the day's mix: a remix of what works, a light educational tip, a customer-story original, or the news
 * of the day (it replaces one remix when the morning pick found something worth a video).
 */
export const MIX_KINDS = ["remix", "tip", "historia", "noticia"] as const;
export type MixKind = (typeof MIX_KINDS)[number];

export const MIX_LABELS_ES: Record<MixKind, string> = {
  remix: "Basado en lo que funciona",
  tip: "Tip",
  historia: "Historia de cliente",
  noticia: "Noticia del día",
};

/** The news item a noticia slot is about. Text is untrusted (it comes from the internet): prompts wrap and neutralise it. */
export interface NewsBrief {
  /** news_items.id */
  itemId: string;
  title: string;
  url: string;
  /** Display name of the source ("OpenAI", "Anthropic", ...). */
  source: string;
  summary: string | null;
  /** Why it matters for a business, one sentence (from the pick). */
  why: string;
  /** The angle for the video (from the pick). */
  angle: string;
  /** How the opening says it: "Esto salió hoy / ayer / hace unos días". */
  when: "hoy" | "ayer" | "hace unos días";
}

/** What the piece is about, rotated over the day: the pain, the way out, a client case, or the owner's stance. */
export const CONTENT_TYPES = ["problema", "solucion", "caso_exito", "mentalidad"] as const;
export type ContentType = (typeof CONTENT_TYPES)[number];

export const CONTENT_TYPE_LABELS_ES: Record<ContentType, string> = {
  problema: "Problema",
  solucion: "Solución",
  caso_exito: "Caso de éxito",
  mentalidad: "Mentalidad",
};

/** How to write each content type (script and carousel prompts). */
export const CONTENT_TYPE_GUIDE: Record<ContentType, string> = {
  problema:
    "the pain and why it happens. Make the viewer feel it in a concrete moment of their day, explain the real cause in plain words, and end showing that there is a way out (without giving the whole solution).",
  solucion:
    "how it is solved, with concrete tools and steps (real tool names, at most 3 high-level steps). Show the what and the result; keep the complete how for the CTA.",
  caso_exito:
    "a proof case told as a story with a clear before and after: who, what was wrong, what changed, the result. Only facts from the proof list about the owner's own clients; never invent a client, a name or a number.",
  mentalidad:
    'the owner\'s stance or opinion about business and AI (for example "la IA no reemplaza a tu equipo", "no automatices todo"). Contrarian but responsible, never inventing facts, and end with one clear lesson.',
};

/** What a piece asks the viewer to do, for growth: comment the keyword (leads), send it to someone (reach) or follow (followers). */
export const GROWTH_CTAS = ["comment_keyword", "send", "follow"] as const;
export type GrowthCta = (typeof GROWTH_CTAS)[number];

export const GROWTH_CTA_LABELS_ES: Record<GrowthCta, string> = {
  comment_keyword: "Meta: comentarios",
  send: "Meta: que lo envíen",
  follow: "Meta: seguidores",
};

/** The cta_type values (classify/taxonomy) a script may carry for each goal. */
export const GROWTH_CTA_TYPES: Record<GrowthCta, readonly string[]> = {
  comment_keyword: ["comment_keyword"],
  send: ["save_share"],
  follow: ["follow", "comment_keyword"],
};

/** The ONE client case (a proof.md line) a piece uses as its real example, or none: then years/projects or no case. */
export type ProofFocus = { index: number; text: string } | { none: true };

export interface ScriptBrief {
  hookPattern: string;
  format: string;
  angle: string;
  awareness?: Awareness;
  videoStyle?: VideoStyle;
  /** Audience id from brand/audiencia.md the script speaks to. */
  audience?: string;
  /** Sales angle id from brand/audiencia.md. */
  salesAngle?: string;
  /** The typical pain scene (its text) the script opens from. Absent on light briefs (tips). */
  scene?: string;
  mix?: MixKind;
  /** What the closing asks the viewer to do. Absent in plans stored before this existed (treated as comment_keyword). */
  growthCta?: GrowthCta;
  /** The client case this piece uses (rotated across the day's slots). Absent in older plans. */
  proofFocus?: ProofFocus;
  /** Offer keyword that fits the slot's pillar and audience, preferred in the closing ask. Absent in older plans. */
  offerKeyword?: string;
  /** What the piece is about (problema / solucion / caso_exito / mentalidad). Absent in older plans. */
  contentType?: ContentType;
  /** The news item of a noticia slot. */
  news?: NewsBrief;
}

/** Spoken length the validator enforces for each style (short on purpose: reels that feel like a lecture lose the viewer). */
export const STYLE_DURATION_S: Record<VideoStyle, { minS: number; maxS: number }> = {
  quick: { minS: 15, maxS: 30 },
  opinion: { minS: 20, maxS: 40 },
  demo: { minS: 25, maxS: 45 },
  story: { minS: 30, maxS: 50 },
  narrado: { minS: 30, maxS: 50 },
  dialogo: { minS: 25, maxS: 45 },
};

export const VIDEO_STYLE_GUIDE: Record<VideoStyle, string> = {
  quick: "one punchy idea, fast cuts, no warm-up, straight to the point.",
  story:
    "storytelling: a person or a business, a moment of tension, the turn, the result. It can be a client case told as a story or a personal story.",
  demo: "show a real thing working, in the spirit of \"fíjate en esto\"; narrate what the viewer sees.",
  opinion:
    "a contrarian take: say what most people believe, then why it is wrong, with one clear reason. Take a clear human stance aimed at business owners.",
  narrado:
    "voice-over on b-roll: the owner does NOT talk to camera, he records the voice separately and short phone clips. Open mid-scene.",
  dialogo: "a conversation between two people: A (a friend / business owner) voices what the viewer thinks, B (the owner) answers simply.",
};

export const AWARENESS_GUIDE: Record<Awareness, string> = {
  unaware:
    "the viewer does not know they have the problem. Open with a situation or symptom from their day, never with \"IA\" or \"agente\" in the first line.",
  problem_aware: "the viewer feels the problem but has no solution in mind. Name the pain in their own words.",
  solution_aware:
    "the viewer knows solutions exist but not yours. Explain why this way beats the alternatives they already know.",
  product_aware: "the viewer knows you. Give proof, show what changes for them, and point to the offer and its keyword.",
  most_aware: "the viewer is ready to buy. Give proof, the offer and the keyword, with no long setup.",
};

export const VIDEO_STYLE_LABELS_ES: Record<VideoStyle, string> = {
  quick: "Video rápido",
  story: "Historia",
  demo: "Demostración",
  opinion: "Opinión",
  narrado: "Narrado (voz sobre imágenes)",
  dialogo: "Diálogo entre dos",
};

export const AWARENESS_LABELS_ES: Record<Awareness, string> = {
  unaware: "para quien aún no sabe que tiene el problema",
  problem_aware: "para quien ya siente el problema",
  solution_aware: "para quien busca soluciones",
  product_aware: "para quien ya te conoce",
  most_aware: "para quien está listo para comprar",
};

export function briefOf(item: ScriptBrief): ScriptBrief {
  return {
    hookPattern: item.hookPattern,
    format: item.format,
    angle: item.angle,
    ...(item.awareness && { awareness: item.awareness }),
    ...(item.videoStyle && { videoStyle: item.videoStyle }),
    ...(item.audience && { audience: item.audience }),
    ...(item.salesAngle && { salesAngle: item.salesAngle }),
    ...(item.scene && { scene: item.scene }),
    ...(item.mix && { mix: item.mix }),
    ...(item.growthCta && { growthCta: item.growthCta }),
    ...(item.proofFocus && { proofFocus: item.proofFocus }),
    ...(item.offerKeyword && { offerKeyword: item.offerKeyword }),
    ...(item.contentType && { contentType: item.contentType }),
    ...(item.news && { news: item.news }),
  };
}

/** One line for the panel ("Video rápido · para quien ..."), or null when the plan item predates the brief. */
export function briefLabel(item: {
  awareness?: Awareness | undefined;
  videoStyle?: VideoStyle | undefined;
  /** Display name of the audience (the plan stores only its id). */
  audienceName?: string | undefined;
  salesAngle?: string | undefined;
  mix?: MixKind | undefined;
  growthCta?: GrowthCta | undefined;
  contentType?: ContentType | undefined;
}): string | null {
  const parts = [
    item.contentType ? `Tipo: ${CONTENT_TYPE_LABELS_ES[item.contentType]}` : null,
    item.mix ? MIX_LABELS_ES[item.mix] : null,
    item.growthCta ? GROWTH_CTA_LABELS_ES[item.growthCta] : null,
    item.videoStyle ? VIDEO_STYLE_LABELS_ES[item.videoStyle] : null,
    item.awareness ? AWARENESS_LABELS_ES[item.awareness] : null,
    item.audienceName ?? null,
    item.salesAngle ? `ángulo: ${item.salesAngle}` : null,
  ].filter((p): p is string => p !== null);
  return parts.length > 0 ? parts.join(" · ") : null;
}

/** Soft bias: awareness-stage pillars lean to the early levels, conversion pillars to the late ones. */
export const AWARENESS_BIAS: Record<string, Record<Awareness, number>> = {
  awareness: { unaware: 3, problem_aware: 3, solution_aware: 1, product_aware: 0.5, most_aware: 0.3 },
  consideration: { unaware: 1, problem_aware: 2, solution_aware: 3, product_aware: 2, most_aware: 0.5 },
  conversion: { unaware: 0.4, problem_aware: 1, solution_aware: 2, product_aware: 3, most_aware: 3 },
};

/** Soft bias: the angle hints which style tends to fit. */
export const STYLE_BIAS_BY_ANGLE: Record<string, Partial<Record<VideoStyle, number>>> = {
  tool_demo: { demo: 3 },
  tutorial: { demo: 2, quick: 1.5 },
  case_study: { story: 3 },
  behind_the_scenes: { story: 2 },
  results_proof: { story: 2 },
  opinion: { opinion: 3 },
  myth_busting: { opinion: 2.5, quick: 1.5 },
  news: { quick: 2.5, opinion: 1.5 },
};

/** Soft bias: which sales angle fits each awareness level. Angles not listed weigh 1. */
export const ANGLE_AWARENESS_BIAS: Record<Awareness, Record<string, number>> = {
  unaware: { dolor: 6, deseo: 5, estatus: 1.5 },
  problem_aware: { dolor: 3, plata: 3, deseo: 2, objecion: 1.5 },
  solution_aware: { plata: 2.5, "miedo-a-quedarse-atras": 3, objecion: 2, deseo: 1.5 },
  product_aware: { "caso-real": 3, estatus: 2, objecion: 2, plata: 1.5 },
  most_aware: { "caso-real": 7, objecion: 7, plata: 2 },
};
