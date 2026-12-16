import { round } from "../scoring/stats.ts";
import type { Attribution, FeatureStat } from "./attribution.ts";

export interface ReportInput {
  own: Attribution;
  competitor: Attribution;
  ownPosts: number;
  ownShare: number;
  /** Keyword leads of the analysed posts; leave out (or total 0) to skip the section. */
  leads?: LeadSummary;
}

export interface LeadSummary {
  total: number;
  /** Most leads first. */
  perPost: { label: string; count: number }[];
  perPillar: { label: string; count: number }[];
}

const MAX_POSTS_LISTED = 10;

function leadsSection(leads: LeadSummary): string[] {
  const perPost = leads.perPost.slice(0, MAX_POSTS_LISTED).map((p) => `- ${p.label}: ${p.count}`);
  if (leads.perPost.length > MAX_POSTS_LISTED) perPost.push(`... y ${leads.perPost.length - MAX_POSTS_LISTED} más`);
  return [
    "## Leads (comentarios con palabra clave)",
    `Leads en total: ${leads.total}`,
    "",
    "Por post:",
    ...perPost,
    "",
    "Por pilar:",
    ...leads.perPillar.map((p) => `- ${p.label}: ${p.count}`),
    "",
  ];
}

type Tagged = { source: string; stat: FeatureStat };

const bullets = (items: string[], empty: string): string[] => (items.length > 0 ? items.map((i) => `- ${i}`) : [`- ${empty}`]);

/** Spanish Markdown report of what the learning loop found. Pure. */
export function renderLearningReport(input: ReportInput): string {
  const { own, competitor, ownPosts, ownShare } = input;
  const tagged: Tagged[] = [
    ...own.stats.map((stat) => ({ source: "propios", stat })),
    ...competitor.stats.map((stat) => ({ source: "competidores", stat })),
  ];
  const lines = (verdicts: FeatureStat["verdict"][]): string[] =>
    tagged.filter((t) => verdicts.includes(t.stat.verdict)).map((t) => `[${t.source}] ${t.stat.line}`);

  const gaps = lines(["gap"]);
  if (own.n === 0) gaps.unshift("GAP: ningún post propio tiene puntaje todavía (hace falta una base de al menos 5 posts maduros).");
  if (competitor.n === 0) gaps.unshift("GAP: no hay outliers de competidores clasificados.");

  const median = (a: Attribution) => (a.overallMedian === null ? "sin datos" : String(round(a.overallMedian, 2)));

  return [
    "# Reporte de aprendizaje",
    "",
    `- Mediana general de x en tus posts: ${median(own)} (sobre ${own.n} posts con puntaje).`,
    `- Mediana general de x en outliers de competidores: ${median(competitor)} (sobre ${competitor.n}).`,
    `- Peso de tus datos frente a los de competidores (ownShare): ${Math.round(ownShare * 100)} % (${ownPosts} posts propios con puntaje; confianza plena a los 20).`,
    "",
    "## Lo que funciona",
    ...bullets(lines(["clear_win"]), "Todavía no hay una victoria clara."),
    "",
    "## Lo que no funciona",
    ...bullets(lines(["clear_loss"]), "Todavía no hay una pérdida clara."),
    "",
    "## Tendencias sin confirmar",
    ...bullets(lines(["leaning_up", "leaning_down"]), "Ninguna."),
    "",
    "## Faltan datos (GAP)",
    ...bullets(gaps, "Ninguno."),
    "",
    ...(input.leads && input.leads.total > 0 ? leadsSection(input.leads) : []),
  ].join("\n");
}
