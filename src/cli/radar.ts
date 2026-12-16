import { basename, dirname } from "node:path";
import { parseArgs } from "node:util";
import { openDb } from "../db/client.ts";
import { migrate } from "../db/migrate.ts";
import { listOutliers } from "../db/repo.ts";
import { createApifyProvider } from "../providers/apify.ts";
import { createFixtureProvider } from "../providers/fixtures.ts";
import { PLATFORMS, type ScrapeProvider } from "../providers/types.ts";
import { runRadar } from "../radar/run.ts";
import { loadCompetitorsFile, seedFromEntries } from "../radar/seed.ts";

const COMPETITORS_FILE = "config/competitors.json";

const { values } = parseArgs({
  options: {
    fixtures: { type: "string" },
    now: { type: "string" },
    "per-day": { type: "string", default: "5" },
    posts: { type: "string", default: "30" },
  },
});

const now = values.now ? new Date(values.now) : new Date();
if (Number.isNaN(now.getTime())) {
  console.error(`La fecha de --now no es válida: "${values.now}". Usá formato ISO, por ejemplo 2026-11-01T12:00:00Z.`);
  process.exit(1);
}

let provider: ScrapeProvider;
if (values.fixtures) {
  // The provider reads <dir>/<platform>/<handle>.json; accept the platform folder itself too.
  const dir = values.fixtures;
  const isPlatformDir = (PLATFORMS as readonly string[]).includes(basename(dir));
  provider = createFixtureProvider(isPlatformDir ? dirname(dir) : dir);
} else {
  const token = process.env.APIFY_TOKEN;
  if (!token) {
    console.error("Falta APIFY_TOKEN. Definilo en el entorno (ver .env.example) o pasá --fixtures <carpeta> para usar datos grabados.");
    process.exit(1);
  }
  provider = createApifyProvider({ token });
}

const db = openDb();
try {
  await migrate(db);
  const entries = await loadCompetitorsFile(COMPETITORS_FILE);
  if (entries) await seedFromEntries(db, entries, now.getTime());

  const summary = await runRadar({
    db,
    provider,
    now,
    perDay: Number(values["per-day"]),
    postsPerAccount: Number(values.posts),
  });

  console.log(`Radar (${provider.name}) - ${now.toISOString()}`);
  console.log(`Cuentas escaneadas: ${summary.accountsScanned}`);
  console.log(`Posts vistos: ${summary.postsSeen}`);
  console.log(`Outliers encontrados: ${summary.outliersFound}`);
  if (summary.limitedBy) console.log("Aviso: el presupuesto limitó la cantidad de cuentas de hoy.");
  for (const s of summary.skipped) console.log(`Omitida @${s.handle}: ${s.reason}`);

  const handles = new Map(
    (await db.execute("SELECT p.id AS post_id, a.handle FROM posts p JOIN accounts a ON a.id = p.account_id")).rows.map(
      (r) => [String(r.post_id), String(r.handle)] as const,
    ),
  );
  const outliers = (await listOutliers(db, { sinceMs: now.getTime() })).filter((o) => o.reason.startsWith("Outlier"));
  for (const o of outliers) {
    console.log(`- @${handles.get(o.postId) ?? "?"}  x${o.x}  ${o.reason}`);
  }
} finally {
  db.close();
}
