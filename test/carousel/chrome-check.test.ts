import { chmod, readFile, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { Resvg } from "@resvg/resvg-js";
import { describe, expect, it } from "vitest";
import { chromeScreenshot, pngProblem } from "../../src/carousel/chrome.ts";
import { useTempDirs } from "./helpers.ts";

const tmp = useTempDirs();

const gradientPng = (w: number, h: number): Buffer =>
  Buffer.from(
    new Resvg(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><defs><linearGradient id="g"><stop offset="0" stop-color="#111"/><stop offset="1" stop-color="#358"/></linearGradient></defs><rect width="${w}" height="${h}" fill="url(#g)"/></svg>`).render().asPng(),
  );
const flatPng = (): Buffer => Buffer.from(new Resvg(`<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1350"><rect width="1080" height="1350" fill="#fff"/></svg>`).render().asPng());

/** A fake Chrome: copies `src` to the --screenshot path (and records its profile dir), optionally hanging with a child. */
async function fakeChrome(dir: string, opts: { src?: string; hang?: boolean }): Promise<string> {
  const bin = join(dir, "fake-chrome.sh");
  const lines = [
    "#!/bin/sh",
    `for a in "$@"; do case "$a" in --screenshot=*) out="\${a#--screenshot=}";; --user-data-dir=*) echo "\${a#--user-data-dir=}" > "${join(dir, "profile.txt")}";; esac; done`,
    ...(opts.hang ? [`sleep 30 & echo $! > "${join(dir, "child.pid")}"`, "wait"] : []),
    ...(opts.src ? [`cp "${opts.src}" "$out"`] : []),
  ];
  await writeFile(bin, lines.join("\n") + "\n");
  await chmod(bin, 0o755);
  return bin;
}

describe("pngProblem", () => {
  it("accepts a detailed 1080x1350 PNG, refuses other sizes, flat images and non-PNGs", () => {
    expect(pngProblem(gradientPng(1080, 1350))).toBeNull();
    expect(pngProblem(gradientPng(800, 600))).toMatch(/800x600/);
    expect(pngProblem(flatPng())).toMatch(/vac|plana|color/i);
    expect(pngProblem(Buffer.from("not a png at all, really not"))).toMatch(/PNG/);
  });
});

describe("chromeScreenshot checks the PNG", () => {
  it("resolves for a real-looking 1080x1350 PNG and removes its temp profile", async () => {
    const dir = await tmp();
    const src = join(dir, "src.png");
    await writeFile(src, gradientPng(1080, 1350));
    const shot = chromeScreenshot({ path: await fakeChrome(dir, { src }), timeoutMs: 5000 });
    await shot(join(dir, "a.html"), join(dir, "a.png"));
    const profile = (await readFile(join(dir, "profile.txt"), "utf8")).trim();
    expect(existsSync(profile)).toBe(false);
  });

  it("rejects a PNG of the wrong size or a single flat colour, so the fallback draws it", async () => {
    const dir = await tmp();
    for (const [name, png] of [["wrong.png", gradientPng(800, 600)], ["flat.png", flatPng()]] as const) {
      const src = join(dir, name);
      await writeFile(src, png);
      const shot = chromeScreenshot({ path: await fakeChrome(dir, { src }), timeoutMs: 5000 });
      await expect(shot(join(dir, "a.html"), join(dir, `out-${name}`))).rejects.toThrow();
    }
  });

  it("on timeout kills the whole process group (children too) and removes the temp profile", async () => {
    const dir = await tmp();
    const shot = chromeScreenshot({ path: await fakeChrome(dir, { hang: true }), timeoutMs: 400 });
    await expect(shot(join(dir, "a.html"), join(dir, "a.png"))).rejects.toThrow();
    const pid = Number((await readFile(join(dir, "child.pid"), "utf8")).trim());
    await new Promise((r) => setTimeout(r, 100));
    expect(() => process.kill(pid, 0)).toThrow();
    const profile = (await readFile(join(dir, "profile.txt"), "utf8")).trim();
    expect(existsSync(profile)).toBe(false);
  });
});
