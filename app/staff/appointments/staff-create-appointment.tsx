"use client";
import { useNativeDialogNavigation, useOverlayPortalHost } from "@/components/overlay-dismissal";
import { useOverlayViewport } from "@/components/use-overlay-viewport";
import { WorkspaceText, useWorkspaceTranslation } from "@/components/workspace-language";
import "./staff-appointments.css";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { StaffCustomerFields } from "./staff-customer-fields";
import { staffAvailableStarts, type StaffAvailableStart } from "@/lib/staff-booking-starts";
import { searchTextMatches } from "@/lib/search-normalization";

type Catalog = {enabled: boolean; customerContactVisible: boolean; staffId: string; timezone: string; slotIntervalMinutes?: number; services: {id: string; name: string; price: number; minutes: number}[]; staff: {id: string; name: string}[]; assignments: {staffId: string; serviceId: string}[]};
type Availability = {key: string; slots: StaffAvailableStart[]; error: string};
const endpoint = "/api/staff/create-appointment";
async function readResponse(response: Response) {
  const data = await response.json();
  if (!response.ok) throw new Error(data.message ?? "Unable to load booking options.");
  return data;
}
export function StaffCreationPermission({salonId}: {salonId: string}) {
  const __vt = useWorkspaceTranslation();

  const [enabled, setEnabled] = useState<boolean | null>(null), [busy, setBusy] = useState(false), [error, setError] = useState("");
  useEffect(() => {let active = true; fetch(`${endpoint}?salonId=${salonId}`).then(readResponse).then(data => {if(active) setEnabled(data.enabled);}).catch(error => {if(active)setError(error.message);}); return () => {active = false;};}, [salonId]);
  return <section id="staff-appointment-permission" className="flex flex-wrap items-center justify-between gap-3 border-y border-border-subtle bg-white px-5 py-4"><div><h3 className="text-sm font-semibold"><WorkspaceText text="Staff can create appointments" /></h3><p className="mt-1 text-xs text-text-secondary"><WorkspaceText text="Allow active staff to create appointments for this salon. Enabled by default." /></p></div><button type="button" role="switch" aria-label={__vt("Staff can create appointments")} aria-checked={enabled === true} disabled={busy || enabled === null} className="min-h-11 min-w-16 rounded-full border border-border-subtle px-4 text-sm font-semibold disabled:opacity-50" onClick={async () => {setBusy(true);setError("");try {const data=await fetch(endpoint,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({salonId,action:"permission",enabled:!enabled})}).then(readResponse);setEnabled(data.enabled);}catch(error){setError(error instanceof Error?error.message:"Unable to save.");}finally{setBusy(false);}}}>{busy ? <WorkspaceText text="Saving…" /> : enabled === null ? <WorkspaceText text="Loading…" /> : enabled ? "On" : "Off"}</button>{error ? <p role="alert" className="w-full text-sm text-red-700"><WorkspaceText text={error} /></p>:null}</section>;
}

export function StaffCreateAppointment(props: {salonId: string; date: string}) {
  return <StaffCreateForm key={props.salonId} {...props}/>;
}
function StaffCreateForm({salonId, date}: {salonId: string; date: string}) {
  const __vt = useWorkspaceTranslation();
  const portalHost = useOverlayPortalHost();

  const router = useRouter(), dialog = useRef<HTMLDialogElement>(null), inFlight = useRef(false);
  const [open, setOpen] = useState(false);
  useOverlayViewport(dialog, open, "panel");
  useNativeDialogNavigation(dialog);
  const [enabled,setEnabled]=useState(true), [catalog,setCatalog]=useState<Catalog|null>(null), [busy,setBusy]=useState(false), [error,setError]=useState("");
  const [staffId,setStaffId]=useState(""), [serviceIds,setServiceIds]=useState<string[]>([]), [key,setKey]=useState("");
  const [success,setSuccess]=useState("");
  const [payment, setPayment] = useState<{url: string; message: string} | null>(null), [copiedPayment, setCopiedPayment] = useState(false);
  const [appointmentDate, setAppointmentDate] = useState(date);
  const [appointmentTime, setAppointmentTime] = useState("");
  const [serviceQuery, setServiceQuery] = useState("");
  const [availabilityRevision, setAvailabilityRevision] = useState(0);
  const [availability, setAvailability] = useState<Availability>({key: "", slots: [], error: ""});
  const availabilityKey = JSON.stringify([salonId, appointmentDate, staffId, serviceIds, availabilityRevision]);
  const canReadAvailability = open && Boolean(catalog) && Boolean(staffId) && serviceIds.length > 0 && /^\d{4}-\d{2}-\d{2}$/.test(appointmentDate);
  const isLoadingAvailability = canReadAvailability && availability.key !== availabilityKey;
  const currentAvailability = availability.key === availabilityKey ? availability : {key: availabilityKey, slots: [], error: ""};
  const selectedStart = `${appointmentDate}T${appointmentTime}`;
  const selectedAvailable = currentAvailability.slots.some(slot => slot.startLocal === selectedStart);
  const pending = useRef<Promise<void> | null>(null), loadedAt = useRef(0);
  const [catalogError, setCatalogError] = useState("");
  const loadCatalog = useCallback(() => {
    if (pending.current) return pending.current;
    if (Date.now() - loadedAt.current < 60_000) return Promise.resolve();
    setCatalogError("");
    pending.current = fetch(`${endpoint}?salonId=${salonId}&catalog=1`, {signal: AbortSignal.timeout(15000)})
      .then(readResponse).then((data: Catalog) => {
        setEnabled(data.enabled);
        if (data.enabled) {setCatalog(data);setStaffId(current => current || data.staffId);loadedAt.current=Date.now();}
      }).catch(() => setCatalogError("Booking options could not load. Please retry."))
      .finally(() => {pending.current=null;});
    return pending.current;
  }, [salonId]);
  useEffect(() => {void loadCatalog();}, [loadCatalog]);
  useEffect(() => {
    if (!canReadAvailability) return;
    const controller = new AbortController();
    let active = true;
    const timer = setTimeout(async () => {
      try {
        const data = await fetch(endpoint, {method: "POST", headers: {"Content-Type": "application/json"},
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]),
          body: JSON.stringify({action: "availability", salonId, date: appointmentDate, staffId, serviceIds})}).then(readResponse);
        if (active) setAvailability({key: availabilityKey, slots: staffAvailableStarts(data.slots, appointmentDate), error: ""});
      } catch (error) {
        if (active) setAvailability({key: availabilityKey, slots: [], error: error instanceof Error ? error.message : "Available times could not load. Please retry."});
      }
    }, 150);
    return () => {active = false; clearTimeout(timer); controller.abort();};
  }, [appointmentDate, availabilityKey, canReadAvailability, salonId, serviceIds, staffId]);
  if (!enabled) return null;
  return <><button type="button" aria-label={__vt("Create appointment")} className="staff-create-trigger" disabled={!portalHost} onClick={event=>{
    setError("");setSuccess("");setPayment(null);setCopiedPayment(false);setKey(crypto.randomUUID());setServiceIds([]);setAppointmentDate(date);setAppointmentTime("");setServiceQuery("");setAvailability({key: "", slots: [], error: ""});
    if(catalog)setStaffId(catalog.staffId);
    // The modal lives outside this dismissible Calendar. Closing its launcher
    // cannot hide an open dialog or a draft after customer suggestions change.
    event.currentTarget.closest("details[data-dismissible-popover]")?.removeAttribute("open");
    dialog.current?.showModal();setOpen(true);void loadCatalog();
  }}><span aria-hidden="true">＋</span> <WorkspaceText text="New" /></button>
    {portalHost ? createPortal(<div data-staff-appointments-surface="staff" style={{display:"contents"}}><dialog ref={dialog} className="staff-create-dialog" aria-label={__vt("Create appointment")} onClose={()=>setOpen(false)} onCancel={event=>{if(inFlight.current)event.preventDefault();}}>
      <header><h2><WorkspaceText text="New appointment" /></h2><button type="button" disabled={busy} aria-label={__vt("Close create appointment")} onClick={()=>dialog.current?.close()}>×</button></header>
      {error?<p role="alert"><WorkspaceText text={error} /></p>:null}
      {payment ? <div className="staff-create-payment"><p role="status"><WorkspaceText text={payment.message} /></p>{payment.url ? <><a className="staff-appointments-primary-button" href={payment.url} target="_blank" rel="noopener noreferrer"><WorkspaceText text="Open customer payment link" /></a><button type="button" onClick={async()=>{try{await navigator.clipboard.writeText(payment.url);setCopiedPayment(true);}catch{setError("The link could not be copied. Open the customer payment link to continue.");}}}><WorkspaceText text={copiedPayment?"Payment link copied":"Copy payment link"}/></button></> : null}<button type="button" onClick={()=>dialog.current?.close()}><WorkspaceText text="Done" /></button></div> : success?<div><p role="status">{success}</p><button type="button" onClick={()=>dialog.current?.close()}><WorkspaceText text="Done" /></button></div>:<form key={key} onSubmit={async event=>{
        event.preventDefault();if(inFlight.current || !catalog)return;
        if (!selectedAvailable || isLoadingAvailability) {setError("Choose one of the available start times.");return;}
        inFlight.current=true;setBusy(true);setError("");
        const fields=new FormData(event.currentTarget);
        try {
          const data=await fetch(endpoint,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:"create",salonId,appointment:{key,staffId,serviceIds,customerId:fields.get("customerId"),name:fields.get("name"),phone:fields.get("phone"),note:fields.get("note"),startLocal:`${fields.get("date")}T${fields.get("time")}`,startAt:currentAvailability.slots.find(slot=>slot.startLocal===selectedStart)?.startAt}})}).then(readResponse);
          if (data.paymentRequired === true) {
            const checkout = typeof data.checkoutUrl === "string" ? new URL(data.checkoutUrl, window.location.origin) : null;
            if (checkout && (checkout.protocol !== "https:" && checkout.origin !== window.location.origin)) throw new Error("The customer payment link is unavailable. Please retry.");
            setPayment({url: checkout?.href ?? "", message: data.message || "Waiting for the customer to complete payment. This appointment is not confirmed yet."});
            router.refresh();return;
          }
          setSuccess(data.assignedToSelf?"Appointment created in your schedule.":"Appointment created for the selected professional. It appears in their schedule.");router.refresh();
        } catch(error) {setError(error instanceof Error?error.message:"Unable to create appointment.");setAvailabilityRevision(current => current + 1);}
        finally {inFlight.current=false;setBusy(false);}
      }}>
        <div className="staff-create-body">
        <StaffCustomerFields salonId={salonId} disabled={busy} contactVisible={catalog?.customerContactVisible === true}/>
        {catalogError ? <p role="alert"><WorkspaceText text={catalogError} /> <button type="button" onClick={()=>void loadCatalog()}><WorkspaceText text="Retry" /></button></p> : !catalog ? <p role="status"><WorkspaceText text="Loading services and professionals… You can enter customer details now." /></p> : null}
        <label><WorkspaceText text="Professional" /><select value={staffId} disabled={busy || !catalog} onChange={event=>{setStaffId(event.target.value);setServiceIds([]);setAppointmentTime("");setServiceQuery("");setError("");}}>{!catalog ? <option value=""><WorkspaceText text="Loading…" /></option> : null}{catalog?.staff.map(staff=><option key={staff.id} value={staff.id}>{staff.name}<WorkspaceText text={staff.id===catalog.staffId?" (you)":""} /></option>)}</select></label>
        <fieldset disabled={busy || !catalog}><legend><WorkspaceText text="Services" /></legend>
          <label className="staff-create-service-search"><WorkspaceText text="Search services" /><input type="search" value={serviceQuery} onChange={event=>setServiceQuery(event.target.value)} autoComplete="off" /></label>
          <div className="staff-create-services">{catalog?.services.filter(service=>catalog.assignments.some(a=>a.staffId===staffId&&a.serviceId===service.id)).filter(service=>searchTextMatches([service.name],serviceQuery)).map(service=><label className="staff-create-service" key={service.id}><input type="checkbox" checked={serviceIds.includes(service.id)} disabled={!serviceIds.includes(service.id)&&serviceIds.length>=10} onChange={event=>{setServiceIds(current=>event.target.checked?[...current,service.id]:current.filter(id=>id!==service.id));setAppointmentTime("");setError("");}}/><span>{service.name}</span></label>)}</div>
          {catalog && !catalog.assignments.some(a=>a.staffId===staffId)?<p><WorkspaceText text="No assigned services for this professional." /></p>:null}
          {catalog && serviceQuery.trim() && catalog.assignments.some(a=>a.staffId===staffId) && !catalog.services.some(service=>catalog.assignments.some(a=>a.staffId===staffId&&a.serviceId===service.id)&&searchTextMatches([service.name],serviceQuery))?<p role="status"><WorkspaceText text="No matching services. Try another name." /></p>:null}
          {serviceIds.length ? <p className="staff-create-selection"><WorkspaceText text="Selected services" />: {catalog?.services.filter(service=>serviceIds.includes(service.id)).map(service=>service.name).join(", ")}</p> : null}
        </fieldset>
        <div className="staff-create-date"><label><WorkspaceText text="Date" /><input type="date" name="date" required value={appointmentDate} onChange={event=>{setAppointmentDate(event.target.value);setAppointmentTime("");setError("");}} disabled={busy}/></label><label><WorkspaceText text="Start time" /><input type="time" name="time" required value={appointmentTime} onChange={event=>{setAppointmentTime(event.target.value);setError("");}} step={Math.max(1,catalog?.slotIntervalMinutes ?? 15)*60} disabled={busy}/></label></div>
        <section className="staff-create-availability" aria-label={__vt("Available start times")} aria-busy={isLoadingAvailability}>
          {isLoadingAvailability ? <p role="status"><WorkspaceText text="Checking available start times…" /></p> : currentAvailability.error ? <p role="alert"><WorkspaceText text={currentAvailability.error} /> <button type="button" disabled={busy} onClick={()=>setAvailabilityRevision(current=>current+1)}><WorkspaceText text="Retry" /></button></p> : !serviceIds.length ? <p><WorkspaceText text="Choose services to see available start times." /></p> : !appointmentDate ? <p><WorkspaceText text="Choose an appointment date." /></p> : !currentAvailability.slots.length ? <p role="status"><WorkspaceText text="No available start times for this selection. Choose another date or professional." /></p> : <>
            <p><WorkspaceText text="Available start times" /></p>
            <div className="staff-create-start-times">{currentAvailability.slots.map(slot=><button key={slot.startLocal} type="button" className="staff-create-time" aria-pressed={selectedStart===slot.startLocal} disabled={busy} onClick={()=>{setAppointmentTime(slot.startLocal.slice(11,16));setError("");}}>{new Intl.DateTimeFormat("en-US",{timeZone:catalog?.timezone,hour:"numeric",minute:"2-digit"}).format(new Date(slot.startAt))}</button>)}</div>
            {appointmentTime&&!selectedAvailable?<p role="alert"><WorkspaceText text="Choose one of the available start times." /></p>:null}
          </>}
          <p className="staff-create-availability-note"><WorkspaceText text="Availability is checked again when saving." /></p>
        </section>
        <label><WorkspaceText text="Note (optional)" /><textarea name="note" maxLength={2000} rows={2} disabled={busy}/></label>
        </div>
        <div className="staff-create-footer" data-overlay-sticky-edge><button className="staff-appointments-primary-button" type="submit" disabled={busy||!catalog||!serviceIds.length||isLoadingAvailability||!selectedAvailable}><WorkspaceText text={busy?"Creating…":"Create appointment"} /></button></div>
      </form>}
    </dialog></div>,portalHost) : null}</>;
}
