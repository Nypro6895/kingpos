const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function publicBookingLinkServiceIds(value: string | string[] | undefined): string[] {
  if (value === undefined) return [];
  const ids = (Array.isArray(value) ? value : [value]).flatMap(item => item.split(",").map(id => id.trim()));
  if (!ids.length || ids.length > 20 || ids.some(id => !UUID.test(id))) return [];
  return [...new Set(ids)];
}
