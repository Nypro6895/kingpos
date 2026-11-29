/** Shared category marker also covers catalogs cached by older POS clients. */
export function isAddOnCategory(category: string | null | undefined) {
  return /^add[\s-]?ons?$/i.test(category?.trim() ?? "");
}
export function isCatalogAddOn(service: {category?: string | null; booking_parent_service_id?: string | null; booking_add_on_group?: string | null}) {
  return Boolean(service.booking_parent_service_id || service.booking_add_on_group || isAddOnCategory(service.category));
}
