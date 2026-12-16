import { median, medianCi, round } from "../scoring/stats.ts";

export const DIMENSIONS = ["pillar", "hook_pattern", "format", "angle", "cta_type", "length_bucket", "slot"] as const;
export type Dimension = (typeof DIMENSIONS)[number];

export type Verdict = "gap" | "clear_win" | "clear_loss" | "leaning_up" | "leaning_down" | "flat";

export interface AttributionRow {
  x: number;
  features: Partial<Record<Dimension, string | null>>;
}

export interface FeatureStat {
  dimension: Dimension;
  value: string;
  n: number;
  medianX: number;
  /** Median x over the overall median x; null when the overall median is not positive. */
  lift: number | null;
  /** Confidence interval of the median; null when n is below the minimum. */
  ci: { lo: number; hi: number } | null;
  verdict: Verdict;
  /** One plain sentence (Spanish) for the report. Lines about insufficient data start with "GAP:". */
  line: string;
}

export interface Attribution {
  /** Rows with a usable x. */
  n: number;
  overallMedian: number | null;
  stats: FeatureStat[];
}

export interface AttributionOptions {
  minN?: number;
  confidence?: number;
  dimensions?: readonly Dimension[];
}

export const DIMENSION_LABELS: Record<Dimension, string> = {
  pillar: "pilar",
  hook_pattern: "gancho",
  format: "formato",
  angle: "ángulo",
  cta_type: "CTA",
  length_bucket: "duración",
  slot: "horario",
};

const LIFT_UP = 1.1;
const LIFT_DOWN = 0.9;

const fmt = (v: number): string => String(round(v, 2));

function verdictOf(
  medianX: number,
  lift: number | null,
  ci: { lo: number; hi: number },
  overall: number,
): Exclude<Verdict, "gap"> {
  if (ci.lo > overall) return "clear_win";
  if (ci.hi < overall) return "clear_loss";
  if (lift !== null && lift >= LIFT_UP) return "leaning_up";
  if (lift !== null && lift <= LIFT_DOWN) return "leaning_down";
  return "flat";
}

const VERDICT_TEXT: Record<Exclude<Verdict, "gap">, string> = {
  clear_win: "Gana claro",
  clear_loss: "Pierde claro",
  leaning_up: "Tendencia al alza (sin confirmar)",
  leaning_down: "Tendencia a la baja (sin confirmar)",
  flat: "Sin diferencia",
};

function lineOf(s: Omit<FeatureStat, "line">, minN: number, confidence: number): string {
  const label = `${DIMENSION_LABELS[s.dimension]} "${s.value}"`;
  if (s.verdict === "gap" || !s.ci) {
    return `GAP: ${label} tiene solo ${s.n} post${s.n === 1 ? "" : "s"} (mínimo ${minN}); sin conclusión.`;
  }
  const lift = s.lift === null ? "" : `, ${fmt(s.lift)} veces la mediana general`;
  return `${VERDICT_TEXT[s.verdict]}: ${label} - mediana x ${fmt(s.medianX)}${lift}, n=${s.n}, IC ${Math.round(confidence * 100)} % de ${fmt(s.ci.lo)} a ${fmt(s.ci.hi)}.`;
}

/** Median x, lift, confidence interval and verdict for every value of every dimension. Pure. */
export function featureAttribution(rows: readonly AttributionRow[], opts: AttributionOptions = {}): Attribution {
  const minN = opts.minN ?? 5;
  const confidence = opts.confidence ?? 0.9;
  const dimensions = opts.dimensions ?? DIMENSIONS;

  const usable = rows.filter((r) => Number.isFinite(r.x));
  const overall = median(usable.map((r) => r.x));
  const stats: FeatureStat[] = [];
  if (overall === null) return { n: 0, overallMedian: null, stats };

  for (const dimension of dimensions) {
    const groups = new Map<string, number[]>();
    for (const r of usable) {
      const value = r.features[dimension];
      if (value === null || value === undefined || value === "") continue;
      const list = groups.get(value);
      if (list) list.push(r.x);
      else groups.set(value, [r.x]);
    }
    for (const value of [...groups.keys()].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))) {
      const xs = groups.get(value) as number[];
      const medianX = median(xs) as number;
      const lift = overall > 0 ? round(medianX / overall) : null;
      let partial: Omit<FeatureStat, "line">;
      if (xs.length < minN) {
        partial = { dimension, value, n: xs.length, medianX: round(medianX), lift, ci: null, verdict: "gap" };
      } else {
        const raw = medianCi(xs, confidence) as { lo: number; hi: number };
        partial = {
          dimension,
          value,
          n: xs.length,
          medianX: round(medianX),
          lift,
          ci: { lo: round(raw.lo), hi: round(raw.hi) },
          verdict: verdictOf(medianX, lift, raw, overall),
        };
      }
      stats.push({ ...partial, line: lineOf(partial, minN, confidence) });
    }
  }
  return { n: usable.length, overallMedian: round(overall), stats };
}

export interface CompetitorOutlierRow {
  x: number;
  hookPattern: string;
  format: string;
  angle: string;
  ctaType: string;
}

export const COMPETITOR_DIMENSIONS = ["hook_pattern", "format", "angle", "cta_type"] as const satisfies readonly Dimension[];

/** Attribution over classified competitor outliers, grouped by hook, format, angle and CTA. */
export function competitorAttribution(
  outliers: readonly CompetitorOutlierRow[],
  opts: Omit<AttributionOptions, "dimensions"> = {},
): Attribution {
  const rows: AttributionRow[] = outliers.map((o) => ({
    x: o.x,
    features: { hook_pattern: o.hookPattern, format: o.format, angle: o.angle, cta_type: o.ctaType },
  }));
  return featureAttribution(rows, { ...opts, dimensions: COMPETITOR_DIMENSIONS });
}

export function lengthBucket(durationS: number): string {
  if (durationS < 15) return "0-15s";
  if (durationS < 30) return "15-30s";
  if (durationS < 45) return "30-45s";
  if (durationS < 60) return "45-60s";
  if (durationS < 90) return "60-90s";
  return "90s+";
}

/** Part of the day a post went out, in the given IANA time zone. */
export function slotBucket(publishedAt: Date | number | string, timeZone: string): string {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone, hour: "numeric", hourCycle: "h23" }).formatToParts(
    new Date(publishedAt),
  );
  const hour = Number(parts.find((p) => p.type === "hour")?.value ?? 0) % 24;
  if (hour >= 5 && hour < 9) return "early-morning";
  if (hour >= 9 && hour < 12) return "morning";
  if (hour >= 12 && hour < 17) return "afternoon";
  if (hour >= 17 && hour < 21) return "evening";
  return "night";
}
