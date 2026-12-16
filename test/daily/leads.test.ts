import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { REPORT_MAX_CHARS, formatDailyReport, type DailyReport } from "../../src/daily/report.ts";
import { runDaily } from "../../src/daily/run.ts";
import { listLeads, upsertAccount, upsertPost } from "../../src/db/repo.ts";
import type { MetricsProvider, OwnComment } from "../../src/metrics/types.ts";
import { createFixtureProvider } from "../../src/providers/fixtures.ts";
import { createFakeEngine } from "../../src/runner/fake-engine.ts";
import { createRunner } from "../../src/runner/runner.ts";
import { GOOD } from "../classify/helpers.ts";
import { memDb } from "../runner/helpers.ts";
import { completeKit, validScriptForPrompt } from "../scripting/helpers.ts";

function report(over: Partial<DailyReport> = {}): DailyReport {
  const ok = { ok: true, counts: {} };
  return {
    date: "2026-11-17",
    dryRun: false,
    stages: { radar: ok, transcribe: ok, classify: ok, plan: ok, scripts: ok },
    outliers: [],
    slate: [],
    llm: null,
    budgetExhausted: false,
    placeholdersLeft: 0,
    notify: { ok: true },
    ...over,
  };
}

const lead = (i: number, username = `user${i}`, keyword = "PH") => ({
  username,
  keyword,
  postUrl: `https://www.instagram.com/p/POST${i}/`,
});

describe("daily report: leads section", () => {
  it("lists each new lead as '@username comentó KEYWORD en <url>' with a reminder to message them", () => {
    const text = formatDailyReport(report({ leads: { newLeads: [lead(1, "ana", "PH"), lead(2, "luis", "SOFTWARE")] } }));
    expect(text).toContain("Leads nuevos: 2");
    expect(text).toContain("@ana comentó PH en https://www.instagram.com/p/POST1/");
    expect(text).toContain("@luis comentó SOFTWARE en https://www.instagram.com/p/POST2/");
    expect(text).toMatch(/mensaje directo/i);
    expect(text).not.toMatch(/y \d+ más\n.*y \d+ más/s);
  });

  it("caps the list at 20 lines and adds a 'y N más' line", () => {
    const leads = Array.from({ length: 27 }, (_, i) => lead(i));
    const text = formatDailyReport(report({ leads: { newLeads: leads } }));
    expect(text).toContain("Leads nuevos: 27");
    expect(text.match(/comentó PH en/g)).toHaveLength(20);
    expect(text).toContain("y 7 más");
    expect(text).toContain("@user19 comentó");
    expect(text).not.toContain("@user20 comentó");
  });

  it("does not add 'y N más' for exactly 20", () => {
    const text = formatDailyReport(report({ leads: { newLeads: Array.from({ length: 20 }, (_, i) => lead(i)) } }));
    expect(text).not.toContain(" más");
  });

  it("shows zero leads without a reminder, and a short error line when comments could not be read", () => {
    const none = formatDailyReport(report({ leads: { newLeads: [] } }));
    expect(none).toContain("Leads nuevos: 0");
    expect(none).not.toMatch(/mensaje directo/i);
    const failed = formatDailyReport(report({ leads: { newLeads: [], error: "HTTP 500" } }));
    expect(failed).toContain("Leads: no se pudieron leer los comentarios (HTTP 500)");
  });

  it("omits the section when lead capture did not run", () => {
    expect(formatDailyReport(report())).not.toContain("Leads");
  });

  it("stays under 3500 characters with 20 long leads plus a very long rest of the report", () => {
    const leads = Array.from({ length: 60 }, (_, i) => ({
      username: "u".repeat(30),
      keyword: "SOFTWARE",
      postUrl: `https://www.instagram.com/reel/${"x".repeat(60)}${i}/`,
    }));
    const long = "e".repeat(2000);
    const text = formatDailyReport(
      report({
        leads: { newLeads: leads },
        outliers: Array.from({ length: 50 }, (_, i) => ({ handle: `creator_${i}`, x: 3 })),
        stages: {
          radar: { ok: false, counts: {}, error: long },
          transcribe: { ok: false, counts: {}, error: long },
          classify: { ok: false, counts: {}, error: long },
          plan: { ok: false, counts: {}, error: long },
          scripts: { ok: false, counts: {}, error: long },
        },
      }),
    );
    expect(text.length).toBeLessThan(REPORT_MAX_CHARS);
    // The leads come first, so truncation eats the less important tail, not the leads.
    expect(text.match(/comentó SOFTWARE en/g)).toHaveLength(20);
    expect(text).toContain("y 40 más");
  });
});

describe("runDaily with lead capture", () => {
  const NOW = new Date("2026-11-17T12:00:00Z");
  const FIX = join(import.meta.dirname, "..", "fixtures");

  async function setup(metrics?: MetricsProvider) {
    const db = await memDb();
    const accountId = await upsertAccount(db, { platform: "instagram", handle: "mybrand", isOwn: true, createdAt: 1 });
    await upsertPost(db, { accountId, platform: "instagram", externalId: "P1", url: "https://ig/p/P1", publishedAt: 10, firstSeenAt: 10 });
    const engine = createFakeEngine((req) => {
      const keys = [...req.prompt.matchAll(/^### key: (.+)$/gm)].map((m) => m[1] as string);
      if (keys.length > 0) return { text: JSON.stringify(keys.map((key) => ({ key, ...GOOD }))), turns: 1 };
      return { text: JSON.stringify(validScriptForPrompt(req.prompt)), turns: 1 };
    });
    const sent: { title: string; body: string }[] = [];
    const base = {
      db,
      provider: createFixtureProvider(join(FIX, "apify")),
      runner: createRunner({ db, engine, now: () => NOW, timeZone: "UTC" }),
      brand: await completeKit(),
      notifier: { name: "rec", send: async (m: { title: string; body: string }) => void sent.push(m) },
      now: NOW,
      timeZone: "UTC",
      ...(metrics ? { leads: { provider: metrics, ownHandle: "mybrand" } } : {}),
    };
    return { db, base, sent };
  }

  const comments = (list: OwnComment[]): MetricsProvider => ({
    name: "fake",
    fetchOwnPosts: async () => [],
    fetchComments: async () => list,
  });
  const at = new Date("2026-11-16T10:00:00Z");

  it("captures leads and puts them in the notification", async () => {
    const { db, base, sent } = await setup(comments([{ id: "k1", text: "CURSO please", username: "ana", timestamp: at }]));
    const rep = await runDaily(base);
    expect(rep.leads?.newLeads).toEqual([{ username: "ana", keyword: "CURSO", postUrl: "https://ig/p/P1" }]);
    expect(await listLeads(db)).toHaveLength(1);
    expect(sent[0]?.body).toContain("@ana comentó CURSO en https://ig/p/P1");
  });

  it("changes nothing when no metrics provider is configured", async () => {
    const { db, base, sent } = await setup();
    const rep = await runDaily(base);
    expect(rep.leads).toBeUndefined();
    expect(await listLeads(db)).toHaveLength(0);
    expect(sent[0]?.body).not.toContain("Leads");
  });

  it("reports a failing lead capture without failing the run", async () => {
    const boom: MetricsProvider = {
      name: "fake",
      fetchOwnPosts: async () => [],
      fetchComments: async () => {
        throw new Error("HTTP 500");
      },
    };
    const { base, sent } = await setup(boom);
    const rep = await runDaily(base);
    expect(rep.stages.radar.ok).toBe(true);
    expect(rep.notify.ok).toBe(true);
    expect(sent[0]?.body).toContain("Leads: no se pudieron leer los comentarios");
  });

  it("stays quiet when the provider does not support comments", async () => {
    const { base, sent } = await setup({ name: "csv", fetchOwnPosts: async () => [] });
    const rep = await runDaily(base);
    expect(rep.leads).toBeUndefined();
    expect(sent[0]?.body).not.toContain("Leads");
  });
});
