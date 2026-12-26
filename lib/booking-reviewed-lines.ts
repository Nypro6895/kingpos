// A slot is an estimate until save. Keep just the quote guard in the request,
// including an offline replay. A staff name or ID would pin an automatic choice.
type SlotLine = {serviceId: string; startAt: string; endAt: string; price?: number};
export type ReviewedBookingLine = Required<SlotLine>;
export const BOOKING_QUOTE_CHANGED = "The price or duration changed. Choose a time again to review the appointment.";

export function reviewedBookingLines(lines?: SlotLine[]): ReviewedBookingLine[] | undefined {
  if (!lines?.length || lines.some(line => line.price == null)) return undefined;
  return lines.map(({serviceId, startAt, endAt, price}) => ({serviceId, startAt, endAt, price: Number(price)}));
}
