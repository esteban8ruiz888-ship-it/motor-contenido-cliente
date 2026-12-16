import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Client } from "@libsql/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  saveKeywordLead,
  saveOutlier,
  savePlan,
  saveScript,
  setScriptStatus,
  upsertAccount,
  upsertPost,
} from "../../src/db/repo.ts";
import { renderScriptMd } from "../../src/scripting/schema.ts";
import { COPY_SCRIPT, PROMPTER_SCRIPT } from "../../src/panel/client.ts";
import { createPanelServer } from "../../src/panel/server.ts";
import { tmpBrandDir } from "../learn/helpers.ts";
import { memDb } from "../runner/helpers.ts";
import { validScript } from "../scripting/helpers.ts";

const NOW = new Date("2026-11-15T15:00:00Z");
const TZ = "America/Bogota";
const HOUR = 3_600_000;

interface Res {
  status: number;
  headers: http.IncomingHttpHeaders;
  body: string;
  raw: Buffer;
}

let db: Client;
let server: http.Server;
let port: number;
let root: string;

function request(path: string, headers: Record<string, string> = {}): Promise<Res> {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port, method: "GET", path, headers: { connection: "close", ...headers } }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (c: Buffer) => chunks.push(c));
      res.on("end", () => {
        const raw = Buffer.concat(chunks);
        resolve({ status: res.statusCode ?? 0, headers: res.headers, body: raw.toString("utf8"), raw });
      });
    });
    req.on("error", reject);
    req.end();
  });
}
const get = (path: string) => request(path);

async function start(): Promise<void> {
  const brandDir = await tmpBrandDir();
  await writeFile(join(brandDir, "carrusel.json"), JSON.stringify({ handle: "tumarca" }));
  server = createPanelServer({ db, brandDir, outRoot: join(root, "out"), now: () => NOW, timeZone: TZ });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  port = (server.address() as AddressInfo).port;
}

async function approvedScript(over: { sourcePostId?: string; status?: "draft" | "approved" } = {}): Promise<string> {
  const s = validScript();
  const id = await saveScript(db, {
    title: s.title,
    bodyMd: renderScriptMd(s),
    pillar: "herramientas-ia",
    hookPattern: s.hookPattern,
    format: s.format,
    angle: s.angle,
    ctaType: s.ctaType,
    sourcePostId: over.sourcePostId,
    createdAt: NOW.getTime(),
  });
  if ((over.status ?? "approved") === "approved") await setScriptStatus(db, id, "approved");
  return id;
}

async function leads(n: number): Promise<void> {
  const accountId = await upsertAccount(db, { platform: "instagram", handle: "mybrand", isOwn: true, createdAt: 1 });
  const postId = await upsertPost(db, {
    accountId,
    platform: "instagram",
    externalId: "own1",
    url: "https://www.instagram.com/p/own1/",
    caption: "mi post",
    publishedAt: NOW.getTime() - 10 * HOUR,
    firstSeenAt: NOW.getTime() - 10 * HOUR,
  });
  for (let i = 1; i <= n; i++) {
    await saveKeywordLead(db, { commentId: `c${i}`, postId, keyword: "PH", offerId: null, username: `user.${i}`, commentedAt: NOW.getTime() - i * HOUR, firstSeenAt: NOW.getTime() - i * HOUR });
  }
}

async function competitorOutlier(x: number): Promise<string> {
  const accountId = await upsertAccount(db, { platform: "instagram", handle: "rival", isOwn: false, createdAt: 1 });
  const postId = await upsertPost(db, {
    accountId,
    platform: "instagram",
    externalId: "riv1",
    url: "https://www.instagram.com/p/riv1/",
    caption: "post rival",
    publishedAt: NOW.getTime() - 30 * HOUR,
    firstSeenAt: NOW.getTime() - 30 * HOUR,
  });
  await saveOutlier(db, { postId, x, ratios: { views: x }, floorsMet: true, isMeme: false, reason: "views", baselineN: 10, scoredAt: NOW.getTime() - HOUR });
  return postId;
}

beforeEach(async () => {
  db = await memDb();
  root = await mkdtemp(join(tmpdir(), "redesign-"));
  await mkdir(join(root, "out"), { recursive: true });
});

afterEach(async () => {
  server.closeAllConnections();
  await new Promise<void>((r) => server.close(() => r()));
  db.close();
  await rm(root, { recursive: true, force: true });
});

describe("self-hosted font", () => {
  it("serves the one woff2 under /assets/fonts with a font content type", async () => {
    await start();
    const res = await get("/assets/fonts/bricolage-grotesque.woff2");
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toBe("font/woff2");
    expect(res.raw.subarray(0, 4).toString("latin1")).toBe("wOF2");
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
  });

  it("answers 404 for any other name or a path trying to leave the folder", async () => {
    await start();
    for (const path of [
      "/assets/fonts/otra.woff2",
      "/assets/fonts/",
      "/assets/fonts",
      "/assets/fonts/../../package.json",
      "/assets/fonts/..%2F..%2Fpackage.json",
      "/assets/fonts/%2e%2e/%2e%2e/package.json",
      "/assets/fonts/bricolage-grotesque.woff2/extra",
      "/assets/fonts/OFL.txt",
    ]) {
      expect((await get(path)).status, path).toBe(404);
    }
  });

  it("keeps the Host guard on the font route", async () => {
    await start();
    expect((await request("/assets/fonts/bricolage-grotesque.woff2", { host: "evil.example" })).status).toBe(403);
  });

  it("allows fonts only from self in the CSP and loads no third-party asset anywhere", async () => {
    await leads(1);
    const id = await approvedScript();
    await start();
    for (const path of ["/", "/grabar", `/grabar/${id}`, "/leads", "/guiones", "/outliers", "/nope"]) {
      const res = await get(path);
      const csp = String(res.headers["content-security-policy"]);
      expect(csp, path).toContain("font-src 'self'");
      expect(csp, path).toContain("default-src 'none'");
      expect(res.body, path).toContain("url(/assets/fonts/bricolage-grotesque.woff2)");
      expect(res.body, path).not.toMatch(/<link\b/i);
      expect(res.body, path).not.toMatch(/@import/i);
      expect(res.body, path).not.toMatch(/googleapis|gstatic/i);
      expect(res.body, path).not.toMatch(/(?:src|href)="https?:\/\/(?!(?:www\.instagram\.com|ig\.me)\/)/);
    }
  });
});

describe("bottom tab bar", () => {
  it("shows Hoy / Grabar / Leads on every page with the right one marked as current", async () => {
    await start();
    const cases: [string, string][] = [
      ["/", "/"],
      ["/grabar", "/grabar"],
      ["/leads", "/leads"],
    ];
    for (const [path, active] of cases) {
      const body = (await get(path)).body;
      const bar = /<nav class="tabs"[\s\S]*?<\/nav>/.exec(body)?.[0] ?? "";
      expect(bar, path).not.toBe("");
      for (const [href, label] of [["/", "Hoy"], ["/grabar", "Grabar"], ["/leads", "Leads"]] as const) {
        const link = new RegExp(`<a href="${href}"([^>]*)>[\\s\\S]*?${label}</a>`).exec(bar);
        expect(link, `${path} ${label}`).not.toBeNull();
        expect(link![1]!.includes('aria-current="page"'), `${path} ${label}`).toBe(href === active);
      }
    }
  });

  it("shows the number of new leads as a badge on every page, and nothing when there are none", async () => {
    await start();
    expect((await get("/leads")).body).not.toContain('class="badge-count"');
    await new Promise<void>((r) => server.close(() => r()));
    await leads(3);
    await start();
    for (const path of ["/", "/grabar", "/leads", "/guiones", "/nope"]) {
      expect((await get(path)).body, path).toMatch(/<span class="badge-count"[^>]*>3<\/span>/);
    }
  });

  it("styles: fixed bar with safe-area inset, centered column, visible focus and reduced motion", async () => {
    await start();
    const body = (await get("/")).body;
    expect(body).toContain("viewport-fit=cover");
    expect(body).toMatch(/\.tabs\s*\{[^}]*position:\s*fixed/);
    expect(body).toContain("env(safe-area-inset-bottom)");
    expect(body).toMatch(/max-width:\s*480px/);
    expect(body).toMatch(/:focus-visible\s*\{[^}]*outline/);
    expect(body).toMatch(/@media \(prefers-reduced-motion: reduce\)/);
    expect(body).toContain("#F7F5F0");
    expect(body).toContain("#E9E5DC");
  });
});

describe("Hoy (real data only)", () => {
  it("opens with the handle from brand/carrusel.json and an accented headline", async () => {
    await start();
    const body = (await get("/")).body;
    expect(body).toContain("@tumarca");
    expect(/<h1>[\s\S]*?<em class="hl"[^>]*>[\s\S]*?<\/h1>/.test(body)).toBe(true);
  });

  it("shows the next script as the hero card with its pillar name and accent, and links to Grabar", async () => {
    const id = await approvedScript();
    await start();
    const body = (await get("/")).body;
    const hero = /<div class="hero">[\s\S]*?<\/div>\s*(?=<h2|<section|<ol)/.exec(body)?.[0] ?? "";
    expect(hero).toContain("Herramientas de IA");
    expect(hero).toContain("--a:#DB2777");
    expect(hero).toContain(`href="/grabar/${id}"`);
    expect(hero).toContain("Grabar este guion");
  });

  it("states the outlier multiplier only when the source post has one", async () => {
    const source = await competitorOutlier(4.2);
    await approvedScript({ sourcePostId: source });
    await start();
    const withData = (await get("/")).body;
    expect(withData).toContain("@rival");
    expect(withData).toContain("4,2 veces");
    await new Promise<void>((r) => server.close(() => r()));
    db.close();
    db = await memDb();
    await approvedScript();
    await start();
    const without = (await get("/")).body;
    expect(without).not.toContain("veces");
    expect(without).not.toContain("@rival");
  });

  it("never prints made-up figures", async () => {
    await approvedScript();
    await start();
    const body = (await get("/")).body;
    expect(body).not.toMatch(/25 minutos/);
    expect(body).not.toMatch(/4 veces/);
    expect(body).not.toMatch(/Lo demás ya lo hicieron/);
  });

  it("has a plain empty state that says what to do", async () => {
    await start();
    expect((await get("/")).body).toContain("No hay guiones para hoy. Se generan cada mañana a las 7:00.");
  });

  it("lists the day's steps from the real state: review, record and answer leads", async () => {
    const draft = await approvedScript({ status: "draft" });
    const approved = await approvedScript();
    await leads(2);
    await start();
    const body = (await get("/")).body;
    const steps = /<ol class="steps">[\s\S]*?<\/ol>/.exec(body)?.[0] ?? "";
    expect(steps).toContain(`/guiones/${draft}`);
    expect(steps).toContain(`/grabar/${approved}`);
    expect(steps).toContain('href="/leads"');
    expect(steps).toMatch(/Responder 2 leads/);
  });

  it("keeps the agents list and the LLM call counter", async () => {
    await start();
    const body = (await get("/")).body;
    expect(body.match(/<article class="agent"/g)).toHaveLength(8);
    expect(body).toContain("Llamadas a Claude hoy: 0 de 40");
  });
});

describe("Spanish with tu (no voseo) in every panel text", () => {
  const VOSEO = /\b(corré|acá|revisá|tenés|grabá|copiá|podés|elegí|subí|abrí|mirá|hacé|probá|usá|completá|agregá|apretá|tocá|cambiá)\b/i;

  it.each(["/", "/grabar", "/leads", "/guiones", "/outliers", "/carruseles", "/aprendizaje", "/lecciones", "/nada"])("%s", async (path) => {
    await start();
    expect((await get(path)).body).not.toMatch(VOSEO);
  });

  it("the plan hints use tú", async () => {
    await start();
    expect((await get("/")).body).toContain("ejecuta <code>pnpm plan</code>");
    await savePlan(db, {
      date: "2026-11-15",
      seed: "s",
      createdAt: NOW.getTime(),
      notes: [],
      items: [{ slot: 1, pillarId: "herramientas-ia", kind: "original", hookPattern: "list", format: "talking_head", angle: "tutorial", why: "a" }],
    });
    expect((await get("/")).body).toContain("ejecuta <code>pnpm script</code>");
  });
});

describe("Leads screen", () => {
  it("opens with how many people are waiting and a card per lead with Copiar and Ya la envié", async () => {
    await leads(3);
    await start();
    const body = (await get("/leads")).body;
    expect(/<h1>[\s\S]*?3 personas[\s\S]*?<\/h1>/.test(body)).toBe(true);
    expect(body).toContain("Copiar");
    expect(body).toMatch(/<form method="post" action="\/leads\/c1\/estado">[\s\S]*?name="estado" value="contacted"[\s\S]*?Ya la envié/);
    expect(body).toContain('data-fresh');
  });

  it("never sends anything itself: the page script has no network calls", async () => {
    await leads(1);
    await start();
    expect(COPY_SCRIPT).not.toMatch(/fetch\s*\(|XMLHttpRequest|sendBeacon|WebSocket/);
    expect(PROMPTER_SCRIPT).not.toMatch(/fetch\s*\(|XMLHttpRequest|sendBeacon|WebSocket/);
  });
});

interface FakeEnv {
  handler: (event: unknown) => unknown;
  button: { textContent: string; getAttribute: (n: string) => string; setAttribute: ReturnType<typeof vi.fn> };
  area: { value: string; focus: ReturnType<typeof vi.fn>; select: ReturnType<typeof vi.fn>; setSelectionRange: ReturnType<typeof vi.fn> };
  appended: { value: string; selected: boolean }[];
  execCommand: ReturnType<typeof vi.fn>;
  writeText: ReturnType<typeof vi.fn>;
  event: unknown;
}

function runCopyScript(opts: { secure: boolean; clipboard: boolean; execResult?: boolean; writeFails?: boolean }): FakeEnv {
  const appended: { value: string; selected: boolean }[] = [];
  const area = { value: "Hola @ana, aquí tienes la guía", focus: vi.fn(), select: vi.fn(), setSelectionRange: vi.fn() };
  const button = { textContent: "Copiar", getAttribute: () => "reply-0", setAttribute: vi.fn() };
  const writeText = vi.fn(() => (opts.writeFails ? Promise.reject(new Error("denied")) : Promise.resolve()));
  const execCommand = vi.fn(() => opts.execResult ?? true);
  let handler: ((event: unknown) => unknown) | undefined;
  const document = {
    addEventListener: (_type: string, fn: (event: unknown) => unknown) => {
      handler = fn;
    },
    getElementById: () => area,
    createElement: () => {
      const el = { value: "", style: {} as Record<string, string>, setAttribute: vi.fn(), focus: vi.fn(), select: () => (appended.at(-1)!.selected = true), setSelectionRange: vi.fn() };
      return el;
    },
    body: {
      appendChild: (el: { value: string }) => appended.push({ value: el.value, selected: false }),
      removeChild: vi.fn(),
    },
    execCommand,
    activeElement: null,
  };
  const win = { isSecureContext: opts.secure };
  const navigator = opts.clipboard ? { clipboard: { writeText } } : {};
  new Function("window", "document", "navigator", "setTimeout", COPY_SCRIPT)(win, document, navigator, () => 0);
  const event = { target: { closest: () => button } };
  return { handler: handler!, button, area, appended, execCommand, writeText, event };
}

describe("Copiar works without navigator.clipboard (plain http on a tailnet name)", () => {
  it("uses the async clipboard only in a secure context", async () => {
    const env = runCopyScript({ secure: true, clipboard: true });
    await env.handler(env.event);
    expect(env.writeText).toHaveBeenCalledWith("Hola @ana, aquí tienes la guía");
    expect(env.execCommand).not.toHaveBeenCalled();
    expect(env.button.textContent).toBe("Copiado");
  });

  it("falls back to a hidden textarea and execCommand('copy') when the context is not secure", async () => {
    const env = runCopyScript({ secure: false, clipboard: false });
    await env.handler(env.event);
    expect(env.execCommand).toHaveBeenCalledWith("copy");
    expect(env.appended).toEqual([{ value: "Hola @ana, aquí tienes la guía", selected: true }]);
    expect(env.button.textContent).toBe("Copiado");
  });

  it("does not touch navigator.clipboard when it exists but the page is not a secure context", async () => {
    const env = runCopyScript({ secure: false, clipboard: true });
    await env.handler(env.event);
    expect(env.writeText).not.toHaveBeenCalled();
    expect(env.execCommand).toHaveBeenCalledWith("copy");
    expect(env.button.textContent).toBe("Copiado");
  });

  it("falls back to execCommand when the async clipboard rejects", async () => {
    const env = runCopyScript({ secure: true, clipboard: true, writeFails: true });
    await env.handler(env.event);
    expect(env.execCommand).toHaveBeenCalledWith("copy");
    expect(env.button.textContent).toBe("Copiado");
  });

  it("asks to copy by hand and selects the visible reply when every way fails", async () => {
    const env = runCopyScript({ secure: false, clipboard: false, execResult: false });
    await env.handler(env.event);
    expect(env.button.textContent).not.toBe("Copiado");
    expect(env.button.textContent).toMatch(/copia/i);
    expect(env.area.select).toHaveBeenCalled();
  });
});

describe("Grabar teleprompter", () => {
  it("renders every part with the first as the current line, plus prev/next controls and one nonce'd script", async () => {
    const id = await approvedScript();
    await start();
    const res = await get(`/grabar/${id}`);
    const nonce = /script-src 'nonce-([A-Za-z0-9_-]{16,})'/.exec(String(res.headers["content-security-policy"]))?.[1];
    expect(nonce).toBeTruthy();
    expect(res.body.match(/<script\b/g)).toHaveLength(1);
    expect(res.body).toContain(`<script nonce="${nonce}">`);
    expect(res.body.match(/class="line now"/g)).toHaveLength(1);
    expect(res.body.match(/class="line next"/g)).toHaveLength(4);
    expect(res.body).toContain('data-prompter="prev"');
    expect(res.body).toContain('data-prompter="next"');
    expect(res.body).toContain("Anterior");
    expect(res.body).toContain("Siguiente");
    expect(res.body).toMatch(/Parte <span data-prompter-pos>1<\/span> de 5/);
    expect(res.body).toMatch(/\.prompter \.line\s*\{[^}]*font-size:\s*2[5-9]px/);
  });

  it("the prompter script moves the current line with Siguiente / Anterior and stops at the ends", () => {
    const lines = Array.from({ length: 3 }, (_, i) => {
      const classes = new Set(i === 0 ? ["line", "now"] : ["line", "next"]);
      return {
        classes,
        classList: {
          add: (c: string) => classes.add(c),
          remove: (c: string) => classes.delete(c),
          contains: (c: string) => classes.has(c),
        },
        scrollIntoView: vi.fn(),
      };
    });
    const pos = { textContent: "1" };
    const handlers: Record<string, () => void> = {};
    const buttons: Record<string, { disabled: boolean }> = { prev: { disabled: false }, next: { disabled: false } };
    const bar = { hidden: true };
    const document = {
      querySelectorAll: (sel: string) => (sel === ".prompter .line" ? lines : []),
      querySelector: (sel: string) => {
        if (sel === "[data-prompter-pos]") return pos;
        if (sel === '[data-prompter="prev"]') return Object.assign(buttons.prev!, { addEventListener: (_t: string, fn: () => void) => (handlers.prev = fn) });
        if (sel === '[data-prompter="next"]') return Object.assign(buttons.next!, { addEventListener: (_t: string, fn: () => void) => (handlers.next = fn) });
        if (sel === "[data-prompter-bar]") return bar;
        return null;
      },
    };
    new Function("window", "document", PROMPTER_SCRIPT)({ matchMedia: () => ({ matches: false }) }, document);
    expect(bar.hidden).toBe(false);
    expect(buttons.prev!.disabled).toBe(true);
    handlers.next!();
    expect(lines[0]!.classes.has("now")).toBe(false);
    expect(lines[1]!.classes.has("now")).toBe(true);
    expect(pos.textContent).toBe("2");
    handlers.next!();
    handlers.next!();
    expect(lines[2]!.classes.has("now")).toBe(true);
    expect(buttons.next!.disabled).toBe(true);
    handlers.prev!();
    expect(lines[1]!.classes.has("now")).toBe(true);
    expect(lines[2]!.classes.has("next")).toBe(true);
  });
});
