import http from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import type { Client } from "@libsql/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { listScripts } from "../../src/db/repo.ts";
import { getNewsByScript, listRecentNews, markNewsPicked, saveNewsItems } from "../../src/news/store.ts";
import { createPanelServer } from "../../src/panel/server.ts";
import { createFakeEngine, type FakeEngine } from "../../src/runner/fake-engine.ts";
import { createRunner, type Runner } from "../../src/runner/runner.ts";
import { memDb } from "../runner/helpers.ts";
import { validScriptForPrompt } from "../scripting/helpers.ts";

const NOW = new Date("2026-11-21T15:00:00Z");
const H = 3_600_000;
const BRAND = join(import.meta.dirname, "..", "fixtures", "brand", "complete");
let db: Client;
let server: http.Server;
let port: number;
let engine: FakeEngine;

function request(method: string, path: string, opts: { headers?: Record<string, string>; body?: string } = {}): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port, method, path, headers: { connection: "close", ...opts.headers } }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (c: Buffer) => chunks.push(c));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks).toString("utf8") }));
    });
    req.on("error", reject);
    if (opts.body) req.write(opts.body);
    req.end();
  });
}
const get = (path: string) => request("GET", path);
const text = (html: string): string => html.replace(/<[^>]+>/g, "");
function post(path: string, fields: Record<string, string>) {
  const body = new URLSearchParams(fields).toString();
  return request("POST", path, {
    body,
    headers: { "content-type": "application/x-www-form-urlencoded", "content-length": String(Buffer.byteLength(body)), origin: `http://127.0.0.1:${port}` },
  });
}
async function csrf(): Promise<string> {
  const m = /name="_csrf" value="([0-9a-f]+)"/.exec((await get("/noticias")).body);
  if (!m) throw new Error("no csrf");
  return m[1]!;
}

async function start(runner?: Runner): Promise<void> {
  server = createPanelServer({ db, brandDir: BRAND, outRoot: "/tmp/none", now: () => NOW, timeZone: "America/Bogota", ...(runner && { runner }) });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  port = (server.address() as AddressInfo).port;
}

beforeEach(async () => {
  db = await memDb();
  engine = createFakeEngine((req) => ({ text: JSON.stringify(validScriptForPrompt(req.prompt)), turns: 1 }));
  await saveNewsItems(
    db,
    [
      { source: "openai", title: "Introducing workspace agents in ChatGPT", url: "https://openai.com/index/workspace-agents", summary: "Agents across tools.", publishedAt: NOW.getTime() - 5 * H },
      { source: "github", title: "owner/skills", url: "https://github.com/owner/skills", summary: "Skills for agents", publishedAt: NOW.getTime() - 30 * H, stars: 900 },
      { source: "anthropic", title: "<script>alert(1)</script> nuevo", url: "https://www.anthropic.com/news/x", summary: null, publishedAt: NOW.getTime() - 50 * H },
    ],
    NOW.getTime(),
  );
});
afterEach(async () => {
  server.closeAllConnections();
  await new Promise<void>((r) => server.close(() => r()));
  db.close();
});

const idOf = async (title: string) => (await listRecentNews(db, 0)).find((r) => r.title === title)!.id;

describe("GET /noticias", () => {
  it("is in the Más menu and lists the items grouped by source, with links", async () => {
    await start();
    const res = await get("/noticias");
    expect(res.status).toBe(200);
    expect(res.body).toContain('href="/noticias"');
    const t = text(res.body);
    expect(t).toContain("OpenAI");
    expect(t).toContain("GitHub");
    expect(t).toContain("Anthropic");
    expect(res.body).toContain('href="https://openai.com/index/workspace-agents"');
    expect(t).toContain("900 estrellas");
    expect(res.body).not.toContain("<script>alert(1)</script>");
  });

  it("highlights the picked items with why it matters", async () => {
    await markNewsPicked(db, [{ id: await idOf("Introducing workspace agents in ChatGPT"), why: "Tu negocio responde solo.", angle: "a" }], NOW.getTime());
    await start();
    const res = await get("/noticias");
    expect(res.body).toMatch(/class="[^"]*news-picked[^"]*"[\s\S]*Introducing workspace agents/);
    expect(text(res.body)).toContain("Elegida para hoy");
    expect(text(res.body)).toContain("Tu negocio responde solo.");
  });

  it("each item has a CSRF form to make its script", async () => {
    await start();
    const id = await idOf("owner/skills");
    const res = await get("/noticias");
    expect(res.body).toContain(`action="/noticias/${id}/guion"`);
    expect(text(res.body)).toContain("Hacer guion de esta noticia");
  });

  it("with nothing stored it says so in plain words", async () => {
    await db.execute("DELETE FROM news_items");
    await start();
    expect(text((await get("/noticias")).body)).toMatch(/Todavía no hay noticias/);
  });
});

describe("POST /noticias/:id/guion", () => {
  it("writes the script with the same writer, links it and shows the result link", async () => {
    await start(createRunner({ db, engine, now: () => NOW, timeZone: "America/Bogota" }));
    const id = await idOf("Introducing workspace agents in ChatGPT");
    const res = await post(`/noticias/${id}/guion`, { _csrf: await csrf() });
    expect(res.status).toBe(200);
    const scripts = await listScripts(db);
    expect(scripts).toHaveLength(1);
    expect(res.body).toContain(`href="/guiones/${scripts[0]!.id}"`);
    expect((await getNewsByScript(db, scripts[0]!.id))?.id).toBe(id);
    expect(engine.requests).toHaveLength(1);
    expect(engine.requests[0]!.prompt).toContain("<news_title>Introducing workspace agents in ChatGPT</news_title>");
    const runs = (await db.execute("SELECT task FROM llm_runs")).rows.map((r) => String(r.task));
    expect(runs).toEqual(["write_script"]);
  });

  it("the script page shows the source link", async () => {
    await start(createRunner({ db, engine, now: () => NOW, timeZone: "America/Bogota" }));
    const id = await idOf("Introducing workspace agents in ChatGPT");
    await post(`/noticias/${id}/guion`, { _csrf: await csrf() });
    const script = (await listScripts(db))[0]!;
    const page = await get(`/guiones/${script.id}`);
    expect(text(page.body)).toContain("Fuente: OpenAI");
    expect(page.body).toContain('href="https://openai.com/index/workspace-agents"');
  });

  it("refuses without a valid CSRF token and never calls the LLM", async () => {
    await start(createRunner({ db, engine, now: () => NOW, timeZone: "America/Bogota" }));
    const res = await post(`/noticias/${await idOf("owner/skills")}/guion`, { _csrf: "bad" });
    expect(res.status).toBe(403);
    expect(engine.requests).toHaveLength(0);
  });

  it("unknown item: 404", async () => {
    await start(createRunner({ db, engine, now: () => NOW, timeZone: "America/Bogota" }));
    expect((await post("/noticias/nope/guion", { _csrf: await csrf() })).status).toBe(404);
  });

  it("over the daily budget: says so and writes nothing", async () => {
    await start(createRunner({ db, engine, now: () => NOW, timeZone: "America/Bogota", dailyCalls: 0 }));
    const res = await post(`/noticias/${await idOf("owner/skills")}/guion`, { _csrf: await csrf() });
    expect(res.status).toBe(429);
    expect(text(res.body)).toMatch(/tope diario/i);
    expect(await listScripts(db)).toHaveLength(0);
  });

  it("without a writer configured: a clear message", async () => {
    await start();
    const res = await post(`/noticias/${await idOf("owner/skills")}/guion`, { _csrf: await csrf() });
    expect(res.status).toBe(409);
    expect(engine.requests).toHaveLength(0);
  });
});
