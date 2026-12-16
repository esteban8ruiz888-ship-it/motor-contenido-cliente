import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Client } from "@libsql/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { listLeads, saveKeywordLead, setLeadStatus, upsertAccount, upsertPost } from "../../src/db/repo.ts";
import { createPanelServer } from "../../src/panel/server.ts";
import { tmpBrandDir } from "../learn/helpers.ts";
import { memDb } from "../runner/helpers.ts";

const NOW = new Date("2026-11-15T15:00:00Z");
const DAY = 86_400_000;
const TZ = "America/Bogota";
const EVIL = "<script>alert(1)</script>";

interface Res {
  status: number;
  headers: http.IncomingHttpHeaders;
  body: string;
}

let db: Client;
let server: http.Server;
let port: number;
let postId: string;

function request(method: string, path: string, opts: { headers?: Record<string, string>; body?: string } = {}): Promise<Res> {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port, method, path, headers: { connection: "close", ...opts.headers } }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (c: Buffer) => chunks.push(c));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks).toString("utf8") }));
    });
    req.on("error", reject);
    if (opts.body !== undefined) req.write(opts.body);
    req.end();
  });
}

const get = (path: string) => request("GET", path);

async function token(): Promise<string> {
  const page = await get("/leads?estado=new");
  const m = /name="_csrf" value="([0-9a-f]+)"/.exec(page.body);
  if (!m) throw new Error("no csrf token in page");
  return m[1]!;
}

function post(path: string, fields: Record<string, string>, headers: Record<string, string> = {}): Promise<Res> {
  const body = new URLSearchParams(fields).toString();
  return request("POST", path, {
    body,
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      "content-length": String(Buffer.byteLength(body)),
      origin: `http://127.0.0.1:${port}`,
      ...headers,
    },
  });
}

async function startPanel(carrusel?: unknown): Promise<void> {
  const brandDir = await tmpBrandDir();
  if (carrusel !== undefined) await writeFile(join(brandDir, "carrusel.json"), JSON.stringify(carrusel));
  const outRoot = join(await mkdtemp(join(tmpdir(), "leads-out-")), "out");
  await mkdir(outRoot);
  server = createPanelServer({ db, brandDir, outRoot, now: () => NOW, timeZone: TZ });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  port = (server.address() as AddressInfo).port;
}

async function lead(id: string, username: string, keyword: string, ageMs: number, offerId: string | null): Promise<void> {
  await saveKeywordLead(db, {
    commentId: id,
    postId,
    keyword,
    offerId,
    username,
    commentedAt: NOW.getTime() - ageMs,
    firstSeenAt: NOW.getTime() - ageMs,
  });
}

async function seedLeads(): Promise<void> {
  const accountId = await upsertAccount(db, { platform: "instagram", handle: "mybrand", isOwn: true, createdAt: 1 });
  postId = await upsertPost(db, {
    accountId,
    platform: "instagram",
    externalId: "own1",
    url: "https://www.instagram.com/p/own1/",
    caption: "mi post",
    publishedAt: NOW.getTime() - 10 * DAY,
    firstSeenAt: NOW.getTime() - 10 * DAY,
  });
  await lead("c1", "ana.perez", "PH", 1 * DAY, "curso-ia");
  await lead("c2", "bob_x", "SOFTWARE", 2 * DAY, "saas-generico");
  await lead("c3", "carla", "PH", 3 * DAY, "curso-ia");
  await lead("c4", "dan", "AGENTE", 5 * DAY, null);
  await lead("c5", "eve", "PH", 40 * DAY, "curso-ia");
  await lead("c6", EVIL, "AGENTE", 3_600_000, null);
  await setLeadStatus(db, "c3", "contacted", NOW.getTime() - 2 * DAY);
  await setLeadStatus(db, "c4", "won", NOW.getTime() - 4 * DAY);
  await setLeadStatus(db, "c5", "lost", NOW.getTime() - 39 * DAY);
}

async function leadById(id: string) {
  return (await listLeads(db)).find((l) => l.commentId === id)!;
}

beforeEach(async () => {
  db = await memDb();
});

afterEach(async () => {
  await new Promise<void>((r) => server.close(() => r()));
  db.close();
});

describe("GET /leads", () => {
  beforeEach(async () => {
    await seedLeads();
    await startPanel();
  });

  it("lists new leads by default, newest first, with profile link, keyword, offer name and post link", async () => {
    const res = await get("/leads");
    expect(res.status).toBe(200);
    expect(res.body).toContain('href="https://www.instagram.com/ana.perez/"');
    expect(res.body).toContain("@ana.perez");
    expect(res.body).toContain("@bob_x");
    expect(res.body).toContain("SOFTWARE");
    expect(res.body).toContain("Curso de IA");
    expect(res.body).toContain("SaaS");
    expect(res.body).toContain('href="https://www.instagram.com/p/own1/"');
    expect(res.body).not.toContain("@carla");
    expect(res.body).not.toContain("@dan");
    expect(res.body.indexOf("@ana.perez")).toBeLessThan(res.body.indexOf("@bob_x"));
  });

  it("filters by status with ?estado=", async () => {
    const contacted = await get("/leads?estado=contacted");
    expect(contacted.body).toContain("@carla");
    expect(contacted.body).not.toContain("@ana.perez");
    const won = await get("/leads?estado=won");
    expect(won.body).toContain("@dan");
    const lost = await get("/leads?estado=lost");
    expect(lost.body).toContain("@eve");
    const all = await get("/leads?estado=todos");
    for (const u of ["@ana.perez", "@bob_x", "@carla", "@dan", "@eve"]) expect(all.body).toContain(u);
  });

  it("falls back to new leads when the filter is unknown", async () => {
    const res = await get("/leads?estado=zzz");
    expect(res.status).toBe(200);
    expect(res.body).toContain("@ana.perez");
    expect(res.body).not.toContain("@carla");
  });

  it("shows counters per status and per keyword for the last 30 days", async () => {
    const res = await get("/leads");
    expect(res.body).toMatch(/Nuevos: <strong>3<\/strong>/);
    expect(res.body).toMatch(/Contactados: <strong>1<\/strong>/);
    expect(res.body).toMatch(/Ganados: <strong>1<\/strong>/);
    expect(res.body).toMatch(/Perdidos: <strong>0<\/strong>/);
    expect(res.body).toMatch(/PH: <strong>2<\/strong>/);
    expect(res.body).toMatch(/SOFTWARE: <strong>1<\/strong>/);
    expect(res.body).toMatch(/AGENTE: <strong>2<\/strong>/);
  });

  it("offers the allowed next states as buttons", async () => {
    const fresh = await get("/leads?estado=new");
    expect(fresh.body).toContain('action="/leads/c1/estado"');
    expect(fresh.body).toContain('name="estado" value="contacted"');
    expect(fresh.body).toContain('name="estado" value="lost"');
    expect(fresh.body).not.toContain('name="estado" value="won"');
    const contacted = await get("/leads?estado=contacted");
    expect(contacted.body).toContain('name="estado" value="won"');
    const won = await get("/leads?estado=won");
    expect(won.body).not.toContain('action="/leads/c4/estado"');
  });

  it("escapes a scraped username and does not link it when it is not a valid handle", async () => {
    const res = await get("/leads");
    expect(res.body).not.toContain(EVIL);
    expect(res.body).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(res.body).not.toMatch(/href="https:\/\/www\.instagram\.com\/[^"]*script/);
  });
});

describe("GET /leads empty", () => {
  it("shows a Spanish empty state", async () => {
    await startPanel();
    const res = await get("/leads");
    expect(res.status).toBe(200);
    expect(res.body).toContain("No hay leads");
    expect(res.body).not.toContain("<table");
  });
});

describe("POST /leads/:commentId/estado", () => {
  beforeEach(async () => {
    await seedLeads();
    await startPanel();
  });

  it("moves new -> contacted, records contacted_at and redirects keeping the filter", async () => {
    const res = await post("/leads/c1/estado", { _csrf: await token(), estado: "contacted", filtro: "todos" });
    expect(res.status).toBe(303);
    expect(res.headers.location).toBe("/leads?estado=todos");
    const l = await leadById("c1");
    expect(l.status).toBe("contacted");
    expect(l.contactedAt).toBe(NOW.getTime());
  });

  it("redirects to /leads when no valid filter is sent", async () => {
    const res = await post("/leads/c2/estado", { _csrf: await token(), estado: "lost", filtro: "<x>" });
    expect(res.status).toBe(303);
    expect(res.headers.location).toBe("/leads");
    expect((await leadById("c2")).status).toBe("lost");
  });

  it("moves contacted -> won", async () => {
    const res = await post("/leads/c3/estado", { _csrf: await token(), estado: "won" });
    expect(res.status).toBe(303);
    expect((await leadById("c3")).status).toBe("won");
  });

  it("rejects invalid transitions with 409 and leaves the lead untouched", async () => {
    const t = await token();
    expect((await post("/leads/c1/estado", { _csrf: t, estado: "won" })).status).toBe(409);
    expect((await post("/leads/c3/estado", { _csrf: t, estado: "new" })).status).toBe(409);
    expect((await post("/leads/c4/estado", { _csrf: t, estado: "lost" })).status).toBe(409);
    expect((await post("/leads/c5/estado", { _csrf: t, estado: "contacted" })).status).toBe(409);
    expect((await post("/leads/c1/estado", { _csrf: t, estado: "banana" })).status).toBe(409);
    expect((await leadById("c1")).status).toBe("new");
    expect((await leadById("c1")).contactedAt).toBeNull();
  });

  it("returns 404 for an unknown lead", async () => {
    expect((await post("/leads/nope/estado", { _csrf: await token(), estado: "contacted" })).status).toBe(404);
  });

  it("rejects a POST without a CSRF token with 403", async () => {
    const res = await post("/leads/c1/estado", { estado: "contacted" });
    expect(res.status).toBe(403);
    expect((await leadById("c1")).status).toBe("new");
  });

  it("rejects a POST with a foreign Origin with 403", async () => {
    const res = await post("/leads/c1/estado", { _csrf: await token(), estado: "contacted" }, { origin: "http://evil.example" });
    expect(res.status).toBe(403);
    expect((await leadById("c1")).status).toBe("new");
  });
});

const PH_GIFT = { title: "Guía PH", receive: "El PDF." };

describe("lead replies", () => {
  it("shows textarea, copy button and chat link for new and contacted leads, not for won or lost", async () => {
    await seedLeads();
    await startPanel({ gifts: { PH: { ...PH_GIFT, url: "https://example.com/guia" } } });
    const all = await get("/leads?estado=todos");
    expect(all.body.match(/<textarea readonly/g)).toHaveLength(4); // c1, c2, c3, c6 (new or contacted)
    expect(all.body.match(/data-copy="reply-\d+"/g)).toHaveLength(4);
    expect(all.body).toContain('href="https://ig.me/m/ana.perez" target="_blank" rel="noopener noreferrer"');
    expect(all.body).toContain('href="https://ig.me/m/carla"');
    expect(all.body).not.toContain("https://ig.me/m/dan");
    expect(all.body).not.toContain("https://ig.me/m/eve");
    expect(all.body).toContain("Aquí tienes la guía «Guía PH»: https://example.com/guia");
    const won = await get("/leads?estado=won");
    expect(won.body).not.toContain("<textarea");
    expect(won.body).not.toContain("data-copy=");
    const lost = await get("/leads?estado=lost");
    expect(lost.body).not.toContain("<textarea");
    expect(lost.body).not.toContain("ig.me");
  });

  it("opening the chat does not change the status and the link is a plain GET link", async () => {
    await seedLeads();
    await startPanel({ gifts: { PH: { ...PH_GIFT, url: "https://example.com/guia" } } });
    const res = await get("/leads");
    expect(res.body).toContain('href="https://ig.me/m/ana.perez"');
    await get("/leads");
    expect((await leadById("c1")).status).toBe("new");
  });

  it("renders leads as cards (no wide table) so the reply and actions always fit", async () => {
    await seedLeads();
    await startPanel({ gifts: { PH: PH_GIFT } });
    const body = (await get("/leads")).body;
    expect(body).toContain('class="lead-card"');
    expect(body).not.toContain("<table");
    const card = body.slice(body.indexOf('class="lead-card"'));
    expect(card.indexOf("textarea")).toBeGreaterThan(-1);
    expect(card.indexOf("textarea")).toBeLessThan(card.indexOf('action="/leads/'));
    await new Promise<void>((r) => server.close(() => r()));
  });

  it("warns at the top when a gift has no link, and does not when it has one", async () => {
    await seedLeads();
    await startPanel({ gifts: { PH: PH_GIFT } });
    const res = await get("/leads");
    const warning = "Falta el enlace de la guía: agrégalo en brand/carrusel.json (gifts.PH.url)";
    expect(res.body).toContain(warning);
    expect(res.body.indexOf(warning)).toBeLessThan(res.body.indexOf('class="lead-card"'));
    expect(res.body).toContain("[enlace de la guía pendiente]");
    await new Promise<void>((r) => server.close(() => r()));
    await startPanel({ gifts: { PH: { ...PH_GIFT, url: "https://example.com/guia" } } });
    expect((await get("/leads")).body).not.toContain("Falta el enlace");
  });

  it("does not warn when no gift is configured", async () => {
    await seedLeads();
    await startPanel();
    const res = await get("/leads");
    expect(res.body).not.toContain("Falta el enlace");
    expect(res.body).toContain("<textarea readonly");
  });

  it("a bad username gets a reply without a username and no chat link", async () => {
    await seedLeads();
    await startPanel();
    const res = await get("/leads?estado=todos");
    expect(res.body).not.toContain(EVIL);
    expect(res.body).not.toMatch(/ig\.me\/m\/[^"]*script/);
    expect(res.body).not.toMatch(/ig\.me\/m\/(?:%|&lt;)/);
    expect(res.body.match(/ig\.me\/m\//g)).toHaveLength(3); // c1, c2, c3; not c6
    expect(res.body).toContain("¡Hola! Gracias por comentar");
  });

  it("escapes <script> coming from a custom message inside the textarea", async () => {
    await seedLeads();
    await startPanel({ gifts: { PH: { ...PH_GIFT, url: "https://example.com/g", message: `</textarea>${EVIL} {usuario}` } } });
    const res = await get("/leads");
    expect(res.body).not.toContain(EVIL);
    expect(res.body).not.toContain("</textarea><script>");
    expect(res.body).toContain("&lt;/textarea&gt;&lt;script&gt;alert(1)&lt;/script&gt; ana.perez");
  });

  it("serves a strict CSP whose script nonce matches the single script tag", async () => {
    await seedLeads();
    await startPanel();
    const res = await get("/leads");
    const csp = String(res.headers["content-security-policy"]);
    const m = /script-src 'nonce-([A-Za-z0-9_-]{16,})'/.exec(csp);
    expect(m).not.toBeNull();
    expect(csp.replace(/style-src [^;]*;?/, "")).not.toContain("unsafe-inline");
    expect(csp).not.toContain("unsafe-eval");
    expect(csp).toContain("default-src 'none'");
    expect(csp).toContain("form-action 'self'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(res.body.match(/<script\b/g)).toHaveLength(1);
    expect(res.body).toContain(`<script nonce="${m![1]}">`);
    expect(res.body).not.toMatch(/\son(click|load|error)=/i);
    const second = await get("/leads");
    expect(/script-src 'nonce-([^']+)'/.exec(String(second.headers["content-security-policy"]))![1]).not.toBe(m![1]);
  });

  it("other pages keep the CSP without scripts", async () => {
    await seedLeads();
    await startPanel();
    const res = await get("/guiones");
    expect(String(res.headers["content-security-policy"])).not.toContain("script-src");
    expect(res.body).not.toContain("<script");
  });
});

describe("navigation and home", () => {
  beforeEach(async () => {
    await seedLeads();
    await startPanel();
  });

  it("the nav links to Leads on every page", async () => {
    for (const path of ["/", "/leads", "/guiones"]) {
      const res = await get(path);
      expect(res.body).toMatch(/<nav class="tabs"[\s\S]*<a href="\/leads"[^>]*>[\s\S]*Leads<\/a>/);
    }
  });

  it("home shows the number of new leads linking to /leads", async () => {
    const res = await get("/");
    expect(res.body).toMatch(/Leads nuevos: <strong>3<\/strong>/);
    expect(res.body).toContain('href="/leads"');
  });
});
