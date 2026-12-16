import { notificationBookingRevision } from "./notification-booking-commit-client";

export type BookingConfirmationReceipt = { id: string; status: string; confirmationStatus: string; updatedAt: string };

/** A status-only acknowledgement may project onto exactly the reviewed row.
 * It must not relabel older cached dates, customers or assignments. */
export function canApplyBookingConfirmation(row: { id: string; updated_at: string }, expectedUpdatedAt: string, receipt: BookingConfirmationReceipt | undefined): receipt is BookingConfirmationReceipt {
  if (!receipt || receipt.id !== row.id || receipt.status !== "confirmed" || receipt.confirmationStatus !== "confirmed") return false;
  const actual = notificationBookingRevision(row.updated_at), expected = notificationBookingRevision(expectedUpdatedAt), committed = notificationBookingRevision(receipt.updatedAt);
  return actual !== null && expected !== null && committed !== null && actual === expected && committed > expected;
}
