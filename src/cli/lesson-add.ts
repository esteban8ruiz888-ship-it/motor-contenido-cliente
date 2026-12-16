import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { openDb } from "../db/client.ts";
import { migrate } from "../db/migrate.ts";
import { addLesson } from "../learn/approve.ts";
import { localDate } from "../planner/run.ts";

const { values } = parseArgs({
  options: {
    rule: { type: "string" },
    evidence: { type: "string" },
    scope: { type: "string" },
    brand: { type: "string", default: "brand" },
    now: { type: "string" },
    tz: { type: "string", default: "America/Bogota" },
  },
});

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

if (!values.rule?.trim()) fail('Falta --rule "<la regla>".');
if (!values.evidence?.trim()) fail('Falta --evidence "<en qué te basás>".');
const now = values.now ? new Date(values.now) : new Date();
if (Number.isNaN(now.getTime())) fail(`La fecha de --now no es válida: "${values.now}".`);

const db = openDb();
try {
  await migrate(db);
  const res = await addLesson({
    db,
    brandDir: resolve(values.brand),
    rule: values.rule,
    evidence: values.evidence,
    ...(values.scope ? { scope: values.scope } : {}),
    date: localDate(now, values.tz),
  });
  console.log(
    res.added
      ? `Regla agregada a ${values.brand}/lessons.md: "${res.rule}"`
      : `La regla ya estaba en ${values.brand}/lessons.md; no se agregó nada: "${res.rule}"`,
  );
} catch (err) {
  fail((err as Error).message);
} finally {
  db.close();
}
