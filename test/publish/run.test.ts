import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Client } from "@libsql/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { getScript, saveCarousel, saveScript } from "../../src/db/repo.ts";
import type { ObjectStorage } from "../../src/publish/r2.ts";
import { PublishError, type InstagramPublisher, type PublishResult } from "../../src/publish/instagram-publish.ts";
import { beginPublication, executeCarousel, executeReel, publishCarouselNow, publishReelNow, publishStoryNow, type PublishDeps } from "../../src/publish/run.ts";
import { latestPublication, claimPublication } from "../../src/publish/store.ts";
import { memDb } from "../runner/helpers.ts";

const NOW = new Date("2026-11-19T12:00:00Z");
let db: Client;
let dir: string;

beforeEach(async () => {
  db = await memDb();
  dir = await mkdtemp(join(tmpdir(), "pub-"));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const TOKEN = "EAAB-token-never-logged";
const noSleep = async (): Promise<void> => {};

function fakes(opts: { publishError?: Error; result?: PublishResult; progressTicks?: number; putDelayMs?: number } = {}) {
  const events: string[] = [];
  const logs: string[] = [];
  const objects = new Map<string, string>();
  const puts: { key: string; size: number }[] = [];
  const clock = { ms: NOW.getTime() };
  const storage: ObjectStorage = {
    async put(key, file, type) {
      events.push(`put:${key}:${type}`);
      puts.push({ key, size: file.size });
      if (opts.putDelayMs) {
        clock.ms += 6 * 60_000; // the upload takes longer than the stale-heartbeat window
        await new Promise((r) => setTimeout(r, opts.putDelayMs));
      }
      objects.set(key, file.path);
    },
    presignGet(key, ttl) {
      events.push(`presign:${key}:${ttl}`);
      return `https://r2.example/b/${key}?X-Amz-Signature=sig`;
    },
    async delete(key) {
      events.push(`delete:${key}`);
      objects.delete(key);
    },
  };
  const publisher: InstagramPublisher = {
    async publishReel(i, hooks) {
      events.push(`ig:reel:${i.videoUrl}`);
      if (i.coverUrl) events.push(`ig:cover:${i.coverUrl}`);
      for (let t = 0; t < (opts.progressTicks ?? 0); t++) {
        clock.ms += 60_000;
        await hooks?.onProgress?.();
      }
      await hooks?.onContainerReady?.("C1");
      if (opts.publishError) throw opts.publishError;
      return opts.result ?? { mediaId: "M1", permalink: "https://www.instagram.com/reel/a/" };
    },
    async publishCarousel(i, hooks) {
      events.push(`ig:carousel:${i.imageUrls.length}`);
      await hooks?.onContainerReady?.("C2");
      if (opts.publishError) throw opts.publishError;
      return { mediaId: "M2", permalink: null };
    },
    async publishImage(i, hooks) {
      events.push(`ig:image:${i.imageUrl}:${i.caption}`);
      await hooks?.onContainerReady?.("C4");
      if (opts.publishError) throw opts.publishError;
      return { mediaId: "M4", permalink: null };
    },
    async publishStory(i, hooks) {
      events.push(`ig:story:${i.imageUrl ? `image:${i.imageUrl}` : `video:${i.videoUrl}`}`);
      await hooks?.onContainerReady?.("C3");
      if (opts.publishError) throw opts.publishError;
      return { mediaId: "M3", permalink: null };
    },
  };
  const converted: string[] = [];
  const deps: PublishDeps = {
    db,
    storage,
    publisher,
    convertToJpeg: async (src, dest) => {
      converted.push(src);
      await writeFile(dest, `jpeg-of-${src.split("/").pop()}`);
    },
    now: () => new Date(clock.ms),
    sleep: noSleep,
    log: (m) => void logs.push(m),
    heartbeatEveryMs: 10,
    ownHandle: "mybrand",
    newKey: (() => {
      let n = 0;
      return () => `key${++n}`;
    })(),
  };
  return { deps, events, objects, converted, logs, puts, clock };
}

async function seedScript(): Promise<string> {
  return saveScript(db, { title: "T", bodyMd: "b", createdAt: NOW.getTime() });
}

describe("publishReelNow", () => {
  it("uploads, presigns for at most an hour, publishes, deletes and records success", async () => {
    const f = fakes();
    const video = join(dir, "FINAL.mp4");
    await writeFile(video, "bytes");
    const id = await seedScript();
    const r = await publishReelNow(f.deps, { scriptId: id, videoPath: video, caption: "Hola #ia" });
    expect(r.status).toBe("published");
    expect(f.events[0]).toBe("put:key1.mp4:video/mp4");
    expect(f.events[1]).toMatch(/^presign:key1\.mp4:3600$/);
    expect(f.events[2]).toContain("ig:reel:https://r2.example/b/key1.mp4?");
    expect(f.events.at(-1)).toBe("delete:key1.mp4");
    expect(f.objects.size).toBe(0);
    expect(await latestPublication(db, "reel", id)).toMatchObject({ status: "published", igMediaId: "M1", permalink: "https://www.instagram.com/reel/a/" });
  });

  it("uploads the cover like the video, passes its URL and deletes both", async () => {
    const f = fakes();
    const video = join(dir, "FINAL.mp4");
    const cover = join(dir, "PORTADA.jpg");
    await writeFile(video, "bytes");
    await writeFile(cover, "jpg");
    const id = await seedScript();
    const r = await publishReelNow(f.deps, { scriptId: id, videoPath: video, coverPath: cover, caption: "x" });
    expect(r.status).toBe("published");
    expect(f.events).toContain("put:key2.jpg:image/jpeg");
    expect(f.events.some((e) => e.startsWith("ig:cover:https://r2.example/b/key2.jpg?"))).toBe(true);
    expect(f.events).toContain("delete:key1.mp4");
    expect(f.events).toContain("delete:key2.jpg");
    expect(f.objects.size).toBe(0);
  });

  it("publishes without a cover exactly as before", async () => {
    const f = fakes();
    const video = join(dir, "FINAL.mp4");
    await writeFile(video, "bytes");
    const id = await seedScript();
    await publishReelNow(f.deps, { scriptId: id, videoPath: video, caption: "x" });
    expect(f.events.some((e) => e.startsWith("ig:cover:"))).toBe(false);
    expect(f.puts.length).toBe(1);
  });

  it("links the media id to the script so metrics attribution can use it", async () => {
    const f = fakes();
    const video = join(dir, "FINAL.mp4");
    await writeFile(video, "bytes");
    const id = await seedScript();
    await publishReelNow(f.deps, { scriptId: id, videoPath: video, caption: "x" });
    const script = await getScript(db, id);
    expect(script?.status).toBe("published");
    expect(script?.publishedPostId).not.toBeNull();
    const post = await db.execute({ sql: "SELECT external_id, url FROM posts WHERE id = ?", args: [script!.publishedPostId] });
    expect(post.rows[0]).toMatchObject({ external_id: "M1", url: "https://www.instagram.com/reel/a/" });
  });

  it("deletes the object and records the failure when Instagram fails", async () => {
    const f = fakes({ publishError: new PublishError("processing_error", "Instagram no pudo procesar el video (ERROR).") });
    const video = join(dir, "FINAL.mp4");
    await writeFile(video, "bytes");
    const id = await seedScript();
    const r = await publishReelNow(f.deps, { scriptId: id, videoPath: video, caption: "x" });
    expect(r.status).toBe("failed");
    expect(f.events.at(-1)).toBe("delete:key1.mp4");
    expect(f.objects.size).toBe(0);
    const row = await latestPublication(db, "reel", id);
    expect(row).toMatchObject({ status: "failed" });
    expect(row?.error).toContain("no pudo procesar");
    expect(row?.error).not.toContain("X-Amz-Signature");
    expect((await getScript(db, id))?.status).toBe("draft");
  });

  it("deletes the object when the upload itself fails, and never calls Instagram", async () => {
    const f = fakes();
    f.deps.storage.put = async () => {
      throw new Error("R2 PUT falló con HTTP 500.");
    };
    const video = join(dir, "FINAL.mp4");
    await writeFile(video, "bytes");
    const id = await seedScript();
    const r = await publishReelNow(f.deps, { scriptId: id, videoPath: video, caption: "x" });
    expect(r.status).toBe("failed");
    expect(f.events.some((e) => e.startsWith("ig:"))).toBe(false);
    expect(f.events).toContain("delete:key1.mp4");
  });

  it("still ends published when the cleanup delete fails", async () => {
    const f = fakes();
    f.deps.storage.delete = async () => {
      throw new Error("R2 DELETE falló");
    };
    const video = join(dir, "FINAL.mp4");
    await writeFile(video, "bytes");
    const id = await seedScript();
    expect((await publishReelNow(f.deps, { scriptId: id, videoPath: video, caption: "x" })).status).toBe("published");
  });

  it("validates the caption before uploading or locking anything", async () => {
    const f = fakes();
    const video = join(dir, "FINAL.mp4");
    await writeFile(video, "bytes");
    const err = await publishReelNow(f.deps, { scriptId: "s", videoPath: video, caption: "a".repeat(2201) }).catch((e: unknown) => e);
    expect((err as PublishError).code).toBe("invalid");
    expect(f.events).toEqual([]);
    expect(await latestPublication(db, "reel", "s")).toBeNull();
  });

  it("refuses to publish the same script twice (published, or a duplicate request)", async () => {
    const f = fakes();
    const video = join(dir, "FINAL.mp4");
    await writeFile(video, "bytes");
    const id = await seedScript();
    await publishReelNow(f.deps, { scriptId: id, videoPath: video, caption: "x" });
    const again = await publishReelNow(f.deps, { scriptId: id, videoPath: video, caption: "x" }).catch((e: unknown) => e);
    expect((again as PublishError).code).toBe("busy");
    expect(f.events.filter((e) => e.startsWith("ig:"))).toHaveLength(1);
  });

  it("lets only one of two concurrent requests through", async () => {
    const f = fakes();
    const video = join(dir, "FINAL.mp4");
    await writeFile(video, "bytes");
    const id = await seedScript();
    const results = await Promise.allSettled([
      publishReelNow(f.deps, { scriptId: id, videoPath: video, caption: "x" }),
      publishReelNow(f.deps, { scriptId: id, videoPath: video, caption: "x" }),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(f.events.filter((e) => e.startsWith("ig:"))).toHaveLength(1);
  });

  it("allows a retry after a failure", async () => {
    const f = fakes({ publishError: new PublishError("timeout", "tarda") });
    const video = join(dir, "FINAL.mp4");
    await writeFile(video, "bytes");
    const id = await seedScript();
    expect((await publishReelNow(f.deps, { scriptId: id, videoPath: video, caption: "x" })).status).toBe("failed");
    const ok = fakes();
    expect((await publishReelNow({ ...ok.deps, db }, { scriptId: id, videoPath: video, caption: "x" })).status).toBe("published");
  });
});

describe("publishCarouselNow", () => {
  async function slides(n: number): Promise<string[]> {
    const out = join(dir, "slides");
    await mkdir(out, { recursive: true });
    const paths: string[] = [];
    for (let i = 1; i <= n; i++) {
      const p = join(out, `slide-${String(i).padStart(2, "0")}.png`);
      await writeFile(p, `png${i}`);
      paths.push(p);
    }
    return paths;
  }

  it("converts every PNG to JPEG in order, uploads each, publishes and cleans up all objects", async () => {
    const f = fakes();
    const paths = await slides(3);
    const id = await saveCarousel(db, { title: "C", slidesJson: "{}", createdAt: NOW.getTime() });
    const r = await publishCarouselNow(f.deps, { carouselId: id, pngPaths: paths, caption: "Cap" });
    expect(r.status).toBe("published");
    expect(f.converted).toEqual(paths);
    expect(f.events.filter((e) => e.startsWith("put:"))).toEqual(["put:key1.jpg:image/jpeg", "put:key2.jpg:image/jpeg", "put:key3.jpg:image/jpeg"]);
    expect(f.events).toContain("ig:carousel:3");
    expect(f.events.filter((e) => e.startsWith("delete:")).sort()).toEqual(["delete:key1.jpg", "delete:key2.jpg", "delete:key3.jpg"]);
    expect(f.objects.size).toBe(0);
    expect(await latestPublication(db, "carousel", id)).toMatchObject({ status: "published", igMediaId: "M2" });
    const c = await db.execute({ sql: "SELECT status FROM carousels WHERE id = ?", args: [id] });
    expect(c.rows[0]?.status).toBe("published");
  });

  it("deletes the images that were already uploaded when a later step fails", async () => {
    const f = fakes();
    let n = 0;
    const original = f.deps.storage.put;
    f.deps.storage.put = async (k, b, t) => {
      if (++n === 3) throw new Error("R2 PUT falló con HTTP 500.");
      return original(k, b, t);
    };
    const paths = await slides(4);
    const id = await saveCarousel(db, { title: "C", slidesJson: "{}", createdAt: NOW.getTime() });
    const r = await publishCarouselNow(f.deps, { carouselId: id, pngPaths: paths, caption: "Cap" });
    expect(r.status).toBe("failed");
    expect(f.objects.size).toBe(0);
    expect(f.events.some((e) => e.startsWith("ig:"))).toBe(false);
  });

  it("records a failure and cleans up when Instagram rejects the carousel", async () => {
    const f = fakes({ publishError: new PublishError("meta_error", "HTTP 400") });
    const paths = await slides(2);
    const id = await saveCarousel(db, { title: "C", slidesJson: "{}", createdAt: NOW.getTime() });
    expect((await publishCarouselNow(f.deps, { carouselId: id, pngPaths: paths, caption: "Cap" })).status).toBe("failed");
    expect(f.objects.size).toBe(0);
    expect((await latestPublication(db, "carousel", id))?.error).toContain("400");
  });

  it("publishes a one-image carousel (an infografía) as a single IMAGE post, not as a carousel", async () => {
    const f = fakes();
    const paths = await slides(1);
    const id = await saveCarousel(db, { title: "Infografía", slidesJson: "{}", createdAt: NOW.getTime() });
    const r = await publishCarouselNow(f.deps, { carouselId: id, pngPaths: paths, caption: "Guárdalo" });
    expect(r.status).toBe("published");
    expect(f.converted).toEqual(paths);
    expect(f.events.some((e) => e.startsWith("ig:carousel"))).toBe(false);
    expect(f.events).toContain("ig:image:https://r2.example/b/key1.jpg?X-Amz-Signature=sig:Guárdalo");
    expect(f.objects.size).toBe(0);
    expect(await latestPublication(db, "carousel", id)).toMatchObject({ status: "published", igMediaId: "M4" });
    const c = await db.execute({ sql: "SELECT status FROM carousels WHERE id = ?", args: [id] });
    expect(c.rows[0]?.status).toBe("published");
  });

  it.each([0, 21])("rejects %i slides before locking or uploading", async (n) => {
    const f = fakes();
    const paths = n === 0 ? [] : await slides(n);
    const err = await publishCarouselNow(f.deps, { carouselId: "c", pngPaths: paths, caption: "x" }).catch((e: unknown) => e);
    expect((err as PublishError).code).toBe("invalid");
    expect(f.events).toEqual([]);
  });
});

describe("beginPublication / execute split", () => {
  it("claims synchronously so the panel can answer at once, then executes later", async () => {
    const f = fakes();
    const video = join(dir, "FINAL.mp4");
    await writeFile(video, "bytes");
    const id = await seedScript();
    const claim = await beginPublication(f.deps, { kind: "reel", sourceId: id, caption: "x" });
    expect((await latestPublication(db, "reel", id))?.status).toBe("publishing");
    await executeReel(f.deps, claim, { scriptId: id, videoPath: video, caption: "x" });
    expect((await latestPublication(db, "reel", id))?.status).toBe("published");
    expect(executeCarousel).toBeTypeOf("function");
  });
});

describe("never turns a posted media into a failure (bookkeeping)", () => {
  /** A database whose writes that mark a publication as published throw `times` times. */
  function flaky(times: number): Client {
    let left = times;
    return new Proxy(db, {
      get(target, prop, receiver) {
        if (prop === "execute") {
          return (stmt: unknown) => {
            const sql = typeof stmt === "string" ? stmt : (stmt as { sql: string }).sql;
            if (sql.includes("status = 'published'") && left-- > 0) throw new Error("database is locked");
            return target.execute(stmt as never);
          };
        }
        const v = Reflect.get(target, prop, receiver) as unknown;
        return typeof v === "function" ? (v as (...a: unknown[]) => unknown).bind(target) : v;
      },
    });
  }

  it("retries the write, so a transient database error still ends published", async () => {
    const f = fakes();
    const video = join(dir, "FINAL.mp4");
    await writeFile(video, "bytes");
    const id = await seedScript();
    const r = await publishReelNow({ ...f.deps, db: flaky(2) }, { scriptId: id, videoPath: video, caption: "x" });
    expect(r.status).toBe("published");
    expect((await latestPublication(db, "reel", id))?.status).toBe("published");
  });

  it("when the write keeps failing: never marks failed, logs the media id (no token), and the source stays locked", async () => {
    const f = fakes();
    const video = join(dir, "FINAL.mp4");
    await writeFile(video, "bytes");
    const id = await seedScript();
    const r = await publishReelNow({ ...f.deps, db: flaky(99) }, { scriptId: id, videoPath: video, caption: "x" });
    expect(r.status).toBe("published");
    expect(f.logs.join("\n")).toContain("M1");
    expect(f.logs.join("\n")).not.toContain(TOKEN);
    const row = await latestPublication(db, "reel", id);
    expect(row?.status).toBe("publishing");
    expect(row?.status).not.toBe("failed");
    const retry = await publishReelNow(f.deps, { scriptId: id, videoPath: video, caption: "x" }).catch((e: unknown) => e);
    expect((retry as PublishError).code).toBe("busy");
    expect(f.events.filter((e) => e.startsWith("ig:"))).toHaveLength(1);
    // The leftover row is not failed later either: with a container id it is reaped as 'unknown'.
    f.clock.ms += 6 * 60_000;
    const again = await claimPublication(db, { kind: "reel", sourceId: id, caption: "x", nowMs: f.clock.ms });
    expect(again.ok).toBe(false);
    expect((await latestPublication(db, "reel", id))?.status).toBe("unknown");
  });
});

describe("unknown outcome", () => {
  it("records 'unknown' (not failed), keeps the container id, cleans R2 and keeps the lock", async () => {
    const f = fakes({ publishError: new PublishError("unknown_outcome", "No se pudo confirmar si Instagram publicó. Revisa tu Instagram antes de reintentar.") });
    const video = join(dir, "FINAL.mp4");
    await writeFile(video, "bytes");
    const id = await seedScript();
    const r = await publishReelNow(f.deps, { scriptId: id, videoPath: video, caption: "x" });
    expect(r.status).toBe("unknown");
    const row = await latestPublication(db, "reel", id);
    expect(row).toMatchObject({ status: "unknown", containerId: "C1" });
    expect(row?.error).toContain("Revisa tu Instagram");
    expect(f.objects.size).toBe(0);
    const retry = await publishReelNow(f.deps, { scriptId: id, videoPath: video, caption: "x" }).catch((e: unknown) => e);
    expect((retry as PublishError).code).toBe("busy");
    expect((await getScript(db, id))?.status).not.toBe("published");
  });

  it("a post confirmed through its container (no media id) is published and marks the script", async () => {
    const f = fakes({ result: { mediaId: null, permalink: null } });
    const video = join(dir, "FINAL.mp4");
    await writeFile(video, "bytes");
    const id = await seedScript();
    const r = await publishReelNow(f.deps, { scriptId: id, videoPath: video, caption: "x" });
    expect(r.status).toBe("published");
    expect(await latestPublication(db, "reel", id)).toMatchObject({ status: "published", igMediaId: null, containerId: "C1" });
    expect((await getScript(db, id))?.status).toBe("published");
  });
});

describe("heartbeat", () => {
  it("is refreshed on every poll the publisher reports", async () => {
    const f = fakes({ progressTicks: 3 });
    const video = join(dir, "FINAL.mp4");
    await writeFile(video, "bytes");
    const id = await seedScript();
    const claim = await beginPublication(f.deps, { kind: "reel", sourceId: id, caption: "x" });
    const started = f.clock.ms;
    let seen = 0;
    const publisher = f.deps.publisher;
    f.deps.publisher = {
      ...publisher,
      publishReel: async (i, hooks) => {
        const wrapped = { ...hooks, onProgress: async () => { await hooks?.onProgress?.(); seen = Number((await latestPublication(db, "reel", id))?.heartbeatAt); } };
        return publisher.publishReel(i, wrapped);
      },
    };
    await executeReel(f.deps, claim, { scriptId: id, videoPath: video, caption: "x" });
    expect(seen).toBeGreaterThan(started);
  });

  it("keeps a slow upload alive: a second claim during a long upload is refused, never reaped", async () => {
    const f = fakes({ putDelayMs: 80 });
    const video = join(dir, "FINAL.mp4");
    await writeFile(video, "bytes");
    const id = await seedScript();
    const running = publishReelNow(f.deps, { scriptId: id, videoPath: video, caption: "x" });
    await new Promise((r) => setTimeout(r, 50));
    const second = await claimPublication(db, { kind: "reel", sourceId: id, caption: "x", nowMs: f.clock.ms });
    expect(second.ok).toBe(false);
    expect((await running).status).toBe("published");
    expect(f.events.filter((e) => e.startsWith("ig:"))).toHaveLength(1);
  });
});

describe("resources", () => {
  it("streams the file: the storage gets the path and the exact size, not a buffer", async () => {
    const f = fakes();
    const video = join(dir, "FINAL.mp4");
    await writeFile(video, "12345678");
    const id = await seedScript();
    await publishReelNow(f.deps, { scriptId: id, videoPath: video, caption: "x" });
    expect(f.puts).toEqual([{ key: "key1.mp4", size: 8 }]);
  });

  it("logs the key (never the URL) of an object that could not be deleted", async () => {
    const f = fakes();
    f.deps.storage.delete = async () => {
      throw new Error("R2 DELETE falló con HTTP 500.");
    };
    const video = join(dir, "FINAL.mp4");
    await writeFile(video, "bytes");
    const id = await seedScript();
    await publishReelNow(f.deps, { scriptId: id, videoPath: video, caption: "x" });
    const text = f.logs.join("\n");
    expect(text).toContain("key1.mp4");
    expect(text).not.toContain("https://");
    expect(text).not.toContain("X-Amz");
  });

  it("a carousel whose temp folder cannot be created ends failed, not stuck in publishing", async () => {
    const f = fakes();
    f.deps.tmpDir = join(dir, "does", "not", "exist");
    const id = await saveCarousel(db, { title: "C", slidesJson: "{}", createdAt: NOW.getTime() });
    const png = join(dir, "a.png");
    const png2 = join(dir, "b.png");
    await writeFile(png, "p");
    await writeFile(png2, "p");
    const r = await publishCarouselNow(f.deps, { carouselId: id, pngPaths: [png, png2], caption: "x" });
    expect(r.status).toBe("failed");
    expect((await latestPublication(db, "carousel", id))?.status).toBe("failed");
  });
});

describe("publishStoryNow", () => {
  it("uploads the JPEG, publishes it as a story without caption validation, deletes the object and records it", async () => {
    const f = fakes();
    const jpg = join(dir, "story.jpg");
    await writeFile(jpg, "jpeg");
    const r = await publishStoryNow(f.deps, { storyId: "h1", filePath: jpg });
    expect(r.status).toBe("published");
    expect(f.events[0]).toBe("put:key1.jpg:image/jpeg");
    expect(f.events[2]).toContain("ig:story:image:https://r2.example/b/key1.jpg?");
    expect(f.events.at(-1)).toBe("delete:key1.jpg");
    expect(f.objects.size).toBe(0);
    expect(await latestPublication(db, "story", "h1")).toMatchObject({ kind: "story", status: "published", igMediaId: "M3", permalink: null });
  });

  it("uploads a video as video_url with its own content type (mov stays quicktime)", async () => {
    const f = fakes();
    const mp4 = join(dir, "story.mp4");
    const mov = join(dir, "story.mov");
    await writeFile(mp4, "v");
    await writeFile(mov, "v");
    await publishStoryNow(f.deps, { storyId: "h1", filePath: mp4 });
    await publishStoryNow(f.deps, { storyId: "h2", filePath: mov });
    expect(f.events).toContain("put:key1.mp4:video/mp4");
    expect(f.events.some((e) => e.startsWith("ig:story:video:https://r2.example/b/key1.mp4?"))).toBe(true);
    expect(f.events).toContain("put:key2.mov:video/quicktime");
  });

  it("is locked like the other kinds: a second attempt on a published story is refused and uploads nothing", async () => {
    const f = fakes();
    const jpg = join(dir, "story.jpg");
    await writeFile(jpg, "jpeg");
    await publishStoryNow(f.deps, { storyId: "h1", filePath: jpg });
    const before = f.events.length;
    await expect(publishStoryNow(f.deps, { storyId: "h1", filePath: jpg })).rejects.toMatchObject({ code: "busy" });
    expect(f.events.length).toBe(before);
  });

  it("records a failure and still deletes the uploaded object", async () => {
    const f = fakes({ publishError: new PublishError("meta_error", "boom") });
    const jpg = join(dir, "story.jpg");
    await writeFile(jpg, "jpeg");
    const r = await publishStoryNow(f.deps, { storyId: "h1", filePath: jpg });
    expect(r.status).toBe("failed");
    expect(f.events).toContain("delete:key1.jpg");
    expect(await latestPublication(db, "story", "h1")).toMatchObject({ status: "failed" });
  });
});

describe("a reaped attempt that wakes up (Mac sleep)", () => {
  it("attempt 1 is reaped, attempt 2 claims, attempt 1 resumes: attempt 1 never calls media_publish", async () => {
    const f = fakes();
    const video = join(dir, "FINAL.mp4");
    await writeFile(video, "bytes");
    const id = await seedScript();
    const mediaPublish: string[] = [];
    let second: Awaited<ReturnType<typeof claimPublication>> | null = null;
    f.deps.publisher.publishReel = async (_i, hooks) => {
      // The Mac sleeps here: the heartbeat goes stale, the reaper fails attempt 1 and attempt 2 claims the source.
      f.clock.ms += 10 * 60_000;
      second = await claimPublication(db, { kind: "reel", sourceId: id, caption: "x", nowMs: f.clock.ms });
      await hooks?.onContainerReady?.("C1");
      mediaPublish.push("attempt1");
      return { mediaId: "M1", permalink: null };
    };
    const out = await publishReelNow(f.deps, { scriptId: id, videoPath: video, caption: "x" });
    expect(second!.ok).toBe(true);
    expect(mediaPublish).toEqual([]);
    expect(out.status).toBe("failed");
    // Attempt 2 keeps the lock: still publishing, untouched by attempt 1.
    expect((await latestPublication(db, "reel", id))?.status).toBe("publishing");
  });
});
