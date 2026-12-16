import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { loadBrandKit } from "../brand/load.ts";
import { openDb } from "../db/client.ts";
import { migrate } from "../db/migrate.ts";
import { writePostMortems } from "../learn/post-mortems.ts";
import { computeLearning } from "../learn/run.ts";
import { createClaudeCliEngine } from "../runner/claude-cli-engine.ts";
import { createRunner } from "../runner/runner.ts";

const { values } = parseArgs({
  options: {
    now: { type: "string" },
    handle: { type: "string" },
    tz: { type: "string", default: "America/Bogota" },
    brand: { type: "string", default: "brand" },
    limit: { type: "string", default: "3" },
    "post-mortems": { type: "boolean", default: false },
    "dry-run": { type: "boolean", default: false },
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
const limit = Number(values.limit);
if (!Number.isInteger(limit) || limit < 1) fail(`--limit debe ser un entero mayor a 0 (recibido: "${values.limit}").`);
const handle = values.handle ?? process.env.OWN_HANDLE;
if (!handle) fail("Falta tu usuario. Pasá --handle <usuario> o definí OWN_HANDLE en el entorno (ver .env.example).");
const dryRun = values["dry-run"];

const db = openDb();
try {
  await migrate(db);
  const learning = await computeLearning({ db, now, timeZone, ownHandle: handle, persist: !dryRun });
  console.log(learning.reportMd);
  console.log(
    dryRun
      ? "Simulación: los pesos no se guardaron."
      : "Pesos guardados: el planner los usa desde el próximo plan (pnpm plan / pnpm daily).",
  );

  if (values["post-mortems"]) {
    let brand;
    try {
      brand = await loadBrandKit(resolve(values.brand));
    } catch (err) {
      fail(`No se pudo leer el kit de marca: ${(err as Error).message}`);
    }
    const runnerOpts = { db, engine: createClaudeCliEngine(), now: () => now, timeZone };
    const summary = await writePostMortems({
      db,
      runner: createRunner(runnerOpts),
      ...(dryRun && { dryRunner: createRunner({ ...runnerOpts, dryRun: true }) }),
      brand,
      now,
      limit,
      timeZone,
      ownHandle: handle,
    });
    console.log(`\nPost-mortems: ${summary.candidates} candidato(s) sin post-mortem.`);
    if (dryRun) console.log(`Simulación: se escribirían ${summary.wouldWrite} (sin llamar a ningún LLM).`);
    else console.log(`Escritos: ${summary.written}. Fallidos: ${summary.failed}.`);
    if (summary.budgetExhausted) console.log("Se agotó el tope diario de llamadas al LLM.");
    for (const e of summary.errors) console.error(`Error: ${e}`);
    for (const item of summary.items) {
      console.log(`\n[${item.id}] post ${item.externalId} (${item.kind}, x=${item.x})`);
      item.lessons.forEach((l, i) => console.log(`  ${i + 1}. ${l}`));
      console.log(`  Para aprobar una: pnpm lesson:approve --id ${item.id} --n <número>`);
    }
    if (summary.failed > 0) process.exitCode = 1;
  }
} finally {
  db.close();
}
