import { mkdir, mkdtemp, rm } from "node:fs/promises";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Client } from "@libsql/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { getPlanByDate, saveKeywordLead, savePlan, saveScript, setScriptStatus, upsertAccount, upsertPost } from "../../src/db/repo.ts";
import { createPanelServer } from "../../src/panel/server.ts";
import { renderScriptMd } from "../../src/scripting/schema.ts";
import { tmpBrandDir } from "../learn/helpers.ts";
import { memDb } from "../runner/helpers.ts";
import { validScript } from "../scripting/helpers.ts";

const NOW = new Date("2026-11-15T15:00:00Z");
const H = 3_600_000;
const PHONE_PX = 390;

let db: Client;
let server: http.Server;
let port: number;
let root: string;
let scriptId: string;

function get(path: string): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    http
      .get({ host: "127.0.0.1", port, path, headers: { connection: "close" } }, (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (c: Buffer) => chunks.push(c));
        res.on("end", () => resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString("utf8") }));
      })
      .on("error", reject);
  });
}

async function addRun(task: string, ok: boolean, at: number, cacheHit = false): Promise<void> {
  await db.execute({
    sql: "INSERT INTO llm_runs (id, task, model, cache_hit, items, turns, ok, error, created_at) VALUES (?, ?, 'm', ?, 1, 1, ?, ?, ?)",
    args: [`${task}-${at}-${ok}`, task, cacheHit ? 1 : 0, ok ? 1 : 0, ok ? null : "boom", at],
  });
}

/** The card of one agent, as the HTML renders it. */
function card(body: string, agent: string): string {
  const m = new RegExp(`<article class="agent"[^>]*data-agent="${agent}"[\\s\\S]*?</article>`).exec(body);
  if (!m) throw new Error(`no card for ${agent}`);
  return m[0];
}

beforeEach(async () => {
  db = await memDb();
  root = await mkdtemp(join(tmpdir(), "phone-"));
  await mkdir(join(root, "out"), { recursive: true });
  await savePlan(db, {
    date: "2026-11-15",
    seed: "s",
    createdAt: NOW.getTime() - 5 * H,
    notes: [],
    items: [
      { slot: 1, pillarId: "herramientas-ia", kind: "original", hookPattern: "list", format: "talking_head", angle: "tutorial", why: "a" },
      { slot: 2, pillarId: "negocio-ia", kind: "original", hookPattern: "story", format: "screen", angle: "demo", why: "b" },
    ],
  });
  const script = validScript({});
  scriptId = await saveScript(db, {
    title: script.title,
    bodyMd: renderScriptMd(script),
    pillar: script.pillar,
    planId: (await getPlanByDate(db, "2026-11-15"))!.id,
    createdAt: NOW.getTime() - 4 * H,
  });
  await setScriptStatus(db, scriptId, "approved");
  const accountId = await upsertAccount(db, { platform: "instagram", handle: "mybrand", isOwn: true, createdAt: 1 });
  const postId = await upsertPost(db, {
    accountId,
    platform: "instagram",
    externalId: "own1",
    url: "https://www.instagram.com/p/own1/",
    caption: "mi post",
    publishedAt: NOW.getTime() - 86_400_000,
    firstSeenAt: NOW.getTime() - 86_400_000,
  });
  await saveKeywordLead(db, { commentId: "c1", postId, keyword: "PH", offerId: null, username: "ana.perez", commentedAt: NOW.getTime() - 3 * H, firstSeenAt: NOW.getTime() - 3 * H });

  server = createPanelServer({ db, brandDir: await tmpBrandDir(), outRoot: join(root, "out"), now: () => NOW, timeZone: "America/Bogota", takesRoot: join(root, "takes") });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  port = (server.address() as AddressInfo).port;
});

afterEach(async () => {
  server.closeAllConnections();
  await new Promise<void>((r) => server.close(() => r()));
  db.close();
  await rm(root, { recursive: true, force: true });
});

describe("Hoy: Tus agentes", () => {
  it("has one card per agent with role, last activity and today's count", async () => {
    const { status, body } = await get("/");
    expect(status).toBe(200);
    expect(body).toContain("Tus agentes");
    for (const name of ["Investigador", "Oído", "Clasificador", "Estratega", "Guionista", "Diseñador", "Cazador", "Analista"]) {
      expect(body).toContain(name);
    }
    expect(body.match(/<article class="agent"/g)).toHaveLength(8);
    const guionista = card(body, "guionista");
    expect(guionista).toContain("hace 4 h");
    expect(guionista).toContain("2026-11-15 06:00");
    expect(guionista).toContain("1 guion");
    expect(card(body, "estratega")).toContain("2 slots");
    expect(card(body, "cazador")).toContain("1 lead");
    expect(card(body, "cazador")).toContain('data-status="ok"');
    expect(card(body, "investigador")).toContain('data-status="idle"');
    expect(card(body, "disenador")).toContain('data-status="idle"');
  });

  it("shows the Claude call counter below the cards", async () => {
    const empty = await get("/");
    expect(empty.body).toContain("Llamadas a Claude hoy: 0 de 40");
    expect(empty.body.indexOf("Llamadas a Claude hoy")).toBeGreaterThan(empty.body.lastIndexOf('<article class="agent"'));

    await addRun("write_script", true, NOW.getTime() - 4 * H);
    await addRun("classify", true, NOW.getTime() - 3 * H);
    await addRun("classify", true, NOW.getTime() - 2 * H, true); // cache hits are not calls
    await addRun("classify", true, NOW.getTime() - 24 * H - 1); // yesterday
    expect((await get("/")).body).toContain("Llamadas a Claude hoy: 2 de 40");
  });

  it("turns the dot red after a failed run and green again after a later success", async () => {
    await addRun("write_script", false, NOW.getTime() - 2 * H);
    const red = card((await get("/")).body, "guionista");
    expect(red).toContain('data-status="failed"');
    expect(red).toContain("dot-bad");

    await addRun("write_script", true, NOW.getTime() - H);
    const green = card((await get("/")).body, "guionista");
    expect(green).toContain('data-status="ok"');
    expect(green).toContain("dot-ok");
  });

  it("does not turn an agent red because of another agent's failure", async () => {
    await addRun("write_carousel", false, NOW.getTime() - H);
    const body = (await get("/")).body;
    expect(card(body, "disenador")).toContain('data-status="failed"');
    expect(card(body, "guionista")).not.toContain('data-status="failed"');
  });
});

describe("phone layout", () => {
  const pages = (): [string, string][] => [
    ["Hoy", "/"],
    ["Grabar (lista)", "/grabar"],
    ["Grabar (guion)", "/grabar/:id"],
    ["Leads", "/leads"],
    ["Guiones", "/guiones"],
  ];

  const styleOf = (body: string): string => [...body.matchAll(/<style>([\s\S]*?)<\/style>/g)].map((m) => m[1]).join("\n");

  /** Widths in px of every fixed `width` / `min-width` declaration (max-width and percentages are fine). */
  function fixedWidths(rawCss: string): number[] {
    const out: number[] = [];
    // Media query conditions such as (min-width: 64rem) are breakpoints, not element widths.
    const css = rawCss.replace(/@media\s*\([^)]*\)/g, "@media");
    for (const m of css.matchAll(/(?<![\w-])(?:min-)?width\s*:\s*([\d.]+)(px|rem|em)\b/g)) {
      out.push(Number(m[1]) * (m[2] === "px" ? 1 : 16));
    }
    return out;
  }

  it.each(pages())("%s has the viewport meta tag", async (_name, path) => {
    const { status, body } = await get(path.replace(":id", scriptId));
    expect(status).toBe(200);
    expect(body).toContain('<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">');
  });

  it.each(pages())("%s has no fixed width above 390 px", async (_name, path) => {
    const { body } = await get(path.replace(":id", scriptId));
    const inline = [...body.matchAll(/\sstyle="([^"]*)"/g)].map((m) => m[1]).join(";");
    const attrs = [...body.matchAll(/<(?:img|table|td|th|textarea|input)\b[^>]*\swidth="(\d+)"/g)].map((m) => Number(m[1]));
    const widths = [...fixedWidths(styleOf(body)), ...fixedWidths(inline), ...attrs];
    expect(widths.length).toBeGreaterThan(0);
    for (const w of widths) expect(w).toBeLessThanOrEqual(PHONE_PX);
  });

  it.each(pages())("%s keeps every table inside a scroll wrapper", async (_name, path) => {
    const { body } = await get(path.replace(":id", scriptId));
    const tables = body.match(/<table/g)?.length ?? 0;
    const wrapped = body.match(/<div class="table-wrap"><table/g)?.length ?? 0;
    expect(wrapped).toBe(tables);
    expect(styleOf(body)).toMatch(/\.table-wrap\s*\{[^}]*overflow-x:\s*auto/);
  });

  it("hides the secondary columns on a phone", async () => {
    const hoy = await get("/");
    expect(hoy.body).toContain('class="hide-sm"');
    expect(styleOf(hoy.body)).toMatch(/@media \(max-width: 40rem\)[^\n]*\.hide-sm\s*\{\s*display:\s*none/);
  });

  it("has no wide column set that would not hide: plan table keeps at most three visible columns", async () => {
    const { body } = await get("/");
    const plan = /<h2>Plan del día<\/h2>[\s\S]*?<\/thead>/.exec(body)![0];
    const headers = [...plan.matchAll(/<th( class="hide-sm")?>/g)];
    expect(headers.filter((h) => !h[1]).length).toBeLessThanOrEqual(3);
  });

  it("makes the teleprompter text 22-26 px on a phone, on a white card", async () => {
    const { body } = await get(`/grabar/${scriptId}`);
    const css = styleOf(body);
    const blocks = [...css.matchAll(/@media \(max-width: 40rem\) \{(.*)\}/g)].map((m) => m[1]).join("\n");
    const m = /\.prompter \.line\s*\{[^}]*font-size:\s*([\d.]+)(px|rem)/.exec(blocks);
    expect(m).not.toBeNull();
    const px = Number(m![1]) * (m![2] === "px" ? 1 : 16);
    expect(px).toBeGreaterThanOrEqual(22);
    expect(px).toBeLessThanOrEqual(26);
    expect(css).toMatch(/\.prompter\s*\{[^}]*background:\s*var\(--card\)/);
    expect(css).toMatch(/\.prompter \.line\.now\s*\{[^}]*color:\s*var\(--ink\)/);
    expect(css).toMatch(/\.prompter \.line\.next\s*\{[^}]*color:\s*var\(--faint\)/);
  });

  it("lets long words in the teleprompter wrap instead of widening the page", async () => {
    expect(styleOf((await get(`/grabar/${scriptId}`)).body)).toMatch(/\.prompter \.line\s*\{[^}]*overflow-wrap:\s*anywhere/);
  });

  it("offers any video from mobile Safari in the upload form", async () => {
    const { body } = await get(`/grabar/${scriptId}`);
    const input = /<input type="file"[^>]*>/.exec(body)![0];
    expect(input).toContain('accept="video/*"');
    expect(input).toContain("multiple");
    expect(input).toContain('name="tomas"');
  });
});
