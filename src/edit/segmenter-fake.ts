import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { grayPng } from "./png.ts";
import type { Segmenter, SegmenterAvailability, SegmenterId, SegmenterRunInput } from "./segmenter.ts";

export { grayPng };
export const maskName = (n: number) => `m-${String(n).padStart(6, "0")}.png`;

/** Test double: writes `total` masks (a white square in the middle of an 8x8 black frame). */
export function createFakeSegmenter(opts: { id?: SegmenterId; listo?: boolean; falta?: string[]; total?: number; fail?: boolean }): Segmenter & { calls: SegmenterRunInput[] } {
  const id = opts.id ?? "vision";
  const calls: SegmenterRunInput[] = [];
  return {
    id,
    nombre: `prueba (${id})`,
    calls,
    async availability(): Promise<SegmenterAvailability> {
      return { id, listo: opts.listo ?? true, falta: opts.falta ?? [] };
    },
    async run(i) {
      calls.push(i);
      if (opts.fail) throw new Error("El programa de recorte se detuvo.");
      await mkdir(i.masksDir, { recursive: true });
      const png = grayPng(8, 8, (x, y) => (x >= 2 && x < 6 && y >= 1 ? 255 : 0));
      const n = opts.total ?? i.total;
      for (let k = 1; k <= n; k++) await writeFile(join(i.masksDir, maskName(k)), png);
    },
  };
}
