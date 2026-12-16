import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Client } from "@libsql/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { EditManifestSchema } from "../../src/export/manifest.ts";
import { getScript, saveScript, setScriptStatus } from "../../src/db/repo.ts";
import { createPanelServer, type PanelOptions } from "../../src/panel/server.ts";
import { renderScriptMd } from "../../src/scripting/schema.ts";
import { tmpBrandDir } from "../learn/helpers.ts";
import { memDb } from "../runner/helpers.ts";
import { validScript } from "../scripting/helpers.ts";

const NOW = new Date("2026-11-15T15:00:00Z");
const TZ = "America/Bogota";
const BOUNDARY = "----PanelTestBoundaryX9";

interface Res {
  status: number;
  headers: http.IncomingHttpHeaders;
  body: string;
}

interface UploadPart {
  name?: string;
  filename?: string;
  data: Buffer;
}

let db: Client;
let server: http.Server;
let port: number;
let root: string;
let takesRoot: string;
let exportRoot: string;

function request(method: string, path: string, opts: { headers?: Record<string, string>; chunks?: Buffer[]; delayMs?: number } = {}): Promise<Res> {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port, method, path, headers: { connection: "close", ...opts.headers } }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (c: Buffer) => chunks.push(c));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks).toString("utf8") }));
    });
    req.on("error", reject);
    void (async () => {
      for (const c of opts.chunks ?? []) {
        req.write(c);
        if (opts.delayMs) await new Promise((r) => setTimeout(r, opts.delayMs));
      }
      req.end();
    })();
  });
}

const get = (path: string) => request("GET", path);

async function token(id: string): Promise<string> {
  const page = await get(`/grabar/${id}`);
  const m = /name="_csrf" value="([0-9a-f]+)"/.exec(page.body);
  if (!m) throw new Error(`no csrf token in page (status ${page.status})`);
  return m[1]!;
}

function post(path: string, fields: Record<string, string>, headers: Record<string, string> = {}): Promise<Res> {
  const body = Buffer.from(new URLSearchParams(fields).toString());
  return request("POST", path, {
    chunks: [body],
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      "content-length": String(body.length),
      origin: `http://127.0.0.1:${port}`,
      ...headers,
    },
  });
}

function multipartBody(parts: UploadPart[]): Buffer {
  const out: Buffer[] = [];
  for (const p of parts) {
    const disp = `form-data; name="${p.name ?? "tomas"}"${p.filename === undefined ? "" : `; filename="${p.filename}"`}`;
    out.push(Buffer.from(`--${BOUNDARY}\r\nContent-Disposition: ${disp}\r\nContent-Type: application/octet-stream\r\n\r\n`), p.data, Buffer.from("\r\n"));
  }
  out.push(Buffer.from(`--${BOUNDARY}--\r\n`));
  return Buffer.concat(out);
}

function upload(
  id: string,
  parts: UploadPart[],
  opts: { csrf?: string | null; origin?: string; sliceBytes?: number; delayMs?: number } = {},
): Promise<Res> {
  const body = multipartBody(parts);
  const csrf = opts.csrf === undefined ? null : opts.csrf;
  const slice = opts.sliceBytes;
  const chunks: Buffer[] = [];
  if (slice) for (let i = 0; i < body.length; i += slice) chunks.push(body.subarray(i, i + slice));
  else chunks.push(body);
  return request("POST", `/grabar/${id}/tomas${csrf === null ? "" : `?csrf=${csrf}`}`, {
    chunks,
    ...(opts.delayMs !== undefined && { delayMs: opts.delayMs }),
    headers: {
      "content-type": `multipart/form-data; boundary=${BOUNDARY}`,
      ...(slice ? {} : { "content-length": String(body.length) }),
      origin: opts.origin ?? `http://127.0.0.1:${port}`,
    },
  });
}

/** A minimal ISO-BMFF file: a `ftyp` box at offset 4 followed by filler. */
const mp4 = (extra = 64, fill = 1): Buffer => Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from("ftypmp42"), Buffer.alloc(extra, fill)]);

async function dirFiles(dir: string): Promise<string[]> {
  try {
    return (await readdir(dir)).sort();
  } catch {
    return [];
  }
}

async function approvedScript(over: { hook?: string; status?: "approved" | "draft" | "filmed" } = {}): Promise<string> {
  const script = validScript(over.hook ? { hook: over.hook } : {});
  const id = await saveScript(db, {
    title: script.title,
    bodyMd: renderScriptMd(script),
    pillar: script.pillar,
    hookPattern: script.hookPattern,
    format: script.format,
    angle: script.angle,
    ctaType: script.ctaType,
    createdAt: NOW.getTime(),
  });
  const status = over.status ?? "approved";
  if (status !== "draft") await setScriptStatus(db, id, "approved");
  if (status === "filmed") await setScriptStatus(db, id, "filmed");
  return id;
}

async function start(opts: Partial<PanelOptions> = {}): Promise<void> {
  server = createPanelServer({
    db,
    brandDir: await tmpBrandDir(),
    outRoot: join(root, "out"),
    now: () => NOW,
    timeZone: TZ,
    takesRoot,
    exportRoot,
    ...opts,
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  port = (server.address() as AddressInfo).port;
}

beforeEach(async () => {
  db = await memDb();
  root = await mkdtemp(join(tmpdir(), "grabar-"));
  takesRoot = join(root, "data", "takes");
  exportRoot = join(root, "out", "edit");
  await mkdir(join(root, "out"), { recursive: true });
});

afterEach(async () => {
  server.closeAllConnections();
  await new Promise<void>((r) => server.close(() => r()));
  db.close();
  await rm(root, { recursive: true, force: true });
});

describe("GET /grabar", () => {
  it("lists approved and filmed scripts only, and the nav has a Grabar entry", async () => {
    await start();
    const approved = await approvedScript();
    const filmed = await approvedScript({ status: "filmed" });
    const draft = await approvedScript({ status: "draft" });
    const res = await get("/grabar");
    expect(res.status).toBe(200);
    expect(res.body).toContain(`/grabar/${approved}`);
    expect(res.body).toContain(`/grabar/${filmed}`);
    expect(res.body).not.toContain(`/grabar/${draft}`);
    expect(res.body).toMatch(/<nav class="tabs"[\s\S]*<a href="\/grabar"[^>]*>[\s\S]*Grabar<\/a>/);
    expect((await get("/")).body).toMatch(/<nav class="tabs"[\s\S]*<a href="\/grabar"[^>]*>[\s\S]*Grabar<\/a>/);
  });

  it("says so when there is nothing to record", async () => {
    await start();
    expect((await get("/grabar")).body).toContain("No hay guiones aprobados");
  });
});

describe("GET /grabar/:id (teleprompter)", () => {
  it("renders the five beats in order with a hint and seconds each, plus the on-screen text", async () => {
    await start();
    const id = await approvedScript();
    const res = await get(`/grabar/${id}`);
    expect(res.status).toBe(200);
    const s = validScript();
    const at = [s.hook, s.sections.problema, s.sections.solucion, s.sections.prueba, s.cta].map((t) => res.body.indexOf(t));
    expect(at.every((i) => i >= 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    for (const label of ["Atención", "Problema", "Solución", "Prueba social", "Acción"]) expect(res.body).toContain(label);
    expect(res.body).toContain("Mira a la cámara, primeros 3 segundos, sin saludo");
    expect(res.body).toMatch(/≈ \d+ s/);
    expect(res.body).toContain("Automatiza lo repetitivo");
    expect(res.body).toContain("Comenta CURSO");
    expect(res.body).toContain("Marcar como grabado");
    expect(res.body.match(/<script\b/g)).toHaveLength(1);
  });

  it("escapes the script content", async () => {
    await start();
    const id = await approvedScript({ hook: "Hola <script>alert(1)</script> & amigos" });
    const res = await get(`/grabar/${id}`);
    expect(res.body).not.toContain("<script>alert");
    expect(res.body).toContain("&lt;script&gt;alert(1)&lt;/script&gt; &amp; amigos");
  });

  it("is served under the strict CSP: the one inline script carries this response's nonce", async () => {
    await start();
    const id = await approvedScript();
    const res = await get(`/grabar/${id}`);
    expect(res.headers["content-security-policy"]).toContain("default-src 'none'");
    const nonce = /script-src 'nonce-([A-Za-z0-9_-]{16,})'/.exec(String(res.headers["content-security-policy"]))?.[1];
    expect(nonce).toBeTruthy();
    expect(res.body).toContain(`<script nonce="${nonce}">`);
    expect(res.body.match(/<script\b/g)).toHaveLength(1);
    expect(res.headers["content-security-policy"]).not.toContain("unsafe-eval");
    expect(String(res.headers["content-security-policy"]).replace(/style-src [^;]*;?/, "")).not.toContain("unsafe-inline");
    expect(res.body).not.toMatch(/\son(click|load|error)=|javascript:/i);
  });

  it("404 for an unknown script and 409 for one that is not approved", async () => {
    await start();
    const draft = await approvedScript({ status: "draft" });
    expect((await get("/grabar/no-existe")).status).toBe(404);
    expect((await get(`/grabar/${draft}`)).status).toBe(409);
  });

  it("the script detail page links to Grabar only when it is approved", async () => {
    await start();
    const approved = await approvedScript();
    const draft = await approvedScript({ status: "draft" });
    expect((await get(`/guiones/${approved}`)).body).toContain(`href="/grabar/${approved}"`);
    expect((await get(`/guiones/${draft}`)).body).not.toContain("/grabar/");
  });

  it("has a multipart upload form with the CSRF token in the query string and the export button with its Spanish hand-off line", async () => {
    await start();
    const id = await approvedScript();
    const res = await get(`/grabar/${id}`);
    expect(res.body).toMatch(new RegExp(`<form method="post" action="/grabar/${id}/tomas\\?csrf=[0-9a-f]{64}" enctype="multipart/form-data">`));
    expect(res.body).toContain("multiple");
    expect(res.body).toContain("Exportar para edición");
    expect(res.body).toContain("herramienta de edición");
  });

  it("the page script locks the buttons and tells the owner to wait while a take uploads", async () => {
    await start();
    const id = await approvedScript();
    const res = await get(`/grabar/${id}`);
    expect(res.body).toContain("Subiendo tu video");
    expect(res.body).toContain("No cierres ni cambies de página");
    expect(res.body.match(/<script\b/g)).toHaveLength(1);
  });
});

describe("POST /grabar/:id/tomas", () => {
  it("streams several files to disk with generated names and never uses the client name", async () => {
    await start();
    const id = await approvedScript();
    const a = mp4(5000, 1);
    const b = mp4(7000, 2);
    const res = await upload(id, [
      { filename: "Mi Toma Uno.mp4", data: a },
      { filename: "IMG_0001.MOV", data: b },
    ], { csrf: await token(id) });
    expect(res.status).toBe(303);
    expect(res.headers.location).toBe(`/grabar/${id}`);
    const files = await dirFiles(join(takesRoot, id));
    expect(files).toHaveLength(2);
    expect(files[0]).toMatch(/^toma-1-[0-9a-f]{8,}\.mp4$/);
    expect(files[1]).toMatch(/^toma-2-[0-9a-f]{8,}\.mov$/);
    expect((await readFile(join(takesRoot, id, files[0]!))).equals(a)).toBe(true);
    expect((await readFile(join(takesRoot, id, files[1]!))).equals(b)).toBe(true);
    expect(files.join(" ")).not.toMatch(/Mi Toma|IMG_0001/);
  });

  it("a take that is still uploading is not a take yet: the page and the export ignore it until the upload finishes", async () => {
    await start();
    const id = await approvedScript();
    const csrf = await token(id);
    const pending = upload(id, [{ filename: "a.mov", data: mp4(4000, 1) }], { csrf, sliceBytes: 400, delayMs: 25 });
    await new Promise((r) => setTimeout(r, 120));

    const during = await dirFiles(join(takesRoot, id));
    expect(during).toHaveLength(1);
    expect(during[0]).toMatch(/\.part$/);
    expect((await get(`/grabar/${id}`)).body).toContain("Todavía no has subido tomas.");
    const exported = await post(`/grabar/${id}/exportar`, { _csrf: csrf });
    expect(exported.status).toBe(200);
    const manifest = JSON.parse(await readFile(join(exportRoot, id, "manifest.json"), "utf8")) as { takes: unknown[] };
    expect(manifest.takes).toEqual([]);

    expect((await pending).status).toBe(303);
    const after = await dirFiles(join(takesRoot, id));
    expect(after).toHaveLength(1);
    expect(after[0]).toMatch(/^toma-1-[0-9a-f]{8,}\.mov$/);
  });

  it("numbers new takes after the existing ones", async () => {
    await start();
    const id = await approvedScript();
    const csrf = await token(id);
    await upload(id, [{ filename: "a.mp4", data: mp4() }], { csrf });
    await upload(id, [{ filename: "b.m4v", data: mp4() }], { csrf });
    const files = await dirFiles(join(takesRoot, id));
    expect(files[0]).toMatch(/^toma-1-/);
    expect(files[1]).toMatch(/^toma-2-.*\.m4v$/);
  });

  it("handles a boundary split across chunks (a few bytes per write)", async () => {
    await start();
    const id = await approvedScript();
    const data = mp4(3000, 9);
    const res = await upload(id, [{ filename: "a.mp4", data }, { filename: "b.mp4", data }], { csrf: await token(id), sliceBytes: 7, delayMs: 0 });
    expect(res.status).toBe(303);
    const files = await dirFiles(join(takesRoot, id));
    expect(files).toHaveLength(2);
    for (const f of files) expect((await readFile(join(takesRoot, id, f))).equals(data)).toBe(true);
  });

  it("rejects an extension that is not mp4, mov or m4v and writes nothing, not even the valid files of the request", async () => {
    await start();
    const id = await approvedScript();
    const res = await upload(id, [
      { filename: "ok.mp4", data: mp4() },
      { filename: "nota.txt", data: mp4() },
    ], { csrf: await token(id) });
    expect(res.status).toBe(400);
    expect(res.body).toContain(".mp4");
    expect(await dirFiles(join(takesRoot, id))).toEqual([]);
    expect((await getScript(db, id))?.status).toBe("approved");
  });

  it("rejects a file with a video extension whose first bytes are not an ftyp box", async () => {
    await start();
    const id = await approvedScript();
    const res = await upload(id, [{ filename: "falso.mp4", data: Buffer.from("MZ este no es un video, es un ejecutable") }], { csrf: await token(id) });
    expect(res.status).toBe(400);
    expect(await dirFiles(join(takesRoot, id))).toEqual([]);
  });

  it("rejects a file that is shorter than the ftyp header", async () => {
    await start();
    const id = await approvedScript();
    const res = await upload(id, [{ filename: "corto.mov", data: Buffer.from("abc") }], { csrf: await token(id) });
    expect(res.status).toBe(400);
    expect(await dirFiles(join(takesRoot, id))).toEqual([]);
  });

  it("a client filename with ../ never reaches disk: the file is saved inside the takes folder with a generated name", async () => {
    await start();
    const id = await approvedScript();
    const res = await upload(id, [{ filename: "../../../evil.mp4", data: mp4() }], { csrf: await token(id) });
    expect(res.status).toBe(303);
    expect(await dirFiles(root)).toEqual(["data", "out"]);
    expect(await dirFiles(join(root, "data"))).toEqual(["takes"]);
    expect(await dirFiles(takesRoot)).toEqual([id]);
    const files = await dirFiles(join(takesRoot, id));
    expect(files).toHaveLength(1);
    expect(files[0]).toMatch(/^toma-1-[0-9a-f]+\.mp4$/);
  });

  it("answers 413 over the per-file limit and removes partial files, including earlier files of the request", async () => {
    await start({ uploadLimits: { fileBytes: 4000, totalBytes: 100_000 } });
    const id = await approvedScript();
    const res = await upload(id, [
      { filename: "chico.mp4", data: mp4(500) },
      { filename: "grande.mp4", data: mp4(9000) },
    ], { csrf: await token(id) });
    expect(res.status).toBe(413);
    expect(await dirFiles(join(takesRoot, id))).toEqual([]);
    expect((await getScript(db, id))?.status).toBe("approved");
  });

  it("answers 413 over the total limit of the request and removes partial files", async () => {
    await start({ uploadLimits: { fileBytes: 4000, totalBytes: 6000 } });
    const id = await approvedScript();
    const res = await upload(id, [
      { filename: "a.mp4", data: mp4(3000) },
      { filename: "b.mp4", data: mp4(3000) },
      { filename: "c.mp4", data: mp4(3000) },
    ], { csrf: await token(id) });
    expect(res.status).toBe(413);
    expect(await dirFiles(join(takesRoot, id))).toEqual([]);
  });

  it("keeps takes from earlier requests when a later request fails", async () => {
    await start({ uploadLimits: { fileBytes: 4000, totalBytes: 100_000 } });
    const id = await approvedScript();
    const csrf = await token(id);
    expect((await upload(id, [{ filename: "a.mp4", data: mp4(100) }], { csrf })).status).toBe(303);
    expect((await upload(id, [{ filename: "b.mp4", data: mp4(9000) }], { csrf })).status).toBe(413);
    expect(await dirFiles(join(takesRoot, id))).toHaveLength(1);
  });

  it("403 without the CSRF token, with a wrong one, and with a foreign Origin; nothing is written", async () => {
    await start();
    const id = await approvedScript();
    const csrf = await token(id);
    const file = [{ filename: "a.mp4", data: mp4() }];
    expect((await upload(id, file)).status).toBe(403);
    expect((await upload(id, file, { csrf: "0".repeat(64) })).status).toBe(403);
    expect((await upload(id, file, { csrf, origin: "http://evil.example" })).status).toBe(403);
    expect(await dirFiles(takesRoot)).toEqual([]);
    expect((await getScript(db, id))?.status).toBe("approved");
  });

  it("a CSRF token in the form body is not enough for this route", async () => {
    await start();
    const id = await approvedScript();
    const res = await post(`/grabar/${id}/tomas`, { _csrf: await token(id) });
    expect(res.status).toBe(403);
  });

  it("moves an approved script to filmed after the first successful upload", async () => {
    await start();
    const id = await approvedScript();
    expect((await getScript(db, id))?.status).toBe("approved");
    await upload(id, [{ filename: "a.mp4", data: mp4() }], { csrf: await token(id) });
    expect((await getScript(db, id))?.status).toBe("filmed");
    // A filmed script keeps accepting takes and stays filmed.
    const res = await upload(id, [{ filename: "b.mp4", data: mp4() }], { csrf: await token(id) });
    expect(res.status).toBe(303);
    expect((await getScript(db, id))?.status).toBe("filmed");
    expect(await dirFiles(join(takesRoot, id))).toHaveLength(2);
  });

  it("refuses uploads for a script that is not approved or filmed (409), and 404 for an unknown one", async () => {
    await start();
    const draft = await approvedScript({ status: "draft" });
    const csrf = await token(await approvedScript());
    expect((await upload(draft, [{ filename: "a.mp4", data: mp4() }], { csrf })).status).toBe(409);
    expect((await upload("no-existe", [{ filename: "a.mp4", data: mp4() }], { csrf })).status).toBe(404);
    expect(await dirFiles(takesRoot)).toEqual([]);
  });

  it("answers 400 when the request is not multipart", async () => {
    await start();
    const id = await approvedScript();
    const res = await request("POST", `/grabar/${id}/tomas?csrf=${await token(id)}`, {
      chunks: [Buffer.from("{}")],
      headers: { "content-type": "application/json", origin: `http://127.0.0.1:${port}` },
    });
    expect(res.status).toBe(400);
  });

  it("lists the uploaded takes with name, size and date", async () => {
    await start();
    const id = await approvedScript();
    await upload(id, [{ filename: "a.mp4", data: mp4(2048) }], { csrf: await token(id) });
    const [name] = await dirFiles(join(takesRoot, id));
    const page = await get(`/grabar/${id}`);
    expect(page.body).toContain(name!);
    expect(page.body).toMatch(/2(\.\d)? KB|2\.1 KB|2,1 KB/);
    expect(page.body).toMatch(/\d{4}-\d{2}-\d{2}/);
    expect(page.body).toContain(`/grabar/${id}/tomas/${name}/borrar`);
  });
});

describe("existing POST limits", () => {
  it("keeps the 10 KB body limit for every other POST", async () => {
    await start();
    const id = await approvedScript();
    const res = await post(`/guiones/${id}/estado`, { estado: "filmed", _csrf: await token(id), relleno: "x".repeat(11 * 1024) });
    expect(res.status).toBe(413);
  });
});

describe("POST /grabar/:id/tomas/:name/borrar", () => {
  async function withTake(): Promise<{ id: string; name: string; csrf: string }> {
    const id = await approvedScript();
    const csrf = await token(id);
    await upload(id, [{ filename: "a.mp4", data: mp4() }], { csrf });
    const [name] = await dirFiles(join(takesRoot, id));
    return { id, name: name!, csrf };
  }

  it("deletes a take of that script with a valid CSRF token", async () => {
    await start();
    const { id, name, csrf } = await withTake();
    const res = await post(`/grabar/${id}/tomas/${encodeURIComponent(name)}/borrar`, { _csrf: csrf });
    expect(res.status).toBe(303);
    expect(res.headers.location).toBe(`/grabar/${id}`);
    expect(await dirFiles(join(takesRoot, id))).toEqual([]);
  });

  it("403 without CSRF and the file stays", async () => {
    await start();
    const { id, name } = await withTake();
    expect((await post(`/grabar/${id}/tomas/${encodeURIComponent(name)}/borrar`, {})).status).toBe(403);
    expect(await dirFiles(join(takesRoot, id))).toEqual([name]);
  });

  it("refuses path traversal and never touches files outside the takes folder", async () => {
    await start();
    const { id, csrf } = await withTake();
    const other = await approvedScript();
    await mkdir(join(takesRoot, other), { recursive: true });
    await writeFile(join(takesRoot, other, "toma-1-ajena.mp4"), mp4());
    await writeFile(join(root, "secreto.mp4"), mp4());
    for (const evil of ["..%2F..%2Fsecreto.mp4", "..%2F" + other + "%2Ftoma-1-ajena.mp4", "..", "%2E%2E%2F%2E%2E%2Fsecreto.mp4", "a%00.mp4", "..%5C..%5Csecreto.mp4"]) {
      const res = await post(`/grabar/${id}/tomas/${evil}/borrar`, { _csrf: csrf });
      expect([400, 404], evil).toContain(res.status);
    }
    expect((await stat(join(root, "secreto.mp4"))).isFile()).toBe(true);
    expect(await dirFiles(join(takesRoot, other))).toEqual(["toma-1-ajena.mp4"]);
    expect(await dirFiles(join(takesRoot, id))).toHaveLength(1);
  });

  it("404 for a take that does not exist", async () => {
    await start();
    const { id, csrf } = await withTake();
    expect((await post(`/grabar/${id}/tomas/toma-9-nada.mp4/borrar`, { _csrf: csrf })).status).toBe(404);
  });
});

describe("POST /grabar/:id/exportar", () => {
  it("runs exportForEdit with the takes folder, writes the manifest with the takes and shows the paths", async () => {
    await start();
    const id = await approvedScript();
    const csrf = await token(id);
    await upload(id, [{ filename: "a.mp4", data: mp4(100) }, { filename: "b.mov", data: mp4(200) }], { csrf });
    const res = await post(`/grabar/${id}/exportar`, { _csrf: csrf });
    expect(res.status).toBe(200);
    expect(res.body).toContain(join(exportRoot, id, "manifest.json"));
    expect(res.body).toContain(join(exportRoot, id, "guion.md"));
    expect(res.body).toContain("herramienta de edición");

    const manifest = EditManifestSchema.parse(JSON.parse(await readFile(join(exportRoot, id, "manifest.json"), "utf8")));
    expect(manifest.scriptId).toBe(id);
    expect(manifest.takes).toHaveLength(2);
    const names = await dirFiles(join(takesRoot, id));
    expect(manifest.takes.map((t) => t.path)).toEqual(names.map((n) => join(takesRoot, id, n)));
    expect(manifest.takes.map((t) => t.sizeBytes)).toEqual(await Promise.all(names.map(async (n) => (await stat(join(takesRoot, id, n))).size)));
    expect((await readFile(join(exportRoot, id, "guion.md"), "utf8")).startsWith("# ")).toBe(true);
  });

  it("works without takes (empty list) and does not change the status", async () => {
    await start();
    const id = await approvedScript();
    const res = await post(`/grabar/${id}/exportar`, { _csrf: await token(id) });
    expect(res.status).toBe(200);
    const manifest = JSON.parse(await readFile(join(exportRoot, id, "manifest.json"), "utf8"));
    expect(manifest.takes).toEqual([]);
    expect((await getScript(db, id))?.status).toBe("approved");
  });

  it("403 without CSRF and nothing is written", async () => {
    await start();
    const id = await approvedScript();
    expect((await post(`/grabar/${id}/exportar`, {})).status).toBe(403);
    expect(await dirFiles(exportRoot)).toEqual([]);
  });
});
