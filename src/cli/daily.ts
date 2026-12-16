import { basename, dirname, resolve } from "node:path";
import { parseArgs } from "node:util";
import { loadBrandKit } from "../brand/load.ts";
import { animadorDiario } from "../carousel/animado/cli.ts";
import { loadCarouselConfig } from "../carousel/config.ts";
import { runDaily } from "../daily/run.ts";
import { openDb } from "../db/client.ts";
import { migrate } from "../db/migrate.ts";
import { createInstagramGraphProvider } from "../metrics/instagram-graph.ts";
import { createConsoleNotifier } from "../notify/console.ts";
import { pickNotifier } from "../notify/index.ts";
import { createApifyProvider } from "../providers/apify.ts";
import { createFixtureProvider } from "../providers/fixtures.ts";
import { PLATFORMS, type ScrapeProvider } from "../providers/types.ts";
import { loadCompetitorsFile, seedFromEntries } from "../radar/seed.ts";
import { DEFAULT_DAILY_CALLS } from "../runner/budget.ts";
import { createClaudeCliEngine } from "../runner/claude-cli-engine.ts";
import { createRunner } from "../runner/runner.ts";
import { whisperAvailability } from "../transcribe/availability.ts";
import { WHISPER_TMP_DIR, whisperConfigFromEnv } from "../transcribe/config.ts";
import type { Transcriber } from "../transcribe/types.ts";
import { createWhisperTranscriber } from "../transcribe/whisper-cli.ts";

const COMPETITORS_FILE = "config/competitors.json";

const { values } = parseArgs({
  options: {
    now: { type: "string" },
    fixtures: { type: "string" },
    "dry-run": { type: "boolean", default: false },
    tz: { type: "string", default: "America/Bogota" },
    "per-day": { type: "string", default: "5" },
    posts: { type: "string", default: "12" },
    // Mondays and Thursdays add one infografia (a single-image post). This turns it off.
    "sin-infografia": { type: "boolean", default: false },
  },
});

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

const now = values.now ? new Date(values.now) : new Date();
if (Number.isNaN(now.getTime())) {
  fail(`La fecha de --now no es válida: "${values.now}". Usá formato ISO, por ejemplo 2026-11-01T12:00:00Z.`);
}
const timeZone = values.tz;
try {
  new Intl.DateTimeFormat("en-CA", { timeZone });
} catch {
  fail(`La zona horaria de --tz no es válida: "${timeZone}". Usá un nombre IANA, por ejemplo America/Bogota.`);
}
const dryRun = values["dry-run"];
const perDay = Number(values["per-day"]);
const postsPerAccount = Number(values.posts);
if (!Number.isInteger(perDay) || perDay < 1 || perDay > 50) {
  fail(`--per-day tiene que ser un entero entre 1 y 50 (recibí "${values["per-day"]}").`);
}
if (!Number.isInteger(postsPerAccount) || postsPerAccount < 1 || postsPerAccount > 100) {
  fail(`--posts tiene que ser un entero entre 1 y 100 (recibí "${values.posts}").`);
}

let provider: ScrapeProvider;
if (values.fixtures) {
  // The provider reads <dir>/<platform>/<handle>.json; accept the platform folder itself too.
  const dir = values.fixtures;
  const isPlatformDir = (PLATFORMS as readonly string[]).includes(basename(dir));
  provider = createFixtureProvider(isPlatformDir ? dirname(dir) : dir);
} else if (dryRun) {
  // A dry run never touches an external service: without fixtures the radar simply sees no posts.
  provider = { name: "sin datos (simulación)", costPerAccountUsd: 0, fetchRecentPosts: async () => [] };
} else {
  const token = process.env.APIFY_TOKEN;
  if (!token) fail("Falta APIFY_TOKEN. Definilo en el entorno (ver .env.example) o pasá --fixtures <carpeta> para usar datos grabados.");
  provider = createApifyProvider({ token });
}

let brand;
try {
  brand = await loadBrandKit(resolve("brand"));
} catch (err) {
  fail(`No se pudo leer el kit de marca: ${(err as Error).message}`);
}

// Keyword leads need the own account's comments: only with the Graph credentials set, never in a dry run
// or with recorded fixtures (those modes promise not to touch any external service).
const igToken = process.env.IG_GRAPH_TOKEN;
const igUserId = process.env.IG_USER_ID;
const ownHandle = process.env.OWN_HANDLE;
const leads =
  igToken && igUserId && ownHandle && !dryRun && !values.fixtures
    ? {
        provider: createInstagramGraphProvider({
          token: igToken,
          igUserId,
          login: process.env.IG_LOGIN === "facebook" ? ("facebook" as const) : ("instagram" as const),
        }),
        ownHandle,
      }
    : undefined;

// Local speech-to-text for outlier videos: never in a dry run or with fixtures (they promise no external access).
let transcriber: Transcriber | undefined;
if (!dryRun && !values.fixtures) {
  const config = whisperConfigFromEnv();
  const availability = whisperAvailability(config);
  if (availability.ok) {
    transcriber = createWhisperTranscriber({ ...config, tmpDir: WHISPER_TMP_DIR });
  } else {
    console.log(availability.reason);
  }
}

// Morning AI news: read-only fetch, never in a dry run or with fixtures (those promise no external access); then the pick
// works on what is already stored. GITHUB_TOKEN is optional and only ever sent to api.github.com.
const githubToken = process.env.GITHUB_TOKEN?.trim() || undefined;
const news = !dryRun && !values.fixtures ? { fetchImpl: fetch, ...(githubToken && { githubToken }) } : {};

const db = openDb();
try {
  await migrate(db);
  const entries = await loadCompetitorsFile(COMPETITORS_FILE);
  if (entries) await seedFromEntries(db, entries, now.getTime());

  const engine = createClaudeCliEngine();
  const runnerOpts = { db, engine, now: () => now, timeZone };
  const notifier = dryRun ? createConsoleNotifier() : pickNotifier(process.env);

  console.log(`Job diario${dryRun ? " (simulación, no se llama a ningún LLM ni servicio externo)" : ""} - ${now.toISOString()}`);
  console.log(`Proveedor: ${provider.name} | Aviso por: ${notifier.name} | Zona horaria: ${timeZone}`);

  // Animated carousel: only when brand/carrusel.json turns it on, and never in a dry run. A broken carrusel.json is the
  // carousel step's to report; here it just leaves the animation off.
  const animadoActivo = !dryRun && (await loadCarouselConfig("brand").then((c) => c.animado.activo).catch(() => false));

  const report = await runDaily({
    db,
    provider,
    runner: createRunner(runnerOpts),
    ...(dryRun && { dryRunner: createRunner({ ...runnerOpts, dryRun: true }) }),
    brand,
    notifier,
    now,
    timeZone,
    perDay,
    postsPerAccount,
    dailyCalls: DEFAULT_DAILY_CALLS,
    infografia: !values["sin-infografia"],
    ...(leads && { leads }),
    ...(transcriber && { transcriber }),
    news,
    ...(animadoActivo && { animar: animadorDiario(db) }),
  });

  const labels = {
    radar: "Radar",
    transcribe: "Transcripción",
    classify: "Clasificación",
    plan: "Plan",
    scripts: "Guiones",
    news: "Noticias",
  } as const;
  for (const key of Object.keys(labels) as (keyof typeof labels)[]) {
    const s = report.stages[key];
    if (!s) continue;
    const detail = s.error ? `error: ${s.error}` : (s.note ?? "ok");
    console.log(`${labels[key]}: ${detail}`);
  }
  if (!report.notify.ok) console.error(`No se pudo enviar el aviso por ${notifier.name}: ${report.notify.error}`);

  // A news source being down is reported but does not fail the day.
  const failed = Object.entries(report.stages).some(([k, s]) => k !== "news" && !s.ok) || !report.notify.ok;
  if (failed) process.exitCode = 1;
} finally {
  db.close();
}
