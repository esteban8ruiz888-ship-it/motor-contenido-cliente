import { execFile } from "node:child_process";
import http from "node:http";
import type { AddressInfo } from "node:net";

/** The panel has no login: it may only be reached from this machine or from the owner's own tailnet. */

const LOOPBACK_HOST = "127.0.0.1";
const TAILSCALE_BINARIES = ["tailscale", "/Applications/Tailscale.app/Contents/MacOS/Tailscale"] as const;
const EXEC_TIMEOUT_MS = 5_000;
const EXEC_MAX_BUFFER = 8 * 1024 * 1024;
const MAGIC_DNS_NAME = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/;

/** Parses a plain dotted-quad IPv4 address (no leading zeros, no spaces); null for anything else. */
function parseIPv4(text: string): [number, number, number, number] | null {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(text);
  if (!m) return null;
  const octets = m.slice(1).map((o) => (o.length > 1 && o.startsWith("0") ? Number.NaN : Number(o)));
  if (octets.some((o) => !(o >= 0 && o <= 255))) return null;
  return octets as [number, number, number, number];
}

/** True for an address inside 100.64.0.0/10, the range Tailscale hands out. */
export function isTailscaleIPv4(ip: string): boolean {
  const o = parseIPv4(ip);
  return o !== null && o[0] === 100 && o[1] >= 64 && o[1] <= 127;
}

/** Strips the IPv4-mapped IPv6 prefix, so `::ffff:100.64.1.1` is checked as `100.64.1.1`. */
function unmap(address: string): string {
  return /^::ffff:/i.test(address) ? address.slice(7) : address;
}

/** Connections are accepted from loopback and from the tailnet range only; everything else is refused. */
export function isAllowedRemote(address: string | undefined): boolean {
  if (!address) return false;
  if (address === "::1") return true;
  const ip = unmap(address);
  const o = parseIPv4(ip);
  if (o === null) return false;
  return o[0] === 127 || isTailscaleIPv4(ip);
}

export interface Bind {
  host: string;
  port: number;
}

/** Loopback always; the Tailscale address too when it is a valid one. Never a wildcard or LAN address. */
export function planBinds(port: number, tailnetIp: string | null): Bind[] {
  const binds: Bind[] = [{ host: LOOPBACK_HOST, port }];
  if (tailnetIp !== null && isTailscaleIPv4(tailnetIp)) binds.push({ host: tailnetIp, port });
  return binds;
}

export function tailnetEnabled(flag: boolean, env: Record<string, string | undefined>): boolean {
  return flag || env.PANEL_TAILNET === "1";
}

export interface TailnetInfo {
  ip: string | null;
  /** MagicDNS name without the trailing dot, lowercase. */
  hostname: string | null;
}

export interface TailnetLookups {
  /** Output of `tailscale ip -4`, first line; null when Tailscale is not available. */
  lookupIp: () => Promise<string | null>;
  /** Output of `tailscale status --json`; null when not available. */
  lookupStatusJson: () => Promise<string | null>;
}

/** Runs a program with no shell and resolves with its stdout. */
export type ExecFn = (file: string, args: readonly string[]) => Promise<string>;

export const defaultExec: ExecFn = (file, args) =>
  new Promise((resolve, reject) => {
    execFile(file, [...args], { timeout: EXEC_TIMEOUT_MS, maxBuffer: EXEC_MAX_BUFFER, windowsHide: true }, (err, stdout) => {
      if (err) reject(err);
      else resolve(stdout);
    });
  });

/** Tries `tailscale` from the PATH, then the macOS app binary. */
export function tailscaleLookups(exec: ExecFn = defaultExec): TailnetLookups {
  async function run(args: readonly string[]): Promise<string | null> {
    for (const file of TAILSCALE_BINARIES) {
      try {
        return await exec(file, args);
      } catch {
        // Not installed here, or the daemon is down: try the next one.
      }
    }
    return null;
  }
  return {
    lookupIp: async () => {
      for (const file of TAILSCALE_BINARIES) {
        try {
          const ip = (await exec(file, ["ip", "-4"])).split(/\r?\n/)[0]?.trim() ?? "";
          if (isTailscaleIPv4(ip)) return ip;
        } catch {
          // Try the next binary.
        }
      }
      return null;
    },
    lookupStatusJson: () => run(["status", "--json"]),
  };
}

/** Lowercases and drops the trailing dot; null when the text is not a plain DNS name. */
function cleanHostname(text: string | undefined): string | null {
  const name = (text ?? "").trim().toLowerCase().replace(/\.$/, "");
  return name !== "" && name.length <= 253 && MAGIC_DNS_NAME.test(name) ? name : null;
}

async function safely<T>(fn: () => Promise<T | null>): Promise<T | null> {
  try {
    return await fn();
  } catch {
    return null;
  }
}

/** Finds this machine's tailnet address and MagicDNS name. Anything that goes wrong just means "not available". */
export async function detectTailnet(deps: TailnetLookups & { env: Record<string, string | undefined> }): Promise<TailnetInfo> {
  const found = await safely(deps.lookupIp);
  const ip = found !== null && isTailscaleIPv4(found) ? found : null;
  if (ip === null) return { ip: null, hostname: null };
  let hostname = cleanHostname(deps.env.PANEL_TAILNET_HOSTNAME);
  if (hostname === null) {
    const json = await safely(deps.lookupStatusJson);
    if (json !== null) {
      try {
        const dns = (JSON.parse(json) as { Self?: { DNSName?: unknown } }).Self?.DNSName;
        hostname = typeof dns === "string" ? cleanHostname(dns) : null;
      } catch {
        hostname = null;
      }
    }
  }
  return { ip, hostname };
}

export interface ListeningPanel {
  servers: http.Server[];
  /** The port actually in use (the same on every address). */
  port: number;
  /** Bind addresses that could not be opened, with the reason. */
  failed: { host: string; reason: string }[];
}

function listen(server: http.Server, bind: Bind): Promise<void> {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(bind.port, bind.host, () => {
      server.off("error", reject);
      resolve();
    });
  });
}

/**
 * Opens the panel on every planned address. The first one (loopback) must work; the others get their own
 * server that shares the request handlers, and one that fails to open is reported instead of stopping the panel.
 */
export async function listenPanel(primary: http.Server, binds: readonly Bind[]): Promise<ListeningPanel> {
  const [first, ...rest] = binds;
  if (!first) throw new Error("No hay direcciones para abrir el panel.");
  await listen(primary, first);
  const port = (primary.address() as AddressInfo).port;
  const servers = [primary];
  const failed: ListeningPanel["failed"] = [];
  for (const bind of rest) {
    const extra = http.createServer();
    for (const handler of primary.listeners("request")) extra.on("request", handler as http.RequestListener);
    try {
      await listen(extra, { host: bind.host, port });
      servers.push(extra);
    } catch (err) {
      failed.push({ host: bind.host, reason: (err as Error).message });
    }
  }
  return { servers, port, failed };
}
