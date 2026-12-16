/** Counter-only data. Never reuse a person's account inbox or private message body. */
export type CounterAppointment = {
  id: string;
  eventId: string | null;
  bookingId: string;
  kind: "request" | "created" | "changed" | "confirmed" | "cancelled";
  at: string;
  startAt: string;
  updatedAt: string;
  customerName: string;
  serviceNames: string[];
  staffNames: string[];
  actionable: boolean;
  viewed: boolean;
};
export type CounterAttentionPage = {
  items: CounterAppointment[];
  attentionCount: number;
  requestCount: number;
  unreadCount: number;
  cursor: { at: string; id: string } | null;
};
export function validCounterAttentionPage(value: unknown): value is CounterAttentionPage {
  if (!value || typeof value !== "object") return false;
  const page = value as CounterAttentionPage;
  return Array.isArray(page.items) && page.items.length <= 30 &&
    [page.attentionCount, page.requestCount, page.unreadCount].every(count => Number.isSafeInteger(count) && count >= 0) &&
    (page.cursor === null || !!page.cursor && typeof page.cursor.at === "string" && Number.isFinite(Date.parse(page.cursor.at)) && typeof page.cursor.id === "string") &&
    page.items.every(item => !!item && typeof item.id === "string" && typeof item.bookingId === "string" &&
      ["request", "created", "changed", "confirmed", "cancelled"].includes(item.kind) && typeof item.customerName === "string" &&
      Number.isFinite(Date.parse(item.startAt)) && Number.isFinite(Date.parse(item.updatedAt)) && Number.isFinite(Date.parse(item.at)) &&
      Array.isArray(item.serviceNames) && item.serviceNames.every(name => typeof name === "string") &&
      Array.isArray(item.staffNames) && item.staffNames.every(name => typeof name === "string") &&
      typeof item.actionable === "boolean" && typeof item.viewed === "boolean");
}
export type PortableSyncFailureCode = "auth_required" | "permission" | "storage" | "conflict" | "recovery" | "configuration" | "retryable";
export type PortableSyncFailure = { code: PortableSyncFailureCode; message: string };

/** Only availability failures retry automatically. Domain/auth failures keep the exact saved operation. */
export function portableSyncFailure(value: unknown, status?: number): PortableSyncFailure {
  const record = value && typeof value === "object" ? value as { message?: unknown; status?: unknown; code?: unknown } : {};
  const message = typeof record.message === "string" ? record.message : typeof value === "string" ? value : "";
  const http = status ?? (typeof record.status === "number" ? record.status : undefined);
  if (http === 401 || /logged out|session.*expir|sign in|log in|not authorized|jwt/i.test(message))
    return { code: "auth_required", message: "Sign in with the original POS ID to upload this saved work. It has been kept on this device." };
  if (/registration|recover.*saved|saved.*registr|previous.*device/i.test(message))
    return { code: "recovery", message: message || "Review saved work from the previous device registration." };
  if (/storage|quota|indexeddb|disk|could not save on this device/i.test(message))
    return { code: "storage", message: "This device could not save the latest change. Keep this window open and restore device storage." };
  if (http === 409 || /changed on another|conflict|version|another counter|current receipt|review.*receipt/i.test(message))
    return { code: "conflict", message: message || "The server record changed. Review the saved work before continuing." };
  if (http === 403 || /not allowed|permission|access denied|capability/i.test(message))
    return { code: "permission", message: "This POS ID no longer has permission to upload this change. Ask the owner to review access. Saved work has been kept." };
  if (/configuration|offline.*key|offline check-in.*unavailable|configure|not configured/i.test(message))
    return { code: "configuration", message: "Offline staff check-in needs the salon's server configuration. Saved work has been kept; ask the owner to restore it." };
  return { code: "retryable", message: http === 429 ? "The server is busy. This saved work will retry automatically." : "The server could not confirm this upload. The same saved operation will retry when the connection recovers." };
}

export function counterAppointmentTitle(kind: CounterAppointment["kind"]) {
  return ({ request: "Needs confirmation", created: "New appointment", changed: "Appointment changed", confirmed: "Appointment confirmed", cancelled: "Appointment cancelled" })[kind];
}
