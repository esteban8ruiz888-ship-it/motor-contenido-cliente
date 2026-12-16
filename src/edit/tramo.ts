const TIME = /^(?:(\d+):([0-5]?\d(?:\.\d+)?)|(\d+(?:\.\d+)?))$/;
const FORMAT = "El tramo se escribe así: 0:04-0:07";

function seconds(text: string): number | null {
  const m = TIME.exec(text.trim());
  if (!m) return null;
  return m[1] !== undefined ? Number(m[1]) * 60 + Number(m[2]) : Number(m[3]);
}

/** Reads a span such as `0:04-0:07`, `4-7` or `1:02-1:30.5` into seconds. */
export function parseTramo(text: string): { desdeS: number; hastaS: number } {
  const parts = text.split("-");
  if (parts.length !== 2) throw new Error(FORMAT);
  const desdeS = seconds(parts[0] as string);
  const hastaS = seconds(parts[1] as string);
  if (desdeS === null || hastaS === null) throw new Error(FORMAT);
  if (hastaS <= desdeS) throw new Error("El tramo tiene que terminar después de empezar.");
  return { desdeS, hastaS };
}
