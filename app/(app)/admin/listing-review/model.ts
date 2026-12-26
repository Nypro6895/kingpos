import { PLATFORM_ADMIN_PERMISSIONS as P } from "@/types/platform-admin";

export type ListingSource = "location" | "thread" | "report";
export type ListingRecord = {
  id: string;
  kind: "thread" | "report";
  category: string | null;
  reference: string;
  title: string;
  status: string;
  created_at: string;
  updated_at: string;
  reason: string | null;
  customer_name?: string;
  customer_email?: string;
  needs_delivery_review?: boolean;
};
export type ListingSalon = {
  id: string;
  name: string;
  address: string | null;
  status: string;
  ownership: "claimed" | "unclaimed" | "pending";
  is_public: boolean;
  discovery_enabled: boolean;
  admin_hidden: boolean;
  can_hide: boolean;
  can_restore: boolean;
  version: string;
};
export type ListingContext = {
  salon: ListingSalon | null;
  link_kind: "explicit" | "url" | "ambiguous" | "none" | "unlinked" | "direct" | "missing";
  link_version: string;
  can_link: boolean;
  items: ListingRecord[];
  source_item: ListingRecord | null;
  total: number;
  page: number;
  page_size: number;
  history: {
    id: string;
    action: "hide" | "restore" | "link" | "unlink";
    actor_name: string | null;
    created_at: string;
    reason: string;
  }[];
};

export function isListingSource(value: unknown): value is ListingSource {
  return value === "location" || value === "report" || value === "thread";
}

export function canReadListing(source: ListingSource, permissions: readonly string[]) {
  return permissions.includes(P.access) && permissions.includes(P.locationsRead)
    && (source === "location" || permissions.includes(source === "thread" ? P.inboxRead : P.reportsRead));
}

export function listingAction(salon: ListingSalon, permissions: readonly string[]) {
  if (!permissions.includes(P.locationsUpdateStatus) || salon.status !== "active") return null;
  if (salon.can_restore && salon.admin_hidden && !salon.discovery_enabled) return "restore";
  if (salon.can_hide && salon.is_public && !salon.admin_hidden) return "hide";
  return null;
}

// Only the current page and the record being reviewed can be selected.
// A listing match is never proof that two requests came from the same person.
export function resolutionOptions(data: ListingContext, permissions: readonly string[], describe = (row: ListingRecord) => row.title) {
  const items = [...data.items];
  const current = data.source_item;
  if (current && !items.some(row => row.kind === current.kind && row.id === current.id)) items.unshift(current);
  const reports = permissions.includes(P.reportsRead) ? items.flatMap(row =>
    row.kind === "report" && row.category === "salon_report"
      ? [{ id: row.id, report_number: row.reference, status: row.status, updated_at: row.updated_at, summary: describe(row) }]
      : []) : [];
  const threads = permissions.includes(P.inboxRead) ? items.flatMap(row =>
    row.kind === "thread" && row.customer_email
      ? [{ id: row.id, customer_email: row.customer_email, customer_name: row.customer_name,
        status: row.status, updated_at: row.updated_at, needs_delivery_review: row.needs_delivery_review }]
      : []) : [];
  return { reports, threads };
}
