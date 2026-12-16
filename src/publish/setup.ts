import { createInstagramPublisher, type InstagramPublisher } from "./instagram-publish.ts";
import { defaultToJpeg, type ImageConverter } from "./jpeg.ts";
import { createR2Storage, r2ConfigFromEnv, type ObjectStorage } from "./r2.ts";

export interface PublishingTools {
  storage: ObjectStorage;
  publisher: InstagramPublisher;
  convertToJpeg: ImageConverter;
}

/** Everything needed to publish, or the names (never values) of the environment variables that are missing. */
export type PublishingSetup = { ok: true; tools: PublishingTools } | { ok: false; missing: string[] };

export function publishingFromEnv(env: Record<string, string | undefined>, fetchImpl: typeof fetch = fetch): PublishingSetup {
  const missing: string[] = [];
  const token = env.IG_GRAPH_TOKEN?.trim();
  const igUserId = env.IG_USER_ID?.trim();
  if (!token) missing.push("IG_GRAPH_TOKEN");
  if (!igUserId) missing.push("IG_USER_ID");
  const r2 = r2ConfigFromEnv(env);
  if (!r2.ok) missing.push(...r2.missing);
  if (missing.length > 0 || !token || !igUserId || !r2.ok) return { ok: false, missing };
  return {
    ok: true,
    tools: {
      storage: createR2Storage({ ...r2.config, fetchImpl }),
      publisher: createInstagramPublisher({ token, igUserId, login: env.IG_LOGIN === "facebook" ? "facebook" : "instagram", fetchImpl }),
      convertToJpeg: defaultToJpeg,
    },
  };
}
