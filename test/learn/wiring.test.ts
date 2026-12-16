import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { runDaily } from "../../src/daily/run.ts";
import { getPlanByDate, saveLearnedWeights } from "../../src/db/repo.ts";
import { createFixtureProvider } from "../../src/providers/fixtures.ts";
import { seedAccounts } from "../../src/radar/seed.ts";
import { createFakeEngine } from "../../src/runner/fake-engine.ts";
import { createRunner } from "../../src/runner/runner.ts";
import { GOOD } from "../classify/helpers.ts";
import { memDb } from "../runner/helpers.ts";
import { completeKit, validScript } from "../scripting/helpers.ts";

const FIX = join(import.meta.dirname, "..", "fixtures");
const NOW = new Date("2026-11-01T12:00:00Z");

async function run(withWeights: boolean) {
  const db = await memDb();
  await seedAccounts(db, ["demo_creator_a", "demo_creator_b"], { platform: "instagram", isOwn: false });
  if (withWeights) {
    await saveLearnedWeights(db, {
      computedAt: NOW.getTime() - 1000,
      ownPosts: 20,
      ownShare: 1,
      weights: { hook_pattern: { [GOOD.hook_pattern]: 1.8 } },
      reportMd: "# test",
    });
  }
  const engine = createFakeEngine((req) => {
    const keys = [...req.prompt.matchAll(/^### key: (.+)$/gm)].map((m) => m[1] as string);
    if (keys.length > 0) return { text: JSON.stringify(keys.map((key) => ({ key, ...GOOD }))), turns: 1 };
    return { text: JSON.stringify(validScript()), turns: 1 };
  });
  const runner = createRunner({ db, engine, now: () => NOW, timeZone: "UTC" });
  await runDaily({
    db,
    provider: createFixtureProvider(join(FIX, "apify")),
    runner,
    brand: await completeKit(),
    notifier: { name: "n", send: async () => {} },
    now: NOW,
    timeZone: "UTC",
  });
  return (await getPlanByDate(db, "2026-11-01"))?.items.map((i) => i.why).join("\n") ?? "";
}

describe("runDaily uses the latest learned weights", () => {
  it("applies them to the plan when present", async () => {
    expect(await run(true)).toContain("weight 1.8");
  });
  it("uses neutral weights otherwise", async () => {
    const why = await run(false);
    expect(why).not.toContain("weight 1.8");
    expect(why).toContain("weight 1");
  });
});
