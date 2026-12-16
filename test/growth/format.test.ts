import { describe, expect, it } from "vitest";
import { formatDecimal, formatInt, formatSigned, longDay, shortDay } from "../../src/growth/format.ts";

describe("growth formatting", () => {
  it("groups thousands with a dot, including four-digit numbers", () => {
    expect(formatInt(0)).toBe("0");
    expect(formatInt(999)).toBe("999");
    expect(formatInt(1100)).toBe("1.100");
    expect(formatInt(10000)).toBe("10.000");
    expect(formatInt(1234567)).toBe("1.234.567");
    expect(formatInt(-1500)).toBe("-1.500");
  });
  it("signs changes", () => {
    expect(formatSigned(30)).toBe("+30");
    expect(formatSigned(0)).toBe("0");
    expect(formatSigned(-20)).toBe("-20");
  });
  it("uses a decimal comma and drops a trailing zero", () => {
    expect(formatDecimal(10.6)).toBe("10,6");
    expect(formatDecimal(10)).toBe("10");
    expect(formatDecimal(-2.9)).toBe("-2,9");
    expect(formatDecimal(0.04)).toBe("0");
  });
  it("writes days in Spanish", () => {
    expect(shortDay("2026-11-20")).toBe("20 nov");
    expect(longDay("2026-12-31")).toBe("31 de diciembre de 2026");
  });
});
