import { parseArgs } from "node:util";
import { editConfigFromEnv } from "../edit/config.ts";
import { folderOf } from "../edit/cut-pass.ts";
import { slugEstilo } from "../edit/estilos.ts";
import { describeEditError } from "../edit/friendly-error.ts";
import { candidatasAReglas, readNotas } from "../edit/notas.ts";
import {
  REGLAS_PATH, describeCandidatas, describeReglas, guardarReglasDeNotas, parseNumeros, parseReglas, readReglas, removeRegla, writeReglas,
} from "../edit/reglas.ts";

// Never asks Claude and never keeps a rule on its own: every rule comes from a note the person wrote and chose here.

const USO = "Ejemplos: pnpm run estilo:reglas | --quitar N | --guardar <id> [--notas 1,3 | --todas] [--solo-estilo <nombre>]";

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

let parsed;
try {
  parsed = parseArgs({
    allowPositionals: false,
    options: {
      quitar: { type: "string" },
      guardar: { type: "string" },
      notas: { type: "string" },
      todas: { type: "boolean", default: false },
      "solo-estilo": { type: "string" },
    },
  });
} catch {
  fail(`No entendí lo que escribiste. ${USO}`);
}
const { values } = parsed;

try {
  if (values.quitar !== undefined) {
    if (values.guardar !== undefined) fail(`Usa una sola: --quitar o --guardar. ${USO}`);
    if (!/^[1-9]\d{0,3}$/.test(values.quitar)) fail("--quitar necesita el número de la regla. Míralas con: pnpm run estilo:reglas");
    const { text, quitada } = removeRegla(await readReglas(REGLAS_PATH), Number(values.quitar));
    await writeReglas(REGLAS_PATH, text);
    console.log(`Quité la regla ${quitada.n}: «${quitada.texto}». Ya no se le pasa a Claude.`);
  } else if (values.guardar !== undefined) {
    const id = values.guardar;
    if (values.notas !== undefined && values.todas) fail("Usa una sola: --notas 1,3 o --todas.");
    const candidatas = candidatasAReglas(await readNotas(folderOf(editConfigFromEnv(), id)));
    if (values.notas === undefined && !values.todas) {
      for (const line of describeCandidatas(candidatas, id)) console.log(line);
    } else {
      const estilo = values["solo-estilo"] !== undefined ? slugEstilo(values["solo-estilo"]) : null;
      const numeros = values.notas !== undefined ? parseNumeros(values.notas) : null;
      const r = guardarReglasDeNotas(await readReglas(REGLAS_PATH), candidatas, { numeros, estilo });
      if (r.agregadas.length > 0) await writeReglas(REGLAS_PATH, r.text);
      for (const n of r.agregadas) console.log(`Guardé como regla${estilo ? ` (solo con el estilo «${estilo}»)` : ""}: «${n.texto}».`);
      for (const n of r.duplicadas) console.log(`Ya tenías esta regla: «${n.texto}». No la repetí.`);
      if (r.agregadas.length === 0 && r.duplicadas.length === 0) console.log("No había nada que guardar.");
      if (r.agregadas.length > 0) console.log(`Quedaron en ${REGLAS_PATH}. Las ves con: pnpm run estilo:reglas`);
    }
  } else {
    const { reglas, ignoradas } = parseReglas(await readReglas(REGLAS_PATH));
    for (const line of describeReglas(reglas)) console.log(line);
    if (ignoradas.length > 0) console.log(`Hay ${ignoradas.length} ${ignoradas.length === 1 ? "línea" : "líneas"} en ${REGLAS_PATH} que no entiendo (las dejo como están): ${ignoradas.map((l) => `línea ${l.linea}`).join(", ")}.`);
  }
} catch (err) {
  fail(describeEditError(err));
}
