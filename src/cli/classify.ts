import { parseArgs } from "node:util";
import { buildClassifyBatch, classifyOutliers } from "../classify/run.ts";
import { openDb } from "../db/client.ts";
import { migrate } from "../db/migrate.ts";
import { listUnclassifiedOutliers } from "../db/repo.ts";
import { createClaudeCliEngine } from "../runner/claude-cli-engine.ts";
import { createRunner } from "../runner/runner.ts";

const { values } = parseArgs({
  options: {
    "dry-run": { type: "boolean", default: false },
    limit: { type: "string", default: "30" },
  },
});

const limit = Number(values.limit);
if (!Number.isInteger(limit) || limit < 1) {
  console.error(`El valor de --limit no es válido: "${values.limit}". Usá un entero positivo, por ejemplo --limit 30.`);
  process.exit(1);
}

const now = new Date();
const db = openDb();
try {
  await migrate(db);
  if (values["dry-run"]) {
    const items = await listUnclassifiedOutliers(db, limit);
    const report = await createRunner({ db, engine: createClaudeCliEngine(), now: () => now, dryRun: true }).runBatch(
      buildClassifyBatch(items),
    );
    console.log("Clasificador (simulación, no se llama a nada)");
    console.log(`Outliers sin clasificar: ${items.length}`);
    console.log(`Ítems que se enviarían: ${report.uncachedItems} (el resto sale de la caché)`);
    console.log(`Modelo: ${report.model}`);
    console.log(`Llamadas: ${report.calls}`);
    console.log(`Tamaño del prompt: ${report.promptChars} caracteres`);
  } else {
    const runner = createRunner({ db, engine: createClaudeCliEngine(), now: () => now });
    const s = await classifyOutliers({ db, runner, now, limit });
    console.log("Clasificador de outliers");
    console.log(`Considerados: ${s.considered}`);
    console.log(`Clasificados: ${s.classified} (${s.fromCache} desde la caché)`);
    console.log(`Sin clasificar: ${s.failed}`);
    if (s.budgetExhausted) console.log("Aviso: se agotó el tope diario de llamadas; el resto queda para la próxima corrida.");
  }
} finally {
  db.close();
}
