import { randomBytes, timingSafeEqual } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, readFile, readdir, realpath, rm, stat } from "node:fs/promises";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { basename, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import type { Client } from "@libsql/client";
import { isKitReady, loadBrandKit } from "../brand/load.ts";
import { accentFor, DEFAULT_ACCENTS, DEFAULT_CAROUSEL_CONFIG, giftFor, loadCarouselConfig } from "../carousel/config.ts";
import { buildLeadReply, type LeadReply } from "../leads/reply.ts";
import { ExportError, exportForEdit } from "../export/run.ts";
import { parseScriptMd } from "../export/parse.ts";
import { findTakes } from "../export/takes.ts";
import {
  getActivityStats,
  getCarousel,
  getCarouselPillar,
  getCarouselByPlan,
  getPlanByDate,
  getPostMortem,
  getScript,
  getScriptBrief,
  latestRunsByTask,
  latestWeights,
  listCarousels,
  listLeads,
  listOutlierDetails,
  listPlanScripts,
  listPostMortems,
  listScripts,
  setLeadStatus,
  setScriptStatus,
  type LeadStatus,
  type ScriptStatus,
} from "../db/repo.ts";
import { approvePostMortemLesson } from "../learn/approve.ts";
import { buildCarouselCaption, buildReelCaption, buildTikTokCaption, commentKeywordFor, type CaptionExtras } from "../publish/caption.ts";
import { findCover, findFinalVideo } from "../publish/final-video.ts";
import { PublishError } from "../publish/instagram-publish.ts";
import { defaultToJpeg, type ImageConverter } from "../publish/jpeg.ts";
import { beginPublication, executeCarousel, executeReel, executeStory, type PublishDeps } from "../publish/run.ts";
import type { PublishingSetup } from "../publish/setup.ts";
import { slideToStory } from "../publish/story-image.ts";
import { findStory, listStories } from "../publish/stories.ts";
import { getTikTokUpload, latestPublication, markFailed, markTikTokUploaded, resolveUnknownAsFailed, type PublicationKind } from "../publish/store.ts";
import { addDays, growthStats, rankSharedPosts } from "../growth/math.ts";
import { listFollowerCounts, listOwnPostShares, recordFollowerCount } from "../growth/store.ts";
import { localDate } from "../planner/run.ts";
import { checkBudget, startOfDayMs } from "../runner/budget.ts";
import { buildAgentCards } from "./agents.ts";
import { escapeHtml, FONT_PATH, raw, withLeadsBadge } from "./html.ts";
import { isAllowedRemote } from "./tailnet.ts";
import { probeVideoSeconds, receiveStory, STORY_LIMITS, STORY_MAX_VIDEO_SECONDS, type StoryLimits } from "./story-upload.ts";
import { createEditorRoutes } from "./editor.ts";
import { createEditorRuns, defaultRunStep, siguienteAccion, type Accion, type RunStep } from "./editor-run.ts";
import { conMisEstilos } from "./estilos-guardados-vista.ts";
import { createMarcaRoutes } from "./marca.ts";
import { createReferenciasRoutes } from "./referencias.ts";
import { defaultRunTool, defaultTieneYtDlp, type RunTool } from "./referencias-estudio.ts";
import { DEFAULT_UPLOAD_LIMITS, receiveTakes, UploadError, type UploadLimits } from "./takes-upload.ts";
import {
  carouselDetailView,
  carouselsView,
  exportDoneView,
  grabarListView,
  grabarView,
  growthView,
  leadsView,
  learningView,
  lessonsView,
  notFoundView,
  publishView,
  storiesView,
  outliersView,
  plainMessageView,
  type PublishPageData,
  scriptDetailView,
  scriptsView,
  todayView,
  type BrandStatus,
  type LeadFilter,
  type PillarMap,
  type ScriptSource,
} from "./views.ts";
import { newsView, type NewsViewData } from "./views.ts";
import { NOMBRE_MP4, videosDeManifiesto, type VideoLamina } from "./carrusel-animado.ts";
import { writeNewsScript } from "../news/run.ts";
import { getNewsByScript, getNewsItem, listRecentNews } from "../news/store.ts";
import { NEWS_SOURCE_LABELS, NEWS_SOURCES } from "../news/types.ts";
import { BudgetExceededError } from "../runner/errors.ts";
import type { Runner } from "../runner/runner.ts";

export const MAX_BODY_BYTES = 10 * 1024;
/** The publish form carries a caption of up to 2200 characters; accents and emoji grow when url-encoded. */
const MAX_PUBLISH_BODY_BYTES = 64 * 1024;
const DAY_MS = 86_400_000;
const OUTLIER_WINDOW_DAYS = 14;
/** The Noticias screen shows today and the last week. */
const NEWS_PANEL_DAYS = 7;
const FILES_PREFIX = "/archivos/";

const CSP = "default-src 'none'; img-src 'self'; font-src 'self'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'";

/** The one font file the panel serves, self-hosted so no page ever asks a third party for it. */
const FONT_FILE = fileURLToPath(new URL("../../assets/fonts/bricolage-grotesque.woff2", import.meta.url));

/** Allowed script status changes; anything else is a 409. */
const TRANSITIONS: Record<string, readonly string[]> = {
  draft: ["approved", "rejected"],
  approved: ["filmed"],
};

/** Allowed lead status changes; anything else is a 409. */
const LEAD_TRANSITIONS: Record<string, readonly string[]> = {
  new: ["contacted", "lost"],
  contacted: ["won", "lost"],
};
const LEADS_WINDOW_DAYS = 30;
const LEAD_FILTERS: readonly string[] = ["new", "contacted", "won", "lost", "todos"];

function parseLeadFilter(value: string | null): LeadFilter;
function parseLeadFilter(value: string | null, fallback: null): LeadFilter | null;
function parseLeadFilter(value: string | null, fallback: LeadFilter | null = "new"): LeadFilter | null {
  return value !== null && LEAD_FILTERS.includes(value) ? (value as LeadFilter) : fallback;
}

export interface PanelOptions {
  db: Client;
  brandDir: string;
  outRoot: string;
  now: () => Date;
  timeZone: string;
  /** Where uploaded takes live, one folder per script. Defaults to `data/takes`. */
  takesRoot?: string;
  /** Where "Exportar para edición" writes. Defaults to `out/edit`. */
  exportRoot?: string;
  /** Upload size limits; the defaults are 2 GB per file and 4 GB per request. */
  uploadLimits?: UploadLimits;
  /** Where stories (uploaded or made from a slide) live, one folder per story. Defaults to `out/historias`. */
  storiesRoot?: string;
  /** Size limits of a story upload: 8 MB per image, 100 MB per video by default. */
  storyLimits?: StoryLimits;
  /** Duration of an uploaded story video in seconds, or null when unknown (then it is accepted). Defaults to `ffprobe`. */
  probeVideoSeconds?: (path: string) => Promise<number | null>;
  /** Converts an uploaded PNG to JPEG (the only format Instagram takes for story images). Defaults to macOS `sips`. */
  convertToJpeg?: ImageConverter;
  /** Builds the 1080x1920 story JPEG from a carousel slide PNG. Defaults to `ffmpeg`. */
  slideToStory?: ImageConverter;
  /** Hostnames or IPs, without port, accepted in Host and Origin besides loopback (the tailnet IP and MagicDNS name). */
  extraHosts?: readonly string[];
  /** Names served over https by `tailscale serve` (port 443): accepted as a bare Host with an https:// Origin. */
  httpsHosts?: readonly string[];
  /** Instagram + R2 tools for the "Publicar" flow, or the names of the env variables that are missing. Omitted means not configured. */
  publishing?: PublishingSetup;
  /** Runs a publication after the response is sent: it must call `start` exactly once. Defaults to fire-and-forget; tests collect the promises to await them. */
  runBackground?: (start: () => Promise<unknown>) => void;
  /** LLM runner for "Hacer guion de esta noticia" (same writer and daily budget as the job). Omitted: the button explains it is off. */
  runner?: Runner;
  /** The video editor screens: how a step of the editor runs and how the next step is decided. Tests replace both; omitted means the real command line. */
  editor?: { runStep?: RunStep; siguiente?: (dir: string) => Promise<Accion> };
  /**
   * «Copiar un estilo»: where the studied reference reels live (default `out/referencias`), how the study kit and ffmpeg run,
   * whether a video can be brought from a link, and where the editor's fonts are. Tests replace them; omitted means the real ones.
   */
  referencias?: { root?: string; runTool?: RunTool; tieneYtDlp?: () => Promise<boolean>; fontRoots?: string[] };
}

/** A bare DNS name or IPv4 address: no scheme, port or path. */
const PLAIN_HOST = /^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/;

/** Max bytes of an unread request body that are discarded after an early error response. */
const DRAIN_LIMIT_BYTES = 16 * 1024 * 1024;
const DRAIN_TIMEOUT_MS = 10_000;

/** After answering a POST early, reads and discards what the client is still sending so it can see the response. */
function drainRequest(req: http.IncomingMessage): void {
  if (req.readableEnded || req.destroyed) return;
  let seen = 0;
  const timer = setTimeout(() => req.destroy(), DRAIN_TIMEOUT_MS);
  timer.unref();
  req.on("data", (chunk: Buffer) => {
    seen += chunk.length;
    if (seen > DRAIN_LIMIT_BYTES) req.destroy();
  });
  req.on("close", () => clearTimeout(timer));
  req.resume();
}

const SAFE_ID = /^[A-Za-z0-9._-]+$/;

/** The publications.kind of each publish URL segment. */
function publicationKind(segment: "reel" | "carrusel" | "historia"): PublicationKind {
  return segment === "reel" ? "reel" : segment === "carrusel" ? "carousel" : "story";
}
const FILMABLE: readonly string[] = ["approved", "filmed"];

class HttpError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/** The CSP of a page with one inline script: it runs only with this response's nonce. */
function cspWithNonce(nonce: string): string {
  return CSP.replace("default-src 'none';", `default-src 'none'; script-src 'nonce-${nonce}';`);
}

/** Pages that preview a video also allow media from this panel itself, and nothing else. */
function cspWithMedia(csp: string): string {
  return csp.replace("default-src 'none';", "default-src 'none'; media-src 'self';");
}

/** Pages that poll this panel (the «Editando» progress) may fetch from this same origin, and nothing else. */
function cspWithConnect(csp: string): string {
  return csp.replace("default-src 'none';", "default-src 'none'; connect-src 'self';");
}

function securityHeaders(nonce?: string, media = false, connect = false): Record<string, string> {
  let csp = nonce === undefined ? CSP : cspWithNonce(nonce);
  if (connect) csp = cspWithConnect(csp);
  return {
    "Content-Security-Policy": media ? cspWithMedia(csp) : csp,
    "X-Content-Type-Options": "nosniff",
    // same-origin, never no-referrer: under no-referrer browsers send `Origin: null` on form POSTs and assertSameOrigin rejects them.
    "Referrer-Policy": "same-origin",
    "Cache-Control": "no-store",
  };
}

function sendHtml(res: http.ServerResponse, status: number, body: string, nonce?: string, media = false, connect = false): void {
  res.writeHead(status, { ...securityHeaders(nonce, media, connect), "Content-Type": "text/html; charset=utf-8" });
  res.end(body);
}

function redirect(res: http.ServerResponse, location: string): void {
  res.writeHead(303, { ...securityHeaders(), Location: location });
  res.end();
}

function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

function readBody(req: http.IncomingMessage, maxBytes = MAX_BODY_BYTES): Promise<string> {
  return new Promise((resolveBody, reject) => {
    const declared = Number(req.headers["content-length"] ?? 0);
    if (declared > maxBytes) {
      req.resume();
      reject(new HttpError(413, "El pedido es demasiado grande."));
      return;
    }
    const chunks: Buffer[] = [];
    let size = 0;
    let tooBig = false;
    req.on("data", (chunk: Buffer) => {
      if (tooBig) return;
      size += chunk.length;
      if (size > maxBytes) {
        tooBig = true;
        chunks.length = 0;
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => (tooBig ? reject(new HttpError(413, "El pedido es demasiado grande.")) : resolveBody(Buffer.concat(chunks).toString("utf8"))));
    req.on("error", reject);
  });
}

/** True when `tailscale serve` attached a non-empty Tailscale-User-Login (a signed-in tailnet user made the request). */
function hasServeIdentity(req: http.IncomingMessage): boolean {
  const value = req.headers["tailscale-user-login"];
  return (Array.isArray(value) ? value.join("") : (value ?? "")).trim() !== "";
}

function decodeSegment(segment: string): string | null {
  try {
    return decodeURIComponent(segment);
  } catch {
    return null;
  }
}

export function createPanelServer(opts: PanelOptions): http.Server {
  const { db, brandDir, outRoot, now, timeZone } = opts;
  const takesRoot = resolve(opts.takesRoot ?? "data/takes");
  const exportRoot = resolve(opts.exportRoot ?? "out/edit");
  const limits = opts.uploadLimits ?? DEFAULT_UPLOAD_LIMITS;
  const storiesRoot = resolve(opts.storiesRoot ?? "out/historias");
  const storyLimits = opts.storyLimits ?? STORY_LIMITS;
  const probeStoryVideo = opts.probeVideoSeconds ?? ((p: string) => probeVideoSeconds(p));
  const toJpeg = opts.convertToJpeg ?? defaultToJpeg;
  const slideConverter = opts.slideToStory ?? slideToStory;
  const csrfToken = randomBytes(32).toString("hex");
  const publishing: PublishingSetup = opts.publishing ?? { ok: false, missing: ["IG_GRAPH_TOKEN", "IG_USER_ID", "R2_ACCOUNT_ID", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY", "R2_BUCKET"] };
  const runBackground = opts.runBackground ?? ((start: () => Promise<unknown>) => void start().catch(() => undefined));
  let server!: http.Server;

  // Names (no port) that may reach the panel besides loopback: the tailnet IP and its MagicDNS name. Matched exactly.
  const extraHosts = (opts.extraHosts ?? []).map((h) => h.trim().toLowerCase()).filter((h) => PLAIN_HOST.test(h));

  // Names served over https by `tailscale serve` on 443: they arrive as a bare Host (no port) with an https Origin.
  const httpsHosts = (opts.httpsHosts ?? []).map((h) => h.trim().toLowerCase()).filter((h) => PLAIN_HOST.test(h));

  const ownHosts = (): string[] => {
    const port = (server.address() as AddressInfo | null)?.port;
    return port === undefined ? [] : [`127.0.0.1:${port}`, `localhost:${port}`, `[::1]:${port}`, ...extraHosts.map((h) => `${h}:${port}`), ...httpsHosts];
  };

  const ownOrigins = (): string[] => {
    const port = (server.address() as AddressInfo | null)?.port;
    if (port === undefined) return [];
    return [
      ...[`127.0.0.1:${port}`, `localhost:${port}`, `[::1]:${port}`, ...extraHosts.map((h) => `${h}:${port}`)].map((h) => `http://${h}`),
      ...httpsHosts.map((h) => `https://${h}`),
    ];
  };

  function assertSameOrigin(req: http.IncomingMessage): void {
    const host = req.headers.host;
    if (!host || !ownHosts().includes(host.toLowerCase())) throw new HttpError(403, "Host no permitido.");
    const origin = req.headers.origin;
    if (origin !== undefined && !ownOrigins().includes(origin.toLowerCase())) throw new HttpError(403, "Origen no permitido.");
  }

  /** Every screen shows how many leads wait for a reply on the Leads tab, so it is counted per response. */
  async function reply(res: http.ServerResponse, status: number, body: string, nonce?: string, media = false, connect = false): Promise<void> {
    let waiting = 0;
    try {
      waiting = (await listLeads(db, { status: "new" })).length;
    } catch {
      waiting = 0;
    }
    // The desktop sidebar shows who the panel belongs to on every screen, so the handle is read per response too.
    const handle = (await loadCarouselConfig(brandDir).catch(() => null))?.handle;
    sendHtml(res, status, withLeadsBadge(body, waiting, handle), nonce, media, connect);
  }

  let fontCache: Buffer | undefined;
  async function serveFont(res: http.ServerResponse): Promise<void> {
    fontCache ??= await readFile(FONT_FILE).catch(() => undefined);
    if (!fontCache) throw new HttpError(404, "No encontrado.");
    res.writeHead(200, { ...securityHeaders(), "Cache-Control": "public, max-age=604800", "Content-Type": "font/woff2", "Content-Length": String(fontCache.length) });
    res.end(fontCache);
  }

  /** Pillar names from the brand kit and their accent colors from carrusel.json. */
  async function pillarMap(): Promise<PillarMap> {
    const [kit, config] = await Promise.all([loadBrandKit(brandDir).catch(() => null), loadCarouselConfig(brandDir).catch(() => null)]);
    const accents = config?.accents ?? DEFAULT_ACCENTS;
    const names = new Map<string, string>(Object.keys(accents).map((id) => [id, id]));
    for (const p of kit?.pillars ?? []) names.set(p.id, p.name);
    return new Map([...names].map(([id, name]) => [id, { name, accent: accentFor(accents, id) }]));
  }

  async function brandStatus(): Promise<BrandStatus> {
    try {
      const kit = await loadBrandKit(brandDir);
      return { placeholdersLeft: kit.placeholdersLeft };
    } catch (err) {
      return { error: (err as Error).message };
    }
  }

  async function serveStatic(req: http.IncomingMessage, res: http.ServerResponse, rawRel: string): Promise<void> {
    const rel = decodeSegment(rawRel);
    if (rel === null || rel.includes("\0")) throw new HttpError(404, "No encontrado.");
    // Animated slides: only `<carousel>/animado/slide-NN.mp4`, streamed with Range so the phone can scrub.
    if (rel.toLowerCase().endsWith(".mp4")) return serveAnimado(req, res, rel);
    if (!rel.toLowerCase().endsWith(".png")) throw new HttpError(404, "No encontrado.");
    const root = resolve(outRoot);
    const target = resolve(root, rel);
    if (target !== root && !target.startsWith(root + sep)) throw new HttpError(404, "No encontrado.");
    let data: Buffer;
    try {
      const [realRoot, realTarget] = await Promise.all([realpath(root), realpath(target)]);
      if (!realTarget.startsWith(realRoot + sep)) throw new HttpError(404, "No encontrado.");
      data = await readFile(realTarget);
    } catch (err) {
      if (err instanceof HttpError) throw err;
      throw new HttpError(404, "No encontrado.");
    }
    res.writeHead(200, { ...securityHeaders(), "Content-Type": "image/png", "Content-Length": String(data.length) });
    res.end(data);
  }

  async function serveAnimado(req: http.IncomingMessage, res: http.ServerResponse, rel: string): Promise<void> {
    const partes = rel.split("/");
    if (partes.length !== 3 || partes[1] !== "animado" || !NOMBRE_MP4.test(partes[2]!) || partes[0] === "." || partes[0] === ".." || partes[0] === "") throw new HttpError(404, "No encontrado.");
    const root = resolve(outRoot);
    const target = resolve(root, ...partes);
    if (!target.startsWith(root + sep)) throw new HttpError(404, "No encontrado.");
    let real: string;
    let size: number;
    try {
      const [realRoot, realTarget] = await Promise.all([realpath(root), realpath(target)]);
      // A symlink pointing anywhere else (even inside the root) is refused: the real file must be the asked one.
      if (realTarget !== join(realRoot, ...partes)) throw new HttpError(404, "No encontrado.");
      const st = await stat(realTarget);
      if (!st.isFile()) throw new HttpError(404, "No encontrado.");
      real = realTarget;
      size = st.size;
    } catch (err) {
      if (err instanceof HttpError) throw err;
      throw new HttpError(404, "No encontrado.");
    }
    return serveFile(req, res, real, size, "video/mp4");
  }

  /** The animated version of a carousel, read from its `animado/animado.json`; [] when there is none. */
  async function carouselVideos(outDir: string | null): Promise<VideoLamina[]> {
    if (!outDir) return [];
    const root = resolve(outRoot);
    const dir = resolve(outDir);
    const rel = relative(root, dir);
    if (rel === "" || rel.startsWith("..") || resolve(root, rel) !== dir) return [];
    try {
      const json: unknown = JSON.parse(await readFile(join(dir, "animado", "animado.json"), "utf8"));
      return videosDeManifiesto(json, `${FILES_PREFIX}${[...rel.split(sep), "animado"].map(encodeURIComponent).join("/")}/`);
    } catch {
      return [];
    }
  }

  async function carouselImages(outDir: string | null): Promise<string[]> {
    if (!outDir) return [];
    const root = resolve(outRoot);
    const dir = resolve(outDir);
    const rel = relative(root, dir);
    if (rel === "" || rel.startsWith("..") || resolve(root, rel) !== dir) return [];
    try {
      const files = (await readdir(dir)).filter((f) => f.toLowerCase().endsWith(".png")).sort();
      return files.map((f) => `${FILES_PREFIX}${[...rel.split(sep), f].map(encodeURIComponent).join("/")}`);
    } catch {
      return [];
    }
  }

  /** Absolute paths of a carousel's PNG slides in order, only from a folder inside the carousels root. */
  async function carouselPngPaths(outDir: string | null): Promise<string[]> {
    if (!outDir) return [];
    const root = resolve(outRoot);
    const dir = resolve(outDir);
    const rel = relative(root, dir);
    if (rel === "" || rel.startsWith("..") || resolve(root, rel) !== dir) return [];
    try {
      return (await readdir(dir)).filter((f) => f.toLowerCase().endsWith(".png")).sort().map((f) => join(dir, f));
    } catch {
      return [];
    }
  }

  async function ownHandle(): Promise<string | null> {
    const handle = (await loadCarouselConfig(brandDir).catch(() => null))?.handle;
    const name = handle?.replace(/^@/, "").trim();
    return name ? name : null;
  }

  function publishDeps(handle: string | null): PublishDeps | null {
    return publishing.ok ? { db, ...publishing.tools, now, ownHandle: handle } : null;
  }

  async function publishPage(res: http.ServerResponse, status: number, d: Omit<PublishPageData, "csrf" | "handle" | "setupMissing" | "nonce" | "publication">): Promise<void> {
    const nonce = randomBytes(16).toString("base64url");
    const sourceId = d.action.split("/").pop() ?? "";
    const publication = await latestPublication(db, d.kind, decodeURIComponent(sourceId));
    const storyAction = d.kind === "carousel" ? `/historias/desde-carrusel/${sourceId}` : undefined;
    return reply(res, status, publishView({ ...d, ...(storyAction !== undefined && { storyAction }), csrf: csrfToken, handle: await ownHandle(), setupMissing: publishing.ok ? null : publishing.missing, publication, nonce }), nonce, true);
  }

  /** What the reel publish page and its POST both need: a recorded script. */
  async function publishableScript(id: string) {
    const script = await getScript(db, id);
    if (!script) throw new HttpError(404, "No encontrado.");
    if (!["approved", "filmed", "published"].includes(script.status)) throw new HttpError(409, `Solo se publica un guion grabado; este está "${script.status}".`);
    return script;
  }

  /** Pillar hashtags and the comment keyword of the pillar's offer; empty when the brand files cannot be read. */
  async function captionExtras(pillar: string | null): Promise<CaptionExtras> {
    const [kit, config] = await Promise.all([loadBrandKit(brandDir).catch(() => null), loadCarouselConfig(brandDir).catch(() => null)]);
    return { pillar, hashtags: config?.hashtags, keyword: kit ? commentKeywordFor(pillar, kit.offers, config?.offerByPillar) : null };
  }

  async function reelPageData(id: string, captionOverride?: string, formError: string | null = null): Promise<Omit<PublishPageData, "csrf" | "handle" | "setupMissing" | "nonce" | "publication">> {
    const script = await publishableScript(id);
    const video = await findFinalVideo(exportRoot, script.id);
    const found = await findCover(exportRoot, script.id);
    const cover: PublishPageData["cover"] = found.ok ? { state: "ok", src: `/portada/${encodeURIComponent(script.id)}` } : found.reason === "invalid" ? { state: "invalid", message: found.message } : { state: "missing" };
    const blocker =
      video.ok
        ? null
        : video.reason === "invalid"
          ? raw(escapeHtml(video.message))
          : raw(`Todavía no hay video final. Guarda el video editado como <code>out/edit/${escapeHtml(script.id)}/FINAL.mp4</code> y recarga esta página.`);
    const extras = await captionExtras(script.pillar);
    const defaultCaption = buildReelCaption(script.title, script.bodyMd, extras);
    const uploadedAt = await getTikTokUpload(db, script.id);
    const sid = encodeURIComponent(script.id);
    return {
      kind: "reel",
      title: script.title,
      backHref: `/guiones/${encodeURIComponent(script.id)}`,
      backLabel: "Detalle del guion",
      action: `/publicar/reel/${encodeURIComponent(script.id)}`,
      caption: captionOverride ?? defaultCaption,
      tiktok: video.ok
        ? {
            caption: buildTikTokCaption(defaultCaption, extras.keyword),
            videoSrc: `/final/${sid}`,
            downloadName: `tiktok-${script.id}.mp4`,
            cover: found.ok ? { src: `/portada/${sid}`, downloadName: `tiktok-portada-${script.id}.jpg` } : null,
            uploadedAt,
            action: `/publicar/reel/${sid}/tiktok`,
          }
        : null,
      media: video.ok ? { type: "video", src: `/final/${encodeURIComponent(script.id)}` } : null,
      cover,
      blocker,
      formError,
    };
  }

  async function carouselPageData(id: string, captionOverride?: string, formError: string | null = null): Promise<Omit<PublishPageData, "csrf" | "handle" | "setupMissing" | "nonce" | "publication">> {
    const carousel = await getCarousel(db, id);
    if (!carousel) throw new HttpError(404, "No encontrado.");
    const srcs = await carouselImages(carousel.outDir);
    let defaultCaption = carousel.title;
    let storedKeyword: string | null = null;
    let storedPillar: string | null = null;
    let parsed: unknown = null;
    try {
      parsed = JSON.parse(carousel.slidesJson);
    } catch {
      /* the caption builder falls back to the title */
    }
    const stored = parsed as { caption?: unknown; pillar?: unknown; keyword?: unknown } | null;
    if (typeof stored?.pillar === "string") storedPillar = stored.pillar;
    if (typeof stored?.keyword === "string") storedKeyword = stored.keyword;
    if (typeof stored?.caption === "string" && stored.caption.trim() !== "") {
      defaultCaption = stored.caption;
    } else {
      const extras = await captionExtras(storedPillar ?? (await getCarouselPillar(db, carousel)));
      defaultCaption = buildCarouselCaption(carousel.title, carousel.slidesJson, storedKeyword ? { ...extras, keyword: storedKeyword } : extras);
    }
    return {
      kind: "carousel",
      title: carousel.title,
      backHref: `/carruseles/${encodeURIComponent(carousel.id)}`,
      backLabel: "Carrusel",
      action: `/publicar/carrusel/${encodeURIComponent(carousel.id)}`,
      caption: captionOverride ?? defaultCaption,
      media: srcs.length === 0 ? null : { type: "images", srcs },
      cover: null,
      // One image (an infografía) goes out as a single image post; 2 to 20 as a carousel.
      blocker: srcs.length >= 1 && srcs.length <= 20 ? null : raw(srcs.length === 0 ? "No se encontraron las imágenes PNG de este carrusel." : `Una publicación de Instagram lleva entre 1 y 20 imágenes; esta tiene ${srcs.length}.`),
      formError,
    };
  }

  async function storyPageData(id: string, formError: string | null = null): Promise<Omit<PublishPageData, "csrf" | "handle" | "setupMissing" | "nonce" | "publication">> {
    const story = await findStory(storiesRoot, id);
    if (!story) throw new HttpError(404, "No encontrado.");
    const src = `/historia-media/${encodeURIComponent(story.id)}`;
    return {
      kind: "story",
      title: `Historia ${story.id}`,
      backHref: "/historias",
      backLabel: "Historias",
      action: `/publicar/historia/${encodeURIComponent(story.id)}`,
      caption: "",
      media: story.kind === "video" ? { type: "video", src } : { type: "image", src },
      cover: null,
      blocker: null,
      formError,
    };
  }

  async function storiesPage(res: http.ServerResponse): Promise<void> {
    const found = await listStories(storiesRoot, 30);
    const stories = await Promise.all(found.map(async (s) => ({ id: s.id, kind: s.kind, createdMs: s.mtimeMs, publication: await latestPublication(db, "story", s.id) })));
    return reply(res, 200, storiesView({ csrf: csrfToken, stories, limits: storyLimits }));
  }

  function newStoryId(): string {
    return `h-${now().toISOString().slice(0, 19).replace(/[-:T]/g, "")}-${randomBytes(3).toString("hex")}`;
  }

  async function handleStoryUpload(req: http.IncomingMessage, res: http.ServerResponse, query: URLSearchParams): Promise<void> {
    // Streamed like the takes: the token travels in the query string; Origin and Host were already checked.
    if (!safeEqual(query.get("csrf") ?? "", csrfToken)) throw new HttpError(403, "Token inválido.");
    const id = newStoryId();
    const dir = join(storiesRoot, id);
    try {
      const saved = await receiveStory(req, dir, storyLimits);
      if (saved.kind === "video") {
        const seconds = await probeStoryVideo(saved.path).catch(() => null);
        if (seconds !== null && seconds > STORY_MAX_VIDEO_SECONDS) {
          throw new HttpError(400, `El video dura ${Math.round(seconds)} segundos; una historia admite como máximo ${STORY_MAX_VIDEO_SECONDS} segundos. Recórtalo y vuelve a subirlo.`);
        }
      }
      if (saved.ext === ".png") {
        try {
          await toJpeg(saved.path, join(dir, "story.jpg"));
        } catch (err) {
          throw new HttpError(422, (err as Error).message);
        }
        await rm(saved.path, { force: true });
      }
    } catch (err) {
      await rm(dir, { recursive: true, force: true });
      if (err instanceof UploadError) throw new HttpError(err.status, err.message);
      throw err;
    }
    return redirect(res, `/publicar/historia/${encodeURIComponent(id)}`);
  }

  /** Creates a story from slide 1 of a carousel (centered on a 1080x1920 canvas of the slide's own background color). */
  async function handleStoryFromCarousel(res: http.ServerResponse, carouselId: string): Promise<void> {
    const carousel = await getCarousel(db, carouselId);
    if (!carousel) throw new HttpError(404, "No encontrado.");
    const slide = (await carouselPngPaths(carousel.outDir))[0];
    if (!slide) throw new HttpError(409, "No se encontraron las imágenes PNG de este carrusel.");
    const id = newStoryId();
    const dir = join(storiesRoot, id);
    try {
      await mkdir(dir, { recursive: true });
      await slideConverter(slide, join(dir, "story.jpg"));
    } catch (err) {
      await rm(dir, { recursive: true, force: true });
      throw new HttpError(422, err instanceof Error ? err.message : "No se pudo crear la historia.");
    }
    return redirect(res, `/publicar/historia/${encodeURIComponent(id)}`);
  }

  /** Serves exactly <exportRoot>/<id>/PORTADA.jpg (a validated JPEG); no Range, it is small. */
  async function serveCover(res: http.ServerResponse, id: string): Promise<void> {
    const cover = await findCover(exportRoot, id);
    if (!cover.ok) throw new HttpError(404, "No encontrado.");
    const bytes = await readFile(cover.path);
    res.writeHead(200, { ...securityHeaders(), "Content-Type": "image/jpeg", "Content-Length": String(bytes.length) });
    res.end(bytes);
  }

  /** Serves exactly <exportRoot>/<id>/FINAL.mp4, with Range so the browser can seek. */
  async function serveFinalVideo(req: http.IncomingMessage, res: http.ServerResponse, id: string): Promise<void> {
    const video = await findFinalVideo(exportRoot, id);
    if (!video.ok) throw new HttpError(404, "No encontrado.");
    return serveFile(req, res, video.path, video.sizeBytes, "video/mp4");
  }

  /** Serves a story's media (image or video) from its folder, with Range so a video can seek. */
  async function serveStoryMedia(req: http.IncomingMessage, res: http.ServerResponse, id: string): Promise<void> {
    const story = await findStory(storiesRoot, id);
    if (!story) throw new HttpError(404, "No encontrado.");
    return serveFile(req, res, story.path, story.sizeBytes, story.contentType);
  }

  async function serveFile(req: http.IncomingMessage, res: http.ServerResponse, path: string, size: number, contentType: string): Promise<void> {
    const headers = { ...securityHeaders(), "Content-Type": contentType, "Accept-Ranges": "bytes" };
    const range = req.headers.range;
    let start = 0;
    let end = size - 1;
    let status = 200;
    if (range !== undefined) {
      const m = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
      if (!m || (m[1] === "" && m[2] === "")) {
        res.writeHead(416, { ...headers, "Content-Range": `bytes */${size}` });
        res.end();
        return;
      }
      if (m[1] === "") {
        start = Math.max(0, size - Number(m[2]));
      } else {
        start = Number(m[1]);
        if (m[2] !== "") end = Math.min(end, Number(m[2]));
      }
      if (start >= size || start > end) {
        res.writeHead(416, { ...headers, "Content-Range": `bytes */${size}` });
        res.end();
        return;
      }
      status = 206;
    }
    res.writeHead(status, { ...headers, "Content-Length": String(end - start + 1), ...(status === 206 && { "Content-Range": `bytes ${start}-${end}/${size}` }) });
    const stream = createReadStream(path, { start, end });
    stream.on("error", () => res.destroy());
    res.on("close", () => stream.destroy());
    stream.pipe(res);
  }

  async function offerNames(): Promise<Map<string, string>> {
    try {
      const kit = await loadBrandKit(brandDir);
      return new Map(kit.offers.map((o) => [o.id, o.name]));
    } catch {
      return new Map();
    }
  }

  /** The takes folder of one script. The id comes from the URL, so it must be a plain name before it touches the disk. */
  function takesDirOf(scriptId: string): string {
    if (!SAFE_ID.test(scriptId) || scriptId === "." || scriptId === "..") throw new HttpError(404, "No encontrado.");
    return join(takesRoot, scriptId);
  }

  async function recordableScript(id: string) {
    const script = await getScript(db, id);
    if (!script) throw new HttpError(404, "No encontrado.");
    if (!FILMABLE.includes(script.status)) {
      throw new HttpError(409, `Solo se puede grabar un guion aprobado; este está "${script.status}".`);
    }
    return script;
  }

  async function publishLink(scriptId: string): Promise<{ hasFinal: boolean; publication: Awaited<ReturnType<typeof latestPublication>> }> {
    const [video, publication] = await Promise.all([findFinalVideo(exportRoot, scriptId), latestPublication(db, "reel", scriptId)]);
    return { hasFinal: video.ok, publication };
  }

  async function grabarPage(res: http.ServerResponse, id: string): Promise<void> {
    const script = await recordableScript(id);
    const found = await findTakes(takesDirOf(id));
    const takes = await Promise.all(
      found.map(async (t) => ({ name: basename(t.path), sizeBytes: t.sizeBytes, modifiedMs: (await stat(t.path)).mtimeMs })),
    );
    const nonce = randomBytes(16).toString("base64url");
    const publish = await publishLink(script.id);
    return reply(res, 200, grabarView({ script, parsed: parseScriptMd(script.bodyMd), takes, csrf: csrfToken, pillars: await pillarMap(), nonce, publish }), nonce);
  }

  async function todayPage(res: http.ServerResponse): Promise<void> {
    const current = now();
    const date = localDate(current, timeZone);
    const plan = await getPlanByDate(db, date);
    const dayStart = startOfDayMs(current, timeZone);
    const [planScripts, outliers, budget, brand, allScripts, carouselRow] = await Promise.all([
      plan ? listPlanScripts(db, plan.id) : Promise.resolve([]),
      listOutlierDetails(db, dayStart),
      checkBudget(db, { now: current, timeZone }),
      brandStatus(),
      listScripts(db),
      plan ? getCarouselByPlan(db, plan.id) : Promise.resolve(null),
    ]);
    const todayScripts = allScripts.filter((s) => (plan !== null && s.planId === plan.id) || s.createdAt >= dayStart);
    const carousel = carouselRow ? { row: carouselRow, thumbUrl: (await carouselImages(carouselRow.outDir))[0] ?? null } : null;
    const newLeads = (await listLeads(db, { status: "new" })).length;
    const [pillars, config, recentOutliers] = await Promise.all([
      pillarMap(),
      loadCarouselConfig(brandDir).catch(() => DEFAULT_CAROUSEL_CONFIG),
      listOutlierDetails(db, current.getTime() - OUTLIER_WINDOW_DAYS * DAY_MS),
    ]);
    const sources = new Map<string, ScriptSource>(recentOutliers.map((o) => [o.postId, { handle: o.handle, x: o.x }]));
    const [stats, runs] = await Promise.all([getActivityStats(db, dayStart), latestRunsByTask(db)]);
    const agents = buildAgentCards({ stats, runs, planSlots: plan ? plan.items.length : null, nowMs: current.getTime(), timeZone });
    return reply(res, 200, todayView({ date, plan, planScripts, todayScripts, carousel, csrf: csrfToken, outliers, budget, brand, newLeads, agents, timeZone, handle: config.handle, pillars, sources }));
  }

  async function handleUpload(req: http.IncomingMessage, res: http.ServerResponse, scriptId: string, query: URLSearchParams): Promise<void> {
    // The body is streamed, so the token travels in the query string; Origin and Host were already checked.
    if (!safeEqual(query.get("csrf") ?? "", csrfToken)) throw new HttpError(403, "Token inválido.");
    const script = await recordableScript(scriptId);
    const dir = takesDirOf(scriptId);
    let saved: string[];
    try {
      saved = await receiveTakes(req, dir, limits);
    } catch (err) {
      if (err instanceof UploadError) throw new HttpError(err.status, err.message);
      throw err;
    }
    if (saved.length > 0 && script.status === "approved") await setScriptStatus(db, script.id, "filmed");
    return redirect(res, `/grabar/${encodeURIComponent(script.id)}`);
  }

  async function leadsPage(res: http.ServerResponse, query: URLSearchParams): Promise<void> {
    const filter = parseLeadFilter(query.get("estado"));
    const since = now().getTime() - LEADS_WINDOW_DAYS * DAY_MS;
    const [rows, recent, names] = await Promise.all([
      listLeads(db, filter === "todos" ? {} : { status: filter }),
      listLeads(db, { sinceMs: since }),
      offerNames(),
    ]);
    const statusCounts: Record<LeadStatus, number> = { new: 0, contacted: 0, won: 0, lost: 0 };
    const byKeyword = new Map<string, number>();
    for (const l of recent) {
      statusCounts[l.status] += 1;
      byKeyword.set(l.keyword, (byKeyword.get(l.keyword) ?? 0) + 1);
    }
    const keywordCounts = [...byKeyword].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
    const gifts = await loadCarouselConfig(brandDir).then((c) => c.gifts, () => undefined);
    const replies = new Map<string, LeadReply>();
    for (const l of rows) {
      if (l.status === "new" || l.status === "contacted") replies.set(l.commentId, buildLeadReply({ lead: l, gift: giftFor(gifts, l.keyword) }));
    }
    const waiting = await listLeads(db, { status: "new" });
    const pendingKeywords = [...new Set(waiting.map((l) => l.keyword))];
    const nonce = randomBytes(16).toString("base64url");
    return reply(res, 200, leadsView({ rows, filter, statusCounts, keywordCounts, offerNames: names, csrf: csrfToken, replies, nonce, pending: waiting.length, pendingKeywords, nowMs: now().getTime() }), nonce);
  }

  async function growthPage(res: http.ServerResponse): Promise<void> {
    const today = localDate(now(), timeZone);
    const since = addDays(today, -90);
    const config = await loadCarouselConfig(brandDir).catch(() => DEFAULT_CAROUSEL_CONFIG);
    const goal = config.growthGoal;
    const platforms = await Promise.all(
      ([["instagram", "Instagram"], ["tiktok", "TikTok"]] as const).map(async ([id, name]) => {
        const series = await listFollowerCounts(db, id, since);
        return { id, name, series, stats: growthStats(series, today, goal) };
      }),
    );
    const topPosts = rankSharedPosts(await listOwnPostShares(db), 5);
    return reply(res, 200, growthView({ csrf: csrfToken, goal, platforms, topPosts }));
  }

  /** News of the last NEWS_PANEL_DAYS days, grouped by source; picked items first in their group. */
  async function newsPage(res: http.ServerResponse, status = 200, done: NewsViewData["done"] = null): Promise<void> {
    const rows = await listRecentNews(db, now().getTime() - NEWS_PANEL_DAYS * DAY_MS);
    const groups = NEWS_SOURCES.map((source) => ({
      source: NEWS_SOURCE_LABELS[source],
      items: rows
        .filter((r) => r.source === source)
        .sort((a, b) => Number(b.pickedAt !== null) - Number(a.pickedAt !== null))
        .map((r) => ({
          id: r.id,
          source: NEWS_SOURCE_LABELS[r.source],
          title: r.title,
          url: r.url,
          summary: r.summary,
          when: r.publishedAt ?? r.fetchedAt,
          stars: r.stars,
          score: r.score,
          picked: r.pickedAt !== null ? { why: r.pickWhy } : null,
          scriptId: r.scriptId,
        })),
    }));
    return reply(res, status, newsView({ csrf: csrfToken, groups, done }));
  }

  async function handleNewsScript(res: http.ServerResponse, itemId: string): Promise<void> {
    if (!(await getNewsItem(db, itemId))) throw new HttpError(404, "No encontrado.");
    if (!opts.runner) throw new HttpError(409, "El panel no tiene configurado quién escribe los guiones. Ábrelo con pnpm panel para poder usar este botón.");
    const brand = await loadBrandKit(brandDir).catch(() => null);
    if (!brand) throw new HttpError(409, "No se pudo leer el kit de marca.");
    if (!isKitReady(brand)) throw new HttpError(409, "El kit de marca todavía tiene marcadores sin completar.");
    let result;
    try {
      result = await writeNewsScript({ db, runner: opts.runner, brand, now: now(), timeZone, itemId });
    } catch (err) {
      if (err instanceof BudgetExceededError) throw new HttpError(429, "Ya se usó el tope diario de llamadas. Prueba mañana.");
      throw err;
    }
    if (!result) throw new HttpError(404, "No encontrado.");
    if (!result.ok) throw new HttpError(422, `El guion no pasó las validaciones (${result.errors.map((e) => e.code).join(", ")}). Prueba otra vez.`);
    return newsPage(res, 200, { scriptId: result.scriptId, title: result.script.title });
  }

  const refsRoot = resolve(opts.referencias?.root ?? "out/referencias");
  /** Responses of the «Tu estilo» screen: they also list the styles the owner saved and link to «Copiar un estilo». */
  const pantallasDeEstilo = new WeakSet<http.ServerResponse>();
  function sendJson(res: http.ServerResponse, status: number, body: unknown): void {
    res.writeHead(status, { ...securityHeaders(), "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify(body));
  }
  const editor = createEditorRoutes({
    exportRoot,
    brandDir,
    refsRoot,
    csrf: csrfToken,
    limits,
    now,
    runs: createEditorRuns({ exportRoot, runStep: opts.editor?.runStep ?? defaultRunStep, siguiente: opts.editor?.siguiente ?? siguienteAccion, runBackground, now }),
    fail: (status, message): never => {
      throw new HttpError(status, message);
    },
    page: async (res, status, body, nonce, media, connect) => reply(res, status, pantallasDeEstilo.has(res) && status === 200 ? await conMisEstilos(body, brandDir) : body, nonce, media, connect),
    json: sendJson,
    redirect,
    serveFile,
    safeEqual,
  });
  const referencias = createReferenciasRoutes({
    exportRoot,
    brandDir,
    refsRoot,
    csrf: csrfToken,
    limits,
    now,
    runTool: opts.referencias?.runTool ?? defaultRunTool,
    tieneYtDlp: opts.referencias?.tieneYtDlp ?? defaultTieneYtDlp,
    fontRoots: opts.referencias?.fontRoots ?? ["brand/recursos/fuentes", "assets/fonts"],
    runner: opts.runner,
    runBackground,
    fail: (status, message): never => {
      throw new HttpError(status, message);
    },
    page: (res, status, body, nonce, media, connect) => reply(res, status, body, nonce, media, connect),
    json: sendJson,
    redirect,
    serveFile,
    safeEqual,
  });

  const marca = createMarcaRoutes({
    brandDir,
    csrf: csrfToken,
    fail: (status, message): never => {
      throw new HttpError(status, message);
    },
    page: (res, status, body, nonce, media, connect) => reply(res, status, body, nonce, media, connect),
    redirect,
    serveFile,
    safeEqual,
  });

  async function handleGet(req: http.IncomingMessage, res: http.ServerResponse, path: string, query: URLSearchParams): Promise<void> {
    if (path === FONT_PATH) return serveFont(res);
    if (path.startsWith(FILES_PREFIX)) return serveStatic(req, res, path.slice(FILES_PREFIX.length));
    const parts = path.split("/").filter((p, i) => i === 0 || p !== "");
    if (parts[1] === "marca") {
      const segments = parts.slice(2).map(decodeSegment);
      if (segments.includes(null)) throw new HttpError(404, "No encontrado.");
      return marca.get(req, res, segments as string[]);
    }
    if (parts[1] === "editor") {
      const segments = parts.slice(2).map(decodeSegment);
      if (segments.includes(null)) throw new HttpError(404, "No encontrado.");
      if (segments[0] === "referencias") return referencias.get(req, res, segments.slice(1) as string[]);
      if (segments.length === 2 && segments[1] === "estilo") pantallasDeEstilo.add(res);
      return editor.get(req, res, segments as string[]);
    }
    if (parts[1] === "publicar" && parts.length === 4) {
      const kind = parts[2];
      const target = decodeSegment(parts[3]!);
      if (target === null) throw new HttpError(404, "No encontrado.");
      if (kind === "reel") return publishPage(res, 200, await reelPageData(target));
      if (kind === "carrusel") return publishPage(res, 200, await carouselPageData(target));
      if (kind === "historia") return publishPage(res, 200, await storyPageData(target));
      throw new HttpError(404, "No encontrado.");
    }
    if (parts[1] === "final" && parts.length === 3) {
      const target = decodeSegment(parts[2]!);
      if (target === null) throw new HttpError(404, "No encontrado.");
      return serveFinalVideo(req, res, target);
    }
    if (parts[1] === "historia-media" && parts.length === 3) {
      const target = decodeSegment(parts[2]!);
      if (target === null) throw new HttpError(404, "No encontrado.");
      return serveStoryMedia(req, res, target);
    }
    if (parts[1] === "portada" && parts.length === 3) {
      const target = decodeSegment(parts[2]!);
      if (target === null) throw new HttpError(404, "No encontrado.");
      return serveCover(res, target);
    }
    const [, section, rawId, ...extra] = parts;
    const id = rawId === undefined ? undefined : decodeSegment(rawId);
    if (id === null || extra.length > 0) throw new HttpError(404, "No encontrado.");
    const current = now();

    if (section === undefined) return todayPage(res);
    if (section === "grabar") {
      if (id !== undefined) return grabarPage(res, id);
      const [approved, filmed] = await Promise.all([listScripts(db, { status: "approved" }), listScripts(db, { status: "filmed" })]);
      return reply(res, 200, grabarListView([...approved, ...filmed].sort((a, b) => b.createdAt - a.createdAt), await pillarMap()));
    }
    if (section === "leads" && id === undefined) return leadsPage(res, query);
    if (section === "historias" && id === undefined) return storiesPage(res);
    if (section === "outliers" && id === undefined) {
      return reply(res, 200, outliersView(await listOutlierDetails(db, current.getTime() - OUTLIER_WINDOW_DAYS * DAY_MS)));
    }
    if (section === "guiones") {
      if (id === undefined) return reply(res, 200, scriptsView(await listScripts(db)));
      const script = await getScript(db, id);
      if (!script) throw new HttpError(404, "No encontrado.");
      const brief = await getScriptBrief(db, script.id);
      const audienceNames = brief?.audience
        ? new Map((await loadBrandKit(brandDir).catch(() => null))?.audiences.map((a) => [a.id, a.name]) ?? [])
        : undefined;
      const news = await getNewsByScript(db, script.id).catch(() => null);
      const newsSource = news ? { source: NEWS_SOURCE_LABELS[news.source], title: news.title, url: news.url } : null;
      return reply(res, 200, scriptDetailView(script, csrfToken, await publishLink(script.id), brief, audienceNames, newsSource));
    }
    if (section === "crecimiento" && id === undefined) return growthPage(res);
    if (section === "noticias" && id === undefined) return newsPage(res);
    if (section === "carruseles") {
      if (id === undefined) return reply(res, 200, carouselsView(await listCarousels(db)));
      const carousel = await getCarousel(db, id);
      if (!carousel) throw new HttpError(404, "No encontrado.");
      const videos = await carouselVideos(carousel.outDir);
      return reply(res, 200, carouselDetailView(carousel, await carouselImages(carousel.outDir), await latestPublication(db, "carousel", carousel.id), videos), undefined, videos.length > 0);
    }
    if (section === "aprendizaje" && id === undefined) {
      const [weights, postMortems] = await Promise.all([latestWeights(db), listPostMortems(db)]);
      return reply(res, 200, learningView(weights, postMortems, csrfToken));
    }
    if (section === "lecciones" && id === undefined) {
      const text = await readFile(join(brandDir, "lessons.md"), "utf8").catch(() => null);
      return reply(res, 200, lessonsView(text));
    }
    throw new HttpError(404, "No encontrado.");
  }

  /** The only way anything reaches Instagram: a CSRF-checked POST from the confirmation page. */
  async function handlePublish(res: http.ServerResponse, kind: "reel" | "carrusel" | "historia", id: string, form: URLSearchParams): Promise<void> {
    const handle = await ownHandle();
    const deps = publishDeps(handle);
    const caption = (form.get("caption") ?? "").replace(/\r\n?/g, "\n").trim();
    const back = `/publicar/${kind}/${encodeURIComponent(id)}`;
    const data = kind === "reel" ? await reelPageData(id, caption) : kind === "historia" ? await storyPageData(id) : await carouselPageData(id, caption);
    if (deps === null) throw new HttpError(409, "La publicación no está configurada: faltan variables de entorno.");
    if (data.blocker !== null) throw new HttpError(409, "No hay nada listo para publicar.");
    // Everything the background task needs is resolved BEFORE the claim, so a missing file can never leave an attempt locked.
    const video = kind === "reel" ? await findFinalVideo(exportRoot, id) : null;
    if (video !== null && !video.ok) throw new HttpError(409, "No hay video final.");
    const cover = kind === "reel" ? await findCover(exportRoot, id) : null;
    // An unusable cover stops the attempt here, before the claim and before anything is uploaded.
    if (cover !== null && !cover.ok && cover.reason === "invalid") return publishPage(res, 422, { ...data, formError: cover.message });
    const files = kind === "carrusel" ? await carouselPngPaths((await getCarousel(db, id))?.outDir ?? null) : [];
    const story = kind === "historia" ? await findStory(storiesRoot, id) : null;
    if (kind === "historia" && !story) throw new HttpError(404, "No encontrado.");
    let claim;
    try {
      claim = await beginPublication(deps, { kind: publicationKind(kind), sourceId: id, caption: kind === "historia" ? "" : caption, ...(kind === "carrusel" && { itemCount: files.length }) });
    } catch (err) {
      if (!(err instanceof PublishError)) throw err;
      // A second tap (or a request that raced the first) just lands on the status page; the first one keeps running.
      if (err.code === "busy") return redirect(res, back);
      return publishPage(res, 422, { ...data, formError: err.message });
    }
    let started = false;
    try {
      runBackground(() => {
        started = true;
        if (story) return executeStory(deps, claim, { storyId: id, filePath: story.path });
        return video?.ok ? executeReel(deps, claim, { scriptId: id, videoPath: video.path, ...(cover?.ok && { coverPath: cover.path }), caption }) : executeCarousel(deps, claim, { carouselId: id, pngPaths: files, caption });
      });
    } catch (err) {
      // Only when the task never started: a running one records its own outcome, and marking it failed would invite a second post.
      if (!started) await markFailed(db, claim.id, "No se pudo iniciar la publicación.").catch(() => undefined);
      throw err;
    }
    return redirect(res, back);
  }

  async function handlePost(req: http.IncomingMessage, res: http.ServerResponse, path: string, query: URLSearchParams): Promise<void> {
    assertSameOrigin(req);
    const parts = path.split("/").filter((p) => p !== "").map(decodeSegment);
    if (parts.includes(null)) throw new HttpError(404, "No encontrado.");
    const [a, b, c, d, e, f] = parts as string[];

    // The only route whose body is not a small urlencoded form: it is streamed to disk (see handleUpload).
    if (a === "grabar" && b && c === "tomas" && parts.length === 3) return handleUpload(req, res, b, query);
    if (a === "historias" && b === "subir" && parts.length === 2) return handleStoryUpload(req, res, query);
    if (a === "editor" && b === "referencias" && c === "subir" && parts.length === 3) return referencias.subir(req, res, query);
    if (a === "marca" && b === "logo" && parts.length === 2) return marca.subirLogo(req, res, query);
    if (a === "editor" && b && c === "tomas" && parts.length === 3) return editor.upload(req, res, b, query);

    const form = new URLSearchParams(await readBody(req, a === "publicar" ? MAX_PUBLISH_BODY_BYTES : MAX_BODY_BYTES));
    const sent = form.get("_csrf") ?? "";
    if (!safeEqual(sent, csrfToken)) throw new HttpError(403, "Token inválido.");

    if (a === "marca") return marca.post(res, parts.slice(1) as string[], form);
    if (a === "editor" && b === "referencias") return referencias.post(res, parts.slice(2) as string[], form);
    if (a === "editor") return editor.post(res, parts.slice(1) as string[], form);
    if (a === "publicar" && (b === "reel" || b === "carrusel" || b === "historia") && c && parts.length === 3) return handlePublish(res, b, c, form);
    // The owner says he uploaded the reel to TikTok by hand: only records it, nothing is sent anywhere.
    if (a === "publicar" && b === "reel" && c && d === "tiktok" && parts.length === 4) {
      const script = await publishableScript(c);
      await markTikTokUploaded(db, script.id, now().getTime());
      return redirect(res, `/publicar/reel/${encodeURIComponent(script.id)}`);
    }
    // TikTok followers are typed in by hand: one number per day, the last one of the day wins.
    if (a === "crecimiento" && b === "tiktok" && parts.length === 2) {
      const raw = (form.get("seguidores") ?? "").trim();
      if (!/^\d{1,9}$/.test(raw)) throw new HttpError(422, "Escribe el número entero de seguidores que tienes hoy en TikTok (sin puntos ni signos).");
      await recordFollowerCount(db, "tiktok", localDate(now(), timeZone), Number(raw));
      return redirect(res, "/crecimiento");
    }
    if (a === "historias" && b === "desde-carrusel" && c && parts.length === 3) return handleStoryFromCarousel(res, c);
    if (a === "noticias" && b && c === "guion" && parts.length === 3) return handleNewsScript(res, b);

    // The owner looked at Instagram and says the unclear attempt did NOT publish: only this explicit POST makes it retryable.
    if (a === "publicar" && (b === "reel" || b === "carrusel" || b === "historia") && c && d === "no-se-publico" && parts.length === 4) {
      if (!(await resolveUnknownAsFailed(db, publicationKind(b), c))) throw new HttpError(409, "Esta publicación no está pendiente de confirmar.");
      return redirect(res, `/publicar/${b}/${encodeURIComponent(c)}`);
    }

    if (a === "guiones" && b && c === "estado" && parts.length === 3) {
      const script = await getScript(db, b);
      if (!script) throw new HttpError(404, "No encontrado.");
      const target = form.get("estado") ?? "";
      if (!(TRANSITIONS[script.status] ?? []).includes(target)) {
        throw new HttpError(409, `No se puede pasar de "${script.status}" a "${target}".`);
      }
      await setScriptStatus(db, script.id, target as ScriptStatus);
      const back = form.get("volver");
      if (back === "hoy") return redirect(res, "/");
      if (back === "grabar") return redirect(res, `/grabar/${encodeURIComponent(script.id)}`);
      return redirect(res, `/guiones/${encodeURIComponent(script.id)}`);
    }

    if (a === "grabar" && b && c === "tomas" && d && e === "borrar" && parts.length === 5) {
      const script = await recordableScript(b);
      const dir = takesDirOf(script.id);
      if (d === "" || d.includes("/") || d.includes("\\") || d.includes("\0") || d.includes("..")) throw new HttpError(400, "Nombre de toma no válido.");
      // Only names that findTakes lists inside this script's folder can be deleted.
      const take = (await findTakes(dir)).find((t) => basename(t.path) === d);
      if (!take) throw new HttpError(404, "No encontrado.");
      await rm(take.path, { force: true });
      return redirect(res, `/grabar/${encodeURIComponent(script.id)}`);
    }

    if (a === "grabar" && b && c === "exportar" && parts.length === 3) {
      const script = await recordableScript(b);
      try {
        const out = await exportForEdit({ db, scriptId: script.id, takesDir: takesDirOf(script.id), outRoot: exportRoot, now: now() });
        return reply(res, 200, exportDoneView({ script, manifestPath: out.manifestPath, scriptPath: out.scriptPath, takesFound: out.takesFound }));
      } catch (err) {
        if (err instanceof ExportError) throw new HttpError(err.code === "not_found" ? 404 : 409, err.message);
        throw err;
      }
    }

    if (a === "leads" && b && c === "estado" && parts.length === 3) {
      const lead = (await listLeads(db)).find((l) => l.commentId === b);
      if (!lead) throw new HttpError(404, "No encontrado.");
      const target = form.get("estado") ?? "";
      if (!(LEAD_TRANSITIONS[lead.status] ?? []).includes(target)) {
        throw new HttpError(409, `No se puede pasar de "${lead.status}" a "${target}".`);
      }
      await setLeadStatus(db, lead.commentId, target as LeadStatus, now().getTime());
      const back = parseLeadFilter(form.get("filtro"), null);
      return redirect(res, back === null ? "/leads" : `/leads?estado=${back}`);
    }

    if (a === "aprendizaje" && b === "post-mortems" && c && d === "lecciones" && e && f === "aprobar" && parts.length === 6) {
      const pm = await getPostMortem(db, c);
      const n = Number(e);
      if (!pm || !Number.isInteger(n) || n < 1 || n > pm.proposedLessons.length) throw new HttpError(404, "No encontrado.");
      await approvePostMortemLesson({ db, brandDir, postMortemId: pm.id, lessonIndex: n - 1, date: localDate(now(), timeZone) });
      return redirect(res, "/aprendizaje");
    }
    throw new HttpError(404, "No encontrado.");
  }

  server = http.createServer((req, res) => {
    void (async () => {
      try {
        // Defense in depth: even if a listener were opened on the wrong interface, only loopback and tailnet peers get in.
        if (!isAllowedRemote(req.socket.remoteAddress)) throw new HttpError(403, "Acceso no permitido.");
        // DNS rebinding guard: every request (GET included) must name one of our own hosts.
        const host = req.headers.host?.toLowerCase();
        if (!host || !ownHosts().includes(host)) throw new HttpError(403, "Host no permitido.");
        // `tailscale serve` proxies from 127.0.0.1, so the source address proves nothing for the bare https name. Serve adds the
        // caller's identity (Tailscale-User-Login) to tailnet traffic and strips client-sent copies; Funnel (public) traffic has none.
        // https://tailscale.com/kb/1312/serve. Without that header on this Host the request did not come through Serve from a tailnet user.
        // Devices with tags get no identity header and are refused here too.
        if (httpsHosts.includes(host) && !hasServeIdentity(req)) throw new HttpError(403, "Acceso no permitido.");
        const rawUrl = req.url ?? "/";
        const path = rawUrl.split(/[?#]/)[0] || "/";
        const query = new URLSearchParams(rawUrl.split("#")[0]!.split("?")[1] ?? "");
        if (req.method === "GET") return await handleGet(req, res, path, query);
        if (req.method === "POST") return await handlePost(req, res, path, query);
        throw new HttpError(405, "Método no permitido.");
      } catch (err) {
        if (err instanceof HttpError) {
          res.setHeader("Connection", "close");
          if (req.method === "POST") drainRequest(req);
          const body = err.status === 404 ? notFoundView() : plainMessageView(`Error ${err.status}`, err.message);
          return reply(res, err.status, body);
        }
        console.error(`Error en el panel: ${(err as Error).message}`);
        return reply(res, 500, plainMessageView("Error interno", "Algo salió mal. Revisa la consola donde corre el panel."));
      }
    })();
  });
  return server;
}
