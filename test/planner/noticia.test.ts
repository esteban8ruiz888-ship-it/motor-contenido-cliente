import { describe, expect, it } from "vitest";
import type { Audience, Pillar, SalesAngle } from "../../src/brand/load.ts";
import { briefOf, MIX_KINDS, MIX_LABELS_ES, type NewsBrief } from "../../src/planner/brief.ts";
import { planSlate, type OutlierCandidate } from "../../src/planner/plan.ts";
import { planDay } from "../../src/planner/run.ts";
import { NEUTRAL_WEIGHTS } from "../../src/planner/weights.ts";
import { getPlanByDate } from "../../src/db/repo.ts";
import { memDb } from "../runner/helpers.ts";

const pillar = (id: string, stage: Pillar["stage"] = "consideration"): Pillar => ({ id, name: id, stage, audience: "a", promise: "p", angles: ["x"] });
const PILLARS = [pillar("herramientas-ia", "awareness"), pillar("automatizacion"), pillar("ia-propiedad-horizontal"), pillar("software-a-la-medida", "conversion"), pillar("construir-con-ia", "awareness")];
const audience = (id: string): Audience => ({ id, name: id, who: "q", scenes: ["s1", "s2", "s3"].map((s) => `${s} ${id}`), desires: ["d"], objections: ["o1", "o2"], voice: "v" });
const AUDIENCES = [audience("pequeno-negocio"), audience("empresa"), audience("administrador-ph")];
const ANGLES: SalesAngle[] = ["dolor", "deseo", "plata", "objecion", "caso-real"].map((id) => ({ id, description: id }));
const candidate = (n: number): OutlierCandidate => ({ postId: `post-${n}`, handle: `c${n}`, x: 2 + n, hookPattern: "number_first", format: "talking_head", angle: "tool_demo", ctaType: "follow" });

export const NEWS: NewsBrief = {
  itemId: "news-1",
  title: "Introducing workspace agents in ChatGPT",
  url: "https://openai.com/index/workspace-agents",
  source: "OpenAI",
  summary: "Agents that answer customers across your tools.",
  why: "Tu negocio puede responder clientes sin estar pegado al celular.",
  angle: "Un agente que contesta mientras atiendes la tienda.",
  when: "ayer",
};

const base = (seed: string, over: Record<string, unknown> = {}) => ({
  date: "2026-11-21",
  seed,
  slots: 5,
  pillars: PILLARS,
  candidates: [1, 2, 3, 4, 5].map(candidate),
  weights: NEUTRAL_WEIGHTS,
  recentPillarIds: [],
  pillarCountsThisWeek: {},
  audiences: AUDIENCES,
  salesAngles: ANGLES,
  proof: ["Caso: pañalera con agente de WhatsApp", "8 años construyendo software"],
  ...over,
});

describe("noticia mix kind", () => {
  it("is a mix kind labelled 'Noticia del día'", () => {
    expect(MIX_KINDS).toContain("noticia");
    expect(MIX_LABELS_ES.noticia).toBe("Noticia del día");
  });

  it("replaces exactly one remix slot when there is a news pick, keeping every other slot as it was", () => {
    for (const seed of ["a", "b", "c", "d", "e", "f"]) {
      const without = planSlate(base(seed));
      const withNews = planSlate(base(seed, { news: NEWS }));
      expect(withNews.items.map((i) => i.mix)).toEqual(["historia", "remix", "tip", "noticia", "historia"]);
      const changed = withNews.items.filter((item, i) => JSON.stringify(item) !== JSON.stringify(without.items[i]));
      expect(changed.map((i) => i.slot)).toEqual([4]);
      const n = withNews.items[3]!;
      expect(n).toMatchObject({ kind: "original", mix: "noticia", videoStyle: "quick", angle: "news", growthCta: "send", news: NEWS, proofFocus: { none: true } });
      expect(n.sourcePostId).toBeUndefined();
      expect(n.scene).toBeUndefined();
      expect(n.why).toContain("noticia");
    }
  });

  it("without a remix in the day there is nothing to replace", () => {
    const { items, notes } = planSlate(base("x", { slots: 1, news: NEWS }));
    expect(items.map((i) => i.mix)).toEqual(["historia"]);
    expect(notes.join(" ")).toMatch(/noticia/i);
  });

  it("briefOf carries the news item to the script writer", () => {
    const n = planSlate(base("a", { news: NEWS })).items[3]!;
    expect(briefOf(n).news).toEqual(NEWS);
    expect(briefOf(n).mix).toBe("noticia");
  });

  it("planDay passes the pick through and the stored plan keeps it", async () => {
    const db = await memDb();
    const res = await planDay({
      db,
      brand: { pillars: PILLARS, audiences: AUDIENCES, salesAngles: ANGLES, proof: [] },
      now: new Date("2026-11-21T12:00:00Z"),
      timeZone: "UTC",
      news: NEWS,
    });
    expect(res.plan.items.some((i) => i.mix === "noticia")).toBe(true);
    const stored = await getPlanByDate(db, "2026-11-21");
    expect(stored?.items.find((i) => i.mix === "noticia")?.news).toEqual(NEWS);
  });
});
