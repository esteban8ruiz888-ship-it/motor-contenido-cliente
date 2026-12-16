import { describe, expect, it } from "vitest";
import { createFakeEngine } from "../../src/runner/fake-engine.ts";
import { createRunner } from "../../src/runner/runner.ts";
import { buildScriptRequest } from "../../src/scripting/prompt.ts";
import { writeScript } from "../../src/scripting/write.ts";
import { memDb } from "../runner/helpers.ts";
import { completeKit, NOW, sentencesOf, validScript } from "./helpers.ts";

const brief = { hookPattern: "mistake", format: "talking_head", angle: "myth_busting", awareness: "unaware", videoStyle: "story" } as const;

describe("script prompt with a brief", () => {
  it("names hook pattern, angle, awareness, style, plain-language rule and story narrative", async () => {
    const brand = await completeKit();
    const { prompt, system } = buildScriptRequest(brand, brand.pillars[0]!, null, brief);
    expect(prompt).toContain("hook pattern: mistake");
    expect(prompt).toContain("angle: myth_busting");
    expect(prompt).toContain("awareness level: unaware");
    expect(prompt).toContain("never with \"IA\" or \"agente\"");
    expect(prompt).toContain("video style: story");
    expect(prompt).toMatch(/character.*tension.*turn.*result.*lesson/is);
    expect(system).toContain("30 to 50 seconds");
    expect(system).toMatch(/not technical/i);
    expect(system).toContain("API");
  });

  it("keeps the old prompt (default durations, plain-language rule still there) without a brief", async () => {
    const brand = await completeKit();
    const { prompt, system } = buildScriptRequest(brand, brand.pillars[0]!);
    expect(prompt).not.toContain("awareness level");
    expect(system).toContain("20 to 50 seconds");
    expect(system).toMatch(/not technical/i);
  });
});

describe("writeScript with a brief", () => {
  async function run(videoStyle: "quick" | "story", script = validScript()) {
    const db = await memDb();
    const engine = createFakeEngine(() => ({ text: JSON.stringify(script), turns: 1 }));
    const runner = createRunner({ db, engine, now: () => NOW, timeZone: "UTC" });
    const res = await writeScript({ db, runner, brand: await completeKit(), now: NOW, pillar: "herramientas-ia", brief: { ...brief, videoStyle } });
    return { res, engine };
  }

  it("sends the brief to the writer", async () => {
    const { engine } = await run("story");
    expect(engine.requests[0]?.prompt).toContain("video style: story");
  });

  it("checks duration with the style bounds: the default valid script is too short for story, a longer one too long for quick", async () => {
    const story = await run("story");
    expect(story.res.ok).toBe(false);
    if (!story.res.ok) expect(story.res.errors.map((e) => e.code)).toContain("too_short");
    const quick = await run("quick", validScript({ cta: `${sentencesOf(36, "ven")} Comenta CURSO.` }));
    expect(quick.res.ok).toBe(false);
    if (!quick.res.ok) expect(quick.res.errors.map((e) => e.code)).toContain("too_long");
  });
});
