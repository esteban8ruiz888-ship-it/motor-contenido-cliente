import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Client } from "@libsql/client";
import type { Pillar } from "../../src/brand/load.ts";
import { openDb } from "../../src/db/client.ts";
import { migrate } from "../../src/db/migrate.ts";
import {
  getPlanByDate,
  saveOutlier,
  saveScript,
  setOutlierLabels,
  upsertAccount,
  upsertPost,
} from "../../src/db/repo.ts";
import { localDate, planDay } from "../../src/planner/run.ts";

const pillar = (id: string): Pillar => ({
  id,
  name: id,
  stage: "awareness",
  audience: "a",
  promise: "p",
  angles: ["x"],
});
const brand = { pillars: [pillar("alpha"), pillar("beta")] };
const audienceOf = (id: string) => ({
  id, name: id, who: "w", scenes: [`${id} escena 1`, `${id} escena 2`, `${id} escena 3`], desires: ["d"], objections: ["o"], voice: "v",
});
const audienceBrand = {
  pillars: [pillar("herramientas-ia"), pillar("ia-propiedad-horizontal"), pillar("construir-con-ia")],
  audiences: [audienceOf("pequeno-negocio"), audienceOf("empresa"), audienceOf("administrador-ph")],
  salesAngles: ["dolor", "deseo", "plata", "objecion", "caso-real"].map((id) => ({ id, description: id })),
};

const NOW = new Date("2026-11-15T15:00:00.000Z");
const DAY = 86_400_000;

let db: Client;
let accountId: string;
beforeEach(async () => {
  db = openDb(":memory:");
  await migrate(db);
  accountId = await upsertAccount(db, { platform: "instagram", handle: "creator", createdAt: 1 });
});
afterEach(() => {
  db.close();
});

async function addOutlier(externalId: string, scoredAt: number, opts: { classified?: boolean } = {}) {
  const postId = await upsertPost(db, {
    accountId,
    platform: "instagram",
    externalId,
    publishedAt: scoredAt - DAY,
    firstSeenAt: scoredAt,
  });
  await saveOutlier(db, {
    postId,
    x: 3.5,
    ratios: { comments: 3.5 },
    floorsMet: true,
    isMeme: false,
    reason: "Outlier: x=3.5 is at or above the threshold of 2, floors met.",
    baselineN: 10,
    scoredAt,
  });
  if (opts.classified ?? true) {
    await setOutlierLabels(
      db,
      postId,
      { hookPattern: "contrarian", format: "talking_head", angle: "opinion", ctaType: "follow" },
      scoredAt,
    );
  }
  return postId;
}

const plan = (now = NOW, extra: Record<string, unknown> = {}) =>
  planDay({ db, brand, now, timeZone: "UTC", ...extra });

describe("localDate", () => {
  it("respects the time zone around midnight", () => {
    const now = new Date("2026-11-15T02:30:00.000Z");
    expect(localDate(now, "UTC")).toBe("2026-11-15");
    expect(localDate(now, "America/Argentina/Buenos_Aires")).toBe("2026-11-14");
    expect(localDate(now, "Asia/Tokyo")).toBe("2026-11-15");
  });

  it("plans for the local date", async () => {
    const now = new Date("2026-11-15T02:30:00.000Z");
    const { plan: p } = await planDay({ db, brand, now, timeZone: "America/Argentina/Buenos_Aires" });
    expect(p.date).toBe("2026-11-14");
    expect(p.seed).toBe("2026-11-14");
  });
});

describe("planDay", () => {
  it("creates and saves a plan", async () => {
    const res = await plan();
    expect(res.created).toBe(true);
    expect(res.plan.items).toHaveLength(3);
    const stored = await getPlanByDate(db, "2026-11-15");
    expect(stored?.items).toEqual(res.plan.items);
  });

  it("is idempotent for the same date", async () => {
    const first = await plan();
    await addOutlier("late", NOW.getTime() - DAY);
    const second = await plan(new Date(NOW.getTime() + 3_600_000));
    expect(second.created).toBe(false);
    expect(second.plan).toEqual(first.plan);
    const n = Number((await db.execute("SELECT COUNT(*) AS n FROM plans")).rows[0]?.n);
    expect(n).toBe(1);
  });

  it("remixes classified outliers from the last 14 days only", async () => {
    const fresh = await addOutlier("fresh", NOW.getTime() - 2 * DAY);
    await addOutlier("old", NOW.getTime() - 20 * DAY);
    await addOutlier("raw", NOW.getTime() - DAY, { classified: false });
    const { plan: p } = await plan(NOW, { explore: 0 });
    const sources = p.items.filter((i) => i.kind === "remix").map((i) => i.sourcePostId);
    expect(sources).toEqual([fresh]);
  });

  it("excludes outliers already used by a script", async () => {
    const used = await addOutlier("used", NOW.getTime() - DAY);
    await saveScript(db, { sourcePostId: used, title: "t", bodyMd: "b", createdAt: NOW.getTime() });
    const { plan: p } = await plan();
    expect(p.items.every((i) => i.sourcePostId !== used)).toBe(true);
    expect(p.items.every((i) => i.kind === "original")).toBe(true);
    expect(p.notes.length).toBeGreaterThan(0);
  });

  it("uses the last 7 days of plans for pillar rotation", async () => {
    await db.execute({
      sql: "INSERT INTO plans (id, date, seed, items_json, created_at) VALUES (?, ?, ?, ?, ?)",
      args: [
        "p1",
        "2026-11-14",
        "2026-11-14",
        JSON.stringify({ items: [{ slot: 1, pillarId: "alpha", kind: "original", hookPattern: "list", format: "talking_head", angle: "opinion", why: "w" }], notes: [] }),
        1,
      ],
    });
    const { plan: p } = await plan(NOW, { explore: 0 });
    expect(p.items[0]?.pillarId).toBe("beta");
  });

  it("with audiences, stores the mix brief on the plan and reads it back", async () => {
    const { plan: p } = await planDay({ db, brand: audienceBrand, now: NOW, timeZone: "UTC", slots: 5 });
    // No outliers in this db: the remix slots become customer stories.
    expect(p.items.map((i) => i.mix)).toEqual(["historia", "historia", "tip", "historia", "historia"]);
    expect(p.items.every((i) => i.audience && i.salesAngle)).toBe(true);
    const stored = await getPlanByDate(db, "2026-11-15");
    expect(stored?.items).toEqual(p.items);
  });

  it("does not reuse a scene from the last 7 days of plans", async () => {
    const recent = audienceBrand.audiences.flatMap((a) => a.scenes.slice(0, 1));
    await db.execute({
      sql: "INSERT INTO plans (id, date, seed, items_json, created_at) VALUES (?, ?, ?, ?, ?)",
      args: [
        "p-scenes", "2026-11-12", "2026-11-12",
        JSON.stringify({ items: recent.map((scene, i) => ({ slot: i + 1, pillarId: "herramientas-ia", kind: "original", hookPattern: "list", format: "talking_head", angle: "opinion", scene, why: "w" })), notes: [] }),
        1,
      ],
    });
    const { plan: p } = await planDay({ db, brand: audienceBrand, now: NOW, timeZone: "UTC", slots: 5 });
    for (const it of p.items) if (it.scene) expect(recent).not.toContain(it.scene);
    // A scene from 8+ days ago is fair game again.
    expect(p.items.some((i) => i.scene)).toBe(true);
  });
});

describe("planDay proof focus and offer keyword", () => {
  it("stores each slot's proof focus and offer keyword and reads them back", async () => {
    const proof = ["Caso uno: algo.", "5 años y 40 proyectos.", "Caso dos: otra cosa."];
    const offers = [{ id: "agente-ph", name: "PH", type: "saas" as const, cta: "comment_keyword" as const, keyword: "PH", link: "" }, { id: "agentes-a-la-medida", name: "A", type: "servicio" as const, cta: "comment_keyword" as const, keyword: "AGENTE", link: "" }];
    const { plan } = await planDay({ db, brand: { ...audienceBrand, proof, offers }, offerByPillar: { "ia-propiedad-horizontal": "agente-ph" }, now: NOW, timeZone: "America/Bogota" });
    const stored = await getPlanByDate(db, plan.date);
    expect(stored!.items.every((i) => i.proofFocus !== undefined)).toBe(true);
    expect(stored!.items.filter((i) => i.proofFocus && "index" in i.proofFocus)).toHaveLength(2);
    expect(stored!.items.some((i) => i.offerKeyword !== undefined)).toBe(true);
  });
});
