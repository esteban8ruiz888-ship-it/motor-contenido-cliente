/** Markup this code produced itself. Only `raw()` and `html` create one; everything else is escaped. */
export class Raw {
  readonly value: string;
  constructor(value: string) {
    this.value = value;
  }
  toString(): string {
    return this.value;
  }
}

/** Escape hatch: marks a string as already-safe markup. Use only for markup this code generated. */
export function raw(markup: string): Raw {
  return new Raw(markup);
}

const ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => ESCAPES[c] ?? c);
}

export type Interpolation = Raw | string | number | boolean | null | undefined | readonly Interpolation[];

function render(value: Interpolation): string {
  if (value instanceof Raw) return value.value;
  if (value === null || value === undefined || value === false || value === true) return "";
  if (Array.isArray(value)) return (value as readonly Interpolation[]).map(render).join("");
  return escapeHtml(String(value));
}

/** Tagged template: every interpolated value is HTML-escaped unless it is a `Raw` (or an array of them). */
export function html(strings: TemplateStringsArray, ...values: Interpolation[]): Raw {
  let out = strings[0] ?? "";
  values.forEach((v, i) => {
    out += render(v) + (strings[i + 1] ?? "");
  });
  return new Raw(out);
}

/** Public path of the one font file the panel serves. */
export const FONT_PATH = "/assets/fonts/bricolage-grotesque.woff2";

const STYLE = `
@font-face { font-family: "Bricolage Grotesque"; font-style: normal; font-weight: 600 800; font-display: swap; src: url(${FONT_PATH}) format("woff2"); }
:root { color-scheme: light; --paper: #F7F5F0; --grid: #E9E5DC; --ink: #000000; --muted: #6B675F; --faint: #8C8679; --line: #DDD8CD; --card: #FFFFFF; --ph: #2563EB; --ok: #047857; --warn: #8A5A00; --bad: #B3261E; --a: var(--ph); --display: "Bricolage Grotesque", system-ui, -apple-system, "Segoe UI", sans-serif; --body: -apple-system, "SF Pro Text", system-ui, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif; }
* { box-sizing: border-box; }
body { margin: 0; background-color: var(--paper); background-image: linear-gradient(var(--grid) 1px, transparent 1px), linear-gradient(90deg, var(--grid) 1px, transparent 1px); background-size: 26px 26px; color: var(--ink); font: 16px/1.5 var(--body); -webkit-text-size-adjust: 100%; }
.app { max-width: 480px; margin: 0 auto; padding: 18px 20px calc(110px + env(safe-area-inset-bottom)); }
.top { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin: 0 0 22px; }
.me { display: flex; align-items: center; gap: 10px; font-size: 14px; font-weight: 600; min-width: 0; flex: 1 1 auto; }
.me span { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.me a { color: inherit; text-decoration: none; }
.avatar { width: 32px; height: 32px; border-radius: 50%; background: var(--ink); color: #fff; display: grid; place-items: center; font: 800 13px var(--display); flex: none; }
.top-right { white-space: nowrap; flex: none; display: flex; align-items: center; gap: 12px; font-size: 13px; color: var(--muted); }
.more { position: relative; }
.more summary { list-style: none; cursor: pointer; font-weight: 600; color: var(--ink); padding: 6px 10px; border-radius: 99px; border: 1px solid var(--line); background: var(--card); }
.more summary::-webkit-details-marker { display: none; }
.more[open] summary { border-color: var(--ink); }
.more nav { position: absolute; right: 0; top: calc(100% + 6px); z-index: 20; display: grid; min-width: 11rem; background: var(--card); border: 1.5px solid var(--ink); border-radius: 14px; padding: 6px; box-shadow: 4px 4px 0 var(--ink); }
.more nav a { color: var(--ink); text-decoration: none; font-weight: 600; font-size: 14px; padding: 9px 10px; border-radius: 10px; }
.more nav a:hover { background: var(--paper); }
h1 { font: 800 34px/1.02 var(--display); letter-spacing: -0.02em; margin: 0 0 8px; overflow-wrap: anywhere; }
h1.sm { font-size: 28px; }
.hl { font-style: normal; color: var(--a); }
.lead-in { font-size: 15px; line-height: 1.45; color: var(--muted); margin: 0 0 22px; max-width: 34ch; }
h2 { font: 700 17px/1.2 var(--display); margin: 26px 0 10px; }
h3 { font: 700 16px/1.25 var(--display); margin: 0 0 6px; }
a { color: var(--ink); text-decoration-color: var(--line); text-underline-offset: 3px; }
a:hover { text-decoration-color: var(--ink); }
p { margin: 0 0 10px; }
section { margin: 0 0 8px; }
.card { background: var(--card); border: 1px solid var(--line); border-radius: 16px; padding: 14px 16px; margin: 0 0 12px; }
.capture-ask { border-left: 4px solid var(--ph); background: #EEF1F7; font-weight: 600; }
.table-wrap { overflow-x: auto; background: var(--card); border: 1px solid var(--line); border-radius: 14px; }
table { border-collapse: collapse; width: 100%; font-size: 14px; }
th, td { text-align: left; padding: 9px 12px; border-bottom: 1px solid var(--line); vertical-align: top; }
tr:last-child td { border-bottom: 0; }
th { color: var(--muted); font-size: 12px; font-weight: 600; }
.muted { color: var(--muted); }
.small { font-size: 13px; color: var(--muted); }
.badge { display: inline-block; padding: 0 8px; border-radius: 99px; border: 1px solid var(--line); background: var(--card); font-size: 12.5px; font-weight: 600; }
.ok { color: var(--ok); } .warn { color: var(--warn); } .bad { color: var(--bad); }
code { background: #ECE8DE; padding: 1px 5px; border-radius: 5px; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: .88em; overflow-wrap: anywhere; }
form { display: inline; margin: 0; }
.growth-grid { display: grid; gap: 12px; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); margin: 0 0 12px; }
.growth-card h2 { margin-top: 0; }
.growth-now strong { font-size: 28px; line-height: 1.1; }
.growth-card ul { padding-left: 18px; margin: 8px 0; }
.spark { display: block; width: 100%; max-width: 100%; height: 48px; color: var(--ink); }
.top-posts li { margin: 0 0 8px; }
.chip { --a: var(--ph); display: inline-flex; align-items: center; gap: 6px; font-size: 12px; font-weight: 600; padding: 5px 10px; border-radius: 99px; color: var(--a); background: #EEF1F7; color: color-mix(in srgb, var(--a) 72%, #000); background: color-mix(in srgb, var(--a) 13%, #fff); max-width: 100%; }
.chip::before { content: ""; width: 8px; height: 8px; border-radius: 50%; background: var(--a); flex: none; }
.btn, button { font: 700 15px/1 var(--body); display: inline-flex; align-items: center; justify-content: center; gap: 8px; min-height: 48px; padding: 0 16px; border-radius: 14px; border: 1.5px solid var(--line); background: transparent; color: var(--ink); cursor: pointer; text-decoration: none; transition: transform .12s ease, background-color .12s ease; }
.btn:hover, button:hover { border-color: var(--ink); }
.btn:active, button:active { transform: translateY(1px); }
.btn.dark, button.dark { background: var(--ink); border-color: var(--ink); color: #fff; }
.btn.block { display: flex; width: 100%; }
.btn.sm, button.sm { min-height: 40px; padding: 0 12px; font-size: 14px; border-radius: 12px; }
button:disabled { opacity: .4; cursor: default; }
.row { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
.row form { display: block; }
.row .btn, .row button { width: 100%; }
.actions { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 10px; }
.actions form { display: inline-block; }
.hero { background: var(--card); border: 1.5px solid var(--ink); border-radius: 22px; padding: 20px; box-shadow: 6px 6px 0 var(--ink); margin: 0 6px 0 0; }
.hero h3 { font: 800 23px/1.12 var(--display); letter-spacing: -0.01em; margin: 12px 0 8px; overflow-wrap: anywhere; }
.hero p { font-size: 14px; line-height: 1.45; color: var(--muted); }
.hero .btn, .hero button { margin-top: 6px; }
.steps { list-style: none; padding: 0; margin: 0; display: grid; gap: 8px; }
.steps li { background: var(--card); border-radius: 14px; border: 1px solid var(--line); }
.steps a { display: flex; align-items: center; gap: 12px; padding: 12px 14px; font-size: 14px; text-decoration: none; min-height: 48px; border-radius: 14px; }
.steps .n { width: 24px; height: 24px; border-radius: 50%; border: 1.5px solid var(--ink); display: grid; place-items: center; font: 700 12px var(--display); flex: none; }
.steps .done a { color: var(--muted); text-decoration: line-through; }
.steps .done .n { background: var(--ink); color: #fff; }
.script-card { padding: 14px 16px; }
.script-card h3 { margin: 8px 0 4px; }
.script-card h3 a { text-decoration: none; }
.slides { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(14rem, 100%), 1fr)); gap: 10px; }
.slides img, .thumb { width: 100%; height: auto; border: 1px solid var(--line); border-radius: 10px; display: block; background: var(--card); }
img.cover { display: block; width: 100%; max-width: 360px; max-height: 70vh; object-fit: contain; margin: 0 0 8px; border-radius: 14px; border: 1px solid var(--line); background: var(--card); }
video.preview { display: block; width: 100%; max-width: 360px; max-height: 70vh; margin: 0 0 14px; border-radius: 14px; background: #000; }
.carousel-card { display: flex; gap: 14px; align-items: center; }
.carousel-card .thumb { width: 96px; flex: none; }
.agents { background: var(--card); border: 1px solid var(--line); border-radius: 16px; margin: 0 0 10px; }
.agent { padding: 12px 14px; font-size: 14px; }
.agent + .agent { border-top: 1px solid var(--line); }
.agent h3 { display: flex; align-items: center; gap: 12px; margin: 0; font: 600 14px/1.3 var(--body); }
.agent .when { margin-left: auto; color: var(--muted); font-size: 12.5px; font-weight: 400; }
.agent p { margin: 3px 0 0 21px; font-size: 13px; }
.dot { display: inline-block; width: 9px; height: 9px; border-radius: 50%; flex: none; background: #A8A296; }
.dot-ok { background: #059669; } .dot-bad { background: var(--bad); } .dot-stale { background: #CA8A04; } .dot-idle { background: #A8A296; }
.tabs { position: fixed; left: 50%; transform: translateX(-50%); bottom: calc(14px + env(safe-area-inset-bottom)); width: min(calc(100% - 28px), 452px); height: 64px; z-index: 10; border-radius: 22px; background: var(--ink); display: grid; grid-template-columns: repeat(4, 1fr); padding: 6px; }
.tab { display: grid; place-items: center; align-content: center; gap: 3px; color: #B1ACA0; font-size: 11.5px; font-weight: 600; border-radius: 16px; position: relative; text-decoration: none; }
.tab svg { width: 20px; height: 20px; }
.tab.on { background: #fff; color: var(--ink); }
.badge-count { position: absolute; top: 4px; left: calc(50% + 6px); min-width: 18px; height: 18px; border-radius: 9px; background: var(--ph); color: #fff; font-size: 11px; line-height: 18px; text-align: center; padding: 0 5px; }
.tab.on .badge-count { box-shadow: 0 0 0 2px #fff; }
.filters { display: flex; flex-wrap: wrap; gap: 6px; margin: 0 0 16px; }
.filters a, .filters strong { font-size: 13px; font-weight: 600; padding: 6px 12px; border-radius: 99px; border: 1px solid var(--line); background: var(--card); text-decoration: none; }
.filters strong { background: var(--ink); border-color: var(--ink); color: #fff; }
.lead-list { display: flex; flex-direction: column; gap: 12px; }
.lead-card { background: var(--card); border-radius: 20px; border: 1px solid var(--line); padding: 16px; }
.lead-card[data-fresh] { border: 1.5px solid var(--ink); box-shadow: 5px 5px 0 var(--ink); margin: 0 5px 8px 0; }
.who { display: flex; align-items: center; gap: 10px; margin: 0 0 10px; }
.who .avatar { background: #E7EEFE; color: var(--ph); }
.who b { font-size: 14.5px; overflow-wrap: anywhere; }
.who small { display: block; color: var(--muted); font-size: 12.5px; }
.who .chip { margin-left: auto; }
.said { font-size: 15px; margin: 0 0 12px; }
textarea.reply { display: block; width: 100%; margin: 0 0 12px; padding: 12px 14px; font: 14px/1.45 var(--body); color: var(--ink); background: var(--paper); border: 0; border-left: 3px solid var(--ph); border-radius: 14px; resize: vertical; }
.reply-label { display: block; font-size: 12px; font-weight: 600; color: var(--muted); margin: 0 0 4px; }
.lead-links { font-size: 13px; margin: 10px 0 0; }
.done-lead { display: flex; align-items: center; gap: 10px; font-size: 14px; color: var(--muted); padding: 12px 4px; }
.check { width: 20px; height: 20px; border-radius: 50%; background: #059669; color: #fff; display: grid; place-items: center; font-size: 12px; flex: none; }
.rec-head { display: flex; justify-content: space-between; align-items: center; gap: 10px; margin: 0 0 18px; }
.take { font-size: 13px; color: var(--muted); }
.prompter { background: var(--card); border: 1px solid var(--line); border-radius: 22px; padding: 22px 20px 6px; margin: 0 0 16px; }
.prompter h2 { margin: 0 0 10px; font-size: 15px; }
.prompter .part { margin: 0 0 20px; }
.prompter .beat { font-size: 12.5px; font-weight: 600; color: var(--muted); margin: 0 0 6px; }
.prompter .line { font-family: var(--display); font-weight: 600; font-size: 25px; line-height: 1.3; letter-spacing: -0.01em; margin: 0 0 6px; overflow-wrap: anywhere; }
.prompter .line.now { color: var(--ink); }
.prompter .line.next { color: var(--faint); }
.prompter .hint { color: var(--muted); font-size: 13px; margin: 0; }
.onscreen ul { font-size: 18px; line-height: 1.4; font-weight: 600; padding-left: 1.1rem; margin: 0 0 14px; }
.rec-bar { position: sticky; bottom: calc(90px + env(safe-area-inset-bottom)); z-index: 5; display: grid; grid-template-columns: 1fr auto 1fr; align-items: center; gap: 10px; margin: 0 0 18px; padding: 8px; background: var(--card); border: 1.5px solid var(--ink); border-radius: 18px; box-shadow: 4px 4px 0 var(--ink); }
.rec-bar .pos { font-size: 13px; color: var(--muted); text-align: center; min-width: 76px; }
.rec-bar[hidden] { display: none; }
input[type=file] { max-width: 100%; font: inherit; font-size: 14px; margin: 0 0 10px; }
details.system summary { cursor: pointer; font: 700 17px/1.2 var(--display); margin: 26px 0 10px; }
a:focus-visible, button:focus-visible, summary:focus-visible, input:focus-visible, textarea:focus-visible, .btn:focus-visible { outline: 3px solid var(--ph); outline-offset: 2px; }
.tabs a:focus-visible { outline-color: #fff; outline-offset: -3px; }
.side { display: none; }
.parts { display: none; }
.rec-grid { display: grid; grid-template-columns: minmax(0, 1fr); }
.rec-main { min-width: 0; }
@media (max-width: 40rem) { .hide-sm { display: none; } .prompter .line { font-size: 25px; line-height: 1.3; } }
@media (min-width: 48rem) { .app { max-width: 680px; } }
@media (min-width: 64rem) {
.tabs { display: none; }
.more { display: none; }
body { padding-left: 240px; min-height: 100vh; background-image: linear-gradient(var(--ink), var(--ink)), linear-gradient(var(--grid) 1px, transparent 1px), linear-gradient(90deg, var(--grid) 1px, transparent 1px); background-size: 240px 100%, 26px 26px, 26px 26px; background-repeat: no-repeat, repeat, repeat; background-position: 0 0, 0 0, 0 0; }
.side { display: flex; flex-direction: column; position: fixed; inset: 0 auto 0 0; width: 240px; padding: 26px 14px 22px; background: var(--ink); color: #fff; overflow-y: auto; z-index: 10; }
.side-me { display: flex; align-items: center; gap: 10px; padding: 0 8px 26px; font-size: 14.5px; font-weight: 600; min-width: 0; }
.side-me .avatar { background: #fff; color: var(--ink); }
.side-me span { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.side nav { display: grid; gap: 4px; }
.side a { color: #B1ACA0; text-decoration: none; font-weight: 600; border-radius: 14px; }
.side a:hover { color: #fff; }
.side-link { display: flex; align-items: center; gap: 12px; min-height: 44px; padding: 0 12px; font-size: 15px; }
.side-link svg { width: 20px; height: 20px; flex: none; }
.side-link.on, .side-more a[aria-current="page"] { background: #fff; color: var(--ink); }
.side .badge-count { position: static; margin-left: auto; }
.side-h { margin: 26px 12px 8px; font: 700 11px/1 var(--body); letter-spacing: .08em; text-transform: uppercase; color: #8C8679; }
.side-more a { padding: 9px 12px; font-size: 14px; }
.side a:focus-visible { outline: 3px solid #fff; outline-offset: 2px; }
.side a.on:focus-visible, .side-more a[aria-current="page"]:focus-visible { outline-color: var(--ph); outline-offset: -3px; }
.app { max-width: 1120px; margin: 0; padding: 30px 40px 64px; }
.app main:not(.wide) { max-width: 860px; }
.top { justify-content: flex-end; margin: 0 0 18px; }
.top .me { display: none; }
.top.bare { display: none; }
h1 { font-size: 46px; }
h1.sm { font-size: 38px; }
.lead-in { max-width: 60ch; font-size: 16px; }
.hero { padding: 26px; }
.hero h3 { font-size: 28px; }
.hero p { font-size: 15px; }
.hoy { display: grid; grid-template-columns: minmax(0, 1fr); }
.hoy-main, .hoy-side { min-width: 0; }
.hoy-side { display: flex; flex-direction: column; gap: 26px; margin-top: 26px; }
.hoy-side > * { margin: 0; }
.hoy-side h2, .hoy-side details.system summary { margin-top: 0; }
.hoy-side .agents-block { order: 1; }
.hoy-side .leads-block { order: 2; }
.hoy-side .outliers-block { order: 3; }
.hoy-side .system { order: 4; }
.hoy-side .hide-sm { display: none; }
.lead-list { grid-template-columns: repeat(2, minmax(0, 1fr)); display: grid; gap: 22px; align-items: start; }
.lead-card[data-fresh] { margin: 0 5px 0 0; }
textarea.reply { font-size: 15px; line-height: 1.5; }
.rec-main { max-width: 860px; width: 100%; margin: 0 auto; }
.parts { display: block; grid-row: 1; margin: 0 0 20px; }
.parts h2 { display: none; }
.rec-main { grid-row: 2; }
.parts .steps { display: flex; flex-wrap: wrap; gap: 8px; }
.parts .steps a { min-height: 40px; padding: 0 14px 0 10px; }
.steps a[aria-current="true"] { background: var(--ink); color: #fff; }
.steps a[aria-current="true"] .n { border-color: #fff; }
.prompter { padding: 40px 52px 14px; border-radius: 26px; }
.prompter .part { margin: 0 0 38px; scroll-margin-top: 24px; }
.prompter .beat { font-size: 13px; }
.prompter .line { font-size: 34px; line-height: 1.28; max-width: 60ch; }
.prompter .hint { font-size: 14px; }
.rec-bar { bottom: 20px; }
.onscreen ul { font-size: 20px; }
.rec-grid ~ section, .rec-grid ~ p { max-width: 760px; }
}
@media (min-width: 80rem) {
.hoy { grid-template-columns: minmax(0, 1fr) 340px; column-gap: 48px; align-items: start; }
.hoy-side { margin-top: 6px; }
.rec-grid { grid-template-columns: minmax(0, 1fr) 250px; column-gap: 40px; align-items: start; }
.parts { grid-column: 2; grid-row: 1; position: sticky; top: 24px; margin: 0; }
.parts h2 { display: block; margin-top: 0; }
.parts .steps { display: grid; }
.rec-main { grid-column: 1; grid-row: 1; }
}
@media (prefers-reduced-motion: reduce) { *, *::before, *::after { transition: none !important; animation: none !important; scroll-behavior: auto !important; } }
`;

export type TabId = "hoy" | "grabar" | "leads" | "editor";

const ICONS: Record<TabId, string> = {
  hoy: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/></svg>',
  grabar: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3" fill="currentColor"/></svg>',
  leads: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M4 5h16v11H8l-4 4z"/></svg>',
  editor: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="M10 9.5v5l4.5-2.5z" fill="currentColor"/></svg>',
};

const TABS: readonly (readonly [TabId, string, string])[] = [
  ["hoy", "/", "Hoy"],
  ["grabar", "/grabar", "Grabar"],
  ["leads", "/leads", "Leads"],
  ["editor", "/editor", "Editor"],
];

/** Where the count of new leads goes. Pages are built without it; `withLeadsBadge` fills it in once per response. */
export const LEADS_BADGE_TOKEN = "<!--leads-badge-->";
/** Where the owner's avatar and @handle go in the desktop sidebar; filled in by `withLeadsBadge`. */
export const SIDE_ME_TOKEN = "<!--side-me-->";

/** Replaces the badge placeholder with the number of leads waiting for a reply (nothing when there are none). */
export function withLeadsBadge(doc: string, newLeads: number, handle?: string): string {
  const badge = newLeads > 0 ? `<span class="badge-count" aria-label="${newLeads} ${newLeads === 1 ? "lead nuevo" : "leads nuevos"}">${Math.floor(newLeads)}</span>` : "";
  const name = (handle ?? "").replace(/^@/, "").trim();
  const me = name === "" ? html`<div class="avatar" aria-hidden="true">M</div><span>Motor de contenido</span>` : html`<div class="avatar" aria-hidden="true">${name.charAt(0).toUpperCase()}</div><span>@${name}</span>`;
  return doc.replaceAll(LEADS_BADGE_TOKEN, () => badge).replaceAll(SIDE_ME_TOKEN, () => me.value);
}

export interface LayoutOptions {
  title: string;
  /** Links of the "Más" menu (screens that are not in the tab bar). */
  nav: Raw;
  body: Raw;
  /** Tab that is highlighted as the current screen; null for secondary screens. */
  active?: TabId | null;
  /** Wide screens: let the page use the whole content area (Hoy, Grabar, Leads) instead of a reading column. */
  wide?: boolean;
  /** Left side of the top bar; defaults to the app name. */
  me?: Raw;
  /** Small text on the right of the top bar. */
  meta?: Raw;
}

/** A complete HTML document with one embedded stylesheet and no external assets; a page may add its own nonce'd script in its body. */
export function layout(opts: LayoutOptions): string {
  const side = TABS.map(
    ([id, href, label]) =>
      html`<a href="${href}" class="side-link${opts.active === id ? " on" : ""}"${opts.active === id ? raw(' aria-current="page"') : ""}>${raw(ICONS[id])}${label}${id === "leads" ? raw(LEADS_BADGE_TOKEN) : ""}</a>`,
  );
  const tabs = TABS.map(
    ([id, href, label]) =>
      html`<a href="${href}" class="tab${opts.active === id ? " on" : ""}"${opts.active === id ? raw(' aria-current="page"') : ""}>${id === "leads" ? raw(LEADS_BADGE_TOKEN) : ""}${raw(ICONS[id])}${label}</a>`,
  );
  return html`<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${opts.title}</title>
<style>${raw(STYLE)}</style>
</head>
<body>
<aside class="side">
<div class="side-me">${raw(SIDE_ME_TOKEN)}</div>
<nav aria-label="Principal">${side}</nav>
<p class="side-h">Más</p>
<nav class="side-more" aria-label="Otras pantallas">${opts.nav}</nav>
</aside>
<div class="app">
<header class="top${opts.meta ? "" : " bare"}"><div class="me">${opts.me ?? html`<a href="/">Motor de contenido</a>`}</div><div class="top-right">${opts.meta ?? ""}<details class="more"><summary>Más</summary><nav aria-label="Más pantallas">${opts.nav}</nav></details></div></header>
<main${opts.wide ? raw(' class="wide"') : ""}>${opts.body}</main>
</div>
<nav class="tabs" aria-label="Secciones">${tabs}</nav>
</body>
</html>
`.value;
}
