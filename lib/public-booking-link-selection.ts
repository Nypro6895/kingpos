const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function publicBookingLinkServiceIds(value: string | string[] | undefined): string[] {
  if (value === undefined) return [];
  const ids = (Array.isArray(value) ? value : [value]).flatMap(item => item.split(",").map(id => id.trim()));
  if (!ids.length || ids.length > 20 || ids.some(id => !UUID.test(id))) return [];
  return [...new Set(ids)];
}

/** Generic entry needs public metadata, not the whole conflict window. Exact
 * time and fully selected links retain their server-verified initial slots. */
export function publicBookingEntryReadOptions(params: Partial<Record<"startAt" | "serviceId" | "serviceIds" | "staffId" | "inspiration" | "lookId", string | string[]>>) {
  const first = (value: string | string[] | undefined) => Array.isArray(value) ? value[0] : value;
  const requestedStart = first(params.startAt);
  const hasRequestedStart = Boolean(requestedStart && Number.isFinite(Date.parse(requestedStart)));
  const hasInspiration = [first(params.inspiration), first(params.lookId)].some(value => Boolean(value && UUID.test(value)));
  const services = publicBookingLinkServiceIds(params.serviceIds ?? params.serviceId);
  const staff = first(params.staffId);
  return { deferAvailability: !hasRequestedStart, resolveKnownAvailability: hasInspiration || Boolean(services.length && staff && UUID.test(staff)) };
}
