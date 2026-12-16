import type { Audience, Offer, SalesAngle } from "../brand/load.ts";
import { pickWeighted } from "../scoring/stats.ts";
import { ANGLE_AWARENESS_BIAS, type Awareness, type ContentType, type GrowthCta, type MixKind } from "./brief.ts";

/** Pillars about using AI tools: the tip slot draws from these. */
export const TIP_PILLAR_IDS: readonly string[] = ["herramientas-ia", "construir-con-ia"];
/** Sales angles a light tip may use. */
export const TIP_ANGLE_IDS: readonly string[] = ["deseo", "objecion"];

/** Fixed order of the day's slots: 2 remixes of what works, 1 tip and 2 customer stories. Slot 1 is a story (it feeds the carousel). */
const PATTERNS: Record<number, readonly MixKind[]> = {
  1: ["historia"],
  2: ["historia", "remix"],
  3: ["historia", "remix", "tip"],
  4: ["historia", "remix", "tip", "remix"],
  5: ["historia", "remix", "tip", "remix", "historia"],
};

export function mixPattern(slots: number): MixKind[] {
  const known = PATTERNS[Math.min(slots, 5)] ?? [];
  return [...known, ...Array.from({ length: Math.max(0, slots - 5) }, (): MixKind => "historia")];
}

/** Soft pillar -> audience preference: strong for property management, a lean for custom software, else the businesses. */
export function audienceWeight(pillarId: string, audienceId: string): number {
  const table: Record<string, Record<string, number>> = {
    "ia-propiedad-horizontal": { "administrador-ph": 10, "pequeno-negocio": 0.3, empresa: 0.3 },
    "software-a-la-medida": { empresa: 6, "pequeno-negocio": 1.5, "administrador-ph": 0.3 },
  };
  const fallback: Record<string, number> = { "pequeno-negocio": 3, empresa: 3, "administrador-ph": 0.5 };
  return (table[pillarId] ?? fallback)[audienceId] ?? 1;
}

/** Picks the audience for a slot: not used today if possible, else not used by the same kind of slot, else any. */
export function pickAudience(
  audiences: readonly Audience[],
  pillarId: string,
  usedAny: ReadonlySet<string>,
  usedSameMix: ReadonlySet<string>,
  rand: () => number,
  explore: number,
): Audience {
  const tiers = [
    audiences.filter((a) => !usedAny.has(a.id)),
    audiences.filter((a) => !usedSameMix.has(a.id)),
    [...audiences],
  ];
  const pool = tiers.find((t) => t.length > 0) ?? [];
  const pick = pickWeighted(pool.map((a) => ({ a, weight: audienceWeight(pillarId, a.id) })), rand, explore);
  if (!pick) throw new Error("No audiences to pick from.");
  return pick.a;
}

/** A pain scene of the audience, avoiding the ones used in recent days and earlier today; repeats only when none is left. */
export function pickScene(audience: Audience, avoid: ReadonlySet<string>, usedToday: ReadonlySet<string>, rand: () => number): string {
  const pool = [
    audience.scenes.filter((s) => !avoid.has(s) && !usedToday.has(s)),
    audience.scenes.filter((s) => !usedToday.has(s)),
    [...audience.scenes],
  ].find((p) => p.length > 0) ?? [];
  return pool[Math.min(pool.length - 1, Math.floor(rand() * pool.length))]!;
}

/** Sales angle biased by awareness (unaware: dolor/deseo; most_aware: caso-real/objecion), never one already used today. */
export function pickSalesAngle(
  angles: readonly SalesAngle[],
  awareness: Awareness,
  taken: ReadonlySet<string>,
  rand: () => number,
  explore: number,
  only?: readonly string[],
): string {
  const restricted = only ? angles.filter((a) => only.includes(a.id)) : [];
  const base = restricted.length > 0 ? restricted : angles;
  const notTaken = (xs: readonly SalesAngle[]) => xs.filter((a) => !taken.has(a.id));
  const pool = [notTaken(base), notTaken(angles), [...base]].find((p) => p.length > 0) ?? [];
  const options = pool.map((a) => ({ id: a.id, weight: ANGLE_AWARENESS_BIAS[awareness][a.id] ?? 1 }));
  const pick = pickWeighted(options, rand, explore);
  if (!pick) throw new Error("No sales angles to pick from.");
  return pick.id;
}

/**
 * Growth goal of each slot: stories ask for the keyword (leads), the tip asks to be sent, and the remixes split
 * "send" and "follow" (which one goes first is seeded). Pure: `rand` is the only source of variation.
 */
export function growthCtasFor(pattern: readonly MixKind[], rand: () => number): GrowthCta[] {
  const remixOrder: GrowthCta[] = rand() < 0.5 ? ["send", "follow"] : ["follow", "send"];
  let remixes = 0;
  return pattern.map((mix) => {
    if (mix === "historia") return "comment_keyword";
    if (mix === "tip") return "send";
    return remixOrder[remixes++ % remixOrder.length]!;
  });
}

/**
 * The two scheduled video styles of the day (1-based slots). `narrado` goes on exactly one historia slot (never the first,
 * which feeds the carousel); `dialogo` goes on one remix or tip slot on about every other day. Pure: `rand` is the only variation.
 */
export function pickSpecialStyleSlots(pattern: readonly MixKind[], rand: () => number): { narrado?: number; dialogo?: number } {
  const slotsOf = (kinds: readonly MixKind[], from: number): number[] =>
    pattern.flatMap((mix, i) => (i >= from && kinds.includes(mix) ? [i + 1] : []));
  const out: { narrado?: number; dialogo?: number } = {};
  const narrado = slotsOf(["historia"], 1);
  if (narrado.length > 0) out.narrado = narrado[Math.min(narrado.length - 1, Math.floor(rand() * narrado.length))]!;
  const dialogo = slotsOf(["remix", "tip"], 0);
  const roll = rand();
  const at = rand();
  if (dialogo.length > 0 && roll < 0.5) out.dialogo = dialogo[Math.min(dialogo.length - 1, Math.floor(at * dialogo.length))]!;
  return out;
}

/**
 * The client cases of proof.md: lines that start with "Caso" or that describe a product "en uso por clientes".
 * Years, project counts, revenue or the account itself are proof but not a client case.
 */
export function clientCases(proof: readonly string[]): { index: number; text: string }[] {
  return proof.flatMap((text, index) => (/^\s*caso\b/i.test(text) || /\ben uso por clientes\b/i.test(text) ? [{ index, text }] : []));
}

/** Words that tie a client case to the audience it convinces best (a PH case for administrators, and so on). */
const AUDIENCE_CASE_WORDS: Record<string, RegExp> = {
  "administrador-ph": /propiedad horizontal|conjunto|administrador/i,
  empresa: /\bempresa\b|equipo|inventario|cotizacion|cotización/i,
  "pequeno-negocio": /pañalera|panalera|tienda|negocio|proveedores/i,
};

/** Audiences that have case words; a case matching none of them is neutral and may go to anyone. */
export const CASE_AUDIENCES: readonly string[] = Object.keys(AUDIENCE_CASE_WORDS);

/** True when a case speaks to this audience; unknown audiences match nothing. */
export function caseFitsAudience(caseText: string, audience: string | undefined): boolean {
  const words = audience ? AUDIENCE_CASE_WORDS[audience] : undefined;
  return words ? words.test(caseText) : false;
}

/** The offer each audience naturally buys; the pillar mapping (carrusel.json offerByPillar) wins unless it sells PH to a non-administrator. */
const AUDIENCE_OFFER: Record<string, string> = {
  "administrador-ph": "agente-ph",
  empresa: "software-a-la-medida",
  "pequeno-negocio": "agentes-a-la-medida",
};
const PH_OFFER = "agente-ph";

/** Comment keyword that fits a slot: an administrador always gets the PH offer, nobody else ever does. Undefined when no comment offer fits. */
export function preferredOfferKeyword(
  offers: readonly Offer[],
  offerByPillar: Readonly<Record<string, string>> | undefined,
  pillarId: string,
  audienceId?: string,
): string | undefined {
  const keywordOf = (id: string | undefined) => (id ? offers.find((o) => o.id === id && o.cta === "comment_keyword")?.keyword : undefined);
  const forAudience = audienceId ? AUDIENCE_OFFER[audienceId] : undefined;
  if (audienceId === "administrador-ph") return keywordOf(PH_OFFER) ?? keywordOf(offerByPillar?.[pillarId] ?? pillarId);
  const forPillar = offerByPillar?.[pillarId] ?? pillarId;
  if (forPillar === PH_OFFER && audienceId !== undefined) return keywordOf(forAudience) ?? keywordOf("agentes-a-la-medida");
  return keywordOf(forPillar) ?? keywordOf(forAudience);
}

/** Days that must carry a mentalidad piece (Monday, Wednesday, Friday): at least 3 days a week, whatever the seeds. */
export function isMentalidadDay(date: string): boolean {
  const day = new Date(`${date}T00:00:00Z`).getUTCDay();
  return day === 1 || day === 3 || day === 5;
}

/**
 * Content type of each slot. historia: caso_exito when it has a client case, else problema; tip: solucion;
 * remix: problema or mentalidad (seeded). Then the day is balanced: at least one problema, at least one solucion or
 * caso_exito, and a mentalidad on the mentalidad days when a remix can carry it. Pure: `rand` is the only variation.
 */
export function assignContentTypes(slots: readonly { mix: MixKind; hasCase: boolean }[], date: string, rand: () => number): ContentType[] {
  const out: (ContentType | null)[] = slots.map((s) => (s.mix === "historia" ? (s.hasCase ? "caso_exito" : "problema") : s.mix === "tip" ? "solucion" : null));
  const remixes = out.flatMap((t, i) => (t === null ? [i] : []));
  const has = (t: ContentType) => out.includes(t);
  for (const i of remixes) {
    if (!has("problema")) out[i] = "problema";
    else if (isMentalidadDay(date) && !has("mentalidad")) out[i] = "mentalidad";
    else out[i] = rand() < 0.5 ? "mentalidad" : "problema";
  }
  const types = out as ContentType[];
  if (!types.includes("problema")) {
    // Give up a caso_exito (or a mentalidad) only when another solucion / caso_exito remains.
    const from = types.findIndex((t, i) => t === "mentalidad" || (t === "caso_exito" && types.some((u, j) => j !== i && (u === "solucion" || u === "caso_exito"))));
    if (from >= 0) types[from] = "problema";
  }
  if (!types.some((t) => t === "solucion" || t === "caso_exito")) {
    // A second problema goes first, then a mentalidad; the only problema is never given up.
    const problemas = types.flatMap((t, i) => (t === "problema" ? [i] : []));
    const from = problemas.length > 1 ? problemas.at(-1)! : types.lastIndexOf("mentalidad");
    if (from >= 0) types[from] = "solucion";
  }
  return types;
}
