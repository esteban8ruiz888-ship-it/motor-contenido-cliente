import { describe, expect, it } from "vitest";
import { createCsvProvider, parseMetricsCsv } from "../../src/metrics/csv.ts";

const FIXTURE = new URL("../fixtures/own-metrics.csv", import.meta.url).pathname;
const HEADER = "external_id,url,published_at,kind,duration_s,views,likes,comments,shares,saves,reach,caption";

describe("parseMetricsCsv", () => {
  it("parses the fixture: good rows and bad rows with line numbers", async () => {
    const { readFileSync } = await import("node:fs");
    const { posts, badRows } = parseMetricsCsv(readFileSync(FIXTURE, "utf8"));
    expect(posts.map((p) => p.externalId)).toEqual(["own-1", "own-2"]);
    expect(badRows.map((b) => b.line)).toEqual([4, 5, 6]);
    expect(badRows[0]?.reason).toMatch(/external_id/);
    expect(badRows[1]?.reason).toMatch(/published_at/);
    expect(badRows[2]?.reason).toMatch(/likes/);
  });

  it("handles quoted commas and escaped quotes", async () => {
    const { readFileSync } = await import("node:fs");
    const { posts } = parseMetricsCsv(readFileSync(FIXTURE, "utf8"));
    expect(posts[0]?.caption).toBe("Automatizá esto, sin código, en 5 minutos");
    expect(posts[1]?.caption).toBe('Dijo "nunca" y lo hizo');
  });

  it("maps numbers and leaves blank numeric cells undefined", async () => {
    const { readFileSync } = await import("node:fs");
    const { posts } = parseMetricsCsv(readFileSync(FIXTURE, "utf8"));
    expect(posts[0]).toMatchObject({
      kind: "reel",
      durationS: 31.5,
      views: 5200,
      likes: 310,
      comments: 14,
      shares: 22,
      saves: 40,
      reach: 4100,
    });
    expect(posts[0]?.publishedAt.toISOString()).toBe("2026-11-01T10:00:00.000Z");
    const second = posts[1]!;
    expect(second.views).toBeUndefined();
    expect(second.durationS).toBeUndefined();
    expect(second.shares).toBeUndefined();
    expect(second.reach).toBeUndefined();
    expect(second.likes).toBe(120);
    expect("views" in second).toBe(false);
  });

  it("supports newlines inside quoted fields and CRLF endings, counting physical lines", () => {
    const text = `${HEADER}\r\na,u,2026-11-01T10:00:00Z,image,,,1,,,,,"linea1\nlinea2"\r\nb,u,bad,image,,,,,,,,x\r\n`;
    const { posts, badRows } = parseMetricsCsv(text);
    expect(posts).toHaveLength(1);
    expect(posts[0]?.caption).toBe("linea1\nlinea2");
    expect(badRows).toEqual([{ line: 4, reason: expect.stringMatching(/published_at/) }]);
  });

  it("rejects an unknown kind and negative numbers", () => {
    const { posts, badRows } = parseMetricsCsv(
      `${HEADER}\na,u,2026-11-01T10:00:00Z,story,,,,,,,,x\nb,u,2026-11-01T10:00:00Z,reel,,-5,,,,,,x\n`,
    );
    expect(posts).toHaveLength(0);
    expect(badRows.map((b) => b.line)).toEqual([2, 3]);
  });

  it("accepts columns in any order and ignores unknown ones", () => {
    const { posts } = parseMetricsCsv("kind,external_id,extra,published_at,url,caption\nreel,z,q,2026-11-01T10:00:00Z,u,hola\n");
    expect(posts[0]).toMatchObject({ externalId: "z", kind: "reel", caption: "hola" });
  });

  it("reports a missing required header as a bad row on line 1", () => {
    const { posts, badRows } = parseMetricsCsv("foo,bar\n1,2\n");
    expect(posts).toHaveLength(0);
    expect(badRows[0]?.line).toBe(1);
  });

  it("returns nothing for empty text", () => {
    expect(parseMetricsCsv("")).toEqual({ posts: [], badRows: [] });
  });
});

describe("createCsvProvider", () => {
  it("reads the file, applies the limit and exposes bad rows", async () => {
    const provider = createCsvProvider(FIXTURE);
    const posts = await provider.fetchOwnPosts({ limit: 1 });
    expect(provider.name).toBe("csv");
    expect(posts).toHaveLength(1);
    expect(provider.badRows?.map((b) => b.line)).toEqual([4, 5, 6]);
  });

  it("fails clearly when the file does not exist", async () => {
    await expect(createCsvProvider("/nonexistent/x.csv").fetchOwnPosts({ limit: 5 })).rejects.toThrow(/x\.csv/);
  });
});
