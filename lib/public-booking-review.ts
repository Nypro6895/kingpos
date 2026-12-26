import type { PublicBookingSlot } from "@/lib/public-booking";
import { bookingDepositCents, type BookingDepositSettings } from "@/types/booking-deposit";

/** Comparison only. The browser's values never determine a price or grant a slot. */
export function reviewedDeposit(settings: BookingDepositSettings | null, totalCents: number) {
  return settings?.enabled ? JSON.stringify([
    settings.mode, settings.value, bookingDepositCents(totalCents, settings),
    settings.checkout, !!settings.testMode,
  ]) : "none";
}

export function reviewedBooking(slot: PublicBookingSlot, timezone: string, deposit: BookingDepositSettings | null) {
  const total = Math.round(slot.lines.reduce((sum, line) => sum + line.unitPrice, 0) * 100);
  return JSON.stringify([
    1, timezone, slot.startAt, slot.endAt, reviewedDeposit(deposit, total),
    slot.lines.map(line => [
      line.lineType, line.parentServiceId ?? null, line.serviceId, line.staffId,
      line.startAt, line.endAt, line.durationMinutes, line.cleanupBufferMinutes, Math.round(line.unitPrice * 100),
    ]),
  ]);
}

export function changedBookingReview(deposit: BookingDepositSettings | null) {
  return {
    ok: false, code: "review_changed", currentDeposit: deposit,
    message: "The salon updated your options, price, time or deposit. Review the details again before confirming.",
  };
}
