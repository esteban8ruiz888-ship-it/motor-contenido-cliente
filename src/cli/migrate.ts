import { openDb } from "../db/client.ts";
import { migrate } from "../db/migrate.ts";

const db = openDb();
try {
  const applied = await migrate(db);
  console.log(applied.length ? `Applied: ${applied.join(", ")}` : "No pending migrations.");
} finally {
  db.close();
}
