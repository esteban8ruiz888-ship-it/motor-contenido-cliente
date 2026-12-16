import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { isKitReady, loadBrandKit } from "../brand/load.ts";
import { openDb } from "../db/client.ts";
import { migrate } from "../db/migrate.ts";
import { getOutlierSource } from "../db/repo.ts";
import { createClaudeCliEngine } from "../runner/claude-cli-engine.ts";
import { createRunner } from "../runner/runner.ts";
import { buildScriptRequest } from "../scripting/prompt.ts";
import { ScriptSchema } from "../scripting/schema.ts";
import { writeScript } from "../scripting/write.ts";

const { values } = parseArgs({
  options: {
    pillar: { type: "string" },
    "from-outlier": { type: "string" },
    "dry-run": { type: "boolean", default: false },
    brand: { type: "string", default: "brand" },
    // Same zone as the daily job, so the daily LLM budget counts the same calendar day.
    tz: { type: "string", default: "America/Bogota" },
  },
});

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

if (!values.pillar) fail("Falta --pillar <id>. Ejemplo: pnpm script --pillar herramientas-ia");

const now = new Date();
const db = openDb();
try {
  await migrate(db);

  const dir = resolve(values.brand);
  let brand;
  try {
    brand = await loadBrandKit(dir);
  } catch (err) {
    fail(`No se pudo leer el kit de marca: ${(err as Error).message}`);
  }
  if (!isKitReady(brand)) {
    const pending = brand.placeholdersLeft.filter((p) => p.count > 0).map((p) => `${p.file} (${p.count})`);
    fail(`El kit de marca no está listo. Completá los marcadores pendientes: ${pending.join(", ")}. Verificá con pnpm brand:check.`);
  }
  const pillar = brand.pillars.find((p) => p.id === values.pillar);
  if (!pillar) {
    fail(`El pilar "${values.pillar}" no existe. Pilares disponibles: ${brand.pillars.map((p) => p.id).join(", ")}.`);
  }

  let source = null;
  if (values["from-outlier"]) {
    source = await getOutlierSource(db, values["from-outlier"]);
    if (!source) fail(`El post "${values["from-outlier"]}" no es un outlier guardado. Corré pnpm radar primero.`);
  }

  const engine = createClaudeCliEngine();
  if (values["dry-run"]) {
    const { system, prompt } = buildScriptRequest(brand, pillar, source);
    const report = await createRunner({ db, engine, now: () => now, timeZone: values.tz, dryRun: true }).runJson({
      task: "write_script",
      system,
      prompt,
      schema: ScriptSchema,
      cacheKeyParts: [String(now.getTime())],
    });
    console.log("Guionista (simulación, no se llama a nada)");
    console.log(`Pilar: ${pillar.id}`);
    console.log(`Fuente: ${source ? `outlier ${source.postId}` : "ninguna"}`);
    console.log(`Modelo: ${report.model}`);
    console.log(`Llamadas: ${report.calls} (hasta 2 si el primer guion no pasa las validaciones)`);
    console.log(`Tamaño del prompt: ${report.promptChars} caracteres`);
  } else {
    const runner = createRunner({ db, engine, now: () => now, timeZone: values.tz });
    const res = await writeScript({ db, runner, brand, now, pillar: pillar.id, source });
    if (res.ok) {
      console.log("Guion guardado como borrador.");
      console.log(`Id: ${res.scriptId}`);
      console.log(`Título: ${res.script.title}`);
    } else {
      console.error("El guion no pasó las validaciones y no se guardó:");
      for (const e of res.errors) console.error(`  - ${e.code}: ${e.message}`);
      process.exitCode = 1;
    }
  }
} finally {
  db.close();
}
