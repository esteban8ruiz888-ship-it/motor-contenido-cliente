import { captureRequestLine } from "../carousel/capture-request.ts";

export const REPORT_MAX_CHARS = 3500;

export interface StageReport {
  ok: boolean;
  counts: Record<string, number>;
  error?: string;
  note?: string;
}

export type SlateStatus = "written" | "existing" | "failed" | "skipped" | "simulated";

export interface SlateLine {
  slot: number;
  pillarId: string;
  kind: "remix" | "original";
  sourceHandle?: string;
  hookPattern: string;
  status: SlateStatus;
  title?: string;
  reason?: string;
}

/** The day's single carousel (pillar of the plan's first slot). */
export interface CarouselLine {
  status: SlateStatus;
  pillarId: string;
  title?: string;
  reason?: string;
  /** The real capture of his systems the carousel would be better with ("mándame esta captura"). */
  captureRequest?: string;
  /** The optional animated version (one MP4 per slide): what was made, or why not. Never changes `status`. */
  animado?: { hechas: number; fijas: number; pendientes?: number; error?: string };
}

export interface DailyReport {
  /** Local calendar date of the run (YYYY-MM-DD). */
  date: string;
  dryRun: boolean;
  stages: {
    radar: StageReport;
    transcribe: StageReport;
    classify: StageReport;
    plan: StageReport;
    scripts: StageReport;
    /** Morning AI news (fetch + pick). Absent when the news desk did not run. */
    news?: StageReport;
  };
  outliers: { handle: string; x: number }[];
  slate: SlateLine[];
  /** The day's carousel; undefined when there is no plan. */
  carousel?: CarouselLine;
  /** The extra infografia of Mondays and Thursdays; undefined on other days. */
  infographic?: CarouselLine;
  /** LLM calls made today versus the daily limit; null when it could not be read. */
  llm: { used: number; limit: number } | null;
  budgetExhausted: boolean;
  /** Brand-kit placeholders still to fill in; 0 when the kit is ready. */
  placeholdersLeft: number;
  /** Marks left in brand/historia.md (skipped until it is complete); absent when there are none. */
  historiaPending?: number;
  notify: { ok: boolean; error?: string };
  /** Keyword leads found in this run; undefined when lead capture did not run. */
  leads?: { newLeads: LeadLine[]; error?: string };
  /** The news of the day picked for a video, or null when nothing was worth it. Absent when the news desk did not run. */
  news?: { pick: { title: string; source: string } | null };
}

export interface LeadLine {
  username: string;
  keyword: string;
  postUrl: string | null;
}

const MAX_LEADS_LISTED = 20;

/** Spanish section for new keyword leads. Usernames appear only in the owner's own report. */
function leadsSection(leads: NonNullable<DailyReport["leads"]>): string[] {
  const lines: string[] = [];
  if (leads.error) {
    lines.push(`Leads: no se pudieron leer los comentarios (${clip(leads.error, 120)})`);
    if (leads.newLeads.length === 0) return [...lines, ""];
  }
  lines.push(`Leads nuevos: ${leads.newLeads.length}`);
  for (const l of leads.newLeads.slice(0, MAX_LEADS_LISTED)) {
    lines.push(`- @${l.username} comentó ${l.keyword} en ${l.postUrl ?? "(sin enlace)"}`);
  }
  if (leads.newLeads.length > MAX_LEADS_LISTED) lines.push(`... y ${leads.newLeads.length - MAX_LEADS_LISTED} más`);
  if (leads.newLeads.length > 0) {
    lines.push("Escribile a cada uno por mensaje directo (pnpm leads los lista y te deja marcarlos).");
  }
  lines.push("");
  return lines;
}

const STAGE_LABELS = {
  radar: "Radar",
  transcribe: "Transcripción",
  classify: "Clasificación",
  plan: "Plan",
  scripts: "Guiones",
  news: "Noticias",
} as const;
const MAX_OUTLIERS_LISTED = 8;

const clip = (text: string, max: number): string => {
  const t = text.replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
};

const num = (x: number): string => String(Number(x.toFixed(2)));

export function dailyTitle(report: Pick<DailyReport, "date">): string {
  return `Motor de contenido - ${report.date}`;
}

function slateLine(l: SlateLine): string {
  const source = l.kind === "remix" ? `remix de @${l.sourceHandle ?? "?"}` : "original";
  const head = `${l.slot}. ${l.pillarId} | ${source} | gancho ${l.hookPattern}`;
  const title = clip(l.title ?? "", 80);
  const reason = clip(l.reason ?? "", 120);
  switch (l.status) {
    case "written":
      return `${head} | Guion: ${title}`;
    case "existing":
      return `${head} | Guion: ${title} (ya estaba escrito)`;
    case "simulated":
      return `${head} | Se escribiría un guion (simulación)`;
    default:
      return `${head} | Sin guion: ${reason}`;
  }
}

function carouselLine(c: CarouselLine, what: { label: string; none: string; one: string } = { label: "Carrusel", none: "sin carrusel", one: "uno" }): string {
  const title = clip(c.title ?? "", 80);
  switch (c.status) {
    case "written":
      // A written carousel may carry a note (premium drawn in claro because Chrome failed).
      return `${what.label}: ${title} (${c.pillarId})${c.reason ? ` · aviso: ${clip(c.reason, 120)}` : ""}`;
    case "existing":
      return `${what.label}: ${title} (${c.pillarId}, ya estaba escrito)`;
    case "simulated":
      return `${what.label}: se escribiría ${what.one} (simulación)`;
    default:
      return `${what.label}: ${what.none} (${clip(c.reason ?? "", 120)})`;
  }
}

function animadoLine(a: NonNullable<CarouselLine["animado"]>): string {
  if (a.error) return `Carrusel animado: no se hizo (${clip(a.error, 160)})`;
  const fijas = a.fijas === 0 ? "" : `, ${a.fijas} ${a.fijas === 1 ? "se queda fija" : "se quedan fijas"}`;
  const pendientes = a.pendientes ? `; ${a.pendientes} ${a.pendientes === 1 ? "quedó" : "quedaron"} sin hacer porque se acabó el tiempo (termínalas con pnpm carousel --animar)` : "";
  return `Carrusel animado: ${a.hechas} ${a.hechas === 1 ? "lámina" : "láminas"}${fijas}${pendientes}`;
}

/** One line for the transcribe stage, or null when it failed (the error is listed under "Errores"). */
function transcribeLine(stage: StageReport): string | null {
  if (stage.error) return null;
  const { considered, transcribed, failed } = stage.counts;
  if (considered === undefined) return `Transcripción: ${stage.note ?? "sin datos"}`;
  if (considered === 0) return "Transcripción: ningún video pendiente";
  const fails = failed ? `, ${failed} fallaron` : "";
  return `Transcripción: ${transcribed ?? 0} de ${considered} videos transcritos${fails}`;
}

/** Pure: builds the Spanish notification body from a report. Always under 3500 characters. */
export function formatDailyReport(report: DailyReport): string {
  const lines: string[] = [];
  if (report.dryRun) lines.push("SIMULACION: no se llamó a ningún LLM ni se guardó ningún guion.", "");

  // Leads come first: they are the most valuable lines, so a truncated report loses the tail instead.
  if (report.leads) lines.push(...leadsSection(report.leads));

  lines.push(`Outliers de hoy: ${report.outliers.length}`);
  for (const o of report.outliers.slice(0, MAX_OUTLIERS_LISTED)) lines.push(`- @${o.handle} x${num(o.x)}`);
  if (report.outliers.length > MAX_OUTLIERS_LISTED) {
    lines.push(`... y ${report.outliers.length - MAX_OUTLIERS_LISTED} más`);
  }
  lines.push("");

  if (report.slate.length === 0) {
    lines.push("Plan de hoy: sin plan");
  } else {
    lines.push("Plan de hoy:");
    for (const l of report.slate) lines.push(slateLine(l));
  }
  if (report.carousel) {
    lines.push(carouselLine(report.carousel));
    // Only for a carousel that exists: a failed or skipped one has nothing to improve.
    if (report.carousel.captureRequest && (report.carousel.status === "written" || report.carousel.status === "existing")) {
      lines.push(clip(captureRequestLine(report.carousel.captureRequest), 260));
    }
  }
  if (report.carousel?.animado) lines.push(animadoLine(report.carousel.animado));
  if (report.infographic) lines.push(carouselLine(report.infographic, { label: "Infografía", none: "sin infografía", one: "una" }));
  if (report.news) {
    lines.push(report.news.pick ? `Noticia del día: ${clip(report.news.pick.title, 120)} (${report.news.pick.source})` : "Sin noticias relevantes hoy");
  }
  lines.push("");

  if (report.placeholdersLeft > 0) {
    lines.push(
      `Guiones omitidos: el kit de marca tiene ${report.placeholdersLeft} marcadores sin completar (verificá con pnpm brand:check).`,
    );
  }
  if (report.historiaPending) {
    lines.push(`Nota: brand/historia.md todavía tiene ${report.historiaPending} marcadores <<COMPLETAR; no se usa hasta que lo completes.`);
  }
  if (report.budgetExhausted) {
    lines.push("Tope diario de llamadas agotado: lo que falta queda para la próxima corrida.");
  }
  if (report.llm) lines.push(`Llamadas al LLM hoy: ${report.llm.used} de ${report.llm.limit}`);
  const transcribe = transcribeLine(report.stages.transcribe);
  if (transcribe) lines.push(clip(transcribe, 200));

  const errors = (Object.keys(STAGE_LABELS) as (keyof typeof STAGE_LABELS)[])
    .filter((k) => report.stages[k]?.error)
    .map((k) => `- ${STAGE_LABELS[k]}: ${clip(report.stages[k]?.error ?? "", 200)}`);
  if (errors.length > 0) lines.push("", "Errores:", ...errors);

  const text = lines.join("\n").trim();
  return text.length < REPORT_MAX_CHARS ? text : `${text.slice(0, REPORT_MAX_CHARS - 2)}…`;
}
