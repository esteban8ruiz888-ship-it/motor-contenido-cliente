import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Client } from "@libsql/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createPanelServer } from "../../src/panel/server.ts";
import { createFakeEngine } from "../../src/runner/fake-engine.ts";
import { createRunner } from "../../src/runner/runner.ts";
import { memDb } from "../runner/helpers.ts";

const NOW = new Date("2026-12-14T15:00:00Z");
const BOUNDARY = "----MarcaBoundary";
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");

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
let brandDir: string;

function request(method: string, path: string, opts: { headers?: Record<string, string>; body?: Buffer } = {}): Promise<Res> {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port, method, path, headers: { connection: "close", ...opts.headers } }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (c: Buffer) => chunks.push(c));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks).toString("utf8"), raw: Buffer.concat(chunks) }));
    });
    req.on("error", reject);
    if (opts.body) req.write(opts.body);
    req.end();
  });
}

const get = (path: string) => request("GET", path);
function post(path: string, fields: [string, string][]): Promise<Res> {
  const body = Buffer.from(new URLSearchParams(fields).toString());
  return request("POST", path, { body, headers: { "content-type": "application/x-www-form-urlencoded", "content-length": String(body.length), origin: `http://127.0.0.1:${port}` } });
}
async function token(): Promise<string> {
  const m = /name="_csrf" value="([0-9a-f]+)"/.exec((await get("/marca")).body);
  if (!m) throw new Error("no csrf token");
  return m[1]!;
}
function subirLogo(data: Buffer, csrf: string | null, filename = "logo.png"): Promise<Res> {
  const body = Buffer.concat([Buffer.from(`--${BOUNDARY}\r\nContent-Disposition: form-data; name="logo"; filename="${filename}"\r\nContent-Type: image/png\r\n\r\n`), data, Buffer.from(`\r\n--${BOUNDARY}--\r\n`)]);
  return request("POST", `/marca/logo${csrf === null ? "" : `?csrf=${csrf}`}`, {
    body,
    headers: { "content-type": `multipart/form-data; boundary=${BOUNDARY}`, "content-length": String(body.length), origin: `http://127.0.0.1:${port}` },
  });
}

const FORM: [string, string][] = [
  ["color1", "#112233"],
  ["color2", "#AABBCC"],
  ["fuente", "Sora-Variable.ttf"],
  ["nombres", "Casa Falsa\nCalle Inventada\n\ncasa falsa"],
  ["activo", "on"],
  ["lema", "Lema de prueba"],
  ["nombre", "Marca Falsa"],
  ["telefono", "+00 111 222 3333"],
  ["instagram", "marcafalsa"],
];

beforeEach(async () => {
  db = await memDb();
  root = await mkdtemp(join(tmpdir(), "panel-marca-"));
  brandDir = join(root, "brand");
  await mkdir(brandDir, { recursive: true });
  server = createPanelServer({
    db,
    brandDir,
    outRoot: join(root, "out"),
    now: () => NOW,
    timeZone: "America/Bogota",
    exportRoot: join(root, "edit"),
    runner: createRunner({ db, engine: createFakeEngine(() => ({ text: "{}", turns: 1 })), now: () => NOW, timeZone: "America/Bogota" }),
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  port = (server.address() as AddressInfo).port;
});

afterEach(async () => {
  await new Promise<void>((r) => server.close(() => r()));
  db.close();
  await rm(root, { recursive: true, force: true });
});

describe("Mi marca", () => {
  it("la pantalla abre, está en el menú y el editor la enlaza", async () => {
    const r = await get("/marca");
    expect(r.status).toBe(200);
    expect(r.body).toContain("Tu marca");
    expect(r.body).toContain('href="/marca"');
    expect(r.body).toContain('name="color1"');
    expect(r.body).toContain("Aún sin logo");
    const ed = await get("/editor");
    expect(ed.body).toContain('href="/marca"');
  });

  it("guardar escribe marca.json, vocabulario.json y cierre.json", async () => {
    const csrf = await token();
    const r = await post("/marca", [["_csrf", csrf], ...FORM, ["usar3", "on"], ["color3", "#FFFFFF"]]);
    expect(r.status).toBe(303);
    expect(r.headers.location).toBe("/marca?guardado=1");
    expect(JSON.parse(await readFile(join(brandDir, "marca.json"), "utf8"))).toEqual({
      version: 1,
      colores: ["#112233", "#AABBCC", "#FFFFFF"],
      fuente: { familia: "Sora", archivo: "Sora-Variable.ttf", peso: 700 },
      logo: null,
    });
    expect(JSON.parse(await readFile(join(brandDir, "vocabulario.json"), "utf8"))).toEqual({ correcciones: {}, nombres: ["Casa Falsa", "Calle Inventada"] });
    expect(JSON.parse(await readFile(join(brandDir, "cierre.json"), "utf8"))).toEqual({ activo: true, nombre: "Marca Falsa", telefono: "+00 111 222 3333", instagram: "@marcafalsa", lema: "Lema de prueba" });
    const vuelta = await get("/marca?guardado=1");
    expect(vuelta.body).toContain("Listo, guardé tu marca");
    expect(vuelta.body).toContain('value="#112233"');
    expect(vuelta.body).toContain("Casa Falsa\nCalle Inventada");
    expect(vuelta.body).toContain('value="Marca Falsa"');
  });

  it("guardar los nombres no pierde las correcciones que ya había", async () => {
    await writeFile(join(brandDir, "vocabulario.json"), JSON.stringify({ correcciones: { prahera: "pradera" }, nombres: ["Vieja"] }));
    await post("/marca", [["_csrf", await token()], ...FORM]);
    expect(JSON.parse(await readFile(join(brandDir, "vocabulario.json"), "utf8")).correcciones).toEqual({ prahera: "pradera" });
  });

  it("los campos vacíos de la tarjeta no se escriben", async () => {
    await post("/marca", [["_csrf", await token()], ["color1", "#112233"], ["color2", "#AABBCC"], ["activo", "on"], ["nombre", "Marca Falsa"], ["telefono", ""], ["instagram", ""], ["lema", ""]]);
    expect(JSON.parse(await readFile(join(brandDir, "cierre.json"), "utf8"))).toEqual({ activo: true, nombre: "Marca Falsa" });
  });

  it("guardar otra cosa de la marca sin tocar la tarjeta NO crea cierre.json (sin archivo no hay tarjeta; antes quedaba {activo:false} sin que nadie lo pidiera)", async () => {
    const r = await post("/marca", [["_csrf", await token()], ["color1", "#112233"], ["color2", "#AABBCC"], ["nombres", "Casa Falsa"], ["nombre", ""], ["telefono", ""], ["instagram", ""], ["lema", ""]]);
    expect(r.status).toBe(303);
    await expect(stat(join(brandDir, "cierre.json"))).rejects.toThrow();
    // with a field filled in, it is written, even switched off
    await post("/marca", [["_csrf", await token()], ["color1", "#112233"], ["color2", "#AABBCC"], ["nombre", "Marca Falsa"]]);
    expect(JSON.parse(await readFile(join(brandDir, "cierre.json"), "utf8"))).toEqual({ activo: false, nombre: "Marca Falsa" });
  });

  it("una tarjeta que no cambió no se reescribe: lo que el archivo tenga de más (el formato de antes) se queda", async () => {
    const viejo = `${JSON.stringify({ activo: true, nombre: "Marca Falsa", llamado: "visítanos" })}\n`;
    await writeFile(join(brandDir, "cierre.json"), viejo);
    await post("/marca", [["_csrf", await token()], ["color1", "#112233"], ["color2", "#AABBCC"], ["activo", "on"], ["nombre", "Marca Falsa"]]);
    expect(await readFile(join(brandDir, "cierre.json"), "utf8")).toBe(viejo);
    // and a real change is saved
    await post("/marca", [["_csrf", await token()], ["color1", "#112233"], ["color2", "#AABBCC"], ["nombre", "Marca Falsa"]]);
    expect(JSON.parse(await readFile(join(brandDir, "cierre.json"), "utf8"))).toEqual({ activo: false, nombre: "Marca Falsa" });
  });

  it("un vocabulario.json que no se puede leer nunca se pisa sin copia: queda en .bak, se rescatan las correcciones y la persona lo ve", async () => {
    const roto = JSON.stringify({ correcciones: { prahera: "pradera", mala: 3 }, nombres: "esto no es una lista", extra: true });
    await writeFile(join(brandDir, "vocabulario.json"), roto);
    const r = await post("/marca", [["_csrf", await token()], ...FORM]);
    expect(r.status).toBe(303);
    expect(decodeURIComponent(String(r.headers.location))).toContain("vocabulario.json.bak");
    expect(await readFile(join(brandDir, "vocabulario.json.bak"), "utf8")).toBe(roto);
    expect(JSON.parse(await readFile(join(brandDir, "vocabulario.json"), "utf8"))).toEqual({ correcciones: { prahera: "pradera" }, nombres: ["Casa Falsa", "Calle Inventada"] });
    expect((await get(String(r.headers.location))).body).toContain("Guardé una copia");
  });

  it("si ni siquiera es un JSON, la copia queda igual y una copia anterior no se pierde", async () => {
    await writeFile(join(brandDir, "vocabulario.json.bak"), "copia de antes");
    await writeFile(join(brandDir, "vocabulario.json"), "{ correcciones: roto");
    const r = await post("/marca", [["_csrf", await token()], ...FORM]);
    expect(await readFile(join(brandDir, "vocabulario.json.bak"), "utf8")).toBe("copia de antes");
    const copias = (await readdir(brandDir)).filter((f) => f.startsWith("vocabulario.json.") && f.endsWith(".bak"));
    expect(copias).toHaveLength(2);
    expect(await readFile(join(brandDir, copias.find((f) => f !== "vocabulario.json.bak")!), "utf8")).toBe("{ correcciones: roto");
    expect(decodeURIComponent(String(r.headers.location))).toContain(".bak");
    expect(JSON.parse(await readFile(join(brandDir, "vocabulario.json"), "utf8")).nombres).toEqual(["Casa Falsa", "Calle Inventada"]);
  });

  it("rechaza un color roto, una letra que no está en la lista y un token malo", async () => {
    const csrf = await token();
    expect((await post("/marca", [["_csrf", csrf], ["color1", "rojo"], ["color2", "#AABBCC"]])).status).toBe(422);
    expect((await post("/marca", [["_csrf", csrf], ["color1", "#112233"], ["color2", "#AABBCC"], ["fuente", "../../etc/passwd"]])).status).toBe(422);
    expect((await post("/marca", [["_csrf", "malo"], ...FORM])).status).toBe(403);
    await expect(stat(join(brandDir, "marca.json"))).rejects.toThrow();
  });

  it("sube un logo, lo muestra y lo quita", async () => {
    const csrf = await token();
    const r = await subirLogo(PNG, csrf);
    expect(r.status).toBe(303);
    expect((await stat(join(brandDir, "recursos", "logo.png"))).size).toBe(PNG.length);
    expect(JSON.parse(await readFile(join(brandDir, "marca.json"), "utf8")).logo).toBe("logo.png");
    const img = await get("/marca/logo");
    expect(img.status).toBe(200);
    expect(img.headers["content-type"]).toBe("image/png");
    expect(img.raw.equals(PNG)).toBe(true);
    expect((await get("/marca")).body).toContain('src="/marca/logo');
    // saving the form keeps the logo
    await post("/marca", [["_csrf", csrf], ...FORM]);
    expect(JSON.parse(await readFile(join(brandDir, "marca.json"), "utf8")).logo).toBe("logo.png");
    expect((await post("/marca/logo/quitar", [["_csrf", csrf]])).status).toBe(303);
    await expect(stat(join(brandDir, "recursos", "logo.png"))).rejects.toThrow();
    expect((await get("/marca/logo")).status).toBe(404);
  });

  it("no guarda algo que no es una imagen, uno muy grande ni sin token", async () => {
    const csrf = await token();
    expect((await subirLogo(Buffer.from("no soy una imagen"), csrf)).status).toBe(400);
    expect((await subirLogo(Buffer.concat([PNG, Buffer.alloc(300 * 1024)]), csrf)).status).toBe(400);
    expect((await subirLogo(PNG, null)).status).toBe(403);
    await expect(stat(join(brandDir, "recursos", "logo.png"))).rejects.toThrow();
  });

  it("solo sirve las letras de la lista", async () => {
    expect((await get("/marca/fuente/Sora-Variable.ttf")).status).toBe(200);
    expect((await get("/marca/fuente/passwd")).status).toBe(404);
    expect((await get("/marca/fuente/..%2F..%2Fpackage.json")).status).toBe(404);
  });
});
