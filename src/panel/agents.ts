import type { ActivityStats, AgentTask, TaskRuns } from "../db/repo.ts";

const MINUTE_MS = 60_000;
const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;
/** An agent counts as active for a bit more than a day, so a daily job that drifts a little stays green. */
export const ACTIVE_WINDOW_MS = 26 * HOUR_MS;

export type AgentStatus = "ok" | "idle" | "stale" | "failed";

export const STATUS_LABELS: Record<AgentStatus, string> = {
  ok: "Activo",
  idle: "Sin actividad todavía",
  stale: "Sin actividad reciente",
  failed: "Falló la última llamada",
};

export interface AgentCard {
  id: string;
  name: string;
  role: string;
  status: AgentStatus;
  /** "hace 2 h", or null when the agent has never done anything. */
  lastRelative: string | null;
  /** Wall clock of the last activity in the panel's time zone, "2026-11-15 10:00". */
  lastLocal: string | null;
  countText: string;
}

/** "hace 2 h"-style age of `ms` as seen at `nowMs`. A time in the future reads as just now. */
export function relativeTime(ms: number, nowMs: number): string {
  const diff = nowMs - ms;
  if (diff < MINUTE_MS) return "hace un momento";
  if (diff < HOUR_MS) return `hace ${Math.floor(diff / MINUTE_MS)} min`;
  if (diff < DAY_MS) return `hace ${Math.floor(diff / HOUR_MS)} h`;
  return `hace ${Math.floor(diff / DAY_MS)} d`;
}

/** "2026-11-15 10:00" in the given IANA time zone. */
export function formatLocalTime(ms: number, timeZone: string): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).formatToParts(new Date(ms));
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")} ${get("hour")}:${get("minute")}`;
}

/**
 * Red when the latest run of the agent's Claude task failed and no success came after it;
 * green with activity in the last 26 h; grey with no activity at all; "stale" when the last activity is older.
 */
export function agentStatus(d: { lastAt: number | null; runs: TaskRuns | undefined; nowMs: number }): AgentStatus {
  const { runs } = d;
  if (runs && runs.lastFailAt !== null && (runs.lastOkAt === null || runs.lastFailAt > runs.lastOkAt)) return "failed";
  if (d.lastAt === null) return "idle";
  return d.nowMs - d.lastAt <= ACTIVE_WINDOW_MS ? "ok" : "stale";
}

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

function latest(...values: (number | null)[]): number | null {
  const present = values.filter((v): v is number => v !== null);
  return present.length === 0 ? null : Math.max(...present);
}

export interface AgentCardsInput {
  stats: ActivityStats;
  runs: Record<AgentTask, TaskRuns>;
  /** Slots of today's plan, or null when there is no plan today. */
  planSlots: number | null;
  nowMs: number;
  timeZone: string;
}

/** One card per agent, in the order they work. Pure: every input comes from query results and the injected clock. */
export function buildAgentCards(input: AgentCardsInput): AgentCard[] {
  const { stats: s, runs, planSlots, nowMs, timeZone } = input;
  const spec: { id: string; name: string; role: string; lastAt: number | null; runs?: TaskRuns; count: string }[] = [
    {
      id: "investigador",
      name: "Investigador",
      role: "Vigila las cuentas de la competencia y detecta los posts que despegan.",
      lastAt: s.scoring.lastAt,
      count: `Hoy: ${plural(s.scoring.today, "outlier puntuado", "outliers puntuados")} · ${plural(s.scoring.postsSeenToday, "post visto", "posts vistos")}`,
    },
    {
      id: "oido",
      name: "Oído",
      role: "Transcribe el audio de los reels que despegan.",
      lastAt: s.transcripts.lastAt,
      count: `Hoy: ${plural(s.transcripts.today, "transcripción", "transcripciones")}`,
    },
    {
      id: "clasificador",
      name: "Clasificador",
      role: "Etiqueta el gancho, el formato, el ángulo y el CTA de cada outlier.",
      lastAt: latest(s.classification.lastAt, runs.classify.lastRunAt),
      runs: runs.classify,
      count: `Hoy: ${plural(s.classification.today, "outlier clasificado", "outliers clasificados")}`,
    },
    {
      id: "estratega",
      name: "Estratega",
      role: "Arma el plan del día con sus slots de contenido.",
      lastAt: s.plans.lastAt,
      count: planSlots === null ? "Hoy: sin plan todavía" : `Hoy: plan con ${plural(planSlots, "slot", "slots")}`,
    },
    {
      id: "guionista",
      name: "Guionista",
      role: "Escribe los guiones de cada slot del plan.",
      lastAt: latest(s.scripts.lastAt, runs.write_script.lastRunAt),
      runs: runs.write_script,
      count: `Hoy: ${plural(s.scripts.today, "guion", "guiones")}`,
    },
    {
      id: "disenador",
      name: "Diseñador",
      role: "Diseña el carrusel del día.",
      lastAt: latest(s.carousels.lastAt, runs.write_carousel.lastRunAt),
      runs: runs.write_carousel,
      count: `Hoy: ${plural(s.carousels.today, "carrusel", "carruseles")}`,
    },
    {
      id: "cazador",
      name: "Cazador",
      role: "Detecta a quienes comentan una palabra clave en tus posts.",
      lastAt: s.leads.lastAt,
      count: `Hoy: ${plural(s.leads.today, "lead nuevo", "leads nuevos")}`,
    },
    {
      id: "analista",
      name: "Analista",
      role: "Mide tus posts y aprende qué funciona.",
      lastAt: latest(s.metrics.lastSnapshotAt, s.metrics.lastWeightsAt),
      count: `Hoy: ${plural(s.metrics.snapshotsToday, "medición propia", "mediciones propias")} · ${plural(s.metrics.weightsToday, "cálculo de aprendizaje", "cálculos de aprendizaje")}`,
    },
  ];
  return spec.map((a) => ({
    id: a.id,
    name: a.name,
    role: a.role,
    status: agentStatus({ lastAt: a.lastAt, runs: a.runs, nowMs }),
    lastRelative: a.lastAt === null ? null : relativeTime(a.lastAt, nowMs),
    lastLocal: a.lastAt === null ? null : formatLocalTime(a.lastAt, timeZone),
    countText: a.count,
  }));
}
