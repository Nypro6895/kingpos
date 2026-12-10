"use client";

import { beginReportedCheckInApprovalAction, readReportedCheckInApprovalAction, cancelReportedCheckInApprovalAction, completeReportedCheckInApprovalAction, completeNameReportedCheckInApprovalAction } from "@/app/pos/customer-display/reported-check-in-actions";
import type { PairedDisplayTransport } from "@/lib/portable-workstation-client";
import type { ReportedCheckInAttemptResult, ReportedCheckInCompleteResult } from "./reported-check-in-types";

export function reportedCheckInCommands(token: string, transport?: PairedDisplayTransport) {
  return {
    begin: (phone: string, requestId: string): Promise<ReportedCheckInAttemptResult> => transport ? transport.command("reported-checkin.begin", { phone, requestId }) : beginReportedCheckInApprovalAction({ token, phone, requestId }),
    read: (attemptId: string): Promise<ReportedCheckInAttemptResult> => transport ? transport.command("reported-checkin.read", { attemptId }) : readReportedCheckInApprovalAction({ token, attemptId }),
    cancel: (attemptId: string): Promise<ReportedCheckInAttemptResult> => transport ? transport.command("reported-checkin.cancel", { attemptId }) : cancelReportedCheckInApprovalAction({ token, attemptId }),
    complete: (attemptId: string, phone: string): Promise<ReportedCheckInCompleteResult> => transport ? transport.command("reported-checkin.complete", { attemptId, phone }) : completeReportedCheckInApprovalAction({ token, phone, attemptId }),
    name: (attemptId: string, phone: string, name: string): Promise<ReportedCheckInCompleteResult> => transport ? transport.command("reported-checkin.name", { attemptId, phone, name }) : completeNameReportedCheckInApprovalAction({ token, phone, attemptId, name }),
  };
}
