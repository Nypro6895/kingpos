export const SERVICE_CATEGORY_PALETTE = ["#ea8a46", "#3b9e93", "#9973c2", "#5792cf", "#d47799", "#b49b3c"];

export type CatalogService = {
  image_enabled?:boolean;image_path?:string|null;price_is_starting?:boolean;booking_add_on_group?:"one"|"many"|null;
  add_on_service_ids?:string[];add_on_links?:Array<{add_on_service_id:string;is_active:boolean}>;
  id: string;
  name: string;
  category?: string | null;
  base_price?: number | string | null;
  requested?: boolean;
  booking_parent_service_id?: string | null;
};

export function serviceAddOnIds(service: CatalogService) {return service.add_on_service_ids ?? service.add_on_links?.filter(link=>link.is_active).map(link=>link.add_on_service_id) ?? [];}
export function serviceCatalogParent(services: CatalogService[], selectedId?: string | null) {
 const selected=services.find(service=>service.id===selectedId);if(!selected)return null;
 if(selected.booking_parent_service_id)return services.find(service=>service.id===selected.booking_parent_service_id)??null;
 return selected;
}
export function serviceIsExtraFor(parent:CatalogService,service:CatalogService){return serviceAddOnIds(parent).includes(service.id)||service.booking_parent_service_id===parent.id;}

// Add-ons use the active main-service occurrence and its staff. Repeated clicks
// focus the existing extra within that occurrence instead of adding it twice.
export function findPosAddOnTarget<T extends { id: string; service_id: string | null; staff_id: string | null }>(
  services: CatalogService[], lines: T[], activeLineId: string | null, addOnId: string,
) {
  const activeIndex=lines.findIndex(line=>line.id===activeLineId),active=lines[activeIndex];
  const extra=services.find(service=>service.id===addOnId);if(!active?.staff_id||!extra)return null;
  let parentIndex=activeIndex;
  while(parentIndex>=0){
   const line=lines[parentIndex],candidate=services.find(service=>service.id===line.service_id);
   if(line.staff_id===active.staff_id&&candidate&&serviceIsExtraFor(candidate,extra)&&lines.slice(parentIndex+1,activeIndex+1).every(part=>{
    if(part.staff_id!==active.staff_id)return true;const service=services.find(service=>service.id===part.service_id);return Boolean(service&&serviceIsExtraFor(candidate,service));
   }))break;
   parentIndex--;
  }
  if(parentIndex<0)return null;
  const parent=services.find(service=>service.id===lines[parentIndex].service_id)!;
  let end=parentIndex+1;while(end<lines.length){const line=lines[end],service=services.find(service=>service.id===line.service_id);if(line.staff_id===active.staff_id&&(!service||!serviceIsExtraFor(parent,service)))break;end++;}
  if(activeIndex>=end)return null;
  return{parentLine:lines[parentIndex],existing:lines.slice(parentIndex+1,end).find(line=>line.service_id===addOnId&&line.staff_id===active.staff_id)??null,insertAt:end};
}

export function serviceCategoryColor(category: string, colors: Record<string, string> = {}) {
  if (/^#[0-9a-f]{6}$/i.test(colors[category] ?? "")) return colors[category];
  const hash = Array.from(category).reduce((value, char) => (value * 31 + char.charCodeAt(0)) >>> 0, 0);
  return SERVICE_CATEGORY_PALETTE[hash % SERVICE_CATEGORY_PALETTE.length];
}

export function serviceDefaultAmount(price: unknown) {
  const amount = Number(price);
  return Number.isFinite(amount) && amount > 0 ? String(Math.round(amount * 100) / 100) : "";
}
