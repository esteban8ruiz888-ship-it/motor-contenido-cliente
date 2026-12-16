import type { Client } from "@libsql/client";
import { z } from "zod";
import type { BrandKit } from "../brand/load.ts";
import { listPostMortemPostIds, savePostMortem } from "../db/repo.ts";
import { BudgetExceededError } from "../runner/errors.ts";
import type { DryRunRunner, Runner } from "../runner/runner.ts";
import { DEFAULT_BASELINE_OPTIONS } from "../scoring/baseline.ts";
import { round } from "../scoring/stats.ts";
import type { FeatureStat } from "./attribution.ts";
import { classifyForPostMortem, type PostMortemKind } from "./post-mortem.ts";
import { loadOwnData, ownAttribution, type OwnPostData } from "./run.ts";

export const PostMortemSchema = z.object({
  whatHappened: z.string().min(1),
  why: z.array(z.object({ reason: z.string().min(1), confidence: z.enum(["likely", "possible"]) })),
  repeat: z.array(z.string().min(1)),
  change: z.array(z.string().min(1)),
  lessons: z.array(z.string().min(1)).min(1).max(3),
});
export type PostMortem = z.infer<typeof PostMortemSchema>;

/** The system prompt has no digits on purpose: every number the model sees is computed in code. */
const SYSTEM = [
  "You write the post-mortem of one Instagram post from the account owner's own account.",
  "The DATA block holds everything that is known. It was computed by code.",
  "",
  "Rules:",
  "- Use no other numbers than the ones in the DATA block. Do not invent, estimate or derive new figures.",
  "- The score x is the post's result divided by the account's own median. Above one is better than usual, below one is worse.",
  "- A line starting with GAP: means the evidence is thin. Say so plainly, and mark any reason that rests on thin evidence as \"possible\", never \"likely\".",
  "- Never blame the audience or the algorithm. Explain the result only through things the creator controlled: pillar, hook, format, angle, call to action, length and posting slot.",
  "- If the data cannot explain the result, say that instead of guessing.",
  "- lessons: between one and three short rules, written as instructions for the next posts, each one reusable and backed by the data.",
  "- Write every text field in Latin American Spanish.",
  "",
  'Reply with JSON: {"whatHappened": string, "why": [{"reason": string, "confidence": "likely" | "possible"}], "repeat": string[], "change": string[], "lessons": string[]}.',
].join("\n");

export interface PostMortemFacts {
  kind: PostMortemKind;
  x: number;
  pillarName: string | null;
  metrics: { views: number | null; likes: number | null; comments: number | null; shares: number | null; saves: number | null; reach: number | null };
  baseline: { views: number | null; comments: number | null; n: number };
  stats: readonly FeatureStat[];
}

const KIND_TEXT: Record<PostMortemKind, string> = {
  new_best: "new_best (the best result of the account so far)",
  breakout: "breakout (far above the account's usual result)",
  flop: "flop (far below the account's usual result)",
};

export function buildPostMortemRequest(f: PostMortemFacts): { system: string; prompt: string } {
  const present = (o: Record<string, number | null>) =>
    Object.entries(o)
      .filter((e): e is [string, number] => e[1] !== null)
      .map(([k, v]) => `${k}=${v}`)
      .join(", ");
  const prompt = [
    "DATA",
    `kind: ${KIND_TEXT[f.kind]}`,
    `x=${round(f.x, 2)}`,
    `pillar: ${f.pillarName ?? "unknown"}`,
    `metrics: ${present(f.metrics) || "none"}`,
    `own medians: ${present({ views: f.baseline.views, comments: f.baseline.comments }) || "none"}, n=${f.baseline.n}`,
    "",
    "Feature stats for this post (own account):",
    ...(f.stats.length > 0 ? f.stats.map((s) => `- ${s.line}`) : ["- none"]),
  ].join("\n");
  return { system: SYSTEM, prompt };
}

const KIND_LABEL: Record<PostMortemKind, string> = {
  new_best: "Nuevo récord",
  breakout: "Superó lo esperado",
  flop: "Quedó por debajo",
};

const CONFIDENCE_LABEL = { likely: "probable", possible: "posible" } as const;

export function renderPostMortemMd(kind: PostMortemKind, x: number, pm: PostMortem): string {
  const list = (items: string[]) => (items.length > 0 ? items.map((i) => `- ${i}`) : ["- (sin datos)"]);
  return [
    `**${KIND_LABEL[kind]}** (x=${round(x, 2)})`,
    "",
    "## Qué pasó",
    pm.whatHappened,
    "",
    "## Por qué",
    ...list(pm.why.map((w) => `(${CONFIDENCE_LABEL[w.confidence]}) ${w.reason}`)),
    "",
    "## Repetir",
    ...list(pm.repeat),
    "",
    "## Cambiar",
    ...list(pm.change),
    "",
  ].join("\n");
}

export interface WritePostMortemsOptions {
  db: Client;
  runner: Runner;
  /** When set, nothing is sent or written: the run only counts what it would do. */
  dryRunner?: DryRunRunner;
  brand: Pick<BrandKit, "pillars">;
  now: Date;
  limit?: number;
  timeZone?: string;
  ownHandle?: string;
  platform?: string;
}

export interface PostMortemSummary {
  /** Posts that qualify and have no post-mortem yet. */
  candidates: number;
  written: number;
  failed: number;
  wouldWrite: number;
  budgetExhausted: boolean;
  errors: string[];
  /** The post-mortems written by this run, with their proposed lessons. */
  items: { id: string; externalId: string; kind: PostMortemKind; x: number; lessons: string[] }[];
}

interface Candidate {
  post: OwnPostData & { x: number };
  kind: PostMortemKind;
}

const message = (err: unknown): string => (err instanceof Error ? err.message : String(err));

/**
 * Asks the model for a post-mortem of own posts that broke out, flopped or set a new best, once per post.
 * Proposed lessons are stored as proposals only; nothing here writes to brand/lessons.md.
 */
export async function writePostMortems(opts: WritePostMortemsOptions): Promise<PostMortemSummary> {
  const { db, runner, dryRunner, brand, now } = opts;
  const limit = Math.max(0, Math.floor(opts.limit ?? 3));
  const { posts, baseline } = await loadOwnData({
    db,
    now,
    timeZone: opts.timeZone ?? "UTC",
    ownHandle: opts.ownHandle,
    platform: opts.platform,
  });
  const scored = posts
    .filter((p): p is OwnPostData & { x: number } => p.x !== null)
    .sort((a, b) => a.publishedAt.getTime() - b.publishedAt.getTime() || (a.postId < b.postId ? -1 : 1));
  const done = await listPostMortemPostIds(db);
  const matureMs = DEFAULT_BASELINE_OPTIONS.matureHours * 3_600_000;

  // Previous best = best x among the posts published before this one.
  const candidates: Candidate[] = [];
  let best: number | null = null;
  for (const post of scored) {
    const kind = classifyForPostMortem(post.x, best);
    best = best === null ? post.x : Math.max(best, post.x);
    const mature = now.getTime() - post.publishedAt.getTime() >= matureMs;
    if (kind && mature && !done.has(post.postId)) candidates.push({ post, kind });
  }
  candidates.reverse(); // newest first
  const chosen = candidates.slice(0, limit);

  const summary: PostMortemSummary = {
    candidates: candidates.length,
    written: 0,
    failed: 0,
    wouldWrite: 0,
    budgetExhausted: false,
    errors: [],
    items: [],
  };
  const attribution = ownAttribution(posts);

  for (const { post, kind } of chosen) {
    const stats = attribution.stats.filter((s) => post.features[s.dimension] === s.value);
    const pillarId = post.features.pillar ?? null;
    const request = buildPostMortemRequest({
      kind,
      x: post.x,
      pillarName: pillarId ? (brand.pillars.find((p) => p.id === pillarId)?.name ?? pillarId) : null,
      metrics: post.snapshot,
      baseline: { views: baseline.views, comments: baseline.comments, n: baseline.n },
      stats,
    });
    const call = { task: "post_mortem" as const, ...request, schema: PostMortemSchema, cacheKeyParts: [post.postId] };
    try {
      if (dryRunner) {
        await dryRunner.runJson(call);
        summary.wouldWrite += 1;
        continue;
      }
      const pm = await runner.runJson(call);
      const id = await savePostMortem(db, {
        postId: post.postId,
        kind,
        x: post.x,
        bodyMd: renderPostMortemMd(kind, post.x, pm),
        proposedLessons: pm.lessons,
        createdAt: now.getTime(),
      });
      summary.written += 1;
      summary.items.push({ id, externalId: post.externalId, kind, x: post.x, lessons: pm.lessons });
    } catch (err) {
      if (err instanceof BudgetExceededError) {
        summary.budgetExhausted = true;
        break;
      }
      summary.failed += 1;
      summary.errors.push(`${post.externalId}: ${message(err)}`);
    }
  }
  return summary;
}
