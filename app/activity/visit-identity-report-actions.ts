"use server";

import { createAuthenticatedSupabaseServerClient } from "@/lib/supabase/server";
import type { VisitIdentityRecordKind, VisitIdentityReport, VisitIdentityReportResult } from "@/lib/visit-identity-report";
import { VISIT_IDENTITY_REPORT_STATUSES } from "@/lib/visit-identity-report";
import { revalidatePath } from "next/cache";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function validRecord(kind: string, recordId: string) {
  return ["visit", "purchase", "booking"].includes(kind) && uuid.test(recordId);
}

function readReport(value: unknown): VisitIdentityReport | null {
  if (!value || typeof value !== "object") return null;
  const report = value as Partial<VisitIdentityReport>;
  if (typeof report.id !== "string" || !uuid.test(report.id)
    || !VISIT_IDENTITY_REPORT_STATUSES.includes(report.status as VisitIdentityReport["status"])
    || typeof report.reportedAt !== "string") return null;
  return {
    id: report.id,
    status: report.status as VisitIdentityReport["status"],
    reportedAt: report.reportedAt,
    nameVerifiedAt: typeof report.nameVerifiedAt === "string" ? report.nameVerifiedAt : null,
  };
}

export async function loadVisitIdentityReportAction(input: { kind: VisitIdentityRecordKind; recordId: string }): Promise<VisitIdentityReportResult> {
  if (!validRecord(input.kind, input.recordId)) return { error: "This history record is unavailable." };
  try {
    const client = await createAuthenticatedSupabaseServerClient();
    if (!client) return { error: "Sign in to view your report." };
    const { data, error } = await client.rpc("get_my_visit_identity_report", { p_kind: input.kind, p_record: input.recordId });
    if (error) return { error: "Your report could not be loaded. Please try again." };
    return { report: readReport(data?.report), error: null };
  } catch {
    return { error: "Your report could not be loaded. Please try again." };
  }
}

export async function reportVisitIdentityAction(input: { kind: VisitIdentityRecordKind; recordId: string; requestId: string }): Promise<VisitIdentityReportResult> {
  if (!validRecord(input.kind, input.recordId) || !uuid.test(input.requestId)) return { error: "This history record is unavailable." };
  try {
    const client = await createAuthenticatedSupabaseServerClient();
    if (!client) return { error: "Sign in to report this record." };
    const { data, error } = await client.rpc("report_my_visit_identity", { p_kind: input.kind, p_record: input.recordId, p_request: input.requestId });
    if (error) return { error: error.code === "42501" ? "This history record is unavailable." : "Your report could not be saved. Please try again." };
    const report = readReport(data?.report);
    if (!report) return { error: "Your report could not be confirmed. Please retry." };
    for (const path of ["/activity", "/my-bookings", "/notifications"]) revalidatePath(path);
    if (input.kind === "purchase") revalidatePath(`/activity/receipts/${input.recordId}`);
    return { report, error: null };
  } catch {
    return { error: "Your report could not be saved. Please try again." };
  }
}
