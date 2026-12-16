import { describe, expect, it } from "vitest";
import { dailyTitle, formatDailyReport, type DailyReport } from "../../src/daily/report.ts";

function report(over: Partial<DailyReport> = {}): DailyReport {
  return {
    date: "2026-11-01",
    dryRun: false,
    stages: {
      radar: { ok: true, counts: { accountsScanned: 2, postsSeen: 17, outliersFound: 2, skippedAccounts: 0 } },
      transcribe: { ok: true, counts: { considered: 2, transcribed: 2, failed: 0 } },
      classify: { ok: true, counts: { considered: 2, classified: 2, failed: 0 } },
      plan: { ok: true, counts: { created: 1, items: 3 } },
      scripts: { ok: true, counts: { written: 2, existing: 0, failed: 1, skipped: 0 } },
    },
    outliers: [
      { handle: "demo_creator_a", x: 4.25 },
      { handle: "demo_creator_b", x: 2.1 },
    ],
    slate: [
      { slot: 1, pillarId: "herramientas-ia", kind: "remix", sourceHandle: "demo_creator_a", hookPattern: "list", status: "written", title: "Tres herramientas gratis" },
      { slot: 2, pillarId: "negocio-ia", kind: "original", hookPattern: "question", status: "written", title: "Cuanto cobrar" },
      { slot: 3, pillarId: "herramientas-ia", kind: "original", hookPattern: "mistake", status: "failed", reason: "el guion no paso las validaciones" },
    ],
    llm: { used: 5, limit: 40 },
    budgetExhausted: false,
    placeholdersLeft: 0,
    notify: { ok: true },
    ...over,
  };
}

describe("formatDailyReport", () => {
  it("lists date, outliers, slate lines and the LLM budget", () => {
    const text = formatDailyReport(report());
    expect(dailyTitle(report())).toBe("Motor de contenido - 2026-11-01");
    expect(text).toContain("Outliers de hoy: 2");
    expect(text).toContain("- @demo_creator_a x4.25");
    expect(text).toContain("- @demo_creator_b x2.1");
    expect(text).toContain("1. herramientas-ia | remix de @demo_creator_a | gancho list | Guion: Tres herramientas gratis");
    expect(text).toContain("2. negocio-ia | original | gancho question | Guion: Cuanto cobrar");
    expect(text).toContain("3. herramientas-ia | original | gancho mistake | Sin guion: el guion no paso las validaciones");
    expect(text).toContain("Llamadas al LLM hoy: 5 de 40");
    expect(text).not.toContain("Errores");
    expect(text.length).toBeLessThan(3500);
  });

  it("reports stage errors and the exhausted budget", () => {
    const r = report({
      stages: {
        radar: { ok: false, counts: { accountsScanned: 0 }, error: "no se pudo leer 1 cuenta(s): @x (boom)" },
        transcribe: { ok: true, counts: {} },
        classify: { ok: true, counts: {} },
        plan: { ok: true, counts: {} },
        scripts: { ok: true, counts: {} },
      },
      budgetExhausted: true,
      llm: { used: 40, limit: 40 },
    });
    const text = formatDailyReport(r);
    expect(text).toContain("Errores:");
    expect(text).toContain("- Radar: no se pudo leer 1 cuenta(s): @x (boom)");
    expect(text).toContain("Tope diario de llamadas agotado");
    expect(text).toContain("Llamadas al LLM hoy: 40 de 40");
  });

  it("says when scripts were skipped because the brand kit is incomplete", () => {
    const text = formatDailyReport(
      report({
        placeholdersLeft: 7,
        slate: [{ slot: 1, pillarId: "a", kind: "original", hookPattern: "list", status: "skipped", reason: "kit de marca incompleto" }],
      }),
    );
    expect(text).toContain("Guiones omitidos: el kit de marca tiene 7 marcadores sin completar");
    expect(text).toContain("Sin guion: kit de marca incompleto");
  });

  it("notes a historia.md that still has marks (skipped, not blocking)", () => {
    expect(formatDailyReport(report({ historiaPending: 2 }))).toContain("historia.md todavía tiene 2 marcadores");
    expect(formatDailyReport(report())).not.toContain("historia.md");
  });

  it("shows one line for the transcribe stage: counts, skip reason or nothing pending", () => {
    const withCounts = formatDailyReport(report());
    expect(withCounts).toContain("Transcripción: 2 de 2 videos transcritos");
    expect(withCounts).not.toContain("fallaron");

    const failed = formatDailyReport(
      report({ stages: { ...report().stages, transcribe: { ok: true, counts: { considered: 3, transcribed: 1, failed: 2 } } } }),
    );
    expect(failed).toContain("Transcripción: 1 de 3 videos transcritos, 2 fallaron");

    const skipped = formatDailyReport(
      report({
        stages: {
          ...report().stages,
          transcribe: { ok: true, counts: {}, note: "omitida: no hay transcriptor local (ver docs/transcripcion.md)" },
        },
      }),
    );
    expect(skipped).toContain("Transcripción: omitida: no hay transcriptor local (ver docs/transcripcion.md)");

    const none = formatDailyReport(
      report({ stages: { ...report().stages, transcribe: { ok: true, counts: { considered: 0, transcribed: 0, failed: 0 } } } }),
    );
    expect(none).toContain("Transcripción: ningún video pendiente");

    const broken = formatDailyReport(
      report({ stages: { ...report().stages, transcribe: { ok: false, counts: {}, error: "boom" } } }),
    );
    expect(broken).toContain("- Transcripción: boom");
  });

  it("adds one carousel line: written, existing, simulated and skipped", () => {
    const line = (carousel: DailyReport["carousel"]) => formatDailyReport(report({ carousel }));
    expect(line({ status: "written", pillarId: "herramientas-ia", title: "Automatiza lo repetitivo" })).toContain(
      "Carrusel: Automatiza lo repetitivo (herramientas-ia)",
    );
    expect(line({ status: "existing", pillarId: "herramientas-ia", title: "Automatiza lo repetitivo" })).toContain(
      "Carrusel: Automatiza lo repetitivo (herramientas-ia, ya estaba escrito)",
    );
    expect(line({ status: "written", pillarId: "herramientas-ia", title: "T", reason: "premium sin Chrome; se dibujó en claro" })).toContain(
      "Carrusel: T (herramientas-ia) · aviso: premium sin Chrome; se dibujó en claro",
    );
    expect(line({ status: "simulated", pillarId: "herramientas-ia" })).toContain("Carrusel: se escribiría uno (simulación)");
    expect(line({ status: "skipped", pillarId: "herramientas-ia", reason: "kit de marca incompleto" })).toContain(
      "Carrusel: sin carrusel (kit de marca incompleto)",
    );
    expect(formatDailyReport(report())).not.toContain("Carrusel:");
  });

  it("adds one 'mándame esta captura' line under the carousel line, only when the carousel asks for one", () => {
    const ask = "Captura del WhatsApp del agente de la pañalera mostrando el mejor precio";
    const withAsk = formatDailyReport(report({ carousel: { status: "written", pillarId: "p", title: "T", captureRequest: ask } })).split("\n");
    const at = withAsk.findIndex((l) => l.startsWith("Carrusel: T"));
    expect(withAsk[at + 1]).toBe(`Para que este carrusel quede mejor, mándame: ${ask}. Tapa nombres y teléfonos de tus clientes.`);
    expect(formatDailyReport(report({ carousel: { status: "existing", pillarId: "p", title: "T", captureRequest: ask } }))).toContain("mándame: ");
    expect(formatDailyReport(report({ carousel: { status: "written", pillarId: "p", title: "T" } }))).not.toContain("mándame");
    expect(formatDailyReport(report({ carousel: { status: "failed", pillarId: "p", reason: "x", captureRequest: ask } }))).not.toContain("mándame");
  });

  it("keeps the report under 3500 characters with a long carousel line", () => {
    const text = formatDailyReport(report({ carousel: { status: "failed", pillarId: "p", reason: "x".repeat(5000) } }));
    expect(text).toContain("Carrusel: sin carrusel");
    expect(text.length).toBeLessThan(3500);
  });

  it("handles an empty day", () => {
    const text = formatDailyReport(report({ outliers: [], slate: [] }));
    expect(text).toContain("Outliers de hoy: 0");
    expect(text).toContain("Plan de hoy: sin plan");
  });

  it("marks a dry run", () => {
    expect(formatDailyReport(report({ dryRun: true }))).toContain("SIMULACION");
  });

  it("stays under 3500 characters with many outliers and long messages", () => {
    const many = Array.from({ length: 80 }, (_, i) => ({ handle: `creator_with_a_long_handle_${i}`, x: 2 + i / 10 }));
    const slate = Array.from({ length: 12 }, (_, i) => ({
      slot: i + 1,
      pillarId: "herramientas-ia",
      kind: "original" as const,
      hookPattern: "list",
      status: "failed" as const,
      reason: "r".repeat(400),
    }));
    const long = "e".repeat(2000);
    const text = formatDailyReport(
      report({
        outliers: many,
        slate,
        stages: {
          radar: { ok: false, counts: {}, error: long },
          transcribe: { ok: false, counts: {}, error: long },
          classify: { ok: false, counts: {}, error: long },
          plan: { ok: false, counts: {}, error: long },
          scripts: { ok: false, counts: {}, error: long },
        },
      }),
    );
    expect(text.length).toBeLessThan(3500);
  });
});
