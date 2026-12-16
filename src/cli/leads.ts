import { parseArgs } from "node:util";
import { openDb } from "../db/client.ts";
import { migrate } from "../db/migrate.ts";
import { markLead, parseMarkStatus, parseStatusFilter, showLeads } from "../leads/manage.ts";

const { values } = parseArgs({
  options: {
    status: { type: "string" },
    mark: { type: "string" },
    as: { type: "string" },
    now: { type: "string" },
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
if (parseStatusFilter(values.status) === null) {
  fail(`--status no es válido: "${values.status}". Usá new, contacted, won, lost o all.`);
}
if (values.mark === undefined && values.as !== undefined) fail("--as va junto con --mark <id del comentario>.");

const db = openDb();
try {
  await migrate(db);
  if (values.mark !== undefined) {
    const status = parseMarkStatus(values.as);
    if (!status) fail("Falta --as contacted|won|lost para indicar el nuevo estado del lead.");
    const res = await markLead(db, values.mark, status, now);
    console.log(res.message);
    if (!res.ok) process.exitCode = 1;
  } else {
    console.log(await showLeads(db, values.status));
  }
} finally {
  db.close();
}
