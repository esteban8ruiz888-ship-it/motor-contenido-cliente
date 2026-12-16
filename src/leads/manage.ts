import type { Client } from "@libsql/client";
import { LEAD_STATUSES, listLeads, setLeadStatus, type LeadRow, type LeadStatus } from "../db/repo.ts";

export type StatusFilter = LeadStatus | "all";

const STATUS_NAMES: Record<LeadStatus, string> = {
  new: "nuevo",
  contacted: "contactado",
  won: "ganado",
  lost: "perdido",
};

/** Filter for listing: no value means "new"; null when the value is not a known status. */
export function parseStatusFilter(value: string | undefined): StatusFilter | null {
  if (value === undefined) return "new";
  if (value === "all") return "all";
  return (LEAD_STATUSES as readonly string[]).includes(value) ? (value as LeadStatus) : null;
}

/** Statuses the owner can set by hand; "new" is only the starting state. */
export function parseMarkStatus(value: string | undefined): Exclude<LeadStatus, "new"> | null {
  return value === "contacted" || value === "won" || value === "lost" ? value : null;
}

const day = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

/** Spanish listing for the owner. Usernames appear here and in the daily report only. */
export function formatLeads(rows: readonly LeadRow[], filter: StatusFilter): string {
  const label = filter === "all" ? "cualquier estado" : `estado ${STATUS_NAMES[filter]}`;
  if (rows.length === 0) return `No hay leads con ${label}.`;
  return [
    `Leads con ${label}: ${rows.length}`,
    ...rows.map((l) => `[${l.commentId}] @${l.username} · ${l.keyword} · ${day(l.commentedAt)} · ${l.postUrl ?? "(sin enlace)"}`),
    "",
    "Para marcarlos: pnpm leads --mark <id> --as contacted|won|lost",
  ].join("\n");
}

export async function showLeads(db: Client, status: string | undefined): Promise<string> {
  const filter = parseStatusFilter(status) ?? "new";
  return formatLeads(await listLeads(db, filter === "all" ? {} : { status: filter }), filter);
}

export async function markLead(
  db: Client,
  commentId: string,
  status: Exclude<LeadStatus, "new">,
  now: Date,
): Promise<{ ok: boolean; message: string }> {
  const lead = (await listLeads(db)).find((l) => l.commentId === commentId);
  if (!lead || !(await setLeadStatus(db, commentId, status, now.getTime()))) {
    return { ok: false, message: `No existe un lead con el comentario ${commentId}. Mirá los ids con pnpm leads.` };
  }
  return { ok: true, message: `Lead ${commentId} (@${lead.username}) marcado como ${STATUS_NAMES[status]}.` };
}
