import { parseArgs } from "node:util";
import { openDb } from "../db/client.ts";
import { migrate } from "../db/migrate.ts";
import { ExportError, exportForEdit } from "../export/run.ts";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { takes: { type: "string" } },
});

const scriptId = positionals[0];
if (!scriptId) {
  console.error("Falta el id del guion. Ejemplo: pnpm export-edit <scriptId> [--takes <carpeta>]");
  process.exit(1);
}

const db = openDb();
try {
  await migrate(db);
  const res = await exportForEdit({ db, scriptId, takesDir: values.takes, now: new Date() });
  console.log("Exportación para edición lista.");
  console.log(`Manifiesto: ${res.manifestPath}`);
  console.log(`Guion: ${res.scriptPath}`);
  console.log(`Tomas encontradas: ${res.takesFound}`);
} catch (err) {
  if (err instanceof ExportError) {
    console.error(err.message);
    process.exitCode = 1;
  } else {
    throw err;
  }
} finally {
  db.close();
}
