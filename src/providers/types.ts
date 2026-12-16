export const PLATFORMS = ["instagram", "tiktok", "youtube", "linkedin"] as const;
export type Platform = (typeof PLATFORMS)[number];

export type PostKind = "reel" | "carousel" | "image" | "video";

export interface ScrapedPost {
  externalId: string;
  url: string;
  caption: string;
  publishedAt: Date;
  kind: PostKind;
  durationS?: number;
  /** Direct video file URL when the scraper provides one (expiring CDN link, untrusted). */
  videoUrl?: string;
  isPinned?: boolean;
  views?: number;
  likes?: number;
  comments?: number;
  shares?: number;
}

export interface FetchRecentPostsInput {
  platform: Platform;
  handle: string;
  limit: number;
}

export interface ScrapeProvider {
  name: string;
  costPerAccountUsd: number;
  fetchRecentPosts(input: FetchRecentPostsInput): Promise<ScrapedPost[]>;
}
