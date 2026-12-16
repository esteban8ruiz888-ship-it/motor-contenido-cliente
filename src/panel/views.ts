import type { CarouselRow, LeadRow, LeadStatus, OutlierDetail, PlanScript, PostMortemRow, ScriptRow, StoredPlan, StoredWeights } from "../db/repo.ts";
import { captureRequestLine, captureRequestOf } from "../carousel/capture-request.ts";
import { FALLBACK_ACCENT } from "../carousel/config.ts";
import { parseScriptMd, parsedSeconds, stripExtraSections, type ParsedScript } from "../export/parse.ts";
import { isChatUsername, type LeadReply } from "../leads/reply.ts";
import { formatDecimal, formatInt, formatSigned, longDay, shortDay } from "../growth/format.ts";
import { sparkline, type DayCount, type GrowthGoal, type GrowthStats, type RankedPost } from "../growth/math.ts";
import { briefLabel, CONTENT_TYPE_LABELS_ES, GROWTH_CTA_LABELS_ES, type Awareness, type ContentType, type GrowthCta, type MixKind, type VideoStyle } from "../planner/brief.ts";
import { estimateDurationS } from "../scripting/text.ts";
import type { BudgetStatus } from "../runner/budget.ts";
import { STATUS_LABELS as AGENT_STATUS_LABELS, relativeTime, type AgentCard, type AgentStatus } from "./agents.ts";
import { COPY_SCRIPT, PROMPTER_SCRIPT, UPLOAD_SCRIPT } from "./client.ts";
import { html, layout, raw, type Raw, type TabId } from "./html.ts";
import { renderMarkdown } from "./markdown.ts";
import type { PublicationRow } from "../publish/store.ts";

const DOT_CLASSES: Record<AgentStatus, string> = { ok: "ok", idle: "idle", stale: "stale", failed: "bad" };

export type BrandStatus = { placeholdersLeft: { file: string; count: number }[] } | { error: string };

/** Screens that are not in the bottom tab bar. */
const MORE: readonly (readonly [string, string])[] = [
  ["/outliers", "Outliers"],
  ["/guiones", "Guiones"],
  ["/carruseles", "Carruseles"],
  ["/historias", "Historias"],
  ["/crecimiento", "Crecimiento"],
  ["/noticias", "Noticias"],
  ["/marca", "Mi marca"],
  ["/aprendizaje", "Aprendizaje"],
  ["/lecciones", "Lecciones"],
];

/** Links of the "Más" screens: a menu on the phone, a list in the desktop sidebar. `current` marks the screen being shown. */
const nav = (current?: string): Raw =>
  html`${MORE.map(([href, label]) => (href === current ? html`<a href="${href}" aria-current="page">${label}</a>` : html`<a href="${href}">${label}</a>`))}`;

export interface PageOptions {
  active?: TabId | null;
  /** Href of the "Más" screen being shown, to highlight it in the desktop sidebar. */
  more?: string;
  /** Use the full content width on desktop. */
  wide?: boolean;
  me?: Raw;
  meta?: Raw;
}

export const page = (title: string, body: Raw, opts: PageOptions = {}): string =>
  layout({ title: `${title} · Motor de contenido`, nav: nav(opts.more), body, active: opts.active ?? null, me: opts.me, meta: opts.meta, wide: opts.wide });

/** Name and accent color of a content pillar, as the brand kit and carrusel.json define them. */
export interface PillarInfo {
  name: string;
  accent: string;
}
export type PillarMap = ReadonlyMap<string, PillarInfo>;

const HEX_COLOR = /^#[0-9A-Fa-f]{6}$/;

/** The pillar of an item; an id the brand kit does not know shows as is, with the fallback accent. */
export function pillarOf(pillars: PillarMap, id: string): PillarInfo {
  const known = pillars.get(id);
  return { name: known?.name ?? id, accent: known && HEX_COLOR.test(known.accent) ? known.accent : FALLBACK_ACCENT };
}

const accentAttr = (accent: string): Raw => raw(`style="--a:${HEX_COLOR.test(accent) ? accent : FALLBACK_ACCENT}"`);
const chip = (label: string, accent: string): Raw => html`<span class="chip" ${accentAttr(accent)}>${label}</span>`;
/** The one phrase of a headline that takes the accent color. */
const hl = (text: string, accent: string = FALLBACK_ACCENT): Raw => html`<em class="hl" ${accentAttr(accent)}>${text}</em>`;
const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

const STATUS_LABELS: Record<string, string> = {
  draft: "Borrador",
  approved: "Aprobado",
  rejected: "Rechazado",
  filmed: "Grabado",
  published: "Publicado",
};
export const statusLabel = (status: string): string => STATUS_LABELS[status] ?? status;

/** Only https links are rendered as links; anything else (scraped data) stays plain text. */
export function safeHref(url: string | null | undefined): string | null {
  return url && url.startsWith("https://") ? url : null;
}

const fmtX = (x: number | null): string => (x === null ? "-" : x.toFixed(1));
const fmtDate = (ms: number): string => `${new Date(ms).toISOString().slice(0, 16).replace("T", " ")} UTC`;
const snippet = (text: string | null, max = 140): string => {
  const t = (text ?? "").replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max)}…` : t;
};

function csrfField(csrf: string): Raw {
  return html`<input type="hidden" name="_csrf" value="${csrf}">`;
}

function outliersTable(rows: readonly OutlierDetail[]): Raw {
  if (rows.length === 0) return html`<p class="muted">No hay outliers en este período.</p>`;
  return html`<div class="table-wrap"><table>
<thead><tr><th>Cuenta</th><th>x</th><th class="hide-sm">Etiquetas</th><th class="hide-sm">Motivo</th><th>Post</th></tr></thead>
<tbody>${rows.map((o) => {
    const href = safeHref(o.url);
    const labels = [o.hookPattern, o.format, o.angle, o.ctaType].filter((l): l is string => !!l);
    return html`<tr>
<td>@${o.handle}</td>
<td><strong>${fmtX(o.x)}</strong></td>
<td class="hide-sm">${labels.length > 0 ? labels.map((l) => html`<span class="badge">${l}</span> `) : html`<span class="muted">sin clasificar</span>`}</td>
<td class="hide-sm">${o.reason}<div class="muted">${snippet(o.caption)}</div></td>
<td>${href ? html`<a href="${href}" rel="noopener noreferrer">Ver post</a>` : html`<span class="muted">sin enlace</span>`}</td>
</tr>`;
  })}</tbody></table></div>`;
}

export interface TodayCarousel {
  row: CarouselRow;
  /** URL of the first slide PNG, or null when the images are not on disk. */
  thumbUrl: string | null;
}

/** The competitor post a script came from, when the radar still has it. */
export interface ScriptSource {
  handle: string;
  /** How many times the post beat its account's median; null when the score has no multiplier. */
  x: number | null;
}

export interface TodayData {
  date: string;
  plan: StoredPlan | null;
  planScripts: readonly PlanScript[];
  /** Scripts of today's plan or written today, newest first. */
  todayScripts: readonly ScriptRow[];
  carousel: TodayCarousel | null;
  csrf: string;
  outliers: readonly OutlierDetail[];
  budget: BudgetStatus;
  brand: BrandStatus;
  newLeads: number;
  agents: readonly AgentCard[];
  /** IANA zone the agent times are shown in. */
  timeZone: string;
  /** Instagram handle from brand/carrusel.json, with or without "@". */
  handle: string;
  pillars: PillarMap;
  /** Source post data by post id, for the "Basado en un post de ..." line. */
  sources: ReadonlyMap<string, ScriptSource>;
}

function agentsBlock(d: TodayData): Raw {
  const cards = d.agents.map(
    (a) => html`<article class="agent" data-agent="${a.id}" data-status="${a.status}">
<h3><span class="dot dot-${DOT_CLASSES[a.status]}" role="img" aria-label="${AGENT_STATUS_LABELS[a.status]}"></span>${a.name}${a.lastRelative === null ? "" : html`<span class="when">${a.lastRelative}</span>`}</h3>
<p class="muted">${a.role}</p>
<p>${a.countText}</p>
<p class="muted">${a.lastRelative === null ? "Sin actividad registrada." : html`Última actividad: ${a.lastRelative} · ${a.lastLocal}`}</p>
<p class="muted agent-status">${AGENT_STATUS_LABELS[a.status]}</p>
</article>`,
  );
  const used = `Llamadas a Claude hoy: ${d.budget.used} de ${d.budget.limit}`;
  return html`<section class="agents-block"><h2>Tus agentes</h2>
<div class="agents">${cards}</div>
<p class="small">Horas en ${d.timeZone}.</p>
<p><strong>${used}</strong> ${d.budget.ok ? "" : html`<span class="bad">(límite alcanzado)</span>`}</p></section>`;
}

/** Approve and reject for a draft, or the way into Grabar for a script that can be recorded. */
function scriptActions(d: TodayData, s: ScriptRow): Raw {
  if (s.status === "draft") {
    return html`<div class="actions">${statusButton(d.csrf, s.id, "approved", "Aprobar", "hoy")}${statusButton(d.csrf, s.id, "rejected", "Rechazar", "hoy")}</div>`;
  }
  if (s.status === "approved" || s.status === "filmed") return html`<div class="actions"><a class="btn sm" href="/grabar/${encodeURIComponent(s.id)}">Grabar</a></div>`;
  return html``;
}

/** "Tipo: ... · Meta: ..." of the plan slot a script belongs to, or "" for scripts outside the plan or older plans. */
function goalLabel(d: TodayData, s: ScriptRow): string {
  const slot = d.planScripts.find((p) => p.scriptId === s.id)?.slot;
  const item = slot === undefined ? undefined : d.plan?.items.find((i) => i.slot === slot);
  return [item?.contentType ? `Tipo: ${CONTENT_TYPE_LABELS_ES[item.contentType]}` : null, item?.growthCta ? GROWTH_CTA_LABELS_ES[item.growthCta] : null]
    .filter((x): x is string => x !== null)
    .join(" · ");
}

function scriptCard(d: TodayData, s: ScriptRow): Raw {
  const pillar = s.pillar === null ? null : pillarOf(d.pillars, s.pillar);
  const goal = goalLabel(d, s);
  return html`<article class="card script-card">
${pillar ? chip(pillar.name, pillar.accent) : ""} <span class="badge">${statusLabel(s.status)}</span>${goal ? html` <span class="muted">${goal}</span>` : ""}
<h3><a href="/guiones/${encodeURIComponent(s.id)}">${s.title}</a></h3>
${scriptActions(d, s)}
</article>`;
}

/** The script to do next: one that can be recorded, else one to approve, else one already recorded. */
function primaryScript(scripts: readonly ScriptRow[]): ScriptRow | null {
  return scripts.find((s) => s.status === "approved") ?? scripts.find((s) => s.status === "draft") ?? scripts.find((s) => s.status === "filmed") ?? null;
}

function heroBlock(d: TodayData, s: ScriptRow): Raw {
  const pillar = s.pillar === null ? null : pillarOf(d.pillars, s.pillar);
  const source = s.sourcePostId === null ? undefined : d.sources.get(s.sourcePostId);
  const multiplier = source && source.x !== null && source.x > 0 ? ` que superó ${source.x.toFixed(1).replace(".", ",")} veces su mediana` : "";
  const origin = source ? html`<p>Basado en un post de @${source.handle}${multiplier}.</p>` : s.hookPattern ? html`<p>Gancho: ${s.hookPattern}.</p>` : "";
  const id = encodeURIComponent(s.id);
  const action =
    s.status === "draft"
      ? html`<div class="row">${statusButton(d.csrf, s.id, "approved", "Aprobar", "hoy", "dark")}${statusButton(d.csrf, s.id, "rejected", "Rechazar", "hoy")}</div>
<p class="small"><a href="/guiones/${id}">Leer el guion completo</a></p>`
      : html`<a class="btn dark block" href="/grabar/${id}">${s.status === "filmed" ? "Ver tomas de este guion" : "Grabar este guion"}</a>`;
  const goal = goalLabel(d, s);
  return html`<div class="hero">${pillar ? chip(pillar.name, pillar.accent) : ""} <span class="badge">${statusLabel(s.status)}</span>${goal ? html` <span class="muted">${goal}</span>` : ""}
<h3>${s.title}</h3>
${origin}
${action}
</div>`;
}

const todayLabel = (date: string): string => {
  const label = new Intl.DateTimeFormat("es-CO", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${date}T12:00:00Z`));
  return label.charAt(0).toUpperCase() + label.slice(1).replace(",", "");
};

function headline(d: TodayData, accent: string): Raw {
  const drafts = d.todayScripts.filter((s) => s.status === "draft").length;
  const toRecord = d.todayScripts.filter((s) => s.status === "approved").length;
  const filmed = d.todayScripts.filter((s) => s.status === "filmed").length;
  const carouselOpen = d.carousel !== null && d.carousel.row.status !== "published";
  if (toRecord > 0) return html`<h1>Hoy grabas ${hl(plural(toRecord, "reel", "reels"), accent)}${carouselOpen ? html` y publicas un carrusel` : ""}.</h1>`;
  if (drafts > 0) return html`<h1>Revisa ${hl(plural(drafts, "guion", "guiones"), accent)} de hoy.</h1>`;
  if (carouselOpen) return html`<h1>Hoy publicas ${hl("un carrusel", accent)}.</h1>`;
  if (filmed > 0) return html`<h1>Ya grabaste ${hl(plural(filmed, "reel", "reels"), accent)} hoy.</h1>`;
  return html`<h1>Hoy no hay ${hl("nada por grabar", accent)}.</h1>`;
}

function leadIn(d: TodayData): Raw | string {
  const drafts = d.todayScripts.filter((s) => s.status === "draft").length;
  const toRecord = d.todayScripts.filter((s) => s.status === "approved").length;
  const parts = [
    drafts > 0 ? `${plural(drafts, "guion", "guiones")} por aprobar` : "",
    toRecord > 0 ? `${plural(toRecord, "guion", "guiones")} por grabar` : "",
    d.newLeads > 0 ? `${plural(d.newLeads, "lead", "leads")} por responder` : "",
  ].filter((p) => p !== "");
  return parts.length === 0 ? "" : html`<p class="lead-in">${parts.join(" · ")}.</p>`;
}

/** What is left to do today, from the real state of scripts, carousel and leads. */
function stepsBlock(d: TodayData): Raw {
  const steps: { text: string; href: string; done: boolean }[] = [];
  for (const s of d.todayScripts) {
    if (s.status === "draft") steps.push({ text: `Aprobar el guion «${s.title}»`, href: `/guiones/${encodeURIComponent(s.id)}`, done: false });
    else if (s.status === "approved") steps.push({ text: `Grabar el reel «${s.title}»`, href: `/grabar/${encodeURIComponent(s.id)}`, done: false });
    else if (s.status === "filmed") steps.push({ text: `Grabar el reel «${s.title}»`, href: `/grabar/${encodeURIComponent(s.id)}`, done: true });
  }
  if (d.carousel) steps.push({ text: `Revisar el carrusel «${d.carousel.row.title}»`, href: `/carruseles/${encodeURIComponent(d.carousel.row.id)}`, done: d.carousel.row.status !== "draft" });
  if (d.newLeads > 0) steps.push({ text: `Responder ${plural(d.newLeads, "lead", "leads")}`, href: "/leads", done: false });
  if (steps.length === 0) return html``;
  return html`<section><h2>Tu día, en orden</h2>
<ol class="steps">${steps.map(
    (st, i) => html`<li${st.done ? raw(' class="done"') : ""}><a href="${st.href}"><span class="n">${st.done ? "✓" : i + 1}</span>${st.text}</a></li>`,
  )}</ol></section>`;
}

/** The highlighted "mándame esta captura" line, or nothing when the carousel did not ask for one. */
function captureAsk(slidesJson: string): Raw {
  const request = captureRequestOf(slidesJson);
  return request === null ? html`` : html`<div class="card capture-ask"><p>${captureRequestLine(request)}</p></div>`;
}

function todayCarouselBlock(c: TodayCarousel | null): Raw {
  if (!c) return html`<p class="muted">No hay carrusel para hoy. Se genera cada mañana a las 7:00.</p>`;
  const href = `/carruseles/${encodeURIComponent(c.row.id)}`;
  return html`<div class="card carousel-card">${c.thumbUrl ? html`<a href="${href}"><img class="thumb" src="${c.thumbUrl}" alt="Diapositiva 1 de ${c.row.title}"></a>` : ""}
<div>${c.thumbUrl ? "" : html`<p class="muted">Sin imágenes en disco.</p>`}<h3><a href="${href}">${c.row.title}</a></h3><span class="badge">${statusLabel(c.row.status)}</span></div></div>
${captureAsk(c.row.slidesJson)}`;
}

export function todayView(d: TodayData): string {
  const primary = primaryScript(d.todayScripts);
  const accent = primary?.pillar ? pillarOf(d.pillars, primary.pillar).accent : "#2563EB";
  const handle = d.handle.replace(/^@/, "");
  const others = d.todayScripts.filter((s) => s !== primary);

  const planBlock = d.plan
    ? html`<div class="table-wrap"><table>
<thead><tr><th>Slot</th><th>Pilar</th><th class="hide-sm">Tipo</th><th class="hide-sm">Patrón de gancho</th><th class="hide-sm">Meta</th><th>Guion</th></tr></thead>
<tbody>${d.plan.items.map((item) => {
        const script = d.planScripts.find((s) => s.slot === item.slot);
        return html`<tr>
<td>${item.slot}</td>
<td>${pillarOf(d.pillars, item.pillarId).name}</td>
<td class="hide-sm">${item.contentType ? `${CONTENT_TYPE_LABELS_ES[item.contentType]} · ` : ""}${item.kind === "remix" ? "Remix" : "Original"}</td>
<td class="hide-sm">${item.hookPattern}</td>
<td class="hide-sm">${item.growthCta ? GROWTH_CTA_LABELS_ES[item.growthCta] : "-"}</td>
<td>${script ? html`<a href="/guiones/${encodeURIComponent(script.scriptId)}">${script.title}</a>` : html`<span class="muted">Todavía sin guion (ejecuta <code>pnpm script</code> para este slot)</span>`}</td>
</tr>`;
      })}</tbody></table></div>`
    : html`<p class="muted">Todavía no hay plan para hoy (ejecuta <code>pnpm plan</code>).</p>`;

  const brand =
    "error" in d.brand
      ? html`<p class="bad">No se pudo leer el kit de marca: ${d.brand.error}</p>`
      : html`<ul>${d.brand.placeholdersLeft.map((p) => html`<li><code>${p.file}</code>: ${p.count === 0 ? html`<span class="ok">completo</span>` : html`<span class="warn">${p.count} marcador(es) por completar</span>`}</li>`)}</ul>`;

  const scriptsBlock = primary
    ? html`${heroBlock(d, primary)}`
    : html`<div class="card"><p>No hay guiones para hoy. Se generan cada mañana a las 7:00.</p></div>`;

  return page(
    "Hoy",
    html`<div class="hoy">
<div class="hoy-main">
${headline(d, accent)}
${leadIn(d)}
${scriptsBlock}
${stepsBlock(d)}
${others.length === 0 ? "" : html`<section><h2>Más guiones de hoy</h2>${others.map((s) => scriptCard(d, s))}</section>`}
<section><h2>Carrusel de hoy</h2>${todayCarouselBlock(d.carousel)}</section>
<section><h2>Plan del día</h2>${planBlock}</section>
</div>
<div class="hoy-side">
<section class="leads-block"><h2>Leads</h2><p><a href="/leads">Leads nuevos: <strong>${d.newLeads}</strong></a></p></section>
<section class="outliers-block"><h2>Outliers de hoy</h2>${outliersTable(d.outliers)}</section>
${agentsBlock(d)}
<details class="system"><summary>Sistema</summary>
<p><strong>${`${d.budget.used} / ${d.budget.limit}`}</strong> llamadas al LLM usadas hoy ${d.budget.ok ? html`<span class="ok">(dentro del límite)</span>` : html`<span class="bad">(límite alcanzado)</span>`}</p>
<h3>Kit de marca</h3>${brand}</details>
</div>
</div>`,
    {
      active: "hoy",
      wide: true,
      me: html`<div class="avatar" aria-hidden="true">${(handle.charAt(0) || "?").toUpperCase()}</div><span>@${handle}</span>`,
      meta: html`${todayLabel(d.date)}`,
    },
  );
}

export function outliersView(rows: readonly OutlierDetail[]): string {
  return page(
    "Outliers",
    html`<h1>Outliers · últimos 14 días</h1>
<p class="muted">Ordenados por x (cuántas veces superan la mediana de su cuenta).</p>
<section>${outliersTable(rows)}</section>`,
    { more: "/outliers" },
  );
}

export function scriptsView(scripts: readonly ScriptRow[]): string {
  const body =
    scripts.length === 0
      ? html`<p class="muted">Todavía no hay guiones.</p>`
      : html`<div class="table-wrap"><table>
<thead><tr><th>Título</th><th class="hide-sm">Pilar</th><th>Estado</th><th class="hide-sm">Creado</th></tr></thead>
<tbody>${scripts.map((s) => html`<tr>
<td><a href="/guiones/${encodeURIComponent(s.id)}">${s.title}</a></td>
<td class="hide-sm">${s.pillar ?? "-"}</td>
<td><span class="badge">${statusLabel(s.status)}</span></td>
<td class="muted hide-sm">${fmtDate(s.createdAt)}</td>
</tr>`)}</tbody></table></div>`;
  return page("Guiones", html`<h1>Guiones</h1><section>${body}</section>`, { more: "/guiones" });
}

function statusButton(csrf: string, scriptId: string, estado: string, label: string, volver?: "hoy" | "grabar", variant: "dark" | "ghost" = "ghost"): Raw {
  return html`<form method="post" action="/guiones/${encodeURIComponent(scriptId)}/estado">${csrfField(csrf)}<input type="hidden" name="estado" value="${estado}">${volver ? html`<input type="hidden" name="volver" value="${volver}">` : ""}<button type="submit" class="${variant === "dark" ? "dark" : "sm"}">${label}</button></form>`;
}

/** What the publish blocks of the script screens need to know. */
export interface PublishLink {
  hasFinal: boolean;
  publication: PublicationRow | null;
}

/** Entry to the reel publish flow: a link when the final video exists, otherwise where to leave it. Shown for recorded scripts only. */
function publishSection(script: ScriptRow, link: PublishLink | undefined): Raw {
  if (!link || !["approved", "filmed", "published"].includes(script.status)) return html``;
  const id = encodeURIComponent(script.id);
  const done = link.publication?.status === "published";
  const body = done
    ? html`<p><span class="badge ok">Publicado</span> <a href="/publicar/reel/${id}">Ver publicación</a></p>`
    : link.publication?.status === "unknown"
      ? html`<p><span class="badge warn">Verificar en Instagram</span> <a href="/publicar/reel/${id}">Ver detalle</a></p>`
    : link.publication?.status === "publishing"
      ? html`<p><span class="badge">Publicando…</span> <a href="/publicar/reel/${id}">Ver progreso</a></p>`
      : link.hasFinal
        ? html`<p><a class="btn dark" href="/publicar/reel/${id}">Revisar y publicar</a></p>`
        : html`<p class="muted">Cuando termines la edición, guarda el video como <code>out/edit/${script.id}/FINAL.mp4</code> y aquí aparecerá el botón para revisarlo y publicarlo en Instagram.</p>`;
  return html`<section><h2>Video final</h2>${body}</section>`;
}

/** "Título fijo arriba", the shots table and the Amigo / Tú dialogue of a rendered script ("" when it has none). */
function extrasBlocks(p: ParsedScript | null): Raw {
  if (!p) return html``;
  const title = p.topTitle ? html`<section><h2>Título fijo arriba</h2><p><strong>${p.topTitle}</strong></p></section>` : "";
  const shots =
    p.shots && p.shots.length > 0
      ? html`<section><h2>Imágenes para grabar</h2><div class="table-wrap"><table>
<thead><tr><th>Lo que dices</th><th>Qué imagen grabar</th></tr></thead>
<tbody>${p.shots.map((x) => html`<tr><td>${x.line}</td><td>${x.image}</td></tr>`)}</tbody></table></div></section>`
      : "";
  const dialogue =
    p.dialogue && p.dialogue.length > 0
      ? html`<section><h2>Diálogo</h2>${p.dialogue.map((d) => html`<p><strong>${SPEAKER_LABEL[d.speaker]}:</strong> ${d.text}</p>`)}</section>`
      : "";
  return html`${title}${shots}${dialogue}`;
}

const SPEAKER_LABEL = { A: "Amigo", B: "Tú" } as const;

export function scriptDetailView(
  script: ScriptRow & { planSlot: number | null },
  csrf: string,
  link?: PublishLink,
  brief?: { awareness?: Awareness; videoStyle?: VideoStyle; audience?: string; salesAngle?: string; mix?: MixKind; growthCta?: GrowthCta; contentType?: ContentType } | null,
  /** Audience id -> display name, from the brand kit. */
  audienceNames: ReadonlyMap<string, string> = new Map(),
  /** The news item a noticia script was written from. */
  newsSource: { source: string; title: string; url: string } | null = null,
): string {
  const sourceHref = newsSource ? safeHref(newsSource.url) : null;
  const kind = brief
    ? briefLabel({
        ...brief,
        ...(brief.audience && { audienceName: audienceNames.get(brief.audience) ?? brief.audience }),
      })
    : null;
  const actions =
    script.status === "draft"
      ? html`${statusButton(csrf, script.id, "approved", "Aprobar")}${statusButton(csrf, script.id, "rejected", "Rechazar")}`
      : script.status === "approved"
        ? html`<a class="btn sm" href="/grabar/${encodeURIComponent(script.id)}">Ir a Grabar</a> ${statusButton(csrf, script.id, "filmed", "Marcar como grabado")}`
        : html`<span class="muted">Sin acciones disponibles para este estado.</span>`;
  const meta: [string, string | null][] = [
    ["Pilar", script.pillar],
    ["Patrón de gancho", script.hookPattern],
    ["Formato", script.format],
    ["Ángulo", script.angle],
    ["CTA", script.ctaType],
    ["Slot del plan", script.planSlot === null ? null : String(script.planSlot)],
    ["Post de origen", script.sourcePostId],
    ["Creado", fmtDate(script.createdAt)],
  ];
  return page(
    script.title,
    html`<p><a href="/guiones">← Guiones</a></p>
<h1>${script.title}</h1>
<p>Estado: <span class="badge">${statusLabel(script.status)}</span></p>
${kind ? html`<p class="muted">${kind}</p>` : ""}
${newsSource ? html`<p class="news-source">Fuente: ${newsSource.source} · ${sourceHref ? html`<a href="${sourceHref}" target="_blank" rel="noopener noreferrer">${newsSource.title}</a>` : newsSource.title}</p>` : ""}
<section class="actions">${actions}</section>
${publishSection(script, link)}
${extrasBlocks(parseScriptMd(script.bodyMd))}
<section><h2>Guion</h2>${raw(renderMarkdown(stripExtraSections(script.bodyMd)))}</section>
<section><h2>Metadatos de validación</h2>
<div class="table-wrap"><table><tbody>${meta.map(([k, v]) => html`<tr><th>${k}</th><td>${v ?? "-"}</td></tr>`)}</tbody></table></div></section>`,
    { more: "/guiones" },
  );
}

export function carouselsView(carousels: readonly CarouselRow[]): string {
  const body =
    carousels.length === 0
      ? html`<p class="muted">Todavía no hay carruseles.</p>`
      : html`<div class="table-wrap"><table>
<thead><tr><th>Título</th><th>Estado</th><th>Creado</th></tr></thead>
<tbody>${carousels.map((c) => html`<tr>
<td><a href="/carruseles/${encodeURIComponent(c.id)}">${c.title}</a></td>
<td><span class="badge">${statusLabel(c.status)}</span></td>
<td class="muted">${fmtDate(c.createdAt)}</td>
</tr>`)}</tbody></table></div>`;
  return page("Carruseles", html`<h1>Carruseles</h1><section>${body}</section>`, { more: "/carruseles" });
}

export function carouselDetailView(carousel: CarouselRow, imageUrls: readonly string[], publication?: PublicationRow | null, videos: readonly { label: string; url: string | null }[] = []): string {
  return page(
    carousel.title,
    html`<p><a href="/carruseles">← Carruseles</a></p>
<h1>${carousel.title}</h1>
<p>Estado: <span class="badge">${statusLabel(carousel.status)}</span> · <span class="muted">${fmtDate(carousel.createdAt)}</span></p>
${captureAsk(carousel.slidesJson)}
<p>${publication?.status === "published" ? html`<span class="badge ok">Publicado</span> <a href="/publicar/carrusel/${encodeURIComponent(carousel.id)}">Ver publicación</a>` : html`<a class="btn dark" href="/publicar/carrusel/${encodeURIComponent(carousel.id)}">Revisar y publicar</a>`}</p>
${imageUrls.length === 0
      ? html`<p class="muted">No se encontraron las imágenes PNG de este carrusel.</p>`
      : html`<div class="slides">${imageUrls.map((u, i) => html`<img src="${u}" alt="Diapositiva ${i + 1}" loading="lazy">`)}</div>`}${animadoSection(videos)}`,
    { more: "/carruseles" },
  );
}

/** The animated version (one short MP4 per slide), when `pnpm carousel --animar` made one. */
function animadoSection(videos: readonly { label: string; url: string | null }[]): Raw | string {
  if (videos.length === 0) return "";
  return html`<h2>Versión animada</h2>
<p class="muted">Cada lámina es un video corto que se repite. Estos videos no se publican solos.</p>
<div class="slides">${videos.map(
    (v) => html`<figure>${v.url ? html`<video controls loop muted playsinline preload="metadata" src="${v.url}"></video>` : ""}<figcaption>${v.label}${v.url ? html` · <a href="${v.url}" download>Descargar</a>` : ""}</figcaption></figure>`,
  )}</div>`;
}

function weightsTable(weights: StoredWeights["weights"]): Raw {
  const dims = Object.entries(weights);
  if (dims.length === 0) return html`<p class="muted">Sin pesos todavía.</p>`;
  return html`<div class="table-wrap"><table>
<thead><tr><th>Dimensión</th><th>Valor</th><th>Peso</th></tr></thead>
<tbody>${dims.flatMap(([dim, values]) =>
    Object.entries(values).map(([value, weight]) => html`<tr><td>${dim}</td><td>${value}</td><td>${weight.toFixed(2)}</td></tr>`),
  )}</tbody></table></div>`;
}

const KIND_LABELS: Record<string, string> = { new_best: "Nuevo mejor post", breakout: "Despegue", flop: "Fracaso" };

export function learningView(weights: StoredWeights | null, postMortems: readonly PostMortemRow[], csrf: string): string {
  const report = weights
    ? html`<p class="muted">Calculado el ${fmtDate(weights.computedAt)} sobre ${weights.ownPosts} posts propios.</p>${raw(renderMarkdown(weights.reportMd))}`
    : html`<p class="muted">El ciclo de aprendizaje todavía no corrió (<code>pnpm learn</code>).</p>`;
  const mortems =
    postMortems.length === 0
      ? html`<p class="muted">No hay post-mortems todavía.</p>`
      : html`${postMortems.map((pm) => {
          const href = safeHref(pm.postUrl);
          return html`<div class="card">
<h3>${KIND_LABELS[pm.kind] ?? pm.kind} · x=${pm.x.toFixed(1)} <span class="badge">${statusLabel(pm.status)}</span></h3>
<p>${href ? html`<a href="${href}" rel="noopener noreferrer">Ver post</a>` : html`<span class="muted">post ${pm.postExternalId}</span>`}</p>
${raw(renderMarkdown(pm.bodyMd))}
<h4>Lecciones propuestas</h4>
${pm.proposedLessons.length === 0
            ? html`<p class="muted">Ninguna.</p>`
            : html`<ol>${pm.proposedLessons.map((l, i) => html`<li>${l} <form method="post" action="/aprendizaje/post-mortems/${encodeURIComponent(pm.id)}/lecciones/${i + 1}/aprobar">${csrfField(csrf)}<button type="submit">Aprobar</button></form></li>`)}</ol>`}
</div>`;
        })}`;
  return page(
    "Aprendizaje",
    html`<h1>Aprendizaje</h1>
<section><h2>Último reporte</h2>${report}</section>
<section><h2>Pesos actuales</h2>${weights ? weightsTable(weights.weights) : html`<p class="muted">Sin datos.</p>`}</section>
<section><h2>Post-mortems</h2>${mortems}</section>`,
    { more: "/aprendizaje" },
  );
}

export function lessonsView(markdown: string | null): string {
  return page(
    "Lecciones",
    html`<h1>Lecciones</h1>
<p class="muted">Solo lectura. Las reglas se agregan desde Aprendizaje o con <code>pnpm lesson:add</code>.</p>
<section>${markdown === null ? html`<p class="muted">No se encontró <code>brand/lessons.md</code>.</p>` : raw(renderMarkdown(markdown))}</section>`,
    { more: "/lecciones" },
  );
}

const LEAD_STATUS_LABELS: Record<LeadStatus, string> = { new: "Nuevo", contacted: "Contactado", won: "Ganado", lost: "Perdido" };
const LEAD_STATUS_PLURALS: Record<LeadStatus, string> = { new: "Nuevos", contacted: "Contactados", won: "Ganados", lost: "Perdidos" };
/** Per status: the main follow-up and the one that closes the lead as lost. */
const LEAD_ACTIONS: Record<LeadStatus, { main: readonly [Exclude<LeadStatus, "new">, string] | null; lost: boolean }> = {
  new: { main: ["contacted", "Ya la envié"], lost: true },
  contacted: { main: ["won", "Marcar ganado"], lost: true },
  won: { main: null, lost: false },
  lost: { main: null, lost: false },
};
const PROFILE_HANDLE = /^[A-Za-z0-9._]{1,30}$/;

/** Filter value used in the query string and in the redirect after a status change. */
export type LeadFilter = LeadStatus | "todos";

export interface LeadsViewData {
  rows: readonly LeadRow[];
  filter: LeadFilter;
  /** Counters over the last 30 days. */
  statusCounts: Readonly<Record<LeadStatus, number>>;
  keywordCounts: readonly (readonly [string, number])[];
  offerNames: ReadonlyMap<string, string>;
  csrf: string;
  /** Suggested reply by comment id; only leads that are new or contacted have one. */
  replies: ReadonlyMap<string, LeadReply>;
  /** Per-response nonce that lets the copy script run under the CSP. */
  nonce: string;
  /** Leads still waiting for a reply (status new), whatever the filter, and the keywords they commented. */
  pending: number;
  pendingKeywords: readonly string[];
  nowMs: number;
}

function replyBlock(reply: LeadReply | undefined, index: number): Raw {
  if (!reply) return html``;
  const id = `reply-${index}`;
  return html`<label class="reply-label" for="${id}">Respuesta lista</label>
<textarea readonly class="reply" id="${id}" rows="8">${reply.text}</textarea>`;
}

function leadUser(username: string): Raw {
  return PROFILE_HANDLE.test(username)
    ? html`<a href="https://www.instagram.com/${username}/" rel="noopener noreferrer">@${username}</a>`
    : html`@${username}`;
}

function leadAction(csrf: string, commentId: string, estado: string, filter: LeadFilter, label: string, variant: "sm" | "main"): Raw {
  return html`<form method="post" action="/leads/${encodeURIComponent(commentId)}/estado">${csrfField(csrf)}<input type="hidden" name="estado" value="${estado}"><input type="hidden" name="filtro" value="${filter}"><button type="submit" class="${variant === "main" ? "" : "sm"}">${label}</button></form>`;
}

function leadHeadline(d: LeadsViewData): Raw {
  if (d.pending === 0) return html`<h1>No tienes leads ${hl("por responder", "#2563EB")}.</h1>`;
  const [only] = d.pendingKeywords;
  const phrase = d.pendingKeywords.length === 1 && only !== undefined ? only : `${d.pendingKeywords.length} palabras clave`;
  return html`<h1>${d.pending} ${d.pending === 1 ? "persona comentó" : "personas comentaron"} ${hl(phrase, "#2563EB")}.</h1>`;
}

export function leadsView(d: LeadsViewData): string {
  const filters: LeadFilter[] = ["new", "contacted", "won", "lost", "todos"];
  const tabs = filters.map((f) => {
    const label = f === "todos" ? "Todos" : LEAD_STATUS_PLURALS[f];
    return f === d.filter ? html`<strong aria-current="true">${label}</strong>` : html`<a href="/leads?estado=${f}">${label}</a>`;
  });
  const statuses: LeadStatus[] = ["new", "contacted", "won", "lost"];
  const counters = html`<p>${statuses.map((s) => html`<span class="badge">${LEAD_STATUS_PLURALS[s]}: <strong>${d.statusCounts[s]}</strong></span> `)}</p>
<p>${d.keywordCounts.length === 0 ? html`<span class="muted">Sin comentarios con palabra clave en este período.</span>` : d.keywordCounts.map(([k, n]) => html`<span class="badge">${k}: <strong>${n}</strong></span> `)}</p>`;
  const freshId = d.rows.find((l) => l.status === "new")?.commentId;
  const list =
    d.rows.length === 0
      ? html`<p class="muted">No hay leads para mostrar con este filtro. Cuando alguien comente una palabra clave en tus posts, aparece aquí.</p>`
      : html`<div class="lead-list">${d.rows.map((l, i) => {
          const href = safeHref(l.postUrl);
          const offer = l.offerId === null ? null : (d.offerNames.get(l.offerId) ?? l.offerId);
          const actions = LEAD_ACTIONS[l.status];
          const reply = d.replies.get(l.commentId);
          const copy = reply ? html`<button type="button" class="dark" data-copy="reply-${i}" aria-live="polite">Copiar</button>` : "";
          return html`<article class="lead-card"${l.commentId === freshId ? raw(" data-fresh") : ""}>
<div class="who"><div class="avatar" aria-hidden="true">${(l.username.charAt(0) || "?").toUpperCase()}</div><div><b>${leadUser(l.username)}</b><small>${relativeTime(l.commentedAt, d.nowMs)}${offer ? html` · ${offer}` : ""}${l.status === "new" ? "" : html` · ${LEAD_STATUS_LABELS[l.status]}`}</small></div>${chip(l.keyword, "#2563EB")}</div>
<p class="said">Comentó “${l.keyword}” · ${href ? html`<a href="${href}" rel="noopener noreferrer">Ver post</a>` : html`<span class="muted">sin enlace al post</span>`}</p>
${replyBlock(reply, i)}
${copy || actions.main ? html`<div class="row">${copy}${actions.main ? leadAction(d.csrf, l.commentId, actions.main[0], d.filter, actions.main[1], "main") : ""}</div>` : ""}
${reply || actions.lost ? html`<div class="actions">${reply ? (isChatUsername(l.username) ? html`<a class="btn sm" href="https://ig.me/m/${l.username}" target="_blank" rel="noopener noreferrer">Abrir chat</a>` : html`<span class="small">sin enlace al chat</span>`) : ""}${actions.lost ? leadAction(d.csrf, l.commentId, "lost", d.filter, "Marcar perdido", "sm") : ""}</div>` : ""}
</article>`;
        })}</div>`;
  const missing = [...d.replies].map(([id, r]) => (r.missingLink ? d.rows.find((l) => l.commentId === id) : undefined)).find((l) => l !== undefined);
  const warning = missing
    ? html`<p class="warn" role="alert"><strong>Falta el enlace de la guía: agrégalo en brand/carrusel.json (gifts.${missing.keyword}.url)</strong></p>`
    : "";
  const answered = d.statusCounts.contacted + d.statusCounts.won;
  return page(
    "Leads",
    html`${leadHeadline(d)}
<p class="lead-in">La respuesta ya está escrita. Cópiala y envíala tú por mensaje: esta herramienta nunca envía nada.</p>
${warning}
<nav class="filters" aria-label="Filtrar por estado">${tabs}</nav>
${list}
${answered > 0 ? html`<div class="done-lead"><span class="check" aria-hidden="true">✓</span>${plural(answered, "respondido", "respondidos")} en los últimos 30 días</div>` : ""}
<section><h2>Últimos 30 días</h2>${counters}</section>
<script nonce="${d.nonce}">${raw(COPY_SCRIPT)}</script>`,
    { active: "leads", wide: true, me: html`<span>Leads</span>`, meta: html`${d.pending} por responder` },
  );
}

const HANDOFF_LINE =
  "Este es el punto de entrega para la herramienta de edición que conectarás más adelante: escribe un manifiesto con el guion y tus tomas.";

/** Atención → Problema → Solución → Prueba social → Acción. Old 4C scripts arrive already adapted by parseScriptMd. */
const GRABAR_SECTIONS: readonly (readonly [string, string, (s: ParsedScript) => string])[] = [
  ["Atención", "Mira a la cámara, primeros 3 segundos, sin saludo: suelta la tensión de entrada.", (s) => s.hook],
  ["Problema", "Sin preámbulo: nombra el dolor con sus propias palabras, rápido.", (s) => s.sections.problema],
  ["Solución", "Con ritmo: muestra qué se hace y qué cambia, una pausa corta entre pasos.", (s) => s.sections.solucion],
  ["Prueba social", "Con seguridad: el caso o dato real, sin adornarlo.", (s) => s.sections.prueba],
  ["Acción", "Pide la acción una sola vez, con claridad y mirando a la cámara.", (s) => s.cta],
];
const CTA_HINT = GRABAR_SECTIONS.at(-1)![1];

const seconds = (text: string): string => `≈ ${Math.max(1, Math.round(estimateDurationS(text)))} s`;

export function fmtSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
}

export function grabarListView(scripts: readonly ScriptRow[], pillars: PillarMap = new Map()): string {
  const body =
    scripts.length === 0
      ? html`<div class="card"><p>No hay guiones aprobados todavía. Apruébalos en <a href="/">Hoy</a> o en <a href="/guiones">Guiones</a>.</p></div>`
      : html`${scripts.map((s) => {
          const pillar = s.pillar === null ? null : pillarOf(pillars, s.pillar);
          return html`<article class="card script-card">
${pillar ? chip(pillar.name, pillar.accent) : ""} <span class="badge">${statusLabel(s.status)}</span>
<h3><a href="/grabar/${encodeURIComponent(s.id)}">${s.title}</a></h3>
<div class="actions"><a class="btn dark sm" href="/grabar/${encodeURIComponent(s.id)}">${s.status === "filmed" ? "Ver y subir tomas" : "Grabar"}</a></div>
</article>`;
        })}`;
  return page(
    "Grabar",
    html`<h1>Elige qué ${hl("grabar", "#2563EB")}.</h1>
<p class="lead-in">Guiones aprobados y ya grabados, listos para leer y subir tus tomas.</p>
${body}`,
    { active: "grabar" },
  );
}

export interface GrabarTake {
  name: string;
  sizeBytes: number;
  modifiedMs: number;
}

export interface GrabarData {
  script: ScriptRow;
  /** Null when the stored markdown cannot be read as a script; the raw text is shown instead. */
  parsed: ParsedScript | null;
  takes: readonly GrabarTake[];
  csrf: string;
  pillars?: PillarMap;
  /** Per-response nonce that lets the teleprompter script run under the CSP. */
  nonce: string;
  publish?: PublishLink;
}

/** The title with its last words in the accent color, like the mockup's headline. */
function accentedTitle(title: string, accent: string): Raw {
  const words = title.trim().split(/\s+/);
  if (words.length < 5) return html`${hl(title.trim(), accent)}`;
  const tail = 3;
  return html`${words.slice(0, -tail).join(" ")} ${hl(words.slice(-tail).join(" "), accent)}`;
}

interface PrompterPart {
  label: string;
  hint: string;
  text: string;
}

/** Parts the teleprompter reads: one per dialogue line (labelled Amigo / Tú) plus the CTA for a dialogo, else the 5 beats. */
function prompterParts(p: ParsedScript): PrompterPart[] {
  if (p.dialogue && p.dialogue.length > 0) {
    return [
      ...p.dialogue.map((d, i) => ({
        label: `${SPEAKER_LABEL[d.speaker]} · línea ${i + 1}`,
        hint: d.speaker === "A" ? "Lo dice tu amigo: dilo como si de verdad dudaras." : "Lo dices tú: respóndelo simple, sin tecnicismos.",
        text: d.text,
      })),
      { label: "Acción", hint: CTA_HINT, text: p.cta },
    ];
  }
  const narrated = p.shots !== undefined && p.shots.length > 0;
  return GRABAR_SECTIONS.map(([label, hint, pick], i) => ({
    label,
    hint: narrated && i === 0 ? "Solo voz, sin saludo ni presentarte: empieza en medio de la escena." : hint,
    text: pick(p),
  }));
}

export function grabarView(d: GrabarData): string {
  const id = encodeURIComponent(d.script.id);
  const pillar = d.script.pillar === null ? null : pillarOf(d.pillars ?? new Map(), d.script.pillar);
  const accent = pillar?.accent ?? "#2563EB";
  const parts = d.parsed ? prompterParts(d.parsed) : [];
  const prompter = d.parsed
    ? html`<div class="rec-grid">
<div class="rec-main">
${d.parsed.topTitle ? html`<div class="card"><h2>Título fijo arriba</h2><p><strong>${d.parsed.topTitle}</strong></p></div>` : ""}
<div class="prompter">${parts.map(({ label, hint, text }, i) => {
        return html`<div class="part" id="parte-${i}"><p class="beat">${label} · ${seconds(text)}</p><p class="line ${i === 0 ? "now" : "next"}">${text}</p><p class="hint">${hint}</p></div>`;
      })}</div>
<div class="rec-bar" data-prompter-bar hidden>
<button type="button" data-prompter="prev">Anterior</button>
<span class="pos">Parte <span data-prompter-pos>1</span> de ${parts.length}</span>
<button type="button" class="dark" data-prompter="next">Siguiente</button>
</div>
<div class="card onscreen"><h2>Texto en pantalla</h2>${d.parsed.onScreenText.length === 0 ? html`<p class="muted">Este guion no tiene texto en pantalla.</p>` : html`<ul>${d.parsed.onScreenText.map((t) => html`<li>${t}</li>`)}</ul>`}</div>
${d.parsed.shots && d.parsed.shots.length > 0 ? html`<div class="card"><h2>Imágenes para grabar</h2><div class="table-wrap"><table>
<thead><tr><th>Lo que dices</th><th>Qué imagen grabar</th></tr></thead>
<tbody>${d.parsed.shots.map((x) => html`<tr><td>${x.line}</td><td>${x.image}</td></tr>`)}</tbody></table></div></div>` : ""}
<p class="muted">Duración estimada total: ≈ ${Math.max(1, Math.round(parsedSeconds(d.parsed)))} s</p>
</div>
<nav class="parts" aria-label="Partes del guion"><h2>Partes</h2>
<ol class="steps">${parts.map(({ label }, i) => html`<li><a href="#parte-${i}" data-prompter-goto="${i}"${i === 0 ? raw(' aria-current="true"') : ""}><span class="n">${i + 1}</span>${label}</a></li>`)}</ol></nav>
</div>
`
    : html`<section><p class="warn">No se pudo leer la estructura del guion; se muestra tal cual.</p>${raw(renderMarkdown(d.script.bodyMd))}</section>`;

  const takes =
    d.takes.length === 0
      ? html`<p class="muted">Todavía no has subido tomas.</p>`
      : html`<div class="table-wrap"><table>
<thead><tr><th>Toma</th><th>Tamaño</th><th class="hide-sm">Fecha</th><th></th></tr></thead>
<tbody>${d.takes.map((t) => html`<tr>
<td><code>${t.name}</code></td>
<td>${fmtSize(t.sizeBytes)}</td>
<td class="muted hide-sm">${fmtDate(t.modifiedMs)}</td>
<td><form method="post" action="/grabar/${id}/tomas/${encodeURIComponent(t.name)}/borrar">${csrfField(d.csrf)}<button type="submit" class="sm">Borrar</button></form></td>
</tr>`)}</tbody></table></div>`;

  return page(
    `Grabar: ${d.script.title}`,
    html`<div class="rec-head">${pillar ? chip(pillar.name, pillar.accent) : html`<span></span>`}<span class="take">${statusLabel(d.script.status)}</span></div>
<h1 class="sm">${accentedTitle(d.script.title, accent)}</h1>
<p class="lead-in">Lee en voz alta. La línea en negro es la que dices ahora.</p>
${prompter}
<p class="small"><a href="/grabar">← Grabar</a> · <a href="/guiones/${id}">Detalle del guion</a></p>
<section><h2>Estado de la grabación</h2>${d.script.status === "approved" ? statusButton(d.csrf, d.script.id, "filmed", "Marcar como grabado", "grabar") : html`<span class="muted">Este guion ya está marcado como grabado.</span>`}</section>
<section><h2>Sube tus tomas</h2>
<p class="muted">Elige uno o varios videos (.mp4, .mov o .m4v), por ejemplo los que pasaste con AirDrop. Máximo 2 GB por video y 4 GB por envío; se guardan en tu equipo.</p>
<form method="post" action="/grabar/${id}/tomas?csrf=${d.csrf}" enctype="multipart/form-data"><input type="file" name="tomas" accept="video/*" multiple required> <button type="submit" class="dark">Subir tomas</button></form>
<h3>Tus tomas</h3>${takes}</section>
${publishSection(d.script, d.publish)}
<section><h2>Exportar para edición</h2>
<p class="muted">${HANDOFF_LINE}</p>
<form method="post" action="/grabar/${id}/exportar">${csrfField(d.csrf)}<button type="submit">Exportar para edición</button></form></section>
<script nonce="${d.nonce}">${raw(`${d.parsed ? PROMPTER_SCRIPT : ""}\n${UPLOAD_SCRIPT}`)}</script>`,
    { active: "grabar", wide: true, me: html`<a href="/grabar">Grabar</a>` },
  );
}

export function exportDoneView(d: { script: ScriptRow; manifestPath: string; scriptPath: string; takesFound: number }): string {
  return page(
    "Exportación lista",
    html`<p><a href="/grabar/${encodeURIComponent(d.script.id)}">← Volver a Grabar</a></p>
<h1>Exportación ${hl("lista", "#2563EB")}</h1>
<section class="card"><p>Se escribieron estos archivos para <strong>${d.script.title}</strong>:</p>
<ul><li>Manifiesto: <code>${d.manifestPath}</code></li><li>Guion: <code>${d.scriptPath}</code></li></ul>
<p>Tomas incluidas: <strong>${d.takesFound}</strong></p>
<p class="muted">${HANDOFF_LINE}</p></section>`,
    { active: "grabar" },
  );
}

export function notFoundView(): string {
  return page("No encontrado", html`<h1>No encontrado</h1><p>Esa página no existe. <a href="/">Volver a Hoy</a>.</p>`);
}

export function plainMessageView(title: string, message: string): string {
  return page(title, html`<h1>${title}</h1><p>${message}</p><p><a href="/">Volver a Hoy</a></p>`);
}

export interface PublishPageData {
  kind: "reel" | "carousel" | "story";
  title: string;
  backHref: string;
  backLabel: string;
  /** URL the confirmation form posts to. */
  action: string;
  csrf: string;
  caption: string;
  handle: string | null;
  media: { type: "video"; src: string } | { type: "image"; src: string } | { type: "images"; srcs: readonly string[] } | null;
  /** Reel cover (PORTADA.jpg) state; null for carousels. */
  cover: { state: "ok"; src: string } | { state: "missing" } | { state: "invalid"; message: string } | null;
  /** Why nothing can be published right now (no media yet); shown instead of the button. */
  blocker: Raw | null;
  /** Environment variables that are missing; shown instead of the button. */
  setupMissing: readonly string[] | null;
  publication: PublicationRow | null;
  formError: string | null;
  nonce: string;
  /** Carousels only: where the "Usar una diapositiva como historia" form posts. */
  storyAction?: string;
  /** Reels with a final video only: what the owner needs to upload the same video to TikTok by hand. */
  tiktok?: TikTokBlock | null;
}

export interface TikTokBlock {
  caption: string;
  videoSrc: string;
  downloadName: string;
  /** Cover download, only when PORTADA.jpg exists. */
  cover: { src: string; downloadName: string } | null;
  /** When the owner said he uploaded it, in ms; null while pending. */
  uploadedAt: number | null;
  /** Where "Ya lo subí a TikTok" posts. */
  action: string;
}

/** Said on every story page: what the Content Publishing API cannot do. */
export const STORY_API_NOTE = "Instagram no deja agregar encuestas, preguntas, links ni música desde aquí. Si quieres eso, publícala desde el celular.";

const RELOAD_SCRIPT = "setTimeout(function(){location.reload()},5000)";

/** TikTok has no publishing API for this app: the owner downloads the same video, copies the text and uploads it himself. */
function tiktokSection(t: TikTokBlock, csrf: string, nonce: string): Raw {
  const cover = t.cover ? html`<p><a href="${t.cover.src}" download="${t.cover.downloadName}">Descargar portada</a></p>` : html``;
  const done = t.uploadedAt !== null
    ? html`<p><span class="badge ok">Subido a TikTok ✓</span></p>`
    : html`<form method="post" action="${t.action}">${csrfField(csrf)}<button type="submit" class="sm">Ya lo subí a TikTok</button></form>`;
  return html`<section><h2>TikTok</h2>
<p class="muted">TikTok no deja publicar desde aquí. Descarga el video, copia el texto y súbelo tú desde la app.</p>
<p><a href="${t.videoSrc}" download="${t.downloadName}">Descargar video para TikTok</a></p>
${cover}
<label for="tiktok-caption"><strong>Texto para TikTok</strong></label>
<textarea class="reply" id="tiktok-caption" rows="5">${t.caption}</textarea>
<p><button type="button" class="sm" data-copy="tiktok-caption">Copiar texto</button></p>
${done}
<script nonce="${nonce}">${raw(COPY_SCRIPT)}</script></section>`;
}

/** The human confirmation screen: nothing reaches Instagram until the button on this page is pressed. */
export function publishView(d: PublishPageData): string {
  const single = d.kind === "carousel" && d.media?.type === "images" && d.media.srcs.length === 1;
  const what = d.kind === "reel" ? "reel" : d.kind === "story" ? "historia" : single ? "post" : "carrusel";
  const pub = d.publication;
  const media = d.media === null ? html`` : d.media.type === "video"
    ? html`<video class="preview" src="${d.media.src}" controls playsinline preload="metadata"></video>`
    : d.media.type === "image"
    ? html`<img class="cover" src="${d.media.src}" alt="Vista previa de la historia">`
    : html`<div class="slides">${d.media.srcs.map((u, i) => html`<img src="${u}" alt="Diapositiva ${i + 1}" loading="lazy">`)}</div>`;

  let cover: Raw = html``;
  if (d.cover?.state === "ok") {
    cover = html`<section><h2>Portada</h2><img class="cover" src="${d.cover.src}" alt="Portada del reel">
<p><a href="${d.cover.src}" download="portada.jpg">Guardar portada</a></p>
${pub?.status === "published" ? "" : html`<p class="muted">Esta portada se sube junto con el video.</p>`}</section>`;
  } else if (d.cover?.state === "invalid") {
    cover = html`<section><h2>Portada</h2><p class="warn">${d.cover.message}</p></section>`;
  } else if (d.cover?.state === "missing") {
    cover = html`<section><h2>Portada</h2><p class="warn">Este video todavía no tiene portada. Instagram elegirá un cuadro al azar. Pídele la portada a Claude antes de publicar.</p></section>`;
  }

  let action: Raw;
  let script: Raw = html``;
  if (pub?.status === "publishing") {
    action = html`<div class="card"><p><strong>Publicando…</strong> ${d.kind === "reel" ? "Instagram está procesando el video." : d.kind === "story" ? "Instagram está procesando la historia." : "Instagram está procesando las imágenes."} Puede tardar unos minutos; esta página se actualiza sola.</p></div>`;
    script = html`<script nonce="${d.nonce}">${raw(RELOAD_SCRIPT)}</script>`;
  } else if (pub?.status === "published") {
    const href = safeHref(pub.permalink);
    action = html`<div class="card"><p><span class="badge ok">Publicado</span></p><p>${href ? html`<a href="${href}" target="_blank" rel="noopener noreferrer">Ver el ${what} en Instagram</a>` : html`Ya está en Instagram (id ${pub.igMediaId ?? "?"}); el enlace llegará con la próxima lectura de métricas.`}</p></div>`;
  } else if (pub?.status === "unknown") {
    action = html`<div class="card"><p class="warn"><strong>Resultado sin confirmar.</strong> Revisa tu Instagram antes de reintentar: puede que el ${what} ya esté publicado.</p>
<p class="muted">${pub.error ?? ""}</p>
<p class="muted">Si ya aparece en tu perfil, no hagas nada. Si no aparece, confírmalo para poder intentarlo de nuevo.</p>
<form method="post" action="${d.action}/no-se-publico">${csrfField(d.csrf)}<button type="submit" class="sm">No se publicó, reintentar</button></form></div>`;
  } else if (d.blocker) {
    action = html`<div class="card"><p class="warn">${d.blocker}</p></div>`;
  } else if (d.setupMissing && d.setupMissing.length > 0) {
    action = html`<div class="card"><p class="warn">Falta configurar la publicación. Define en <code>.env</code> y reinicia el panel:</p><ul>${d.setupMissing.map((v) => html`<li><code>${v}</code></li>`)}</ul></div>`;
  } else {
    const failed = pub?.status === "failed" ? html`<div class="card"><p class="bad"><strong>No se pudo publicar.</strong> ${pub.error ?? "Error desconocido."}</p></div>` : "";
    const formError = d.formError ? html`<div class="card"><p class="bad">${d.formError}</p></div>` : "";
    action = d.kind === "story"
      ? html`${failed}${formError}
<form method="post" action="${d.action}">${csrfField(d.csrf)}
<p class="muted">${STORY_API_NOTE}</p>
<p class="muted">Revisa la historia: al pulsar el botón se publica de verdad${d.handle ? html` en <strong>@${d.handle}</strong>` : ""}.</p>
<button type="submit" class="dark">${pub?.status === "failed" ? "Reintentar" : "Publicar historia"}</button></form>`
      : html`${failed}${formError}
<form method="post" action="${d.action}">${csrfField(d.csrf)}
<label for="caption"><strong>Texto de la publicación</strong></label>
<textarea class="reply" id="caption" name="caption" rows="9" required>${d.caption}</textarea>
${single ? html`<p class="muted">Es una sola imagen (una infografía): se publica como una imagen normal, no como carrusel.</p>` : ""}
<p class="muted">Máximo 2200 caracteres y 30 hashtags. Revisa el ${what}: al pulsar el botón se publica de verdad${d.handle ? html` en <strong>@${d.handle}</strong>` : ""}.</p>
<button type="submit" class="dark">${pub?.status === "failed" ? "Reintentar" : "Publicar en Instagram"}</button></form>`;
  }

  const tiktok: Raw = d.kind === "reel" && d.tiktok ? tiktokSection(d.tiktok, d.csrf, d.nonce) : html``;

  const asStory: Raw =
    d.kind === "carousel" && d.media !== null && d.storyAction
      ? html`<form method="post" action="${d.storyAction}">${csrfField(d.csrf)}<button type="submit" class="sm">Usar una diapositiva como historia</button></form>`
      : html``;

  return page(
    `Revisar y publicar: ${d.title}`,
    html`<p><a href="${d.backHref}">← ${d.backLabel}</a></p>
<h1>Revisar y publicar</h1>
<p>${d.title}${d.handle ? html` · cuenta <strong>@${d.handle}</strong>` : ""}</p>
${media}
${cover}
${action}${asStory}${tiktok}${script}`,
    { more: d.kind === "carousel" ? "/carruseles" : d.kind === "story" ? "/historias" : "/guiones" },
  );
}

export interface StoryListItem {
  id: string;
  kind: "image" | "video";
  createdMs: number;
  publication: PublicationRow | null;
}

const storyStatus = (p: PublicationRow | null): Raw =>
  p?.status === "published"
    ? html`<span class="badge ok">Publicada</span>`
    : p?.status === "publishing"
      ? html`<span class="badge">Publicando…</span>`
      : p?.status === "unknown"
        ? html`<span class="badge warn">Verificar en Instagram</span>`
        : p?.status === "failed"
          ? html`<span class="badge bad">Falló</span>`
          : html`<span class="badge">Sin publicar</span>`;

export function storiesView(d: { csrf: string; stories: readonly StoryListItem[]; limits: { imageBytes: number; videoBytes: number } }): string {
  const mb = (n: number): string => `${Math.round(n / 1024 ** 2)} MB`;
  const list =
    d.stories.length === 0
      ? html`<p class="muted">Todavía no has creado historias.</p>`
      : html`<div class="table-wrap"><table>
<thead><tr><th>Historia</th><th>Tipo</th><th>Estado</th><th>Creada</th></tr></thead>
<tbody>${d.stories.map((s) => html`<tr>
<td><a href="/publicar/historia/${encodeURIComponent(s.id)}">${s.id}</a></td>
<td>${s.kind === "image" ? "Imagen" : "Video"}</td>
<td>${storyStatus(s.publication)}</td>
<td class="muted">${fmtDate(s.createdMs)}</td>
</tr>`)}</tbody></table></div>`;
  return page(
    "Historias",
    html`<h1>Historias</h1>
<section><h2>Sube una historia</h2>
<p class="muted">Elige UNA imagen (.jpg o .png, máximo ${mb(d.limits.imageBytes)}) o UN video (.mp4 o .mov, máximo ${mb(d.limits.videoBytes)}). Se guarda en tu equipo y no se publica hasta que lo confirmes.</p>
<form method="post" action="/historias/subir?csrf=${d.csrf}" enctype="multipart/form-data"><input type="file" name="historia" accept="image/jpeg,image/png,video/mp4,video/quicktime" required> <button type="submit" class="dark">Subir historia</button></form>
<p class="muted">${STORY_API_NOTE}</p>
<p class="muted">También puedes crear una historia desde la primera diapositiva de un carrusel, en su pantalla de publicar.</p></section>
<section><h2>Historias recientes</h2>${list}</section>`,
    { more: "/historias" },
  );
}

export interface GrowthPlatformData {
  /** "instagram" or "tiktok": also the label's source and the data attribute of the card. */
  id: "instagram" | "tiktok";
  name: string;
  /** Readings of the last days, oldest first, for the sparkline. */
  series: readonly DayCount[];
  stats: GrowthStats;
}

export interface GrowthViewData {
  csrf: string;
  goal: GrowthGoal;
  platforms: readonly GrowthPlatformData[];
  topPosts: readonly RankedPost[];
}

const SPARK_W = 300;
const SPARK_H = 48;

function sparkBlock(p: GrowthPlatformData): Raw {
  const sp = sparkline(p.series, SPARK_W, SPARK_H);
  if (!sp) return html``;
  const first = p.series[0]!;
  const last = p.series[p.series.length - 1]!;
  const label = `Seguidores de ${p.name} del ${shortDay(first.day)} al ${shortDay(last.day)}: de ${formatInt(first.count)} a ${formatInt(last.count)}`;
  return html`<svg class="spark" viewBox="0 0 ${SPARK_W} ${SPARK_H}" width="${SPARK_W}" height="${SPARK_H}" role="img" aria-label="${label}" preserveAspectRatio="none"><polyline points="${sp.points}" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" vector-effect="non-scaling-stroke"/></svg>`;
}

function platformCard(p: GrowthPlatformData, goal: GrowthGoal): Raw {
  const s = p.stats;
  if (s.current === null) {
    const hint = p.id === "instagram" ? "Se llena sola cuando corre el job de métricas." : "Escribe tu número abajo y desde ahí se va armando.";
    return html`<article class="card growth-card" data-platform="${p.id}"><h2>${p.name}</h2><p class="muted">Todavía no hay datos de ${p.name}. ${hint}</p></article>`;
  }
  const change =
    s.change7d === null
      ? html`<li>Cambio: todavía no hay suficientes días para comparar.</li>`
      : html`<li>Cambio: <strong>${formatSigned(s.change7d)}</strong> en ${plural(s.windowDays, "día", "días")}</li>`;
  const avg = s.dailyAvg === null ? html`` : html`<li>Promedio: <strong>${formatDecimal(s.dailyAvg)}</strong> por día</li>`;
  const goalLine = s.reached
    ? html`<li><strong>Ya llegaste a la meta de ${formatInt(goal.followers)}.</strong></li>`
    : html`<li>Te faltan <strong>${formatInt(s.remaining ?? 0)}</strong> para llegar a ${formatInt(goal.followers)}${s.daysLeft > 0 ? html`. Quedan ${plural(s.daysLeft, "día", "días")} hasta el ${longDay(goal.by)}` : html`. La fecha (${longDay(goal.by)}) ya pasó`}.</li>
${s.needPerDay === null ? "" : html`<li>Necesitas <strong>${formatInt(s.needPerDay)}</strong> por día, a partir de hoy, para llegar justo ese día. Es solo la cuenta: no hay garantía.</li>`}`;
  return html`<article class="card growth-card" data-platform="${p.id}"><h2>${p.name}</h2>
<p class="growth-now"><strong>${formatInt(s.current)}</strong> seguidores <span class="muted">(${shortDay(s.asOf!)})</span></p>
<ul>${change}${avg}${goalLine}</ul>
${sparkBlock(p)}</article>`;
}

function topPostsBlock(posts: readonly RankedPost[]): Raw {
  const intro = html`<p class="muted">Instagram no dice qué publicación trajo a cada seguidor. Por eso aquí ves las que más se compartieron y guardaron, que es lo más parecido que hay.</p>`;
  if (posts.length === 0) {
    return html`<section><h2>Tus publicaciones que más seguidores trajeron</h2>${intro}<p class="muted">Todavía no hay publicaciones con envíos o guardados registrados. Aparecen cuando corre el job de métricas.</p></section>`;
  }
  return html`<section><h2>Tus publicaciones que más seguidores trajeron</h2>${intro}
<h3>Las que más se compartieron y guardaron</h3>
<ol class="top-posts">${posts.map((p) => {
    const href = safeHref(p.url);
    const first = (p.caption ?? "").split("\n").map((l) => l.trim()).find((l) => l !== "") ?? "";
    const title = first === "" ? "Publicación sin texto" : first.length > 90 ? `${first.slice(0, 89)}…` : first;
    return html`<li>${href ? html`<a href="${href}" target="_blank" rel="noopener noreferrer">${title}</a>` : title}
<span class="muted"> · enviada ${formatInt(p.shares ?? 0)} · guardada ${formatInt(p.saves ?? 0)}${p.reach === null ? "" : html` · alcance ${formatInt(p.reach)}`}</span></li>`;
  })}</ol></section>`;
}

/** Followers per platform against the goal, plus the posts that were sent and saved the most. */
export function growthView(d: GrowthViewData): string {
  return page(
    "Crecimiento",
    html`<h1>Crecimiento</h1>
<p>Meta: <strong>${formatInt(d.goal.followers)}</strong> seguidores en cada red antes del ${longDay(d.goal.by)}.</p>
<div class="growth-grid">${d.platforms.map((p) => platformCard(p, d.goal))}</div>
<section><h2>Seguidores de TikTok hoy</h2>
<p class="muted">TikTok no deja leer tu número desde aquí. Escríbelo tú, una vez al día.</p>
<form method="post" action="/crecimiento/tiktok" class="row">${csrfField(d.csrf)}
<label for="seguidores" class="small">Seguidores de TikTok hoy</label>
<input type="number" id="seguidores" name="seguidores" min="0" step="1" inputmode="numeric" required>
<button type="submit" class="sm">Guardar</button></form></section>
${topPostsBlock(d.topPosts)}`,
    { more: "/crecimiento" },
  );
}

export interface NewsViewItem {
  id: string;
  source: string;
  title: string;
  url: string;
  summary: string | null;
  /** Publication date, or when it was first seen. */
  when: number;
  stars: number | null;
  score: number | null;
  picked: { why: string | null } | null;
  scriptId: string | null;
}

export interface NewsViewData {
  csrf: string;
  /** Sources in display order, each with its items newest first. */
  groups: readonly { source: string; items: readonly NewsViewItem[] }[];
  /** The script just written from the "Hacer guion" button. */
  done?: { scriptId: string; title: string } | null;
}

const shortDate = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

function newsItemCard(csrf: string, n: NewsViewItem): Raw {
  const href = safeHref(n.url);
  const meta = [shortDate(n.when), n.stars !== null ? `${formatInt(n.stars)} estrellas` : null, n.score !== null ? `${formatInt(n.score)} puntos` : null].filter((x): x is string => x !== null);
  return html`<article class="card news-item${n.picked ? " news-picked" : ""}">
${n.picked ? html`<p><span class="badge">Elegida para hoy</span>${n.picked.why ? html` ${n.picked.why}` : ""}</p>` : ""}
<h3>${href ? html`<a href="${href}" target="_blank" rel="noopener noreferrer">${n.title}</a>` : n.title}</h3>
${n.summary ? html`<p class="muted">${snippet(n.summary, 220)}</p>` : ""}
<p class="small muted">${meta.join(" · ")}</p>
<div class="row">${n.scriptId ? html`<a class="btn sm" href="/guiones/${encodeURIComponent(n.scriptId)}">Ver guion</a> ` : ""}<form method="post" action="/noticias/${encodeURIComponent(n.id)}/guion">${csrfField(csrf)}<button type="submit" class="sm">Hacer guion de esta noticia</button></form></div>
</article>`;
}

/** Today's and recent AI news by source; the picked ones first in their source and highlighted. */
export function newsView(d: NewsViewData): string {
  const total = d.groups.reduce((n, g) => n + g.items.length, 0);
  return page(
    "Noticias",
    html`<h1>Noticias</h1>
<p class="muted">Lo que salió en los últimos días sobre IA. Cada mañana se elige la que más le sirve a un negocio y se vuelve el guion "Noticia del día". Hacer un guion aquí usa una llamada del tope diario.</p>
${d.done ? html`<p class="notice">Listo: <a href="/guiones/${encodeURIComponent(d.done.scriptId)}">${d.done.title}</a></p>` : ""}
${total === 0
      ? html`<p class="muted">Todavía no hay noticias. Aparecen cuando corre el job diario de la mañana.</p>`
      : d.groups.filter((g) => g.items.length > 0).map((g) => html`<section><h2>${g.source}</h2>${g.items.map((n) => newsItemCard(d.csrf, n))}</section>`)}`,
    { more: "/noticias" },
  );
}
