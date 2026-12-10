export const REPORTED_CHECK_IN_APPROVAL_STATUSES = ["pending", "approved", "declined", "expired", "cancelled", "completed"] as const;
export type ReportedCheckInApproval = {
  id: string;
  status: typeof REPORTED_CHECK_IN_APPROVAL_STATUSES[number];
  expiresAt: string;
  requestedAt: string;
  salonName: string;
};
export const CHECK_IN_APPROVAL_UNAVAILABLE = "This check-in request is no longer available.";
export const isApprovalId = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);

/** Only the recipient RPC's public display contract crosses the UI boundary. */
export function readReportedCheckInApproval(value: unknown, expectedId: string): ReportedCheckInApproval | null {
  if (!value || typeof value !== "object") return null;
  const envelope = value as { ok?: unknown; attempt?: unknown };
  if (envelope.ok !== true || !envelope.attempt || typeof envelope.attempt !== "object") return null;
  const attempt = envelope.attempt as Partial<ReportedCheckInApproval>;
  if (!isApprovalId(attempt.id) || attempt.id.toLowerCase() !== expectedId.toLowerCase()
    || !REPORTED_CHECK_IN_APPROVAL_STATUSES.includes(attempt.status as ReportedCheckInApproval["status"])
    || typeof attempt.expiresAt !== "string" || !Number.isFinite(Date.parse(attempt.expiresAt))
    || typeof attempt.requestedAt !== "string" || !Number.isFinite(Date.parse(attempt.requestedAt))
    || typeof attempt.salonName !== "string" || !attempt.salonName.trim() || attempt.salonName.length > 500) return null;
  return { id: attempt.id, status: attempt.status!, expiresAt: attempt.expiresAt, requestedAt: attempt.requestedAt, salonName: attempt.salonName };
}
