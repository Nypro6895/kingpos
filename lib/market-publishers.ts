/** System-owned identity. Never infer official status from a display name. */
export const REYLUMI_PUBLISHER_ID = "reylumi";
const INTERNAL_MODULES = new Set([
  "print-check", "booksms", "booking-deposit", "booking-policy", "payroll-data-download",
  "campaigns", "vietnamese-language", "checkin-receipt", "service-relay", "tax-company",
]);
export function internalPublisherId(moduleId: string): string | undefined {
  return INTERNAL_MODULES.has(moduleId) ? REYLUMI_PUBLISHER_ID : undefined;
}
export function developerPublisherKey(organizationId: unknown): string | undefined {
  return typeof organizationId === "string" && /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(organizationId)
    ? `developer-${organizationId.toLowerCase()}` : undefined;
}
export function publisherOrganizationId(key: string): string | undefined {
  const id = key.startsWith("developer-") ? key.slice(10) : "";
  return developerPublisherKey(id) === key ? id : undefined;
}
export function publisherHref(key: string): string {
  return `/market/publishers/${encodeURIComponent(key)}`;
}
export type PublisherPlugin = { id: string; name: string; summary: string; price: string; href: string; category?: string; symbol?: string; color?: string; availabilityNote?: string };
export type MarketPublisher = {
  id: string; name: string; official: boolean; description: string;
  website?: string; supportHref?: string; privacyHref?: string; plugins: PublisherPlugin[];
};
export function safePublisherWebsite(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password) return undefined;
    return url.href;
  } catch { return undefined; }
}
