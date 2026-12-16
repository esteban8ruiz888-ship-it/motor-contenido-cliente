import type { Client } from "@libsql/client";
import type { BrandKit } from "../brand/load.ts";
import { findOwnAccountIds, listLeads, listRecentPostsOfAccount, saveKeywordLead } from "../db/repo.ts";
import { MediaUnavailableError, type MetricsProvider } from "../metrics/types.ts";
import { fold, matchKeyword } from "./match.ts";

export interface CaptureLeadsOptions {
  db: Client;
  provider: MetricsProvider;
  brand: Pick<BrandKit, "offers">;
  /** Injected clock: the job never reads the system time. */
  now: Date;
  ownHandle: string;
  platform?: string;
  maxPosts?: number;
  commentsPerPost?: number;
}

/** A lead found in this run. Usernames are personal data: show them only to the owner. */
export interface NewLead {
  commentId: string;
  username: string;
  keyword: string;
  postUrl: string | null;
}

export interface CaptureLeadsResult {
  /** False when the provider cannot read comments; `reason` says why. */
  supported: boolean;
  reason?: string;
  postsChecked: number;
  commentsRead: number;
  newLeads: number;
  byKeyword: Record<string, number>;
  leads: NewLead[];
  /** Posts whose comments could not be read ("externalId: message"). */
  errors: string[];
}

const handleKey = (h: string): string => h.trim().replace(/^@/, "").toLowerCase();

/**
 * Reads the comments of the own account's most recent posts and stores one lead per user, post and keyword.
 *
 * Idempotent: leads are keyed by comment id and a later run never touches an existing row (so a status the
 * owner set survives). A user who writes the keyword twice on a post counts once, with their earliest comment.
 * Comments written by the owner's own handle are ignored.
 */
export async function captureLeads(opts: CaptureLeadsOptions): Promise<CaptureLeadsResult> {
  const { db, provider, brand, now, platform = "instagram" } = opts;
  const maxPosts = opts.maxPosts ?? 20;
  const commentsPerPost = opts.commentsPerPost ?? 100;
  const result: CaptureLeadsResult = {
    supported: true,
    postsChecked: 0,
    commentsRead: 0,
    newLeads: 0,
    byKeyword: {},
    leads: [],
    errors: [],
  };

  const { fetchComments } = provider;
  if (!fetchComments) {
    return { ...result, supported: false, reason: `el proveedor ${provider.name} no soporta leer comentarios` };
  }

  const keywords = brand.offers.map((o) => o.keyword);
  if (keywords.length === 0) return result;

  const own = handleKey(opts.ownHandle);
  const nowMs = now.getTime();
  const seen = new Set((await listLeads(db)).map((l) => `${l.postId}|${fold(l.username)}|${fold(l.keyword)}`));

  const posts = [];
  for (const accountId of await findOwnAccountIds(db, platform, opts.ownHandle)) {
    posts.push(...(await listRecentPostsOfAccount(db, accountId, maxPosts)));
  }

  for (const post of posts.slice(0, maxPosts)) {
    let comments;
    try {
      comments = await fetchComments.call(provider, { externalId: post.externalId, limit: commentsPerPost });
    } catch (err) {
      // An archived or deleted post simply has no comments to read any more.
      if (err instanceof MediaUnavailableError) continue;
      result.errors.push(`${post.externalId}: ${err instanceof Error ? err.message : String(err)}`);
      continue;
    }
    result.postsChecked++;
    result.commentsRead += comments.length;

    // Oldest first, so the user's original comment is the one that becomes the lead.
    const ordered = [...comments].sort((a, b) => a.timestamp.getTime() - b.timestamp.getTime());
    for (const comment of ordered) {
      if (handleKey(comment.username) === own) continue;
      const keyword = matchKeyword(comment.text, keywords);
      if (keyword === null) continue;
      const key = `${post.id}|${fold(comment.username)}|${fold(keyword)}`;
      if (seen.has(key)) continue;
      seen.add(key);

      const offer = brand.offers.find((o) => fold(o.keyword) === fold(keyword));
      const inserted = await saveKeywordLead(db, {
        commentId: comment.id,
        postId: post.id,
        keyword,
        offerId: offer?.id ?? null,
        username: comment.username,
        commentedAt: comment.timestamp.getTime(),
        firstSeenAt: nowMs,
      });
      if (!inserted) continue;
      result.newLeads++;
      result.byKeyword[keyword] = (result.byKeyword[keyword] ?? 0) + 1;
      result.leads.push({ commentId: comment.id, username: comment.username, keyword, postUrl: post.url });
    }
  }
  return result;
}
