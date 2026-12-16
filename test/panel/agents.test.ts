import type { Client } from "@libsql/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  addSnapshot,
  getActivityStats,
  latestRunsByTask,
  saveCarousel,
  saveKeywordLead,
  saveLearnedWeights,
  saveOutlier,
  savePlan,
  saveScript,
  setOutlierLabels,
  setPostTranscript,
  upsertAccount,
  upsertPost,
  type ActivityStats,
  type TaskRuns,
} from "../../src/db/repo.ts";
import { agentStatus, buildAgentCards, formatLocalTime, relativeTime, type AgentCard } from "../../src/panel/agents.ts";
import { startOfDayMs } from "../../src/runner/budget.ts";
import { memDb } from "../runner/helpers.ts";

const H = 3_600_000;
const NOW = new Date("2026-11-15T15:00:00Z"); // 10:00 in Bogota
const NOW_MS = NOW.getTime();
const TZ = "America/Bogota";
const NO_RUNS: TaskRuns = { lastRunAt: null, lastOkAt: null, lastFailAt: null };

function stats(over: Partial<ActivityStats> = {}): ActivityStats {
  return {
    scoring: { lastAt: null, today: 0, postsSeenToday: 0 },
    transcripts: { lastAt: null, today: 0 },
    classification: { lastAt: null, today: 0 },
    plans: { lastAt: null },
    scripts: { lastAt: null, today: 0 },
    carousels: { lastAt: null, today: 0 },
    leads: { lastAt: null, today: 0 },
    metrics: { lastSnapshotAt: null, snapshotsToday: 0, lastWeightsAt: null, weightsToday: 0 },
    ...over,
  };
}

const noRuns = { classify: NO_RUNS, write_script: NO_RUNS, write_carousel: NO_RUNS };

function cards(over: { stats?: Partial<ActivityStats>; runs?: Partial<Record<"classify" | "write_script" | "write_carousel", TaskRuns>>; planSlots?: number | null } = {}): Map<string, AgentCard> {
  const list = buildAgentCards({
    stats: stats(over.stats),
    runs: { ...noRuns, ...over.runs },
    planSlots: over.planSlots ?? null,
    nowMs: NOW_MS,
    timeZone: TZ,
  });
  return new Map(list.map((c) => [c.id, c]));
}

describe("relativeTime", () => {
  it.each([
    [0, "hace un momento"],
    [59_000, "hace un momento"],
    [60_000, "hace 1 min"],
    [59 * 60_000, "hace 59 min"],
    [H, "hace 1 h"],
    [2 * H, "hace 2 h"],
    [2.9 * H, "hace 2 h"],
    [23.99 * H, "hace 23 h"],
    [24 * H, "hace 1 d"],
    [49 * H, "hace 2 d"],
    [-5 * 60_000, "hace un momento"],
  ])("%i ms ago reads %s", (ago, expected) => {
    expect(relativeTime(NOW_MS - ago, NOW_MS)).toBe(expected);
  });
});

describe("formatLocalTime", () => {
  it("shows the wall clock of the given time zone", () => {
    expect(formatLocalTime(NOW_MS, "America/Bogota")).toBe("2026-11-15 10:00");
    expect(formatLocalTime(Date.parse("2026-11-16T04:30:00Z"), "America/Bogota")).toBe("2026-11-15 23:30");
  });
});

describe("agentStatus", () => {
  it("is idle when there is no activity yet", () => {
    expect(agentStatus({ lastAt: null, runs: NO_RUNS, nowMs: NOW_MS })).toBe("idle");
  });

  it("is ok with activity in the last 26 hours, right up to the limit", () => {
    expect(agentStatus({ lastAt: NOW_MS - 2 * H, runs: NO_RUNS, nowMs: NOW_MS })).toBe("ok");
    expect(agentStatus({ lastAt: NOW_MS - 26 * H, runs: NO_RUNS, nowMs: NOW_MS })).toBe("ok");
    expect(agentStatus({ lastAt: NOW_MS - 26 * H - 1, runs: NO_RUNS, nowMs: NOW_MS })).toBe("stale");
    expect(agentStatus({ lastAt: NOW_MS - 3 * 24 * H, runs: NO_RUNS, nowMs: NOW_MS })).toBe("stale");
  });

  it("is failed when the latest run failed and no success came after it", () => {
    const runs: TaskRuns = { lastRunAt: NOW_MS - H, lastFailAt: NOW_MS - H, lastOkAt: null };
    expect(agentStatus({ lastAt: NOW_MS - H, runs, nowMs: NOW_MS })).toBe("failed");
    const afterOk: TaskRuns = { lastRunAt: NOW_MS - H, lastFailAt: NOW_MS - H, lastOkAt: NOW_MS - 5 * H };
    expect(agentStatus({ lastAt: NOW_MS - H, runs: afterOk, nowMs: NOW_MS })).toBe("failed");
  });

  it("goes back to ok when a success comes after the failure", () => {
    const runs: TaskRuns = { lastRunAt: NOW_MS - H, lastFailAt: NOW_MS - 3 * H, lastOkAt: NOW_MS - H };
    expect(agentStatus({ lastAt: NOW_MS - H, runs, nowMs: NOW_MS })).toBe("ok");
  });

  it("failed wins even with no other activity", () => {
    const runs: TaskRuns = { lastRunAt: NOW_MS - 40 * H, lastFailAt: NOW_MS - 40 * H, lastOkAt: null };
    expect(agentStatus({ lastAt: null, runs, nowMs: NOW_MS })).toBe("failed");
  });
});

describe("buildAgentCards", () => {
  it("lists the eight agents in order, all idle with nothing recorded", () => {
    const m = cards();
    expect([...m.keys()]).toEqual(["investigador", "oido", "clasificador", "estratega", "guionista", "disenador", "cazador", "analista"]);
    expect([...m.values()].map((c) => c.name)).toEqual(["Investigador", "Oído", "Clasificador", "Estratega", "Guionista", "Diseñador", "Cazador", "Analista"]);
    for (const c of m.values()) {
      expect(c.status).toBe("idle");
      expect(c.lastRelative).toBeNull();
      expect(c.role.length).toBeGreaterThan(10);
    }
  });

  it("shows the relative and the local time of the last activity", () => {
    const c = cards({ stats: { scripts: { lastAt: NOW_MS - 2 * H, today: 3 } } }).get("guionista")!;
    expect(c.status).toBe("ok");
    expect(c.lastRelative).toBe("hace 2 h");
    expect(c.lastLocal).toBe("2026-11-15 08:00");
    expect(c.countText).toContain("3");
  });

  it("counts today's plan slots for the Estratega", () => {
    expect(cards({ planSlots: 4, stats: { plans: { lastAt: NOW_MS - H } } }).get("estratega")!.countText).toContain("4");
    expect(cards().get("estratega")!.countText).toMatch(/sin plan/i);
  });

  it("combines outliers scored and posts seen for the Investigador", () => {
    const c = cards({ stats: { scoring: { lastAt: NOW_MS - H, today: 5, postsSeenToday: 17 } } }).get("investigador")!;
    expect(c.countText).toContain("5");
    expect(c.countText).toContain("17");
  });

  it("uses the latest of own snapshot and learned weights for the Analista", () => {
    const c = cards({ stats: { metrics: { lastSnapshotAt: NOW_MS - 30 * H, snapshotsToday: 0, lastWeightsAt: NOW_MS - 2 * H, weightsToday: 1 } } }).get("analista")!;
    expect(c.lastRelative).toBe("hace 2 h");
    expect(c.status).toBe("ok");
  });

  it("counts the Claude runs as activity for the agents that call Claude", () => {
    const c = cards({ runs: { classify: { lastRunAt: NOW_MS - H, lastOkAt: NOW_MS - H, lastFailAt: null } } }).get("clasificador")!;
    expect(c.status).toBe("ok");
    expect(c.lastRelative).toBe("hace 1 h");
  });

  it.each([
    ["clasificador", "classify"],
    ["guionista", "write_script"],
    ["disenador", "write_carousel"],
  ] as const)("%s turns red when its %s run failed and green again after a later success", (id, task) => {
    const failed: TaskRuns = { lastRunAt: NOW_MS - 2 * H, lastFailAt: NOW_MS - 2 * H, lastOkAt: null };
    expect(cards({ runs: { [task]: failed } }).get(id)!.status).toBe("failed");
    const recovered: TaskRuns = { lastRunAt: NOW_MS - H, lastFailAt: NOW_MS - 2 * H, lastOkAt: NOW_MS - H };
    expect(cards({ runs: { [task]: recovered } }).get(id)!.status).toBe("ok");
  });

  it("does not let one agent's failure leak into another", () => {
    const m = cards({ runs: { write_script: { lastRunAt: NOW_MS - H, lastFailAt: NOW_MS - H, lastOkAt: null } } });
    expect(m.get("guionista")!.status).toBe("failed");
    expect(m.get("clasificador")!.status).toBe("idle");
    expect(m.get("disenador")!.status).toBe("idle");
  });
});

describe("getActivityStats and latestRunsByTask", () => {
  let db: Client;
  const dayStart = startOfDayMs(NOW, TZ);

  async function run(task: string, ok: boolean, at: number, cacheHit = false): Promise<void> {
    await db.execute({
      sql: "INSERT INTO llm_runs (id, task, model, cache_hit, items, turns, ok, error, created_at) VALUES (?, ?, 'm', ?, 1, 1, ?, ?, ?)",
      args: [`${task}-${at}-${ok}`, task, cacheHit ? 1 : 0, ok ? 1 : 0, ok ? null : "boom", at],
    });
  }

  beforeEach(async () => {
    db = await memDb();
  });
  afterEach(() => db.close());

  it("is all empty on a fresh database", async () => {
    expect(await getActivityStats(db, dayStart)).toEqual(stats());
    expect(await latestRunsByTask(db)).toEqual(noRuns);
  });

  it("counts today's rows and reports the latest timestamps", async () => {
    const rival = await upsertAccount(db, { platform: "instagram", handle: "rival", createdAt: 1 });
    const mine = await upsertAccount(db, { platform: "instagram", handle: "yo", isOwn: true, createdAt: 1 });
    const post = (accountId: string, externalId: string, firstSeenAt: number) =>
      upsertPost(db, { accountId, platform: "instagram", externalId, url: null, caption: "c", publishedAt: firstSeenAt, firstSeenAt });
    const todayPost = await post(rival, "p1", NOW_MS - 2 * H);
    const oldPost = await post(rival, "p2", dayStart - 3 * H);
    const myPost = await post(mine, "own", NOW_MS - 3 * H);

    await addSnapshot(db, { postId: todayPost, capturedAt: NOW_MS - 2 * H, views: 1 });
    await addSnapshot(db, { postId: myPost, capturedAt: NOW_MS - 90 * 60_000, views: 1 });
    await addSnapshot(db, { postId: myPost, capturedAt: dayStart - H, views: 1 });
    for (const [postId, scoredAt] of [[todayPost, NOW_MS - H], [oldPost, dayStart - 5 * H]] as const) {
      await saveOutlier(db, { postId, x: 3, ratios: {}, floorsMet: true, isMeme: false, reason: "r", baselineN: 5, scoredAt });
    }
    await setOutlierLabels(db, todayPost, { hookPattern: "a", format: "b", angle: "c", ctaType: "d" }, NOW_MS - 30 * 60_000);
    await setPostTranscript(db, todayPost, "texto");

    await saveScript(db, { title: "hoy", bodyMd: "x", createdAt: NOW_MS - 4 * H });
    await saveScript(db, { title: "ayer", bodyMd: "x", createdAt: dayStart - 4 * H });
    await saveCarousel(db, { title: "c", slidesJson: "[]", createdAt: NOW_MS - 5 * H });
    await savePlan(db, {
      date: "2026-11-15",
      seed: "s",
      createdAt: NOW_MS - 6 * H,
      notes: [],
      items: [{ slot: 1, pillarId: "p", kind: "original", hookPattern: "h", format: "f", angle: "a", why: "w" }],
    });
    await saveKeywordLead(db, { commentId: "c1", postId: myPost, keyword: "PH", offerId: null, username: "u", commentedAt: NOW_MS - 7 * H, firstSeenAt: NOW_MS - 7 * H });
    await saveKeywordLead(db, { commentId: "c2", postId: myPost, keyword: "PH", offerId: null, username: "v", commentedAt: dayStart - 7 * H, firstSeenAt: dayStart - 7 * H });
    await saveLearnedWeights(db, { computedAt: NOW_MS - 8 * H, ownPosts: 3, ownShare: 0.5, weights: {}, reportMd: "r" });

    expect(await getActivityStats(db, dayStart)).toEqual({
      scoring: { lastAt: NOW_MS - H, today: 1, postsSeenToday: 1 },
      transcripts: { lastAt: NOW_MS - H, today: 1 },
      classification: { lastAt: NOW_MS - 30 * 60_000, today: 1 },
      plans: { lastAt: NOW_MS - 6 * H },
      scripts: { lastAt: NOW_MS - 4 * H, today: 1 },
      carousels: { lastAt: NOW_MS - 5 * H, today: 1 },
      leads: { lastAt: NOW_MS - 7 * H, today: 1 },
      metrics: { lastSnapshotAt: NOW_MS - 90 * 60_000, snapshotsToday: 1, lastWeightsAt: NOW_MS - 8 * H, weightsToday: 1 },
    });
  });

  it("summarizes the runs of each Claude task, success and failure apart", async () => {
    await run("classify", false, 100);
    await run("classify", true, 200);
    await run("classify", false, 300);
    await run("write_script", true, 50, true);
    await run("post_mortem", false, 999);
    expect(await latestRunsByTask(db)).toEqual({
      classify: { lastRunAt: 300, lastOkAt: 200, lastFailAt: 300 },
      write_script: { lastRunAt: 50, lastOkAt: 50, lastFailAt: null },
      write_carousel: NO_RUNS,
    });
  });
});
