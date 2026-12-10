export type VisitIdentityRecordKind = "visit" | "purchase" | "booking";
export const VISIT_IDENTITY_REPORT_STATUSES = ["pending_name_check", "name_verified", "needs_review", "app_verified", "reviewed", "wrong_number"] as const;

export type VisitIdentityReport = {
  id: string;
  status: typeof VISIT_IDENTITY_REPORT_STATUSES[number];
  reportedAt: string;
  nameVerifiedAt: string | null;
};

export function visitIdentityReportStatusLabel(status: VisitIdentityReport["status"]) {
  return status === "name_verified" ? "Name confirmed" : status === "app_verified" ? "Check-in confirmed"
    : status === "reviewed" ? "Reviewed" : status === "wrong_number" ? "Wrong number"
      : status === "needs_review" ? "Report recorded · Needs review" : "Report recorded";
}

// Later proof confirms a new check-in. The disputed record stays reported.
export function visitIdentityReportMessage(status: VisitIdentityReport["status"]) {
  if (status === "name_verified" || status === "app_verified") {
    return "A later check-in was confirmed. Future check-ins here can use your number as usual.";
  }
  if (status === "pending_name_check") {
    return "The next check-in with this number at this salon will need confirmation.";
  }
  if (status === "needs_review") return "The number on this visit could not be matched to a verified number on your account.";
  return "This report is saved in your history.";
}

export type VisitIdentityReportResult =
  | { report: VisitIdentityReport | null; error: null }
  | { error: string; report?: never };
