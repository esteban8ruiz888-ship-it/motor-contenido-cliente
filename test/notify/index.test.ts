import { afterEach, describe, expect, it, vi } from "vitest";
import { createConsoleNotifier } from "../../src/notify/console.ts";
import { pickNotifier } from "../../src/notify/index.ts";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("pickNotifier", () => {
  it("returns telegram when both variables are set", () => {
    expect(pickNotifier({ TELEGRAM_BOT_TOKEN: "t", TELEGRAM_CHAT_ID: "c" }).name).toBe("telegram");
  });

  it("falls back to console when one or both are missing or empty", () => {
    expect(pickNotifier({}).name).toBe("console");
    expect(pickNotifier({ TELEGRAM_BOT_TOKEN: "t" }).name).toBe("console");
    expect(pickNotifier({ TELEGRAM_CHAT_ID: "c" }).name).toBe("console");
    expect(pickNotifier({ TELEGRAM_BOT_TOKEN: "", TELEGRAM_CHAT_ID: "c" }).name).toBe("console");
  });
});

describe("console notifier", () => {
  it("prints title and body to stdout", async () => {
    const spy = vi.spyOn(console, "log").mockImplementation(() => {});
    await createConsoleNotifier().send({ title: "Titulo", body: "Cuerpo" });
    const printed = spy.mock.calls.map((c) => String(c[0])).join("\n");
    expect(printed).toContain("Titulo");
    expect(printed).toContain("Cuerpo");
  });
});
