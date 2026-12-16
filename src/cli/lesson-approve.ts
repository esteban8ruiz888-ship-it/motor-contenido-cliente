import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { openDb } from "../db/client.ts";
import { migrate } from "../db/migrate.ts";
import { approvePostMortemLesson } from "../learn/approve.ts";
import { localDate } from "../planner/run.ts";

const { values } = parseArgs({
  options: {
    id: { type: "string" },
    n: { type: "string" },
    brand: { type: "string", default: "brand" },
    now: { type: "string" },
    tz: { type: "string", default: "America/Bogota" },
  },
});

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

if (!values.id) fail("Falta --id <id del post-mortem>. Aparece al correr pnpm learn --post-mortems.");
const n = Number(values.n);
if (!values.n || !Number.isInteger(n) || n < 1) fail("Falta --n <número de la lección>, empezando en 1.");
const now = values.now ? new Date(values.now) : new Date();
if (Number.isNaN(now.getTime())) fail(`La fecha de --now no es válida: "${values.now}".`);

const db = openDb();
try {
  await migrate(db);
  const res = await approvePostMortemLesson({
    db,
    brandDir: resolve(values.brand),
    postMortemId: values.id,
    lessonIndex: n - 1,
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
