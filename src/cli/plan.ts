import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { isKitReady, loadBrandKit } from "../brand/load.ts";
import { openDb } from "../db/client.ts";
import { migrate } from "../db/migrate.ts";
import { latestWeights } from "../db/repo.ts";
import { loadCarouselConfig } from "../carousel/config.ts";
import { DEFAULT_DAILY_SLOTS, planDay } from "../planner/run.ts";

const { values } = parseArgs({
  options: {
    now: { type: "string" },
    slots: { type: "string", default: String(DEFAULT_DAILY_SLOTS) },
    brand: { type: "string", default: "brand" },
    tz: { type: "string", default: "America/Bogota" },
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
const slots = Number(values.slots);
if (!Number.isInteger(slots) || slots < 1) fail(`--slots debe ser un entero mayor a 0 (recibido: "${values.slots}").`);

const db = openDb();
try {
  await migrate(db);
  let brand;
  try {
    brand = await loadBrandKit(resolve(values.brand));
  } catch (err) {
    fail(`No se pudo leer el kit de marca: ${(err as Error).message}`);
  }
  if (!isKitReady(brand)) {
    const pending = brand.placeholdersLeft.filter((p) => p.count > 0).map((p) => `${p.file} (${p.count})`);
    fail(`El kit de marca no está listo. Completá los marcadores pendientes: ${pending.join(", ")}. Verificá con pnpm brand:check.`);
  }

  const learned = await latestWeights(db);
  const offerByPillar = (await loadCarouselConfig(resolve(values.brand)).catch(() => null))?.offerByPillar;
  const { plan, created } = await planDay({ db, brand, now, timeZone: values.tz, slots, ...(learned ? { weights: learned.weights } : {}), ...(offerByPillar && { offerByPillar }) });
  console.log(`Plan del ${plan.date} (${created ? "nuevo" : "ya existía, sin cambios"})`);
  for (const i of plan.items) {
    const kind = i.kind === "remix" ? `remix de ${i.sourcePostId}` : "original";
    console.log(`${i.slot}. [${i.pillarId}] ${kind} - gancho ${i.hookPattern}, formato ${i.format}, ángulo ${i.angle}`);
    console.log(`   Motivo: ${i.why}`);
  }
  for (const n of plan.notes) console.log(`Nota: ${n}`);
} finally {
  db.close();
}
