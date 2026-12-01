import { isCatalogAddOn } from './service-addons';
export const CHECKIN_SERVICES_KEY = 'kingpos:customer-checkin-services:v1';
export const CHECKIN_SERVICES_CHANGED = 'kingpos:customer-checkin-services-changed';
export type CheckInServiceOptions = { showCategories: boolean; includeAddOns: boolean; addOnIds?: string[] };
export const DEFAULT_CHECKIN_SERVICE_OPTIONS: CheckInServiceOptions = { showCategories: false, includeAddOns: true };
export function normalizeCheckInServiceOptions(value: unknown): CheckInServiceOptions {
 const input = value && typeof value === 'object' ? value as Record<string, unknown> : {};
 return { showCategories: input.showCategories === true, includeAddOns: input.includeAddOns !== false,
  ...(Array.isArray(input.addOnIds) ? { addOnIds: [...new Set(input.addOnIds.filter((id): id is string => typeof id === 'string' && id.length <= 128))].slice(0,10000) } : {}) };
}
export function checkInServiceVisible(service: {id:string;isAddOn?:boolean; category?:string|null;booking_parent_service_id?:string|null;booking_add_on_group?:string|null}, options:CheckInServiceOptions) {
 return options.includeAddOns || !(service.isAddOn || options.addOnIds?.includes(service.id) || isCatalogAddOn(service));
}
export function readCheckInServiceOptions(): CheckInServiceOptions {
 try { return normalizeCheckInServiceOptions(JSON.parse(localStorage.getItem(CHECKIN_SERVICES_KEY) ?? '{}')); } catch { return {...DEFAULT_CHECKIN_SERVICE_OPTIONS}; }
}
