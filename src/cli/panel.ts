import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { openDb } from "../db/client.ts";
import { migrate } from "../db/migrate.ts";
import { createPanelServer } from "../panel/server.ts";
import { publishingFromEnv } from "../publish/setup.ts";
import { DEFAULT_DAILY_CALLS } from "../runner/budget.ts";
import { createClaudeCliEngine } from "../runner/claude-cli-engine.ts";
import { createRunner } from "../runner/runner.ts";
import { detectTailnet, listenPanel, planBinds, tailnetEnabled, tailscaleLookups, type TailnetInfo } from "../panel/tailnet.ts";

const DEFAULT_PORT = 4747;

const { values } = parseArgs({
  options: {
    port: { type: "string", default: String(DEFAULT_PORT) },
    brand: { type: "string", default: "brand" },
    out: { type: "string", default: "out/carousels" },
    tz: { type: "string", default: "America/Bogota" },
    tailnet: { type: "boolean", default: false },
  },
});

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

const port = Number(values.port);
if (!Number.isInteger(port) || port < 0 || port > 65535) fail(`El puerto de --port no es válido: "${values.port}".`);
try {
  new Intl.DateTimeFormat("en-CA", { timeZone: values.tz });
} catch {
  fail(`La zona horaria de --tz no es válida: "${values.tz}". Usa un nombre IANA, por ejemplo America/Bogota.`);
}

const db = openDb();
await migrate(db);

// The panel has no login. It is bound to loopback and, only when asked, to this machine's Tailscale address.
// Never 0.0.0.0 and never a LAN address.
let tailnet: TailnetInfo = { ip: null, hostname: null };
if (tailnetEnabled(values.tailnet, process.env)) {
  tailnet = await detectTailnet({ ...tailscaleLookups(), env: process.env });
  if (tailnet.ip === null) {
    console.error("No encontré una IP de Tailscale (100.64.0.0/10). Abre Tailscale e inicia sesión. Por ahora el panel corre solo en 127.0.0.1.");
  }
}

const server = createPanelServer({
  db,
  brandDir: resolve(values.brand),
  outRoot: resolve(values.out),
  now: () => new Date(),
  timeZone: values.tz,
  extraHosts: [tailnet.ip, tailnet.hostname].filter((h): h is string => h !== null),
  // `tailscale serve --https=443` proxies https://<MagicDNS name> to 127.0.0.1:<port>; only reachable inside the tailnet.
  httpsHosts: tailnet.hostname === null ? [] : [tailnet.hostname],
  // "Publicar en Instagram": needs the Instagram token and the R2 bucket; without them the panel says what is missing.
  publishing: publishingFromEnv(process.env),
  // "Hacer guion de esta noticia": the same writer and daily call limit as the daily job.
  runner: createRunner({ db, engine: createClaudeCliEngine(), now: () => new Date(), timeZone: values.tz, dailyCalls: DEFAULT_DAILY_CALLS }),
});

server.on("error", (err: NodeJS.ErrnoException) => {
  fail(err.code === "EADDRINUSE" ? `El puerto ${port} ya está en uso. Prueba con --port <otro>.` : `No se pudo iniciar el panel: ${err.message}`);
});

let listening: Awaited<ReturnType<typeof listenPanel>>;
try {
  listening = await listenPanel(server, planBinds(port, tailnet.ip));
} catch (err) {
  const e = err as NodeJS.ErrnoException;
  fail(e.code === "EADDRINUSE" ? `El puerto ${port} ya está en uso. Prueba con --port <otro>.` : `No se pudo iniciar el panel: ${e.message}`);
}
for (const f of listening.failed) console.error(`No pude abrir el panel en ${f.host}: ${f.reason}. Sigue disponible en 127.0.0.1.`);
const tailnetUp = listening.servers.length > 1;
console.log(`Panel listo en http://127.0.0.1:${listening.port}${tailnetUp ? "" : " (solo local)"}.`);
if (tailnetUp && tailnet.ip !== null) {
  console.log(`Por Tailscale: ${tailnet.hostname ? `https://${tailnet.hostname} o ` : ""}http://${tailnet.ip}:${listening.port} (solo tus dispositivos).`);
}
console.log("Ctrl+C para cerrar.");

const shutdown = () => {
  let pending = listening.servers.length;
  for (const s of listening.servers) {
    s.close(() => {
      pending -= 1;
      if (pending === 0) {
        db.close();
        process.exit(0);
      }
    });
    s.closeAllConnections();
  }
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
