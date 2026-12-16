import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Client } from "@libsql/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { saveKeywordLead, saveScript, setScriptStatus, upsertAccount, upsertPost } from "../../src/db/repo.ts";
import { PROMPTER_SCRIPT } from "../../src/panel/client.ts";
import { html, LEADS_BADGE_TOKEN, layout, withLeadsBadge } from "../../src/panel/html.ts";
import { createPanelServer } from "../../src/panel/server.ts";
import { renderScriptMd } from "../../src/scripting/schema.ts";
import { tmpBrandDir } from "../learn/helpers.ts";
import { memDb } from "../runner/helpers.ts";
import { validScript } from "../scripting/helpers.ts";

const NOW = new Date("2026-11-15T15:00:00Z");
const HOUR = 3_600_000;

let db: Client;
let server: http.Server;
let port: number;
let root: string;

function get(path: string): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port, method: "GET", path, headers: { connection: "close" } }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (c: Buffer) => chunks.push(c));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks).toString("utf8") }));
    });
    req.on("error", reject);
    req.end();
  });
}

async function start(handle = "tumarca"): Promise<void> {
  const brandDir = await tmpBrandDir();
  await writeFile(join(brandDir, "carrusel.json"), JSON.stringify({ handle }));
  server = createPanelServer({ db, brandDir, outRoot: join(root, "out"), now: () => NOW, timeZone: "America/Bogota" });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  port = (server.address() as AddressInfo).port;
}

async function approvedScript(): Promise<string> {
  const s = validScript();
  const id = await saveScript(db, { title: s.title, bodyMd: renderScriptMd(s), pillar: "herramientas-ia", hookPattern: s.hookPattern, format: s.format, angle: s.angle, ctaType: s.ctaType, createdAt: NOW.getTime() });
  await setScriptStatus(db, id, "approved");
  return id;
}

async function leads(n: number): Promise<void> {
  const accountId = await upsertAccount(db, { platform: "instagram", handle: "mybrand", isOwn: true, createdAt: 1 });
  const postId = await upsertPost(db, { accountId, platform: "instagram", externalId: "own1", url: "https://www.instagram.com/p/own1/", caption: "x", publishedAt: NOW.getTime() - 10 * HOUR, firstSeenAt: NOW.getTime() - 10 * HOUR });
  for (let i = 1; i <= n; i++) {
    await saveKeywordLead(db, { commentId: `c${i}`, postId, keyword: "PH", offerId: null, username: `user.${i}`, commentedAt: NOW.getTime() - i * HOUR, firstSeenAt: NOW.getTime() - i * HOUR });
  }
}

beforeEach(async () => {
  db = await memDb();
  root = await mkdtemp(join(tmpdir(), "desktop-"));
  await mkdir(join(root, "out"), { recursive: true });
});

afterEach(async () => {
  server?.closeAllConnections();
  await new Promise<void>((r) => (server ? server.close(() => r()) : r()));
  db.close();
  await rm(root, { recursive: true, force: true });
});

const sidebarOf = (doc: string): string => /<aside class="side"[\s\S]*?<\/aside>/.exec(doc)?.[0] ?? "";

describe("desktop sidebar markup", () => {
  const doc = layout({ title: "Leads", nav: html`<a href="/outliers">Outliers</a><a href="/guiones" aria-current="page">Guiones</a>`, body: html`<h1>x</h1>`, active: "leads" });

  it("renders a sidebar with the three main links, the current one marked, and the badge placeholder", () => {
    const side = sidebarOf(doc);
    expect(side).not.toBe("");
    for (const [href, label] of [["/", "Hoy"], ["/grabar", "Grabar"], ["/leads", "Leads"]] as const) {
      const link = new RegExp(`<a href="${href}" class="side-link( on)?"([^>]*)>[\\s\\S]*?${label}`).exec(side);
      expect(link, label).not.toBeNull();
      expect(Boolean(link![1]) && link![2]!.includes('aria-current="page"'), label).toBe(href === "/leads");
    }
    expect(side).toContain(LEADS_BADGE_TOKEN);
  });

  it("lists the Más screens as plain links (no hidden menu) and keeps the phone menu", () => {
    const side = sidebarOf(doc);
    expect(side).toContain('<a href="/outliers">Outliers</a>');
    expect(side).toContain('<a href="/guiones" aria-current="page">Guiones</a>');
    expect(doc).toContain('<details class="more">');
    expect(doc).toContain('<nav class="tabs"');
  });

  it("gives the sidebar and the tab bar different landmark names", () => {
    expect(doc.match(/aria-label="Secciones"/g)).toHaveLength(1);
    expect(sidebarOf(doc)).toMatch(/aria-label="Principal"/);
    expect(sidebarOf(doc)).not.toContain('aria-label="Secciones"');
  });

  it("withLeadsBadge fills every badge placeholder and the owner's handle, escaped", () => {
    const filled = withLeadsBadge(doc, 4, "ju<an>");
    expect(filled).not.toContain(LEADS_BADGE_TOKEN);
    expect(filled.match(/<span class="badge-count"[^>]*>4<\/span>/g)).toHaveLength(2);
    expect(sidebarOf(filled)).toContain("@ju&lt;an&gt;");
    expect(sidebarOf(filled)).toMatch(/class="avatar"[^>]*>J</);
  });

  it("falls back to the app name when the handle is unknown", () => {
    expect(sidebarOf(withLeadsBadge(doc, 0))).toContain("Motor de contenido");
    expect(sidebarOf(withLeadsBadge(doc, 0))).not.toContain("badge-count");
  });
});

describe("desktop stylesheet", () => {
  const css = /<style>([\s\S]*?)<\/style>/.exec(layout({ title: "t", nav: html``, body: html`` }))?.[1] ?? "";
  const block = (query: string): string => {
    const start = css.indexOf(`@media (${query})`);
    if (start < 0) return "";
    let depth = 0;
    for (let i = css.indexOf("{", start); i < css.length; i++) {
      if (css[i] === "{") depth++;
      if (css[i] === "}" && --depth === 0) return css.slice(start, i + 1);
    }
    return "";
  };

  it("hides the sidebar by default so the phone never sees it", () => {
    expect(css).toMatch(/\.side\s*\{[^}]*display:\s*none/);
  });

  it("from 64rem swaps the tab bar for the fixed sidebar and widens the content", () => {
    const desk = block("min-width: 64rem");
    expect(desk).not.toBe("");
    expect(desk).toMatch(/\.tabs\s*\{[^}]*display:\s*none/);
    expect(desk).toMatch(/\.side\s*\{[^}]*display:\s*flex/);
    expect(desk).toMatch(/\.side\s*\{[^}]*position:\s*fixed/);
    expect(desk).toMatch(/\.more\s*\{[^}]*display:\s*none/);
    expect(desk).toMatch(/max-width:\s*1120px/);
    expect(desk).toMatch(/\.prompter \.line\s*\{[^}]*font-size:\s*3[2-6]px/);
    expect(desk).toMatch(/\.lead-list\s*\{[^}]*grid-template-columns:\s*repeat\(2/);
  });

  it("uses a wider centered column on tablets and keeps the tab bar", () => {
    const tablet = block("min-width: 48rem");
    expect(tablet).toMatch(/\.app\s*\{[^}]*max-width:\s*(6|7)\d\dpx/);
    expect(tablet).not.toMatch(/\.tabs\s*\{[^}]*display:\s*none/);
  });

  it("keeps visible focus on the sidebar links and does not use visibility tricks to hide navs", () => {
    expect(css).toMatch(/\.side a:focus-visible/);
    expect(css).not.toMatch(/\.(side|tabs)\s*\{[^}]*visibility:\s*hidden/);
  });
});

describe("desktop pages", () => {
  it("every screen has the sidebar with the handle and the pending badge, and the CSP is untouched", async () => {
    await leads(2);
    await start();
    for (const path of ["/", "/grabar", "/leads", "/guiones", "/outliers"]) {
      const res = await get(path);
      const side = sidebarOf(res.body);
      expect(side, path).toContain("@tumarca");
      expect(side, path).toMatch(/<span class="badge-count"[^>]*>2<\/span>/);
      expect(String(res.headers["content-security-policy"]), path).toContain("default-src 'none'");
      if (path !== "/leads") expect(res.body, path).not.toMatch(/<script\b/);
    }
  });

  it("marks the current Más screen in the sidebar", async () => {
    await start();
    const side = sidebarOf((await get("/guiones")).body);
    for (const [href, label] of [["/outliers", "Outliers"], ["/guiones", "Guiones"], ["/carruseles", "Carruseles"], ["/aprendizaje", "Aprendizaje"], ["/lecciones", "Lecciones"]] as const) {
      expect(side).toContain(`<a href="${href}"`);
      expect(side).toContain(label);
    }
    expect(side).toMatch(/<a href="\/guiones" aria-current="page">/);
    expect(side).not.toMatch(/<a href="\/outliers" aria-current/);
  });

  it("Hoy splits into a main and a side column without duplicating sections", async () => {
    await start();
    const body = (await get("/")).body;
    expect(body).toMatch(/<div class="hoy">\s*<div class="hoy-main">[\s\S]*<\/div>\s*<div class="hoy-side">[\s\S]*Tus agentes/);
    expect(body.match(/Tus agentes/g)).toHaveLength(1);
    expect(body.match(/<h1>/g)).toHaveLength(1);
    const main = /<div class="hoy-main">([\s\S]*?)<div class="hoy-side">/.exec(body)?.[1] ?? "";
    expect(main).toContain("<h1>");
    expect(main).not.toContain("Tus agentes");
  });

  it("Leads: the reply textarea carries the id the Copiar button points at", async () => {
    await leads(2);
    await start();
    const body = (await get("/leads")).body;
    for (const [, id] of body.matchAll(/data-copy="(reply-\d+)"/g)) {
      expect(body).toContain(`<textarea readonly class="reply" id="${id}"`);
      expect(body).toContain(`for="${id}"`);
    }
  });

  it("Grabar: parts index to jump between parts, with matching anchors, inside one nonce'd script page", async () => {
    const id = await approvedScript();
    await start();
    const res = await get(`/grabar/${id}`);
    const nav = /<nav class="parts"[\s\S]*?<\/nav>/.exec(res.body)?.[0] ?? "";
    expect(nav).toContain('aria-label="Partes del guion"');
    for (let i = 0; i < 5; i++) {
      expect(nav).toContain(`href="#parte-${i}"`);
      expect(nav).toContain(`data-prompter-goto="${i}"`);
      expect(res.body).toContain(`id="parte-${i}"`);
    }
    for (const label of ["Atención", "Problema", "Solución", "Prueba social", "Acción"]) expect(nav).toContain(label);
    expect(res.body.match(/<script\b/g)).toHaveLength(1);
    expect(res.body).toMatch(/<div class="rec-grid">/);
  });
});

describe("teleprompter part index", () => {
  it("jumps straight to a part when an index link is clicked, and marks it as current", () => {
    const lines = Array.from({ length: 3 }, (_, i) => {
      const classes = new Set(i === 0 ? ["line", "now"] : ["line", "next"]);
      return { classes, classList: { add: (c: string) => classes.add(c), remove: (c: string) => classes.delete(c) }, scrollIntoView: () => undefined };
    });
    const gotoHandlers: ((e: { preventDefault: () => void }) => void)[] = [];
    const links = [0, 1, 2].map((i) => {
      const attrs: Record<string, string> = { "data-prompter-goto": String(i) };
      return {
        getAttribute: (n: string) => attrs[n] ?? null,
        setAttribute: (n: string, v: string) => (attrs[n] = v),
        removeAttribute: (n: string) => delete attrs[n],
        addEventListener: (_t: string, fn: (e: { preventDefault: () => void }) => void) => gotoHandlers.push(fn),
        attrs,
      };
    });
    const pos = { textContent: "1" };
    const button = (): { disabled: boolean; addEventListener: () => void } => ({ disabled: false, addEventListener: () => undefined });
    const prev = button();
    const next = button();
    const document = {
      querySelectorAll: (sel: string) => (sel === ".prompter .line" ? lines : sel === "[data-prompter-goto]" ? links : []),
      querySelector: (sel: string) => (sel === "[data-prompter-pos]" ? pos : sel === '[data-prompter="prev"]' ? prev : sel === '[data-prompter="next"]' ? next : null),
    };
    new Function("window", "document", PROMPTER_SCRIPT)({ matchMedia: () => ({ matches: false }) }, document);
    expect(links[0]!.attrs["aria-current"]).toBe("true");
    let prevented = false;
    gotoHandlers[2]!({ preventDefault: () => (prevented = true) });
    expect(prevented).toBe(true);
    expect(lines[2]!.classes.has("now")).toBe(true);
    expect(lines[0]!.classes.has("now")).toBe(false);
    expect(pos.textContent).toBe("3");
    expect(next.disabled).toBe(true);
    expect(links[2]!.attrs["aria-current"]).toBe("true");
    expect(links[0]!.attrs["aria-current"]).toBeUndefined();
  });
});
