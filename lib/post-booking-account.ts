/** Return paths carry one booking capability, never contact or password fields. */
export function postBookingClaimPath(token: string) {
  return /^[a-f0-9]{64}$/i.test(token) ? `/booking/manage/${token.toLowerCase()}?claim=1` : null;
}

export function isPostBookingClaimPath(path: string) {
  return /^\/booking\/manage\/[a-f0-9]{64}\?claim=1$/i.test(path);
}

export function postBookingAccountPath(token: string) {
  return /^[a-f0-9]{64}$/i.test(token) ? `/booking/manage/${token.toLowerCase()}?account=1` : null;
}

export function postBookingPersonalPath(bookingId: string) {
  return `/beauty?booking=${encodeURIComponent(bookingId)}&saved=1`;
}

export function postBookingSelection(args: Record<string, unknown>): { booking?: string; saved?: "1" } | null {
  if (Object.keys(args).some(key => key !== "booking" && key !== "saved")) return null;
  if (args.booking !== undefined && (typeof args.booking !== "string" || !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(args.booking))) return null;
  if (args.saved !== undefined && (args.saved !== "1" || !args.booking)) return null;
  return { ...(typeof args.booking === "string" ? { booking: args.booking.toLowerCase() } : {}), ...(args.saved === "1" ? { saved: "1" as const } : {}) };
}
