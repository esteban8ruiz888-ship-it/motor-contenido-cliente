/**
 * Allowlist for every Graph API call this tool makes.
 *
 * The Meta token can carry more permissions than the tool needs (for example ads_management). This guard
 * makes the extra power unusable from code: only these read nodes and edges can ever be requested, and the
 * caller sends them as GET, so nothing can create, edit or spend.
 *   - <own IG user id>           the owner's own profile fields (followers_count, media_count)
 *   - <own IG user id>/media     list the owner's posts
 *   - <numeric id>/insights      metrics of one post
 *   - <numeric id>/comments      comments of one post
 * Ad endpoints (act_<id>/..., me/adaccounts, /adsets, /ads, /campaigns) never match.
 */

const NUMERIC_ID = /^\d{1,30}$/;
const POST_EDGES = new Set(["insights", "comments"]);

export function isAllowedGraphPath(path: string, igUserId: string): boolean {
  if (!/^[0-9a-z_/]+$/i.test(path)) return false;
  const parts = path.split("/");
  if (parts.length === 1) return NUMERIC_ID.test(path) && path === igUserId;
  if (parts.length !== 2) return false;
  const [node, edge] = parts as [string, string];
  if (!NUMERIC_ID.test(node)) return false;
  if (edge === "media") return node === igUserId;
  return POST_EDGES.has(edge);
}
