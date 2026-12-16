import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { loadBrandKit } from "../../src/brand/load.ts";
import { runDaily, type DailyOptions } from "../../src/daily/run.ts";
import { getCarouselByPlan, getPlanByDate, listCarousels } from "../../src/db/repo.ts";
import type { Notifier } from "../../src/notify/types.ts";
import { createFixtureProvider } from "../../src/providers/fixtures.ts";
import { seedAccounts } from "../../src/radar/seed.ts";
import { createFakeEngine } from "../../src/runner/fake-engine.ts";
import { createRunner } from "../../src/runner/runner.ts";
import { pickFormat } from "../../src/carousel/rotation.ts";
import type { Structure } from "../../src/carousel/schema.ts";
import { saveCarousel } from "../../src/db/repo.ts";
import { validCarouselFor, validCarouselNoGift as validCarousel } from "../carousel/helpers.ts";

/** The structure a carousel system prompt asks for, read from its order block. */
function askedStructure(system: string): Structure {
  if (system.includes("single image (an infographic")) return "infografia";
  if (system.includes("sales carousel aimed at the BUYER")) return "venta";
  if (system.includes("step-by-step tutorial")) return "paso_a_paso";
  if (system.includes("story of one business")) return "historia";
  if (system.includes("This carousel lists mistakes")) return "errores";
  if (system.includes("before/after comparison")) return "antes_despues";
  return "problema_solucion";
}

/** A valid answer, without format fields (the model never returns them), for the structure asked for. */
function answerFor(system: string) {
  const structure = askedStructure(system);
  const { structure: _s, ...answer } = validCarouselFor(structure);
  // The infografia is another post of the same day: its own topic, never the carousel's title again.
  return structure === "infografia" ? { ...answer, title: "Guía rápida de herramientas" } : answer;
}
import { GOOD } from "../classify/helpers.ts";
import { memDb } from "../runner/helpers.ts";
import { completeKit, validScriptForPrompt } from "../scripting/helpers.ts";

const FIX = join(import.meta.dirname, "..", "fixtures");
const NOW = new Date("2026-11-01T12:00:00Z");

const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((d) => rm(d, { recursive: true, force: true })));
});

async function setup(opts: { dailyCalls?: number; captureRequest?: string } = {}) {
  const db = await memDb();
  await seedAccounts(db, ["demo_creator_a", "demo_creator_b"], { platform: "instagram", isOwn: false });
  const engine = createFakeEngine((req) => {
    const keys = [...req.prompt.matchAll(/^### key: (.+)$/gm)].map((m) => m[1] as string);
    if (keys.length > 0) return { text: JSON.stringify(keys.map((key) => ({ key, ...GOOD }))), turns: 1 };
    if (req.system?.includes("You write Instagram carousels")) return { text: JSON.stringify({ ...answerFor(req.system), ...(opts.captureRequest && { captureRequest: opts.captureRequest }) }), turns: 1 };
    return { text: JSON.stringify(validScriptForPrompt(req.prompt)), turns: 1 };
  });
  const runner = createRunner({ db, engine, now: () => NOW, timeZone: "UTC", dailyCalls: opts.dailyCalls });
  const sent: { title: string; body: string }[] = [];
  const notifier: Notifier = {
    name: "recording",
    async send(m) {
      sent.push(m);
    },
  };
  const carouselOutRoot = await mkdtemp(join(tmpdir(), "daily-carousel-"));
  dirs.push(carouselOutRoot);
  const base: DailyOptions = {
    db,
    provider: createFixtureProvider(join(FIX, "apify")),
    runner,
    brand: await completeKit(),
    notifier,
    now: NOW,
    timeZone: "UTC",
    dailyCalls: opts.dailyCalls,
    carouselOutRoot,
  };
  return { db, engine, sent, base };
}

const carouselCalls = (engine: { requests: { system?: string }[] }) =>
  engine.requests.filter((r) => r.system?.includes("You write Instagram carousels")).length;

describe("runDaily carousel", () => {
  it("writes exactly one carousel for the first plan slot, attached to the plan", async () => {
    const { db, engine, sent, base } = await setup();
    const report = await runDaily(base);

    const plan = (await getPlanByDate(db, "2026-11-01"))!;
    const carousels = await listCarousels(db);
    expect(carousels).toHaveLength(1);
    expect(carousels[0]?.planId).toBe(plan.id);
    expect(carouselCalls(engine)).toBe(1);
    expect(report.carousel?.status).toBe("written");
    expect(report.carousel?.pillarId).toBe(plan.items[0]?.pillarId);
    expect(report.carousel?.title).toBe(validCarousel().title);
    expect(sent[0]?.body).toContain(`Carrusel: ${validCarousel().title}`);
  });

  it("passes the first slot's audience brief (scene, sales angle) to the carousel prompt", async () => {
    const { db, engine, base } = await setup();
    await runDaily(base);
    const first = (await getPlanByDate(db, "2026-11-01"))!.items[0]!;
    expect(first.audience).toBeDefined();
    const request = engine.requests.find((r) => r.system?.includes("You write Instagram carousels"))!;
    expect(request.prompt).toContain(`Audience for this script: ${first.audience} (`);
    expect(request.prompt).toContain(first.scene!);
    expect(request.system).toMatch(/business life first/i);
  });

  it("reports the capture the carousel asks for, on the first run and on a re-run", async () => {
    const ask = "Captura del WhatsApp del agente de la pañalera mostrando el mejor precio";
    const { sent, base } = await setup({ captureRequest: ask });
    const first = await runDaily(base);
    expect(first.carousel?.captureRequest).toBe(ask);
    expect(sent[0]?.body).toContain(`mándame: ${ask}. Tapa nombres y teléfonos de tus clientes.`);
    const again = await runDaily({ ...base, now: new Date(NOW.getTime() + 3_600_000) });
    expect(again.carousel?.status).toBe("existing");
    expect(again.carousel?.captureRequest).toBe(ask);
  });

  it("says nothing about captures when the carousel does not ask for one", async () => {
    const { sent, base } = await setup();
    const report = await runDaily(base);
    expect(report.carousel).not.toHaveProperty("captureRequest");
    expect(sent[0]?.body).not.toContain("mándame");
  });

  it("passes the first slot's source outlier when it is a remix", async () => {
    const { db, engine, base } = await setup();
    await runDaily(base);
    const plan = (await getPlanByDate(db, "2026-11-01"))!;
    const first = plan.items[0]!;
    const req = engine.requests.find((r) => r.system?.includes("You write Instagram carousels"))!;
    if (first.kind === "remix") expect(req.prompt).toContain("<caption>");
    else expect(req.prompt).not.toContain("<caption>");
  });

  it("is idempotent per day: a re-run writes no second carousel and makes no carousel call", async () => {
    const { db, engine, base } = await setup();
    await runDaily(base);
    const second = await runDaily({ ...base, now: new Date(NOW.getTime() + 3_600_000) });
    expect(await listCarousels(db)).toHaveLength(1);
    expect(carouselCalls(engine)).toBe(1);
    expect(second.carousel?.status).toBe("existing");
    const plan = (await getPlanByDate(db, "2026-11-01"))!;
    expect((await getCarouselByPlan(db, plan.id))?.title).toBe(validCarousel().title);
  });

  it("is skipped when the brand kit is not ready", async () => {
    const { db, engine, sent, base } = await setup();
    const brand = await loadBrandKit(join(FIX, "brand", "placeholders"));
    const report = await runDaily({ ...base, brand });
    expect(await listCarousels(db)).toHaveLength(0);
    expect(carouselCalls(engine)).toBe(0);
    expect(report.carousel?.status).toBe("skipped");
    expect(report.carousel?.reason).toContain("kit de marca incompleto");
    expect(sent[0]?.body).toContain("Carrusel: sin carrusel (kit de marca incompleto)");
  });

  it("is skipped when the daily budget is exhausted", async () => {
    const { db, base } = await setup({ dailyCalls: 0 });
    const report = await runDaily(base);
    expect(await listCarousels(db)).toHaveLength(0);
    expect(report.carousel?.status).toBe("skipped");
    expect(report.carousel?.reason).toContain("tope diario");
  });

  it("a failing carousel does not break the rest of the report", async () => {
    const { db, sent, base } = await setup();
    const brokenEngine = createFakeEngine((req) => {
      const keys = [...req.prompt.matchAll(/^### key: (.+)$/gm)].map((m) => m[1] as string);
      if (keys.length > 0) return { text: JSON.stringify(keys.map((key) => ({ key, ...GOOD }))), turns: 1 };
      if (req.system?.includes("You write Instagram carousels")) throw new Error("engine caido");
      return { text: JSON.stringify(validScriptForPrompt(req.prompt)), turns: 1 };
    });
    const runner = createRunner({ db, engine: brokenEngine, now: () => NOW, timeZone: "UTC" });
    const report = await runDaily({ ...base, runner });
    expect(report.carousel?.status).toBe("failed");
    expect(report.slate.every((l) => l.status === "written")).toBe(true);
    expect(sent[0]?.body).toContain("Carrusel: sin carrusel");
  });

  it("picks today's format from the date: the first carousel ever has no previous one", async () => {
    const { db, engine, base } = await setup();
    await runDaily(base);
    const expected = pickFormat("2026-11-01", null);
    const stored = JSON.parse((await listCarousels(db))[0]!.slidesJson);
    expect({ structure: stored.structure, style: stored.style }).toEqual(expected);
    const req = engine.requests.find((r) => r.system?.includes("You write Instagram carousels"))!;
    expect(askedStructure(req.system!)).toBe(expected.structure);
  });

  it("never repeats yesterday's structure nor style, reading them from the previous carousel", async () => {
    const { db, base } = await setup();
    const yesterday = pickFormat("2026-11-01", null);
    await saveCarousel(db, {
      title: "Ayer",
      slidesJson: JSON.stringify({ slides: [], pillar: "x", keyword: "CURSO", ...yesterday }),
      createdAt: NOW.getTime() - 86_400_000,
    });
    await runDaily(base);
    const today = (await listCarousels(db)).find((c) => c.title !== "Ayer")!;
    const stored = JSON.parse(today.slidesJson);
    expect(stored.structure).not.toBe(yesterday.structure);
    expect(stored.style).not.toBe(yesterday.style);
    expect({ structure: stored.structure, style: stored.style }).toEqual(pickFormat("2026-11-01", yesterday));
  });

  it("treats an old carousel without format as problema_solucion in claro", async () => {
    const { db, base } = await setup();
    await saveCarousel(db, { title: "Viejo", slidesJson: JSON.stringify({ slides: [], pillar: "x", keyword: "CURSO" }), createdAt: NOW.getTime() - 86_400_000 });
    await runDaily(base);
    const stored = JSON.parse((await listCarousels(db)).find((c) => c.title !== "Viejo")!.slidesJson);
    expect({ structure: stored.structure, style: stored.style }).toEqual(pickFormat("2026-11-01", { structure: "problema_solucion", style: "claro" }));
  });
});

describe("runDaily carrusel animado (opcional)", () => {
  it("sin animar (lo de siempre) no se llama nada y la línea no cambia", async () => {
    const { base } = await setup();
    const report = await runDaily(base);
    expect(report.carousel).not.toHaveProperty("animado");
  });
  it("con animar: se llama con el carrusel recién escrito y el reporte lo dice", async () => {
    const { db, sent, base } = await setup();
    const llamadas: { carouselId: string; outDir: string }[] = [];
    const report = await runDaily({ ...base, animar: async (a) => (llamadas.push(a), { hechas: 7, fijas: 1 }) });
    expect(llamadas).toHaveLength(1);
    expect(llamadas[0]!.carouselId).toBe((await listCarousels(db))[0]!.id);
    expect(report.carousel?.status).toBe("written");
    expect(report.carousel?.animado).toEqual({ hechas: 7, fijas: 1 });
    expect(sent[0]?.body).toContain("Carrusel animado: 7 láminas, 1 se queda fija");
  });
  it("si se acabó el tiempo, el reporte dice cuántas quedaron sin hacer y el carrusel sigue escrito (hallazgo 6)", async () => {
    const { sent, base } = await setup();
    const report = await runDaily({ ...base, animar: async () => ({ hechas: 3, fijas: 0, pendientes: 2 }) });
    expect(report.carousel?.status).toBe("written");
    expect(sent[0]?.body).toContain("Carrusel animado: 3 láminas; 2 quedaron sin hacer porque se acabó el tiempo (termínalas con pnpm carousel --animar)");
  });
  it("si la animación falla o lanza, el carrusel sigue escrito y el reporte dice por qué", async () => {
    const { sent, base } = await setup();
    const report = await runDaily({ ...base, animar: async () => ({ hechas: 0, fijas: 0, error: "todavía no tienes un estilo de video" }) });
    expect(report.carousel?.status).toBe("written");
    expect(sent[0]?.body).toContain("Carrusel animado: no se hizo (todavía no tienes un estilo de video)");
    const { base: b2 } = await setup();
    const r2 = await runDaily({ ...b2, animar: async () => { throw new Error("HyperFrames se cayó"); } });
    expect(r2.carousel?.status).toBe("written");
    expect(r2.carousel?.animado?.error).toBe("HyperFrames se cayó");
  });
  it("en la simulación nunca se llama, ni para un carrusel que ya estaba", async () => {
    const { base } = await setup();
    let n = 0;
    const animar = async () => (n++, { hechas: 1, fijas: 0 });
    await runDaily({ ...base, dryRunner: createRunner({ db: base.db, engine: createFakeEngine(() => ({ text: "{}", turns: 1 })), now: () => NOW, timeZone: "UTC", dryRun: true }), animar });
    expect(n).toBe(0);
  });
});

describe("runDaily infografia (Mondays and Thursdays)", () => {
  const MONDAY = new Date("2026-11-02T12:00:00Z");
  const TUESDAY = new Date("2026-11-03T12:00:00Z");
  const isInfo = (slidesJson: string) => JSON.parse(slidesJson).structure === "infografia";

  it("on a Monday writes one extra infografia, without a plan, drawn in premium, and reports it", async () => {
    const { db, sent, base } = await setup();
    const report = await runDaily({ ...base, now: MONDAY, infografia: true });
    const rows = await listCarousels(db);
    expect(rows).toHaveLength(2);
    const info = rows.find((r) => isInfo(r.slidesJson))!;
    expect(info.planId).toBeNull();
    expect(JSON.parse(info.slidesJson)).toMatchObject({ structure: "infografia", style: "premium" });
    expect(JSON.parse(info.slidesJson).slides).toHaveLength(1);
    expect(report.infographic?.status).toBe("written");
    expect(sent[0]?.body).toContain("Infografía:");
  });

  it("does nothing on other days, or when the option is off", async () => {
    const tuesday = await setup();
    await runDaily({ ...tuesday.base, now: TUESDAY, infografia: true });
    expect((await listCarousels(tuesday.db)).some((r) => isInfo(r.slidesJson))).toBe(false);
    const off = await setup();
    const report = await runDaily({ ...off.base, now: MONDAY });
    expect((await listCarousels(off.db)).some((r) => isInfo(r.slidesJson))).toBe(false);
    expect(report.infographic).toBeUndefined();
  });

  it("is idempotent per day", async () => {
    const { db, base } = await setup();
    await runDaily({ ...base, now: MONDAY, infografia: true });
    const again = await runDaily({ ...base, now: new Date(MONDAY.getTime() + 3_600_000), infografia: true });
    expect((await listCarousels(db)).filter((r) => isInfo(r.slidesJson))).toHaveLength(1);
    expect(again.infographic?.status).toBe("existing");
  });

  it("the next day's rotation ignores the infografia and reads the last real carousel", async () => {
    const { db, base } = await setup();
    const yesterday = { structure: "historia", style: "noche" } as const;
    await saveCarousel(db, { title: "Ayer", slidesJson: JSON.stringify({ slides: [], ...yesterday }), createdAt: NOW.getTime() - 86_400_000 });
    await saveCarousel(db, { title: "Info", slidesJson: JSON.stringify({ slides: [], structure: "infografia", style: "premium" }), createdAt: NOW.getTime() - 3_600_000 });
    await runDaily(base);
    const today = (await listCarousels(db)).find((c) => c.title !== "Ayer" && c.title !== "Info")!;
    expect(JSON.parse(today.slidesJson)).toMatchObject(pickFormat("2026-11-01", yesterday));
  });
});
