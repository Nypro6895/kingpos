import "server-only";
import { marketServiceClient } from "@/lib/market-payments";
import type { PosDeskService } from "@/types/pos-desk";

// Called only after the Portable session has been verified. Scope to that salon
// and to the existing RPC catalog; never expand the services returned by the RPC.
export async function withPortableServiceAddOns(services: PosDeskService[], salonId: string): Promise<PosDeskService[]> {
  if (!services.length) return services;
  const { data, error } = await marketServiceClient().from("services")
    .select("id, booking_parent_service_id").eq("salon_id", salonId).in("id", services.map(service=>service.id));
  if (error) throw new Error("Unable to load service groups. Please try again.");
  const parents = new Map((data ?? []).map(service=>[service.id,service.booking_parent_service_id]));
  return services.map(service=>({...service,booking_parent_service_id:parents.get(service.id) ?? null}));
}

/** Enrich only services admitted by the token-scoped customer catalog RPC. */
export async function withCustomerCatalogAddOns(services: import('@/types/customer-visit').CustomerVisitRequestedService[]) {
 if (!services.length) return services;
 const ids=services.map(service=>service.id);
 const [metadata,links]=await Promise.all([marketServiceClient().from('services').select('id, booking_parent_service_id, booking_add_on_group').in('id',ids),marketServiceClient().from('service_add_on_links').select('add_on_service_id').eq('is_active',true).in('add_on_service_id',ids)]);
 const {data,error}=metadata;
 if(error||links.error) throw new Error('Unable to load check-in service groups. Please try again.');
 const extras=new Set([...(data??[]).filter(service=>service.booking_parent_service_id||service.booking_add_on_group).map(service=>service.id),...(links.data??[]).map(link=>link.add_on_service_id)]);
 return services.map(service=>({...service,isAddOn:extras.has(service.id)}));
}
