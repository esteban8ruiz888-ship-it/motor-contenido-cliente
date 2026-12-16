import { parseArgs } from "node:util";
import { ESTILOS_DIR, describeEstilosLista, guardarEstilo, listarEstilos } from "../edit/estilos.ts";
import { describeEditError } from "../edit/friendly-error.ts";

const DEFAULT_DESDE = "brand/estilo-video.json";

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

let parsed;
try {
  parsed = parseArgs({
    allowPositionals: true,
    options: {
      desde: { type: "string", default: DEFAULT_DESDE },
      reemplazar: { type: "boolean", default: false },
      listar: { type: "boolean", default: false },
    },
  });
} catch {
  fail("No entendí lo que escribiste. Ejemplo: pnpm run estilo:guardar <nombre> [--desde <archivo>] [--reemplazar] | --listar");
}
const { values, positionals } = parsed;

try {
  if (values.listar) {
    for (const line of describeEstilosLista(await listarEstilos(ESTILOS_DIR))) console.log(line);
  } else {
    const nombre = positionals[0];
    if (!nombre) fail("Falta el nombre. Ejemplo: pnpm run estilo:guardar calma (guarda tu estilo de ahora como «calma»).");
    const desde = values.desde ?? DEFAULT_DESDE;
    const r = await guardarEstilo({ nombre, desde, dir: ESTILOS_DIR, now: new Date(), reemplazar: values.reemplazar ?? false });
    const slug = r.ruta.replace(/^.*[\\/]/, "").replace(/\.json$/, "");
    if (r.igual) console.log(`Ya tenías el estilo «${slug}» igual a ${desde}: no cambié nada.`);
    else {
      if (r.respaldo) console.log(`Guardé una copia del «${slug}» de antes en ${r.respaldo}.`);
      console.log(`Guardé ${desde} como el estilo «${slug}» en ${r.ruta}.`);
    }
    console.log(`Para usarlo en un video: pnpm run edit <id> --estilo ${slug}`);
    console.log("El video lo recuerda: después no hace falta repetir --estilo.");
  }
} catch (err) {
  fail(describeEditError(err));
}
