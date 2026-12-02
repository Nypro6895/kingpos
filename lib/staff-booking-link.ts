import type { StaffBookingReadiness } from "@/lib/booking-setup";

/** Public links must keep working when copied from a local preview or native app. */
export function staffBookingLink(salonId: string, staffId: string) {
  return `https://reylumi.com/book/${encodeURIComponent(salonId)}?staffId=${encodeURIComponent(staffId)}`;
}

export function staffBookingLinkStatus({ active = true, enabled, readiness, salonOpen }: {
  active?: boolean;
  enabled: boolean;
  readiness?: StaffBookingReadiness | null;
  salonOpen?: boolean;
}) {
  if (!active) return "Inactive staff · not accepting bookings";
  if (!enabled) return "Off · not accepting online bookings";
  if (salonOpen === false) return "Salon is not accepting online bookings";
  const reason = readiness?.reasons.find(item => item.code !== "online_booking_disabled");
  if (reason) return reason.label;
  return readiness ? "Accepting online bookings" : "Check booking setup before sharing";
}
