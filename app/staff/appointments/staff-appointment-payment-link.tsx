"use client";

import {useRef, useState} from "react";
import {useRouter} from "next/navigation";
import {WorkspaceText, useWorkspaceTranslation} from "@/components/workspace-language";
import "./staff-appointments.css";
import {StaffConfirmBookingButton} from "./staff-confirm-booking-button";
import {StaffNoShowButton} from "./staff-no-show-button";
import type {StaffAppointmentLine} from "@/lib/staff-appointments";

export function StaffAppointmentActions({appointment}:{appointment:StaffAppointmentLine}) {
  const active=!["cancelled","no_show","completed"].includes(appointment.status);
  const requiresConfirmation=appointment.status==="pending"||appointment.confirmationStatus==="requested";
  const paymentPending=appointment.paymentStatus==="pending";
  const noShowEligible=active&&!appointment.ticketId&&["pending","confirmed"].includes(appointment.status)&&appointment.lineStatus==="scheduled"&&appointment.noShowEligible&&!paymentPending;
  return <div className="staff-schedule-row-actions">
    {active&&paymentPending?appointment.salonId?<StaffAppointmentPaymentLink salonId={appointment.salonId} bookingId={appointment.bookingId}/>:<p><WorkspaceText text="Awaiting customer payment. Refresh the schedule to open its payment link."/></p>:active&&requiresConfirmation?<StaffConfirmBookingButton bookingId={appointment.bookingId}/>:null}
    <StaffNoShowButton bookingId={appointment.bookingId} confirmed={!requiresConfirmation} eligible={noShowEligible}/>
  </div>;
}

export function StaffAppointmentPaymentLink({salonId, bookingId}:{salonId:string;bookingId:string}) {
  const t=useWorkspaceTranslation(),router=useRouter(),inFlight=useRef(false);
  const [pending,setPending]=useState(false),[error,setError]=useState(""),[copied,setCopied]=useState(false);
  const [link,setLink]=useState<{url:string;message:string;paymentRequired:boolean}|null>(null);
  async function recover() {
    if(inFlight.current)return;
    inFlight.current=true;setPending(true);setError("");setCopied(false);
    try {
      const response=await fetch("/api/staff/create-appointment",{method:"POST",headers:{"Content-Type":"application/json"},
        signal:AbortSignal.timeout(15000),body:JSON.stringify({action:"payment-link",salonId,bookingId})});
      const data=await response.json();
      if(!response.ok)throw new Error(data.message||"The payment link could not load. Please retry.");
      const url=typeof data.checkoutUrl==="string"?new URL(data.checkoutUrl,window.location.origin):null;
      if(url&&url.protocol!=="https:"&&url.origin!==window.location.origin)throw new Error("The payment link could not load. Please retry.");
      setLink({url:url?.href??"",message:data.message||"This appointment is waiting for customer payment.",paymentRequired:data.paymentRequired!==false});
    }catch(cause){setError(cause instanceof Error?cause.message:"The payment link could not load. Please retry.");}
    finally{inFlight.current=false;setPending(false);}
  }
  return <section className="staff-payment-recovery" aria-label={t("Appointment payment")}>
    <p className="staff-payment-status"><WorkspaceText text="Awaiting customer payment"/></p>
    <button type="button" className="staff-appointments-secondary-button" disabled={pending} aria-busy={pending} onClick={()=>void recover()}><WorkspaceText text={pending?"Loading payment link…":link?"Refresh payment link":"Payment link"}/></button>
    {error?<p role="alert"><WorkspaceText text={error}/></p>:null}
    {link?<div className="staff-payment-link-details"><p role="status"><WorkspaceText text={link.message}/></p>
      {link.url?<><a href={link.url} target="_blank" rel="noopener noreferrer" className="staff-appointments-primary-button"><WorkspaceText text="Open customer payment link"/></a>
        <button type="button" className="staff-appointments-secondary-button" onClick={async()=>{try{await navigator.clipboard.writeText(link.url);setCopied(true);setError("");}catch{setError("Select and copy the payment link below.");}}}><WorkspaceText text={copied?"Payment link copied":"Copy payment link"}/></button>
        <label><WorkspaceText text="Payment link"/><input aria-label={t("Payment link")} readOnly value={link.url} onFocus={event=>event.currentTarget.select()}/></label></>:null}
      {!link.paymentRequired?<button type="button" className="staff-appointments-secondary-button" onClick={()=>router.refresh()}><WorkspaceText text="Refresh schedule"/></button>:null}
    </div>:null}
  </section>;
}
