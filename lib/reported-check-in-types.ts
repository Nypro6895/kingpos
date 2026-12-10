import type { CustomerDisplayPhoneResult } from "@/app/pos/actions";

export const REPORTED_CHECK_IN_STATUSES = ["pending", "approved", "declined", "expired", "cancelled", "completed"] as const;
export type ReportedCheckInAttempt = {
  id: string;
  status: typeof REPORTED_CHECK_IN_STATUSES[number];
  expiresAt: string;
  requestedAt: string;
};
export type ReportedCheckInFailure = { ok: false; code?: string; error: string };
export type ReportedCheckInAttemptResult = { ok: true; attempt: ReportedCheckInAttempt } | ReportedCheckInFailure;
export type ReportedCheckInCompleteResult = { ok: true; data: CustomerDisplayPhoneResult } | ReportedCheckInFailure;
export type ReportedCheckInOperation = "begin" | "read" | "cancel" | "complete" | "name";
export type ReportedCheckInInput = { phone?: string; requestId?: string; attemptId?: string; name?: string };

export function readReportedCheckInAttempt(value: unknown): ReportedCheckInAttempt | null {
  if (!value || typeof value !== "object") return null;
  const item = value as Record<string, unknown>;
  if (typeof item.id !== "string" || !/^[a-f\d]{8}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{12}$/i.test(item.id)
    || !REPORTED_CHECK_IN_STATUSES.includes(item.status as ReportedCheckInAttempt["status"])
    || typeof item.expiresAt !== "string" || !Number.isFinite(Date.parse(item.expiresAt))
    || typeof item.requestedAt !== "string" || !Number.isFinite(Date.parse(item.requestedAt))) return null;
  return { id: item.id, status: item.status as ReportedCheckInAttempt["status"], expiresAt: item.expiresAt, requestedAt: item.requestedAt };
}
