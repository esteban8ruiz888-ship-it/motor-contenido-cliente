import { parseArgs } from "node:util";
import { openDb } from "../db/client.ts";
import { migrate } from "../db/migrate.ts";
import { createCsvProvider } from "../metrics/csv.ts";
import { createInstagramGraphProvider } from "../metrics/instagram-graph.ts";
import { captureOwnMetrics } from "../metrics/run.ts";
import type { MetricsProvider } from "../metrics/types.ts";

const { values } = parseArgs({
  options: {
    csv: { type: "string" },
    handle: { type: "string" },
    now: { type: "string" },
    limit: { type: "string", default: "50" },
    tz: { type: "string", default: "America/Bogota" },
  },
});

const now = values.now ? new Date(values.now) : new Date();
if (Number.isNaN(now.getTime())) {
  console.error(`La fecha de --now no es válida: "${values.now}". Usá formato ISO, por ejemplo 2026-11-01T12:00:00Z.`);
  process.exit(1);
}

const handle = values.handle ?? process.env.OWN_HANDLE;
if (!handle) {
  console.error("Falta tu usuario. Pasá --handle <usuario> o definí OWN_HANDLE en el entorno (ver .env.example).");
  process.exit(1);
}

let provider: MetricsProvider;
if (values.csv) {
  provider = createCsvProvider(values.csv);
} else {
  const token = process.env.IG_GRAPH_TOKEN;
  const igUserId = process.env.IG_USER_ID;
  if (!token || !igUserId) {
    console.error(
      "Faltan IG_GRAPH_TOKEN y/o IG_USER_ID. Definilos en el entorno (ver .env.example) o pasá --csv <archivo> para importar métricas desde un CSV (ver docs/metricas.md).",
    );
    process.exit(1);
  }
  provider = createInstagramGraphProvider({ token, igUserId, login: process.env.IG_LOGIN === "facebook" ? "facebook" : "instagram" });
}

const db = openDb();
try {
  await migrate(db);
  const summary = await captureOwnMetrics({ db, provider, now, ownHandle: handle, limit: Number(values.limit), timeZone: values.tz });

  console.log(`Métricas propias (${provider.name}) - ${now.toISOString()}`);
  console.log(`Posts: ${summary.posts}`);
  console.log(`Snapshots guardados: ${summary.snapshots}`);
  console.log(`Ventanas de edad completadas: ${summary.bucketsFilled}`);
  console.log(`Guiones vinculados a posts: ${summary.linkedScripts}`);
  if (summary.followers !== undefined) console.log(`Seguidores de Instagram hoy: ${summary.followers}`);
  if (summary.followersError) console.log(`No se pudo leer el número de seguidores (el resto siguió): ${summary.followersError}`);
  for (const row of summary.badRows ?? []) console.log(`Fila ${row.line} omitida: ${row.reason}`);
} catch (err) {
  console.error(`No se pudieron capturar las métricas: ${err instanceof Error ? err.message : String(err)}`);
  process.exitCode = 1;
} finally {
  db.close();
}
