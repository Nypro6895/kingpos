"use client";

import { useWorkspaceLocale, WorkspaceText } from "@/components/workspace-language";
import { NOTIFICATION_CATALOG, NOTIFICATION_GROUPS } from "@/lib/notification-catalog";
import type { NotificationFeedItem } from "@/types/notifications";

// Older clients still receive the original metadata string. Derive the short
// label from the event code, never from an appointment or a user's message.
const groups = new Map(NOTIFICATION_GROUPS.map(group => [group.id, group]));
const eventGroups = new Map(NOTIFICATION_CATALOG.flatMap(entry =>
  [entry.type, entry.sourceType ?? entry.type].map(type => [type, entry.group] as const),
));

export function NotificationTitle({ item }: { item: NotificationFeedItem }) {
  const vi = useWorkspaceLocale() === "vi-VN";
  // The server already localized booking copy. Translating again can change
  // a name such as "May" in a title that also contains a date.
  if (item.source === "app" && (item.booking || item.notificationType === "admin_message")) return item.title;
  if (item.source === "staff") {
    if (!vi) return item.title;
    return item.title.replace(/^Invitation from /, "Lời mời từ ").replace(/^Application to /, "Đơn xin gia nhập ");
  }
  if (item.source === "manager" && vi) {
    if (item.id === "booking-actions") return item.title.replace(/^(\d+) appointment requests need confirmation$/, "$1 lịch hẹn chờ xác nhận");
    if (item.id === "beauty-actions") return item.title.replace(/^(\d+) client transformations need approval$/, "$1 bộ ảnh trước và sau chờ duyệt");
  }
  return <WorkspaceText text={item.title} />;
}

export function NotificationBody({ item }: { item: NotificationFeedItem }) {
  const vi = useWorkspaceLocale() === "vi-VN";
  // Only these synthetic task rows have system-authored bodies. Actual staff
  // requests, administrator messages and appointment fields stay verbatim.
  if (vi && item.source === "manager") {
    if (item.id === "booking-actions") return "Lịch đã xem vẫn ở đây cho đến khi được xử lý.";
    if (item.id === "manager:pending-summary") return item.body?.replace(/^(\d+) pending staff applications?$/, "$1 đơn đang chờ");
  }
  return item.body;
}

export function NotificationActionLabel({ label }: { label: string }) {
  const vi = useWorkspaceLocale() === "vi-VN";
  if (vi && label === "View booking") return "Xem lịch hẹn";
  if (vi && label === "Review booking") return "Xem yêu cầu đặt lịch";
  if (vi && label === "Reload appointment") return "Tải lại lịch hẹn";
  return <WorkspaceText text={label} />;
}

function timeLabel(meta: string, vi: boolean) {
  // The server already computed this relative to the same instant for the
  // whole list. Recomputing the age during hydration causes date-boundary drift.
  const age = meta.split(" - ", 1)[0];
  if (!vi) return age;
  if (age === "Just now" || age === "Now") return "Vừa xong";
  if (age === "Recently") return "Gần đây";
  const relative = /^(\d+)([mhd])$/.exec(age);
  if (relative) {
    const unit = relative[2] === "m" ? "phút" : relative[2] === "h" ? "giờ" : "ngày";
    return `${relative[1]} ${unit} trước`;
  }
  const date = /^(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) (\d{1,2})$/.exec(age);
  if (!date) return age;
  const month = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ").indexOf(date[1]) + 1;
  return `${date[2]}/${month}`;
}

export function NotificationMeta({ item }: { item: NotificationFeedItem }) {
  const vi = useWorkspaceLocale() === "vi-VN";
  const type = item.notificationType ?? "";
  const key = eventGroups.get(type) ?? (type.startsWith("security_") ? "security" : undefined);
  const group = type === "payment_receipt" ? { label: "Receipts", vi: "Biên nhận" }
    : key === "income" ? { label: "Pay & tickets", vi: "Thu nhập & ticket" }
    : key && groups.get(key);
  const status = item.status && !["read", "unread"].includes(item.status) ? item.status : null;
  // Operational summaries already sit under the "Needs action" heading.
  if (item.source !== "app" && item.meta === "Needs action") return null;
  return <>
    {group && <span>{vi ? group.vi : group.label} · </span>}
    <time dateTime={item.createdAt}>{timeLabel(item.meta, vi)}</time>
    {status && <> · <span className={vi ? undefined : "capitalize"}><WorkspaceText text={status === "revoked" ? "Revoked" : status} /></span></>}
  </>;
}
