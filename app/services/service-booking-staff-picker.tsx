"use client";
import { useRef, useState } from "react";
import { WorkspaceText, useWorkspaceTranslation } from "@/components/workspace-language";
import { createServiceBookingStaffAction } from "@/app/services/actions";
import type { ServiceBookingStaff } from "@/types/service";
export function ServiceBookingStaffPicker({staff,selectedIds,disabled,canCreate,expectedSalonId,onChange,onBusyChange,onCreated}:{staff:ServiceBookingStaff[];selectedIds:string[];disabled:boolean;canCreate:boolean;expectedSalonId?:string;onChange:(ids:string[])=>void;onBusyChange:(busy:boolean)=>void;onCreated:(staff:ServiceBookingStaff)=>void}) {
 const t=useWorkspaceTranslation();const[created,setCreated]=useState<ServiceBookingStaff[]>([]);const[adding,setAdding]=useState(false);const[name,setName]=useState("");const[busy,setBusy]=useState(false);const[error,setError]=useState("");const lock=useRef(false);
 const members=[...staff,...created.filter(member=>!staff.some(existing=>existing.id===member.id))];
 async function create(){if(lock.current)return;if(!name.trim()){setError("Enter a staff display name.");return;}lock.current=true;setBusy(true);onBusyChange(true);setError("");
  try{const result=await createServiceBookingStaffAction(name,expectedSalonId);if(!result.ok){setError(result.error);return;}setCreated(items=>[...items,result.staff]);onCreated(result.staff);onChange([...selectedIds.filter(id=>id!==result.staff.id),result.staff.id]);setAdding(false);setName("");}
  catch{setError("Could not create staff. Your service draft is still here. Try again.");}finally{lock.current=false;setBusy(false);onBusyChange(false);}
 }
 return <section className="service-create-staff" aria-label={t("Booking staff")}>
  <h3><WorkspaceText text="Booking staff" /></h3><p><WorkspaceText text="Choose who can perform this service for online appointments." /></p>
  <div className="booking-option-list">{members.map(member=><label key={member.id} className="booking-option-row" data-disabled={!member.bookingReady||undefined}><input type="checkbox" disabled={disabled||busy||!member.bookingReady} checked={selectedIds.includes(member.id)} onChange={event=>onChange(event.target.checked?[...selectedIds,member.id]:selectedIds.filter(id=>id!==member.id))}/><span className="booking-option-row__body"><strong>{member.displayName}</strong><span><WorkspaceText text={member.bookingReady?"Online booking enabled":member.isActive?"Online booking off":"Inactive professional"}/></span></span></label>)}</div>
  {!members.length&&<p><WorkspaceText text="No staff yet. Create a staff member below." /></p>}
  {!selectedIds.length&&<p className="services-inline-warning"><WorkspaceText text="Select booking staff before accepting online appointments." /></p>}
  {canCreate&&!adding&&<button type="button" className="services-text-action service-child-add" disabled={disabled} onClick={()=>setAdding(true)}><WorkspaceText text="+ Create staff" /></button>}
  {adding&&<div className="service-create-staff__form"><p><WorkspaceText text="This creates and enables a booking staff record immediately, even if you cancel the service draft." /></p><label className="services-field"><span><WorkspaceText text="Staff display name" /></span><input autoFocus maxLength={120} value={name} disabled={busy||disabled} onChange={event=>setName(event.target.value)} onKeyDown={event=>{if(event.key==="Enter"){event.preventDefault();void create();}}}/></label>{error&&<p role="alert">{t(error)}</p>}<div className="service-create-staff__actions"><button type="button" disabled={busy||disabled} className="services-text-action service-child-cancel" onClick={()=>{setAdding(false);setError("");}}><WorkspaceText text="Cancel staff creation" /></button><button type="button" disabled={busy||disabled} className="services-button services-button--primary" onClick={()=>void create()}><WorkspaceText text={busy?"Creating...":"Create and select staff"}/></button></div></div>}
 </section>;
}
