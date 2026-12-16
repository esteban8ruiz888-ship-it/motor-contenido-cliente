import { describe, expect, it } from "vitest";
import { DEFAULT_ROUTES, resolveRoute } from "../../src/runner/routing.ts";

describe("routing", () => {
  it("uses haiku for classify and sonnet for the writing kinds", () => {
    expect(resolveRoute("classify").model).toBe("haiku");
    expect(resolveRoute("write_script").model).toBe("sonnet");
    expect(resolveRoute("write_carousel").model).toBe("sonnet");
    expect(resolveRoute("post_mortem").model).toBe("sonnet");
  });

  it("routes plan_cortes to sonnet with 180 s", () => {
    expect(resolveRoute("plan_cortes")).toEqual({ model: "sonnet", maxTurns: 1, timeoutMs: 180_000 });
  });

  it("routes importar_estilo to sonnet with 180 s", () => {
    expect(resolveRoute("importar_estilo")).toEqual({ model: "sonnet", maxTurns: 1, timeoutMs: 180_000 });
  });

  it("routes plan_graficos and critico_graficos to sonnet", () => {
    expect(resolveRoute("plan_graficos")).toEqual({ model: "sonnet", maxTurns: 1, timeoutMs: 180_000 });
    expect(resolveRoute("critico_graficos")).toEqual({ model: "sonnet", maxTurns: 1, timeoutMs: 240_000 });
  });

  it("routes plan_apoyos to sonnet", () => {
    expect(resolveRoute("plan_apoyos")).toEqual({ model: "sonnet", maxTurns: 1, timeoutMs: 180_000 });
  });

  it("routes nota_edicion to haiku", () => {
    expect(resolveRoute("nota_edicion")).toEqual({ model: "haiku", maxTurns: 1, timeoutMs: 120_000 });
  });

  it("uses a single turn and a positive timeout everywhere", () => {
    for (const r of Object.values(DEFAULT_ROUTES)) {
      expect(r.maxTurns).toBe(1);
      expect(r.timeoutMs).toBeGreaterThan(0);
    }
  });

  it("gives classify 120 s, like the writing kinds", () => {
    expect(DEFAULT_ROUTES.classify.timeoutMs).toBe(120_000);
  });

  it("applies partial overrides without losing the other fields", () => {
    const r = resolveRoute("classify", { classify: { model: "sonnet" } });
    expect(r.model).toBe("sonnet");
    expect(r.maxTurns).toBe(1);
    expect(r.timeoutMs).toBe(DEFAULT_ROUTES.classify.timeoutMs);
  });
});
