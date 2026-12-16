import { describe, expect, it } from "vitest";
import { parseTramo } from "../../src/edit/tramo.ts";

describe("parseTramo", () => {
  it("minutos y segundos, o solo segundos", () => {
    expect(parseTramo("0:04-0:07")).toEqual({ desdeS: 4, hastaS: 7 });
    expect(parseTramo("4-7")).toEqual({ desdeS: 4, hastaS: 7 });
    expect(parseTramo("1:02-1:30.5")).toEqual({ desdeS: 62, hastaS: 90.5 });
    expect(parseTramo(" 4 - 7 ")).toEqual({ desdeS: 4, hastaS: 7 });
  });
  it("tiene que terminar después de empezar", () => {
    expect(() => parseTramo("7-4")).toThrow(/terminar después/);
    expect(() => parseTramo("4-4")).toThrow(/terminar después/);
  });
  it("formato inválido", () => {
    for (const bad of ["abc", "4:-7", "", "4", "1:75-2:00", "-3-5"]) expect(() => parseTramo(bad)).toThrow(/0:04-0:07/);
  });
});
