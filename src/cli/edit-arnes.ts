import { editConfigFromEnv } from "../edit/config.ts";
import { tablaDeArnes } from "../edit/audio-arnes.ts";
import { describeEditError } from "../edit/friendly-error.ts";
import { correrArnesDeProyecto } from "../edit/sound-pass.ts";

const id = process.argv[2];
if (!id || id.startsWith("-")) {
  console.error("Falta el id del guion. Ejemplo: pnpm run edit:arnes <scriptId>");
  process.exit(1);
}
try {
  const res = await correrArnesDeProyecto(editConfigFromEnv(), id);
  for (const line of tablaDeArnes(res)) console.log(line);
  process.exit(res.ok ? 0 : 1);
} catch (err) {
  console.error(describeEditError(err));
  process.exit(1);
}
