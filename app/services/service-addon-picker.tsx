"use client";

import { WorkspaceText } from "@/components/workspace-language";

import { wouldCreateServiceAddOnCycle } from "@/lib/service-contract";

import type { ServiceWorkspaceService } from "@/types/service";

export function ServiceAddOnPicker({services,selectedIds,disabled,onChange,parentServiceId}:{parentServiceId?:string|null;services:ServiceWorkspaceService[];selectedIds:string[];disabled:boolean;onChange:(ids:string[])=>void}) {

 const options=services.filter(service=>service.id!==parentServiceId);
 const links=new Map(services.map(service=>[service.id,service.addOnServiceIds]));

 return <section className="service-editor__section service-addon-picker">

  <h3><WorkspaceText text="Add-ons" /></h3>

  <p><WorkspaceText text="Choose an existing service or an item from Add-ons. Its price, time and staff are managed in the shared catalog." /></p>

  {options.length ? options.map(service=>{const circular=Boolean(parentServiceId&&wouldCreateServiceAddOnCycle({addOnIdsByServiceId:links,parentServiceId,addOnServiceId:service.id}));return <label className="booking-option-row" key={service.id}>

   <input type="checkbox" disabled={disabled||(circular&&!selectedIds.includes(service.id))||(!service.is_active&&!selectedIds.includes(service.id))} checked={selectedIds.includes(service.id)} onChange={event=>onChange(event.target.checked?[...selectedIds,service.id]:selectedIds.filter(id=>id!==service.id))}/>

   <span className="booking-option-row__body"><strong>{service.name}</strong><span>${Number(service.base_price).toFixed(2)} · {service.duration_minutes} min · {service.category||"Services"}{circular?" · Circular link not allowed":""}{!service.is_active ? " · Inactive" : ""}</span></span>

  </label>}) : <p><WorkspaceText text="Create another service or add-on first, then select it here." /></p>}

 </section>;

}

