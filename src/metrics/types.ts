import type { PostKind } from "../providers/types.ts";

export interface OwnPostMetrics {
  externalId: string;
  url: string;
  caption: string;
  publishedAt: Date;
  kind: PostKind;
  durationS?: number;
  views?: number;
  likes?: number;
  comments?: number;
  shares?: number;
  saves?: number;
  reach?: number;
}

/** A CSV row that could not be imported; `line` is 1-based and counts the header as line 1. */
export interface BadRow {
  line: number;
  reason: string;
}

/** A comment on one of the owner's own posts. Usernames are personal data: keep them in the database only. */
export interface OwnComment {
  id: string;
  text: string;
  username: string;
  timestamp: Date;
}

/** The post is archived, deleted or otherwise gone from the account: nothing to read, and not a failure. */
export class MediaUnavailableError extends Error {
  // A plain field, not a parameter property: Node runs these files by stripping types, which rejects those.
  readonly externalId: string;
  constructor(externalId: string) {
    super(`El post ${externalId} ya no está disponible (archivado o borrado)`);
    this.name = "MediaUnavailableError";
    this.externalId = externalId;
  }
}

export interface MetricsProvider {
  name: string;
  fetchOwnPosts(input: { limit: number }): Promise<OwnPostMetrics[]>;
  /** Newest-first comments of one own post. Optional: sources without comments (CSV) omit it. */
  fetchComments?(input: { externalId: string; limit: number }): Promise<OwnComment[]>;
  /** Followers of the own account right now. Optional: sources without it (CSV) omit it. */
  fetchFollowerCount?(): Promise<number>;
  /** Rows rejected during the last fetch, when the source has rows (CSV). */
  readonly badRows?: readonly BadRow[];
}
