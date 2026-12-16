import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { isKitReady, loadBrandKit } from "../brand/load.ts";
import { buildCarouselRequest } from "../carousel/prompt.ts";
import { animarGuardado, leerOpcionesAnimar, lineasResultado } from "../carousel/animado/cli.ts";
import { renderFormatSamples, renderSample } from "../carousel/sample.ts";
import { loadCarouselConfig } from "../carousel/config.ts";
import { carouselSchemaFor } from "../carousel/schema.ts";
import { writeCarousel } from "../carousel/write.ts";
import { openDb } from "../db/client.ts";
import { migrate } from "../db/migrate.ts";
import { getOutlierSource } from "../db/repo.ts";
import { createClaudeCliEngine } from "../runner/claude-cli-engine.ts";
import { createRunner } from "../runner/runner.ts";

const { values } = parseArgs({
  options: {
    pillar: { type: "string" },
    "from-outlier": { type: "string" },
    "dry-run": { type: "boolean", default: false },
    sample: { type: "boolean", default: false },
    "sample-pillar": { type: "string" },
    muestras: { type: "boolean", default: false },
    foto: { type: "string" },
    // A single-image post (infografía) instead of a carousel, stored like a carousel so the panel can publish it.
    infografia: { type: "boolean", default: false },
    // Animated carousel: one short MP4 per slide of a saved carousel, with the video style. Never publishes.
    animar: { type: "string" },
    estilo: { type: "string" },
    "con-sonido": { type: "boolean", default: false },
    "sin-sonido": { type: "boolean", default: false },
    rehacer: { type: "boolean", default: false },
    brand: { type: "string", default: "brand" },
    // Same zone as the daily job, so the daily LLM budget counts the same calendar day.
    tz: { type: "string", default: "America/Bogota" },
  },
});

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

if (values.animar !== undefined) {
  const leido = leerOpcionesAnimar(values);
  if (!leido.ok) fail(leido.error);
  const o = leido.opciones;
  const db = openDb();
  try {
    await migrate(db);
    const inicio = Date.now();
    console.log("Voy a animar las láminas del carrusel con tu estilo de video. Puede tardar unos minutos.");
    const r = await animarGuardado(db, { id: o.id, estilo: o.estilo, sonido: o.sonido, rehacer: o.rehacer, brandDir: resolve(values.brand) });
    for (const linea of lineasResultado(r)) console.log(linea);
    console.log(`Tiempo: ${Math.round((Date.now() - inicio) / 1000)} s`);
    if (r.estado === "rechazado" || r.estado === "sin-herramientas") process.exitCode = 1;
  } catch (err) {
    console.error((err as Error).message);
    process.exitCode = 1;
  } finally {
    db.close();
  }
  process.exit();
}

if (values.muestras) {
  try {
    const res = await renderFormatSamples({
      outRoot: resolve("out/carousels"),
      brandDir: resolve(values.brand),
      ...(values.foto !== undefined && { photo: resolve(values.foto) }),
    });
    console.log(`Muestras de estructura × estilo generadas sin llamar a ningún modelo (${res.length} carruseles):`);
    for (const r of res) console.log(`- ${r.outDir}${r.fallback ? ` (aviso: ${r.fallback})` : ""}`);
    process.exit(0);
  } catch (err) {
    fail((err as Error).message);
  }
}

if (values.sample || values["sample-pillar"] !== undefined) {
  try {
    const res = await renderSample({
      outRoot: resolve("out/carousels"),
      brandDir: resolve(values.brand),
      ...(values["sample-pillar"] !== undefined && { pillar: values["sample-pillar"] }),
    });
    console.log(`Carrusel de ejemplo generado sin llamar a ningún modelo (${res.png.length} láminas).`);
    console.log(`Carpeta: ${res.outDir}`);
    process.exit(0);
  } catch (err) {
    fail((err as Error).message);
  }
}

if (!values.pillar) fail("Falta --pillar <id>. Ejemplo: pnpm carousel --pillar herramientas-ia (o --sample para ver un ejemplo, o --infografia --pillar <id> para una infografía).");
const structure = values.infografia ? ("infografia" as const) : undefined;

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
    const gifts = (await loadCarouselConfig(dir)).gifts ?? {};
    const { system, prompt } = buildCarouselRequest(brand, pillar, source, gifts, structure ? { structure, style: "premium" } : {});
    const report = await createRunner({ db, engine, now: () => now, timeZone: values.tz, dryRun: true }).runJson({
      task: "write_carousel",
      system,
      prompt,
      schema: carouselSchemaFor(gifts, structure),
      cacheKeyParts: [String(now.getTime())],
    });
    console.log("Carruseles (simulación, no se llama a nada)");
    console.log(`Pilar: ${pillar.id}`);
    console.log(`Fuente: ${source ? `outlier ${source.postId}` : "ninguna"}`);
    console.log(`Modelo: ${report.model}`);
    console.log(`Llamadas: ${report.calls} (hasta 2 si el primer carrusel no pasa las validaciones)`);
    console.log(`Tamaño del prompt: ${report.promptChars} caracteres`);
  } else {
    const runner = createRunner({ db, engine, now: () => now, timeZone: values.tz });
    const res = await writeCarousel({ db, runner, brand, now, pillar: pillar.id, source, brandDir: dir, ...(structure && { structure, style: "premium" as const }) });
    if (res.ok) {
      console.log(structure ? "Infografía guardada como borrador (se publica desde el panel como una sola imagen)." : "Carrusel guardado como borrador.");
      console.log(`Id: ${res.carouselId}`);
      console.log(`Título: ${res.carousel.title}`);
      console.log(`Carpeta: ${res.outDir}`);
    } else {
      console.error("El carrusel no pasó las validaciones y no se guardó:");
      for (const e of res.errors) console.error(`  - ${e.code}: ${e.message}`);
      process.exitCode = 1;
    }
  }
} finally {
  db.close();
}
