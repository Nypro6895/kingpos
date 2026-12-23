import type { AttentionRecord } from "@/lib/platform-admin/attention";

export type FollowupView = "all" | "due" | "overdue" | "undated";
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

export function filterAdminFollowups(records: AttentionRecord[], view: FollowupView, now: number) {
  const unique = new Map(records.map(record => [`${record.target_type}:${record.target_id}`, record]));
  return [...unique.values()].filter(record => {
    if (view === "all") return true;
    const schedule = followupSchedule(record.due_at, now);
    return view === "due" ? schedule === "overdue" || schedule === "today" : schedule === view;
  }).sort((a, b) => {
    const dueA = a.due_at ? Date.parse(a.due_at) : Number.POSITIVE_INFINITY;
    const dueB = b.due_at ? Date.parse(b.due_at) : Number.POSITIVE_INFINITY;
    return dueA - dueB || Date.parse(a.created_at) - Date.parse(b.created_at) ||
      `${a.target_type}:${a.target_id}`.localeCompare(`${b.target_type}:${b.target_id}`);
  });
}
