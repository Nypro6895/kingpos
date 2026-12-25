import type { AttentionRecord } from "@/lib/platform-admin/attention";

export type FollowupView = "all" | "due" | "today" | "overdue" | "undated";
const chicagoDay = new Intl.DateTimeFormat("en-US", {
  year: "numeric", month: "2-digit", day: "2-digit", timeZone: "America/Chicago",
});

// Match get_platform_admin_dashboard_followups, including Chicago's daylight saving transitions.
export function followupSchedule(dueAt: string | null | undefined, now: number) {
  const due = dueAt && Date.parse(dueAt);
  if (typeof due !== "number" || !Number.isFinite(due)) return "undated";
  if (due < now) return "overdue";
  return chicagoDay.format(due) === chicagoDay.format(now) ? "today" : "later";
}

export function filterAdminFollowups(records: AttentionRecord[], view: FollowupView, now: number,
  owner?: { assignee: "mine" | "unassigned" | "all"; userId: string }) {
  // The RPC is ordered by creation, so every authorized page must participate. Parse dates
  // once per unique mark, rather than at every comparison in the cross-kind sort.
  const unique = new Map<string, AttentionRecord>();
  for (const record of records) unique.set(`${record.target_type}:${record.target_id}`, record);
  const today = view === "due" || view === "today" ? chicagoDay.format(now) : null;
  const selected = [];
  for (const [key, record] of unique) {
    if (owner?.assignee === "mine" && record.assigned_user_id !== owner.userId) continue;
    if (owner?.assignee === "unassigned" && record.assigned_user_id) continue;
    const due = record.due_at ? Date.parse(record.due_at) : Number.POSITIVE_INFINITY;
    const scheduled = Number.isFinite(due);
    if (view === "undated" && scheduled) continue;
    if (view === "today" && (!scheduled || due < now || chicagoDay.format(due) !== today)) continue;
    if (view === "overdue" && !(due < now)) continue;
    if (view === "due" && (!scheduled || (due >= now && chicagoDay.format(due) !== today))) continue;
    selected.push({ key, record, due, created: Date.parse(record.created_at) });
  }
  selected.sort((a, b) => a.due - b.due || a.created - b.created || a.key.localeCompare(b.key));
  return selected.map(item => item.record);
}
