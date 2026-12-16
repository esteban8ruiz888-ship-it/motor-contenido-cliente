import { mkdir, mkdtemp, rm } from "node:fs/promises";
import http from "node:http";
import type { AddressInfo, Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Duplex } from "node:stream";
import type { Client } from "@libsql/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { saveScript } from "../../src/db/repo.ts";
import { createPanelServer } from "../../src/panel/server.ts";
import {
  detectTailnet,
  isAllowedRemote,
  isTailscaleIPv4,
  planBinds,
  tailscaleLookups,
  tailnetEnabled,
} from "../../src/panel/tailnet.ts";
import { tmpBrandDir } from "../learn/helpers.ts";
import { memDb } from "../runner/helpers.ts";

const NOW = new Date("2026-11-15T15:00:00Z");
const TS_IP = "100.101.102.103";
const MAGIC = "mac-de-dueno.tail1234.ts.net";
const SERVE_ID = { "tailscale-user-login": "dueno@example.com" };

describe("isTailscaleIPv4 (100.64.0.0/10)", () => {
  it.each(["100.64.0.0", "100.101.102.103", "100.127.255.255"])("accepts %s", (ip) => {
    expect(isTailscaleIPv4(ip)).toBe(true);
  });

  it.each(["100.63.255.255", "100.128.0.0", "0.0.0.0", "127.0.0.1", "192.168.1.20", "8.8.8.8", "100.64.0", "100.64.0.256", "100.64.0.1.2", "abc", "", "::1", "100.064.0.1", " 100.64.0.1"])(
    "rejects %j",
    (ip) => {
      expect(isTailscaleIPv4(ip)).toBe(false);
    },
  );
});

describe("isAllowedRemote", () => {
  it.each(["127.0.0.1", "127.0.0.5", "::1", "::ffff:127.0.0.1", "100.101.102.103", "100.64.0.1", "::ffff:100.64.1.1", "::FFFF:100.127.0.9"])(
    "allows %s",
    (addr) => {
      expect(isAllowedRemote(addr)).toBe(true);
    },
  );

  it.each(["192.168.1.20", "10.0.0.5", "172.16.0.1", "8.8.8.8", "::ffff:192.168.1.2", "::ffff:8.8.8.8", "100.128.0.1", "fe80::1", "2001:db8::1", "::", "0.0.0.0", "", "not-an-ip"])(
    "rejects %s",
    (addr) => {
      expect(isAllowedRemote(addr)).toBe(false);
    },
  );

  it("rejects a missing address", () => {
    expect(isAllowedRemote(undefined)).toBe(false);
  });
});

describe("planBinds", () => {
  it("binds loopback only when there is no Tailscale IP", () => {
    expect(planBinds(4747, null)).toEqual([{ host: "127.0.0.1", port: 4747 }]);
  });

  it("adds the Tailscale IP on the same port when it is valid", () => {
    expect(planBinds(4747, TS_IP)).toEqual([
      { host: "127.0.0.1", port: 4747 },
      { host: TS_IP, port: 4747 },
    ]);
  });

  it.each(["0.0.0.0", "::", "192.168.1.20", "8.8.8.8", "100.63.0.1", "127.0.0.1", "garbage", ""])("never binds %j", (ip) => {
    const binds = planBinds(4747, ip);
    expect(binds).toEqual([{ host: "127.0.0.1", port: 4747 }]);
  });

  it("never plans 0.0.0.0 or ::, whatever the input", () => {
    for (const ip of [null, TS_IP, "0.0.0.0", "::", "10.0.0.1"]) {
      for (const b of planBinds(4747, ip)) expect(["0.0.0.0", "::"]).not.toContain(b.host);
    }
  });
});

describe("detectTailnet", () => {
  it("returns the IP and the MagicDNS name without the trailing dot", async () => {
    const info = await detectTailnet({
      lookupIp: async () => TS_IP,
      lookupStatusJson: async () => JSON.stringify({ Self: { DNSName: `${MAGIC}.` } }),
      env: {},
    });
    expect(info).toEqual({ ip: TS_IP, hostname: MAGIC });
  });

  it("ignores an IP outside 100.64.0.0/10", async () => {
    const info = await detectTailnet({ lookupIp: async () => "192.168.1.20", lookupStatusJson: async () => JSON.stringify({ Self: { DNSName: `${MAGIC}.` } }), env: {} });
    expect(info).toEqual({ ip: null, hostname: null });
  });

  it("works with no IP and no hostname when Tailscale is missing", async () => {
    const info = await detectTailnet({ lookupIp: async () => null, lookupStatusJson: async () => null, env: {} });
    expect(info).toEqual({ ip: null, hostname: null });
  });

  it("takes the hostname from PANEL_TAILNET_HOSTNAME when set", async () => {
    const info = await detectTailnet({ lookupIp: async () => TS_IP, lookupStatusJson: async () => null, env: { PANEL_TAILNET_HOSTNAME: "Otro.Tail9.TS.net." } });
    expect(info.hostname).toBe("otro.tail9.ts.net");
  });

  it("keeps a valid IP when the status output is not usable", async () => {
    for (const json of ["no es json", "{}", JSON.stringify({ Self: { DNSName: 42 } }), JSON.stringify({ Self: { DNSName: "bad host/evil" } })]) {
      const info = await detectTailnet({ lookupIp: async () => TS_IP, lookupStatusJson: async () => json, env: {} });
      expect(info).toEqual({ ip: TS_IP, hostname: null });
    }
  });

  it("survives lookups that throw", async () => {
    const info = await detectTailnet({
      lookupIp: async () => {
        throw new Error("boom");
      },
      lookupStatusJson: async () => {
        throw new Error("boom");
      },
      env: {},
    });
    expect(info).toEqual({ ip: null, hostname: null });
  });
});

describe("tailscaleLookups", () => {
  it("runs tailscale without a shell and falls back to the app binary", async () => {
    const calls: { file: string; args: readonly string[] }[] = [];
    const { lookupIp, lookupStatusJson } = tailscaleLookups(async (file, args) => {
      calls.push({ file, args });
      if (file === "tailscale") throw new Error("ENOENT");
      return args[0] === "ip" ? `${TS_IP}\n` : "{}";
    });
    expect(await lookupIp()).toBe(TS_IP);
    expect(await lookupStatusJson()).toBe("{}");
    expect(calls[0]).toEqual({ file: "tailscale", args: ["ip", "-4"] });
    expect(calls[1]).toEqual({ file: "/Applications/Tailscale.app/Contents/MacOS/Tailscale", args: ["ip", "-4"] });
    expect(calls.some((c) => c.args.join(" ") === "status --json")).toBe(true);
  });

  it("returns null when neither binary works or the IP is not a Tailscale one", async () => {
    expect(await tailscaleLookups(async () => Promise.reject(new Error("ENOENT"))).lookupIp()).toBeNull();
    expect(await tailscaleLookups(async () => "192.168.1.20\n").lookupIp()).toBeNull();
  });
});

describe("tailnetEnabled", () => {
  it("is on with the flag or PANEL_TAILNET=1", () => {
    expect(tailnetEnabled(true, {})).toBe(true);
    expect(tailnetEnabled(false, { PANEL_TAILNET: "1" })).toBe(true);
    expect(tailnetEnabled(false, { PANEL_TAILNET: "0" })).toBe(false);
    expect(tailnetEnabled(false, {})).toBe(false);
  });
});

describe("panel server on the tailnet", () => {
  let db: Client;
  let root: string;
  let server: http.Server;
  let port: number;

  async function start(extraHosts?: string[]): Promise<void> {
    server = createPanelServer({
      db,
      brandDir: await tmpBrandDir(),
      outRoot: join(root, "out"),
      now: () => NOW,
      timeZone: "America/Bogota",
      ...(extraHosts && { extraHosts }),
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    port = (server.address() as AddressInfo).port;
  }

  function request(method: string, path: string, headers: Record<string, string> = {}, body?: string): Promise<{ status: number; body: string }> {
    return new Promise((resolve, reject) => {
      const req = http.request({ host: "127.0.0.1", port, method, path, headers: { connection: "close", ...headers } }, (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (c: Buffer) => chunks.push(c));
        res.on("end", () => resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString("utf8") }));
      });
      req.on("error", reject);
      if (body !== undefined) req.write(body);
      req.end();
    });
  }

  /** Runs the request handler with a fake socket so the remote address can be anything. */
  function fromRemote(remote: string | undefined, path = "/no-existe"): Promise<number> {
    return new Promise((resolve) => {
      const socket = new Duplex({
        read() {},
        write(_chunk, _enc, cb) {
          cb();
        },
      });
      Object.assign(socket, { remoteAddress: remote });
      const req = new http.IncomingMessage(socket as unknown as Socket);
      req.method = "GET";
      req.url = path;
      req.headers = { host: `127.0.0.1:${port}` };
      const res = new http.ServerResponse(req);
      res.assignSocket(socket as unknown as Socket);
      res.on("finish", () => resolve(res.statusCode));
      server.emit("request", req, res);
    });
  }

  async function postApprove(scriptId: string, csrf: string, host: string, origin?: string): Promise<number> {
    const body = new URLSearchParams({ estado: "approved", _csrf: csrf }).toString();
    const res = await request("POST", `/guiones/${scriptId}/estado`, {
      host,
      "content-type": "application/x-www-form-urlencoded",
      "content-length": String(Buffer.byteLength(body)),
      ...(origin !== undefined && { origin }),
      // tailscale serve adds the caller's identity to every tailnet request (bare Host = the https path).
      ...(host === MAGIC && { "tailscale-user-login": "dueno@example.com" }),
    }, body);
    return res.status;
  }

  let scriptId: string;
  let csrf: string;

  beforeEach(async () => {
    db = await memDb();
    root = await mkdtemp(join(tmpdir(), "tailnet-"));
    await mkdir(join(root, "out"), { recursive: true });
    scriptId = await saveScript(db, { title: "Guion", bodyMd: "# t", createdAt: NOW.getTime() });
  });

  afterEach(async () => {
    server.closeAllConnections();
    await new Promise<void>((r) => server.close(() => r()));
    db.close();
    await rm(root, { recursive: true, force: true });
  });

  it.each([
    ["127.0.0.1", 404],
    ["::1", 404],
    ["::ffff:127.0.0.1", 404],
    [TS_IP, 404],
    ["::ffff:100.64.1.1", 404],
    ["192.168.1.20", 403],
    ["8.8.8.8", 403],
    ["::ffff:192.168.1.2", 403],
    [undefined, 403],
  ] as const)("answers a request from %s with %i", async (remote, expected) => {
    await start();
    expect(await fromRemote(remote)).toBe(expected);
  });

  it("rejects a remote address outside the tailnet even on the home page", async () => {
    await start();
    expect(await fromRemote("192.168.1.20", "/")).toBe(403);
    expect(await fromRemote("100.101.102.103", "/")).toBe(200);
  });

  it("keeps accepting the loopback Host and Origin when extra hosts are configured", async () => {
    await start([TS_IP, MAGIC]);
    csrf = /name="_csrf" value="([0-9a-f]+)"/.exec((await request("GET", `/guiones/${scriptId}`)).body)![1]!;

    expect(await postApprove(scriptId, csrf, `127.0.0.1:${port}`, `http://127.0.0.1:${port}`)).toBe(303);
  });

  it.each([
    ["the tailnet IP", () => `${TS_IP}:${port}`],
    ["the MagicDNS name", () => `${MAGIC}:${port}`],
    ["the MagicDNS name in other case", () => `${MAGIC.toUpperCase()}:${port}`],
  ])("accepts %s as Host and Origin", async (_name, host) => {
    await start([TS_IP, MAGIC]);
    csrf = /name="_csrf" value="([0-9a-f]+)"/.exec((await request("GET", `/guiones/${scriptId}`)).body)![1]!;
    expect(await postApprove(scriptId, csrf, host(), `http://${host().toLowerCase()}`)).toBe(303);
  });

  it.each([
    ["a foreign host", (p: number) => [`evil.example:${p}`, `http://evil.example:${p}`]],
    ["another tailnet IP", (p: number) => [`100.101.102.104:${p}`, `http://100.101.102.104:${p}`]],
    ["a subdomain of the MagicDNS name", (p: number) => [`evil.${MAGIC}:${p}`, `http://evil.${MAGIC}:${p}`]],
    ["the MagicDNS name without port", () => [MAGIC, `http://${MAGIC}`]],
    ["the MagicDNS name on another port", (p: number) => [`${MAGIC}:${p + 1}`, `http://${MAGIC}:${p + 1}`]],
  ])("rejects %s with 403", async (_name, pair) => {
    await start([TS_IP, MAGIC]);
    csrf = /name="_csrf" value="([0-9a-f]+)"/.exec((await request("GET", `/guiones/${scriptId}`)).body)![1]!;
    const [host, origin] = pair(port) as [string, string];
    expect(await postApprove(scriptId, csrf, host, origin)).toBe(403);
  });

  it("blocks DNS rebinding: a GET with a foreign Host gets 403 and leaks no data", async () => {
    await start([TS_IP, MAGIC]);
    const res = await request("GET", "/leads", { host: `evil.example:${port}` });
    expect(res.status).toBe(403);
    expect(res.body).not.toContain("Leads nuevos");
    expect((await request("GET", "/", { host: `${MAGIC}:${port}` })).status).toBe(200);
    expect((await request("GET", "/", { host: `127.0.0.1:${port}` })).status).toBe(200);
  });

  it("rejects a foreign Origin even with an allowed Host", async () => {
    await start([TS_IP, MAGIC]);
    csrf = /name="_csrf" value="([0-9a-f]+)"/.exec((await request("GET", `/guiones/${scriptId}`)).body)![1]!;
    expect(await postApprove(scriptId, csrf, `${TS_IP}:${port}`, "http://evil.example")).toBe(403);
  });

  it("does not accept the tailnet IP when it was not configured", async () => {
    await start();
    csrf = /name="_csrf" value="([0-9a-f]+)"/.exec((await request("GET", `/guiones/${scriptId}`)).body)![1]!;
    expect(await postApprove(scriptId, csrf, `${TS_IP}:${port}`, `http://${TS_IP}:${port}`)).toBe(403);
  });

  it("keeps requiring the CSRF token", async () => {
    await start([TS_IP, MAGIC]);
    expect(await postApprove(scriptId, "0".repeat(64), `${TS_IP}:${port}`, `http://${TS_IP}:${port}`)).toBe(403);
  });

  describe("behind tailscale serve (https on 443)", () => {
    async function startHttps(): Promise<void> {
      server = createPanelServer({
        db,
        brandDir: await tmpBrandDir(),
        outRoot: join(root, "out"),
        now: () => NOW,
        timeZone: "America/Bogota",
        extraHosts: [TS_IP, MAGIC],
        httpsHosts: [MAGIC],
      });
      await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
      port = (server.address() as AddressInfo).port;
    }

    it("accepts the bare MagicDNS Host and its https Origin", async () => {
      await startHttps();
      expect((await request("GET", "/", { host: MAGIC, ...SERVE_ID })).status).toBe(200);
      csrf = /name="_csrf" value="([0-9a-f]+)"/.exec((await request("GET", `/guiones/${scriptId}`, { host: MAGIC, ...SERVE_ID })).body)![1]!;
      expect(await postApprove(scriptId, csrf, MAGIC, `https://${MAGIC}`)).toBe(303);
    });

    it("rejects the http Origin for the bare name and foreign bare hosts", async () => {
      await startHttps();
      csrf = /name="_csrf" value="([0-9a-f]+)"/.exec((await request("GET", `/guiones/${scriptId}`, { host: MAGIC, ...SERVE_ID })).body)![1]!;
      expect(await postApprove(scriptId, csrf, MAGIC, `http://${MAGIC}`)).toBe(403);
      expect((await request("GET", "/", { host: "evil.example" })).status).toBe(403);
    });

    // Docs: tailscale serve adds Tailscale-User-Login (and -Name, -Profile-Pic) for tailnet users and strips client-sent copies;
    // Funnel (public) traffic carries no identity headers. https://tailscale.com/kb/1312/serve
    it("requires the Tailscale identity header on the bare https Host, so a funnel-style request is refused", async () => {
      await startHttps();
      expect((await request("GET", "/", { host: MAGIC })).status).toBe(403);
      expect((await request("GET", "/", { host: MAGIC, "tailscale-user-login": "" })).status).toBe(403);
      expect((await request("GET", "/", { host: MAGIC, "tailscale-user-login": "   " })).status).toBe(403);
      expect((await request("GET", "/", { host: MAGIC, ...SERVE_ID })).status).toBe(200);
    });

    it("also refuses POSTs without the identity header, even with a valid CSRF token and Origin", async () => {
      await startHttps();
      csrf = /name="_csrf" value="([0-9a-f]+)"/.exec((await request("GET", `/guiones/${scriptId}`, { host: MAGIC, ...SERVE_ID })).body)![1]!;
      const body = new URLSearchParams({ estado: "approved", _csrf: csrf }).toString();
      const res = await request("POST", `/guiones/${scriptId}/estado`, { host: MAGIC, origin: `https://${MAGIC}`, "content-type": "application/x-www-form-urlencoded", "content-length": String(Buffer.byteLength(body)) }, body);
      expect(res.status).toBe(403);
    });

    it("does not require the header for loopback or tailnet-IP hosts (plain http access)", async () => {
      await startHttps();
      expect((await request("GET", "/", { host: `127.0.0.1:${port}` })).status).toBe(200);
      expect((await request("GET", "/", { host: `${TS_IP}:${port}` })).status).toBe(200);
    });

    it("does not accept the bare name when https was not configured", async () => {
      await start([TS_IP, MAGIC]);
      expect((await request("GET", "/", { host: MAGIC })).status).toBe(403);
    });
  });
});
