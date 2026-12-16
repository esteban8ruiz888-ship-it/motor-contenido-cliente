import type { Client } from "@libsql/client";
import { beforeEach, describe, expect, it } from "vitest";
import { addSnapshot, saveOutlier, setOutlierLabels, upsertAccount, upsertPost } from "../../src/db/repo.ts";
import { createFakeTranscriber } from "../../src/transcribe/fake.ts";
import { transcribeOutliers } from "../../src/transcribe/run.ts";
import type { Transcriber } from "../../src/transcribe/types.ts";
import { memDb } from "../runner/helpers.ts";

const NOW = new Date("2026-11-01T12:00:00Z");
const url = (id: string) => `https://scontent.cdninstagram.com/v/${id}.mp4`;

let db: Client;
let accountId: string;
let ownId: string;
beforeEach(async () => {
  db = await memDb();
  accountId = await upsertAccount(db, { platform: "instagram", handle: "rival", createdAt: 1 });
  ownId = await upsertAccount(db, { platform: "instagram", handle: "me", isOwn: true, createdAt: 1 });
});

async function seed(
  id: string,
  opts: {
    x?: number;
    videoUrl?: string | null;
    durationS?: number | null;
    transcript?: string | null;
    own?: boolean;
  } = {},
): Promise<string> {
  const postId = await upsertPost(db, {
    accountId: opts.own ? ownId : accountId,
    platform: "instagram",
    externalId: id,
    caption: `caption ${id}`,
    transcript: opts.transcript ?? null,
    videoUrl: opts.videoUrl === undefined ? url(id) : opts.videoUrl,
    publishedAt: 1,
    durationS: opts.durationS === undefined ? 30 : opts.durationS,
    firstSeenAt: 1,
  });
  await addSnapshot(db, { postId, capturedAt: 2, views: 1000, comments: 100 });
  await saveOutlier(db, {
    postId,
    x: opts.x ?? 3,
    ratios: { comments: 3 },
    floorsMet: true,
    isMeme: false,
    reason: "Outlier",
    baselineN: 10,
    scoredAt: 5,
  });
  return postId;
}

const transcriptOf = async (postId: string) =>
  (await db.execute({ sql: "SELECT transcript FROM posts WHERE id = ?", args: [postId] })).rows[0]?.transcript;

describe("transcribeOutliers", () => {
  it("transcribes by x descending and respects the limit", async () => {
    const low = await seed("low", { x: 2 });
    const high = await seed("high", { x: 9 });
    const mid = await seed("mid", { x: 5 });
    const calls: string[] = [];
    const transcriber: Transcriber = {
      name: "spy",
      async transcribe({ videoUrl }) {
        calls.push(videoUrl);
        return `texto de ${videoUrl}`;
      },
    };
    const r = await transcribeOutliers({ db, transcriber, now: NOW, limit: 2 });
    expect(calls).toEqual([url("high"), url("mid")]);
    expect(r).toEqual({ considered: 2, transcribed: 2, failed: [] });
    expect(await transcriptOf(high)).toBe(`texto de ${url("high")}`);
    expect(await transcriptOf(mid)).toBe(`texto de ${url("mid")}`);
    expect(await transcriptOf(low)).toBeNull();
  });

  it("passes maxSeconds (default 90) to the transcriber", async () => {
    await seed("a");
    const seen: number[] = [];
    const transcriber: Transcriber = {
      name: "spy",
      async transcribe({ maxSeconds }) {
        seen.push(maxSeconds);
        return "x";
      },
    };
    await transcribeOutliers({ db, transcriber, now: NOW });
    await transcribeOutliers({ db, transcriber, now: NOW, maxSeconds: 45 });
    expect(seen).toEqual([90]); // second run: already transcribed, nothing left
    await seed("b");
    await transcribeOutliers({ db, transcriber, now: NOW, maxSeconds: 45 });
    expect(seen).toEqual([90, 45]);
  });

  it("defaults the limit to 5", async () => {
    for (let i = 0; i < 8; i++) await seed(`p${i}`, { x: 10 - i });
    const transcriber = createFakeTranscriber(new Map(), "hola");
    const r = await transcribeOutliers({ db, transcriber, now: NOW });
    expect(r.considered).toBe(5);
    expect(r.transcribed).toBe(5);
  });

  it("skips posts without a video url, under 12 s, with no duration, already transcribed, and own posts", async () => {
    await seed("no-url", { videoUrl: null });
    await seed("short", { durationS: 11.9 });
    await seed("no-duration", { durationS: null });
    await seed("done", { transcript: "ya estaba" });
    await seed("mine", { own: true });
    const edge = await seed("edge", { durationS: 12 });
    const r = await transcribeOutliers({ db, transcriber: createFakeTranscriber(new Map(), "nuevo"), now: NOW });
    expect(r).toEqual({ considered: 1, transcribed: 1, failed: [] });
    expect(await transcriptOf(edge)).toBe("nuevo");
  });

  it("resets the labels of an already-classified outlier when it gets a transcript", async () => {
    const id = await seed("c", { x: 4 });
    await setOutlierLabels(db, id, { hookPattern: "other", format: "other", angle: "other", ctaType: "other" }, 99);
    await transcribeOutliers({ db, transcriber: createFakeTranscriber(new Map(), "hablado"), now: NOW });
    const row = (await db.execute({ sql: "SELECT * FROM outliers WHERE post_id = ?", args: [id] })).rows[0]!;
    expect(row.hook_pattern).toBeNull();
    expect(row.format).toBeNull();
    expect(row.angle).toBeNull();
    expect(row.cta_type).toBeNull();
    expect(row.classified_at).toBeNull();
  });

  it("does not touch the labels of an outlier whose transcription failed", async () => {
    const id = await seed("c", { x: 4 });
    await setOutlierLabels(db, id, { hookPattern: "list", format: "talking_head", angle: "a", ctaType: "follow" }, 99);
    const transcriber: Transcriber = {
      name: "bad",
      async transcribe() {
        throw new Error("ffmpeg murio");
      },
    };
    await transcribeOutliers({ db, transcriber, now: NOW });
    const row = (await db.execute({ sql: "SELECT hook_pattern, classified_at FROM outliers WHERE post_id = ?", args: [id] })).rows[0]!;
    expect(row.hook_pattern).toBe("list");
    expect(Number(row.classified_at)).toBe(99);
  });

  it("records a failure and keeps going with the rest", async () => {
    const bad = await seed("bad", { x: 9 });
    const good = await seed("good", { x: 5 });
    const transcriber: Transcriber = {
      name: "flaky",
      async transcribe({ videoUrl }) {
        if (videoUrl === url("bad")) throw new Error("ffmpeg terminó con código 1");
        return "bien";
      },
    };
    const r = await transcribeOutliers({ db, transcriber, now: NOW });
    expect(r.considered).toBe(2);
    expect(r.transcribed).toBe(1);
    expect(r.failed).toEqual([{ postId: bad, reason: "ffmpeg terminó con código 1" }]);
    expect(await transcriptOf(good)).toBe("bien");
    expect(await transcriptOf(bad)).toBeNull();
  });

  it("saves an empty transcript as an empty string so it is not retried", async () => {
    const id = await seed("silent");
    const first = await transcribeOutliers({ db, transcriber: createFakeTranscriber(new Map(), ""), now: NOW });
    expect(first.transcribed).toBe(1);
    expect(await transcriptOf(id)).toBe("");
    const second = await transcribeOutliers({ db, transcriber: createFakeTranscriber(new Map(), "x"), now: NOW });
    expect(second.considered).toBe(0);
  });

  it("uses the fake transcriber's map by url", async () => {
    const id = await seed("m");
    const transcriber = createFakeTranscriber(new Map([[url("m"), "del mapa"]]));
    await transcribeOutliers({ db, transcriber, now: NOW });
    expect(await transcriptOf(id)).toBe("del mapa");
  });

  it("returns zeros when nothing qualifies", async () => {
    expect(await transcribeOutliers({ db, transcriber: createFakeTranscriber(new Map()), now: NOW })).toEqual({
      considered: 0,
      transcribed: 0,
      failed: [],
    });
  });
});
