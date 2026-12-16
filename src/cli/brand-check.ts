import { resolve } from "node:path";
import { isKitReady, loadBrandKit } from "../brand/load.ts";

const dir = resolve(process.argv[2] ?? "brand");

try {
  const kit = await loadBrandKit(dir);
  console.log(`Kit de marca (${dir})`);
  for (const { file, count } of kit.placeholdersLeft) {
    console.log(`  ${file}: ${count === 0 ? "completo" : `${count} ${count === 1 ? "pendiente" : "pendientes"}`}`);
  }
  console.log(
    isKitReady(kit)
      ? "Kit listo: se pueden generar guiones."
      : "Kit NO listo: completá los marcadores pendientes antes de generar guiones.",
  );
} catch (err) {
  console.error(`No se pudo leer el kit de marca: ${(err as Error).message}`);
  process.exit(1);
}
