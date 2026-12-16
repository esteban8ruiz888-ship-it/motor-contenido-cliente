import { parseArgs } from "node:util";
import { openDb } from "../db/client.ts";
import { migrate } from "../db/migrate.ts";
import { whisperAvailability } from "../transcribe/availability.ts";
import { WHISPER_TMP_DIR, whisperConfigFromEnv } from "../transcribe/config.ts";
import { transcribeOutliers } from "../transcribe/run.ts";
import { createWhisperTranscriber } from "../transcribe/whisper-cli.ts";

const { values } = parseArgs({
  options: {
    limit: { type: "string", default: "5" },
  },
});

const limit = Number(values.limit);
if (!Number.isInteger(limit) || limit < 1 || limit > 50) {
  console.error(`El valor de --limit no es válido: "${values.limit}". Usá un entero entre 1 y 50, por ejemplo --limit 5.`);
  process.exit(1);
}

const config = whisperConfigFromEnv();
const availability = whisperAvailability(config);
if (!availability.ok) {
  console.error(availability.reason);
  console.error("Guía de instalación: docs/transcripcion.md");
  process.exit(1);
}

const now = new Date();
const db = openDb();
try {
  await migrate(db);
  const transcriber = createWhisperTranscriber({ ...config, tmpDir: WHISPER_TMP_DIR });
  const s = await transcribeOutliers({ db, transcriber, now, limit });
  console.log("Transcripción de outliers");
  console.log(`Considerados: ${s.considered}`);
  console.log(`Transcritos: ${s.transcribed}`);
  console.log(`Fallidos: ${s.failed.length}`);
  for (const f of s.failed) console.log(`- ${f.postId}: ${f.reason}`);
  if (s.transcribed > 0) console.log("Los outliers transcritos se vuelven a clasificar en la próxima corrida (pnpm classify).");
  if (s.failed.length > 0) process.exitCode = 1;
} finally {
  db.close();
}
