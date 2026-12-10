import type { ServiceOrderRow } from "@/types/service";

type OrderedService = {
  id: string;
  name: string;
  category: string | null;
  booking_category_order?: number | null;
  booking_service_order?: number | null;
  booking_parent_service_id?: string | null;
};

export const serviceCategoryKey = (category: string | null) => category?.trim() || "";
/** The save_service_workspace transaction orders only top-level catalog rows. */
export const isBookingOrderService = (service: OrderedService) => !service.booking_parent_service_id;
const rank = (value: number | null | undefined) => Number.isSafeInteger(value) && value! >= 0 ? value! : Number.MAX_SAFE_INTEGER;

/** One grouping rule for Settings, previews, and both public booking surfaces. */
export function groupServiceCatalog<T extends OrderedService>(services: T[], serviceIds?: string[] | null, categoryKeys?: string[] | null) {
  const groups = new Map<string, T[]>();
  for (const service of services) {
    const key = serviceCategoryKey(service.category);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(service);
  }
  const servicePositions = new Map(serviceIds?.map((id, index) => [id, index]));
  const categoryPositions = new Map(categoryKeys?.map((key, index) => [key, index]));
  const groupRank = (key: string, items: T[]) => categoryPositions.get(key) ?? Math.min(...items.map(item => rank(item.booking_category_order)));
  return [...groups].sort(([a, aa], [b, bb]) => groupRank(a, aa) - groupRank(b, bb) || Number(!a) - Number(!b) || a.localeCompare(b, "en"))
    .map(([key, items]) => ({ key, label: key || "Uncategorized", services: [...items].sort((a, b) =>
      (servicePositions.get(a.id) ?? rank(a.booking_service_order)) - (servicePositions.get(b.id) ?? rank(b.booking_service_order)) ||
      a.name.localeCompare(b.name, "en") || a.id.localeCompare(b.id)) }));
}

export function serviceOrderSnapshot(services: OrderedService[]): ServiceOrderRow[] {
  return services.filter(isBookingOrderService).map(service => ({ serviceId: service.id, category: serviceCategoryKey(service.category) || null,
    categoryOrder: service.booking_category_order ?? null, serviceOrder: service.booking_service_order ?? null }));
}

export function serializeServiceOrder(groups: ReturnType<typeof groupServiceCatalog>): ServiceOrderRow[] {
  const orderGroups = groups.map((group) => ({
    key: group.key,
    services: group.services.filter(isBookingOrderService),
  })).filter((group) => group.services.length);
  return orderGroups.flatMap((group, categoryOrder) =>
    group.services.map((service, serviceOrder) => ({
      serviceId: service.id, category: group.key || null, categoryOrder, serviceOrder,
    })),
  );
}

export function moveInList<T>(items: T[], from: number, to: number): T[] {
  if (from < 0 || to < 0 || from >= items.length || to >= items.length || from === to) return items;
  const next = [...items];
  next.splice(to, 0, next.splice(from, 1)[0]);
  return next;
}
