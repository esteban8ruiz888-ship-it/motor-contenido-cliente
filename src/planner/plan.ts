import type { Audience, Offer, Pillar, SalesAngle } from "../brand/load.ts";
import { TAXONOMY } from "../classify/taxonomy.ts";
import { pickWeighted, round, seededRandom } from "../scoring/stats.ts";
import {
  AWARENESS_BIAS,
  AWARENESS_LEVELS,
  STYLE_BIAS_BY_ANGLE,
  PICKABLE_VIDEO_STYLES,
  type Awareness,
  type ContentType,
  type GrowthCta,
  type MixKind,
  type NewsBrief,
  type ProofFocus,
  type VideoStyle,
} from "./brief.ts";
import { assignContentTypes, CASE_AUDIENCES, caseFitsAudience, clientCases, preferredOfferKeyword, growthCtasFor, mixPattern, pickAudience, pickSpecialStyleSlots, pickSalesAngle, pickScene, TIP_ANGLE_IDS, TIP_PILLAR_IDS } from "./mix.ts";
import { weightOf, type FeatureWeights } from "./weights.ts";

export interface OutlierCandidate {
  postId: string;
  handle: string;
  x: number;
  hookPattern: string;
  format: string;
  angle: string;
  ctaType: string;
}

export interface SlateItem {
  slot: number;
  pillarId: string;
  kind: "remix" | "original";
  sourcePostId?: string;
  hookPattern: string;
  format: string;
  angle: string;
  /** Viewer awareness level the script speaks to. Absent in plans stored before this existed. */
  awareness?: Awareness;
  /** Kind of video (length and shape). Absent in plans stored before this existed. */
  videoStyle?: VideoStyle;
  /** Audience id (brand/audiencia.md). Absent in plans stored before audiences existed. */
  audience?: string;
  /** Sales angle id (brand/audiencia.md). */
  salesAngle?: string;
  /** Text of the pain scene the script opens from. Absent on tips. */
  scene?: string;
  /** Role in the day's mix. Absent when the kit has no audiences and in older plans. */
  mix?: MixKind;
  /** What the closing asks for (comment the keyword, send it, follow). Absent in plans stored before this existed. */
  growthCta?: GrowthCta;
  /** The one client case of proof.md this slot uses, or none. Absent in older plans and without a proof list. */
  proofFocus?: ProofFocus;
  /** Offer keyword that fits this slot's pillar and audience. Absent in older plans and without offers. */
  offerKeyword?: string;
  /** What the piece is about (problema / solucion / caso_exito / mentalidad). Absent in older plans and on noticia slots. */
  contentType?: ContentType;
  /** The news item of a noticia slot. */
  news?: NewsBrief;
  why: string;
}

export interface PlanInput {
  date: string;
  seed: string;
  slots?: number;
  pillars: Pillar[];
  candidates: OutlierCandidate[];
  weights: FeatureWeights;
  explore?: number;
  /** Most recent first, from the last days' plans. */
  recentPillarIds: string[];
  pillarCountsThisWeek: Record<string, number>;
  maxRemixShare?: number;
  /** Brand audiences. When present, the day is composed as a mix (remix / tip / historia) with an audience brief per slot. */
  audiences?: Audience[];
  salesAngles?: SalesAngle[];
  /** Pain scenes used in the last days, to avoid repeating them. */
  recentScenes?: string[];
  /** Lines of proof.md: its client cases rotate over the day's slots (one per slot, no repeats while cases remain). */
  proof?: readonly string[];
  /** Offers and carrusel.json offerByPillar: each slot gets the keyword that fits its pillar and audience. */
  offers?: readonly Offer[];
  offerByPillar?: Readonly<Record<string, string>>;
  /** The morning news pick: when present it replaces the day's last remix slot with a noticia. */
  news?: NewsBrief | null;
}

/** A remix source the classifier could not read (hook other AND format meme or angle other) is a last resort only. */
const isWeakSource = (c: OutlierCandidate): boolean => c.hookPattern === "other" && (c.format === "meme" || c.angle === "other");

/** Tips teach a practical thing: their viewer already feels the problem or looks for solutions, never "unaware". */
const TIP_AWARENESS: readonly Awareness[] = ["problem_aware", "solution_aware"];

export interface Slate {
  date: string;
  seed: string;
  items: SlateItem[];
  notes: string[];
}

const EXCLUDED_FOR_ORIGINALS = new Set(["other", "meme"]);

function originalOptions(dimension: "hook_pattern" | "format" | "angle", weights: FeatureWeights) {
  return TAXONOMY[dimension].values
    .filter((v) => !EXCLUDED_FOR_ORIGINALS.has(v))
    .map((value) => ({ value, weight: weightOf(weights, dimension, value) }));
}

/** Weighted pick that avoids values already used today; falls back to all values when none are left. */
function pickFresh<T extends string>(
  options: { value: T; weight: number }[],
  used: Set<T>,
  rand: () => number,
  explore: number,
): T {
  const fresh = options.filter((o) => !used.has(o.value));
  const pick = pickWeighted(fresh.length > 0 ? fresh : options, rand, explore);
  if (!pick) throw new Error("No options to pick from.");
  used.add(pick.value);
  return pick.value;
}

/**
 * A remix slot turned into the news of the day: an original, quick piece that asks to be sent, with no outlier source,
 * no pain scene and no client case. Pillar, audience, awareness and sales angle stay. No content type: its format is its own.
 */
function noticiaSlot(item: SlateItem, news: NewsBrief): SlateItem {
  const { sourcePostId: _source, scene: _scene, contentType: _type, ...rest } = item;
  return {
    ...rest,
    kind: "original",
    mix: "noticia",
    hookPattern: "curiosity_gap",
    format: "talking_head",
    angle: "news",
    videoStyle: "quick",
    // The viewer knows AI exists; the piece says what is new, not why AI matters.
    awareness: "solution_aware",
    growthCta: "send",
    proofFocus: { none: true },
    news,
    why: `noticia del día (${news.source}): ${news.title}`,
  };
}

/** Pure and deterministic: same input (seed included) gives the same slate. */
export function planSlate(input: PlanInput): Slate {
  const slots = input.slots ?? 3;
  const explore = input.explore ?? 0.2;
  const maxRemixShare = input.maxRemixShare ?? 0.67;
  const rand = seededRandom(input.seed);
  // Separate stream so adding the brief dimensions never shifts the pillar/hook/format/angle picks.
  const briefRand = seededRandom(`${input.seed}:brief`);
  const usedStyles = new Set<VideoStyle>();
  const usedAwareness = new Set<Awareness>();
  const remixCap = Math.ceil(slots * maxRemixShare);
  // Audience stream: separate again so the brief never shifts the earlier picks.
  const audRand = seededRandom(`${input.seed}:audience`);
  const audiences = input.audiences ?? [];
  const angles = input.salesAngles ?? [];
  const pattern = audiences.length > 0 ? mixPattern(slots) : null;
  // Its own stream again, so the goals never shift the other picks.
  const growthCtas = pattern ? growthCtasFor(pattern, seededRandom(`${input.seed}:cta`)) : [];
  // Own stream: the scheduled styles (narrado / dialogo) never shift the other picks.
  const special = pattern ? pickSpecialStyleSlots(pattern, seededRandom(`${input.seed}:styles`)) : {};
  const avoidScenes = new Set(input.recentScenes ?? []);
  const usedAudiences = new Set<string>();
  const usedByMix: Record<MixKind, Set<string>> = { remix: new Set(), tip: new Set(), historia: new Set(), noticia: new Set() };
  const usedScenes = new Set<string>();
  const usedAngles = new Set<string>();
  // The tip's angle is chosen up front and kept free of the other slots.
  let tipAngle: string | undefined;
  if (pattern?.includes("tip") && angles.length > 0) {
    tipAngle = pickSalesAngle(angles, "problem_aware", usedAngles, audRand, 0, TIP_ANGLE_IDS);
    usedAngles.add(tipAngle);
  }

  const used = new Map<string, number>(Object.entries(input.pillarCountsThisWeek));
  const taken = new Set<string>();
  const notes: string[] = [];
  const items: SlateItem[] = [];
  let remixes = 0;
  let previousPillar: string | undefined = input.recentPillarIds[0];

  for (let slot = 1; slot <= slots; slot++) {
    let mix: MixKind | undefined = pattern?.[slot - 1];
    const eligible = input.pillars.filter((p) => p.id !== previousPillar);
    const allowed = mix === "tip" ? eligible.filter((p) => TIP_PILLAR_IDS.includes(p.id)) : eligible;
    const tipPool = mix === "tip" ? input.pillars.filter((p) => TIP_PILLAR_IDS.includes(p.id)) : [];
    const pool = [allowed, tipPool, eligible, input.pillars].find((p) => p.length > 0) ?? input.pillars;
    const pillar = pickWeighted(
      pool.map((p) => ({ id: p.id, weight: (1 / (1 + (used.get(p.id) ?? 0))) * weightOf(input.weights, "pillar", p.id) })),
      rand,
      explore,
    );
    if (!pillar) {
      notes.push("No pillars available; slate is incomplete.");
      break;
    }
    used.set(pillar.id, (used.get(pillar.id) ?? 0) + 1);
    previousPillar = pillar.id;

    let item: SlateItem | undefined;
    if (mix ? mix === "remix" : remixes < remixCap) {
      const left = input.candidates.filter((c) => !taken.has(c.postId));
      const strong = left.filter((c) => !isWeakSource(c));
      const available = strong.length > 0 ? strong : left;
      const pick = pickWeighted(
        available.map((c) => ({
          c,
          weight: c.x * weightOf(input.weights, "hook_pattern", c.hookPattern) * weightOf(input.weights, "format", c.format),
        })),
        rand,
        explore,
      );
      if (pick) {
        const c = pick.c;
        taken.add(c.postId);
        remixes++;
        item = {
          slot,
          pillarId: pillar.id,
          kind: "remix",
          sourcePostId: c.postId,
          hookPattern: c.hookPattern,
          format: c.format,
          angle: c.angle,
          why: `remix of @${c.handle} (x${round(c.x, 1)}), hook ${c.hookPattern} weight ${round(weightOf(input.weights, "hook_pattern", c.hookPattern), 2)}`,
        };
      } else {
        notes.push(`Slot ${slot}: no outlier candidates left, planned as an original.`);
        if (mix === "remix") mix = "historia";
      }
    }

    if (!item) {
      const hook = pickWeighted(originalOptions("hook_pattern", input.weights), rand, explore);
      const format = pickWeighted(originalOptions("format", input.weights), rand, explore);
      const angle = pickWeighted(originalOptions("angle", input.weights), rand, explore);
      if (!hook || !format || !angle) throw new Error("Taxonomy has no usable values for originals.");
      item = {
        slot,
        pillarId: pillar.id,
        kind: "original",
        hookPattern: hook.value,
        format: format.value,
        angle: angle.value,
        why: `original: hook ${hook.value} (weight ${round(hook.weight, 2)}), format ${format.value}, angle ${angle.value}; weighted pick with ${Math.round(explore * 100)}% exploration`,
      };
    }
    const stage = input.pillars.find((p) => p.id === pillar.id)?.stage ?? "consideration";
    const awareness = pickFresh(
      (mix === "tip" ? TIP_AWARENESS : AWARENESS_LEVELS).map((value) => ({
        value,
        weight: (AWARENESS_BIAS[stage]?.[value] ?? 1) * weightOf(input.weights, "awareness", value),
      })),
      usedAwareness,
      briefRand,
      explore,
    );
    const styleOptions = PICKABLE_VIDEO_STYLES.filter((v) => mix !== "tip" || v !== "story").map((value) => ({
      value,
      weight: (STYLE_BIAS_BY_ANGLE[item.angle]?.[value] ?? 1) * weightOf(input.weights, "video_style", value),
    }));
    let videoStyle: VideoStyle;
    if (mix === "historia") {
      videoStyle = "story";
      usedStyles.add(videoStyle);
    } else {
      videoStyle = pickFresh(mix === "tip" ? styleOptions.filter((o) => o.value !== "story") : styleOptions, usedStyles, briefRand, explore);
    }
    // Scheduled styles replace the free pick (which is still drawn above, so the other slots keep their picks).
    if (mix === "historia" && slot === special.narrado) videoStyle = "narrado";
    else if ((mix === "remix" || mix === "tip") && slot === special.dialogo) videoStyle = "dialogo";
    item.awareness = awareness;
    item.videoStyle = videoStyle;
    if (mix && audiences.length > 0) {
      const audience = pickAudience(audiences, pillar.id, usedAudiences, usedByMix[mix], audRand, explore);
      usedAudiences.add(audience.id);
      usedByMix[mix].add(audience.id);
      item.mix = mix;
      // The remix may have fallen back to an original (historia) when no candidates were left: its goal follows the final role.
      item.growthCta = mix === pattern?.[slot - 1] ? growthCtas[slot - 1]! : "comment_keyword";
      item.audience = audience.id;
      if (mix !== "tip") {
        const scene = pickScene(audience, avoidScenes, usedScenes, audRand);
        usedScenes.add(scene);
        item.scene = scene;
      }
      if (angles.length > 0) {
        if (mix === "tip" && tipAngle) item.salesAngle = tipAngle;
        else {
          const chosen = pickSalesAngle(angles, awareness, usedAngles, audRand, explore);
          usedAngles.add(chosen);
          item.salesAngle = chosen;
        }
      }
    }
    items.push(item);
  }

  // Own stream: the proof rotation never shifts the other picks. Cases are shuffled per day and handed out once each.
  if (input.proof) {
    const proofRand = seededRandom(`${input.seed}:proof`);
    const cases = clientCases(input.proof);
    for (let i = cases.length - 1; i > 0; i--) {
      const j = Math.floor(proofRand() * (i + 1));
      [cases[i], cases[j]] = [cases[j]!, cases[i]!];
    }
    // Each case goes once a day, preferably to a slot whose audience it speaks to; a case that fits nobody left
    // is only used when no fitting one remains, never a case aimed at another audience over "no case".
    const unused = [...cases];
    for (const item of items) {
      let pick: (typeof cases)[number] | undefined;
      if (item.mix !== "tip") {
        const fit = unused.findIndex((c) => caseFitsAudience(c.text, item.audience));
        const neutral = unused.findIndex((c) => !CASE_AUDIENCES.some((a) => caseFitsAudience(c.text, a)));
        const at = fit >= 0 ? fit : item.audience ? neutral : unused.length > 0 ? 0 : -1;
        if (at >= 0) pick = unused.splice(at, 1)[0];
      }
      item.proofFocus = pick ? { index: pick.index, text: pick.text } : { none: true };
    }
  }
  if (input.offers) {
    for (const item of items) {
      const keyword = preferredOfferKeyword(input.offers, input.offerByPillar, item.pillarId, item.audience);
      if (keyword) item.offerKeyword = keyword;
    }
  }

  // Own stream: the content types never shift the other picks. Assigned last, since a historia's type depends on its case.
  const contentTypes = assignContentTypes(
    items.map((i) => ({ mix: i.mix ?? (i.kind === "remix" ? "remix" : "historia"), hasCase: i.proofFocus !== undefined && "index" in i.proofFocus })),
    input.date,
    seededRandom(`${input.seed}:content`),
  );
  items.forEach((item, i) => {
    item.contentType = contentTypes[i]!;
  });

  if (input.news) {
    // Last, so every other slot keeps exactly what it would have been without the news.
    const at = pattern ? pattern.lastIndexOf("remix") : -1;
    const target = at >= 0 ? items[at] : undefined;
    if (target) items[at] = noticiaSlot(target, input.news);
    else notes.push("No remix slot to replace: today's noticia was not planned.");
  }

  return { date: input.date, seed: input.seed, items, notes };
}
