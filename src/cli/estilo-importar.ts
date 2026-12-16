import { parseArgs } from "node:util";
import { openDb } from "../db/client.ts";
import { migrate } from "../db/migrate.ts";
import { editConfigFromEnv } from "../edit/config.ts";
import { describeEditError } from "../edit/friendly-error.ts";
import { importStyle, nextStepLines } from "../edit/style-import.ts";
import { createClaudeCliEngine } from "../runner/claude-cli-engine.ts";
import { createRunner } from "../runner/runner.ts";

const DEFAULT_SALIDA = "brand/estilo-video.json";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    salida: { type: "string", default: DEFAULT_SALIDA },
    fuentes: { type: "string" },
    estudio: { type: "string" },
    // Same zone as the daily job, so the daily LLM budget counts the same calendar day.
    tz: { type: "string", default: "America/Bogota" },
  },
});

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

const cardPath = positionals[0];
if (!cardPath) fail("Falta la ficha de estilo. Ejemplo: pnpm run estilo:importar <style-card.md> [--salida brand/estilo-video.json] [--fuentes <carpeta>] [--estudio <carpeta>]");
const salida = values.salida ?? DEFAULT_SALIDA;

const db = openDb();
try {
  await migrate(db);
  const config = editConfigFromEnv();
  const runner = createRunner({ db, engine: createClaudeCliEngine(), now: () => new Date(), timeZone: values.tz });
  console.log("Voy a leer la ficha y armar el estilo de los subtítulos. Puede tardar un minuto.");
  const r = await importStyle(
    { runner, now: () => new Date(), fontRoots: config.fontRoots },
    { cardPath, salida, fuentesDir: values.fuentes, estudioDir: values.estudio },
  );
  console.log("\nEsto es lo que elegí para tus subtítulos:");
  for (const line of r.lineas) console.log(`- ${line}`);
  for (const f of r.fuentesCopiadas) console.log(`\nCopié la letra a ${f} para que el video la encuentre.`);
  if (!r.escrito) {
    console.log("\nYa era igual: no cambié nada.");
  } else {
    if (r.respaldo) console.log(`\nGuardé tu estilo anterior en ${r.respaldo}.`);
    console.log(`Tu nuevo estilo quedó en ${r.salida}.`);
  }
  for (const line of nextStepLines({ esDefecto: salida === DEFAULT_SALIDA, salida: r.salida })) console.log(line);
} catch (err) {
  fail(describeEditError(err));
} finally {
  db.close();
}
