"use server";

import { runReportedCheckInApproval } from "@/lib/reported-check-in-server";
import type { ReportedCheckInAttemptResult, ReportedCheckInCompleteResult } from "@/lib/reported-check-in-types";

export async function beginReportedCheckInApprovalAction(input: { token: string; phone: string; requestId: string }): Promise<ReportedCheckInAttemptResult> {
  return await runReportedCheckInApproval("begin", input, input?.token) as ReportedCheckInAttemptResult;
}
export async function readReportedCheckInApprovalAction(input: { token: string; attemptId: string }): Promise<ReportedCheckInAttemptResult> {
  return await runReportedCheckInApproval("read", input, input?.token) as ReportedCheckInAttemptResult;
}
export async function cancelReportedCheckInApprovalAction(input: { token: string; attemptId: string }): Promise<ReportedCheckInAttemptResult> {
  return await runReportedCheckInApproval("cancel", input, input?.token) as ReportedCheckInAttemptResult;
}
export async function completeReportedCheckInApprovalAction(input: { token: string; phone: string; attemptId: string }): Promise<ReportedCheckInCompleteResult> {
  return await runReportedCheckInApproval("complete", input, input?.token) as ReportedCheckInCompleteResult;
}
export async function completeNameReportedCheckInApprovalAction(input: { token: string; phone: string; attemptId: string; name: string }): Promise<ReportedCheckInCompleteResult> {
  return await runReportedCheckInApproval("name", input, input?.token) as ReportedCheckInCompleteResult;
}
