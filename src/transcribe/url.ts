const ALLOWED_HOSTS = ["cdninstagram.com", "fbcdn.net"] as const;

/**
 * Scraped data is untrusted: only https URLs on Instagram/Facebook CDN hosts (or their subdomains)
 * may be handed to ffmpeg. Anything else, including lookalike hosts and embedded credentials, is refused.
 */
export function isAllowedVideoUrl(url: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (parsed.protocol !== "https:") return false;
  if (parsed.username !== "" || parsed.password !== "") return false;
  const host = parsed.hostname.toLowerCase();
  return ALLOWED_HOSTS.some((allowed) => host === allowed || host.endsWith(`.${allowed}`));
}

/** Host only, safe to show in messages (paths and query strings of CDN links can carry tokens). */
export function hostOf(url: string): string {
  try {
    return new URL(url).hostname || "(desconocido)";
  } catch {
    return "(desconocido)";
  }
}
