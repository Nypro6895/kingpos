"use client";

import { useEffect, useId, useRef, useState, useTransition, type FormEvent, type KeyboardEvent } from "react";
import { WorkspaceText, useWorkspaceTranslation } from "@/components/workspace-language";
import { bookingPhoneDisplay } from "@/lib/booking-phone-display";
import { bookingHintStaff } from "@/lib/booking-slot-hints";
import type { BookingAvailabilitySlot } from "@/lib/booking-availability";
import { BOOKING_QUOTE_CHANGED, reviewedBookingLines } from "@/lib/booking-reviewed-lines";
import type { BookingWorkspaceData, BookingWorkspaceItem } from "@/lib/bookings";
import { ownerAppointmentAddOns, ownerAppointmentIsAddOn, ownerAppointmentEstimate, ownerAppointmentInitialDate, ownerAppointmentLinesForDate, type OwnerAppointmentDraftLine } from "@/lib/owner-appointment-draft";
import { portableBookingTime } from "@/lib/portable-booking-time";
import { searchTextMatches } from "@/lib/search-normalization";
import { BOOKING_SOURCES, type BookingConfirmationMode, type BookingSource } from "@/types/booking";
import { createOwnerAppointmentAction, readOwnerAppointmentAvailabilityAction, type BookingActionResult } from "./actions";
import styles from "./owner-appointment-editor.module.css";

export type OwnerAppointmentPrefill = {
  calendarDate?: string;
  customerId?: string;
  customer?: Props["options"]["customers"][number];
  lines?: OwnerAppointmentDraftLine[];
  customerUserId?: string | null;
  internalNotes?: string | null;
  serviceId?: string | null;
  source?: BookingSource;
  sourceReferenceId?: string | null;
  sourceReferenceType?: string | null;
  staffId?: string | null;
  startLocal?: string | null;
};

type Props = {
  calendarDate: string;
  loadedDates: readonly string[];
  bookings: BookingWorkspaceItem[];
  onClose: () => void;
  onCreated: () => void;
  onPendingChange?: (pending: boolean) => void;
  options: BookingWorkspaceData["options"];
  prefill: OwnerAppointmentPrefill | null;
  settings: BookingWorkspaceData["settings"];
  timezone: string;
};

const sourceLabels: Record<BookingSource, string> = {
  explore: "Explore", legacy_request: "Legacy request", owner_manual: "Owner manual", phone: "Phone",
  pos: "POS", public_profile: "Salon profile booking", staff_manual: "Staff manual", walk_in: "Walk-in",
};
const money = (amount: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(amount);
function createKey() {
  return typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `booking-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export function OwnerAppointmentEditor({ calendarDate, onClose, onCreated, onPendingChange, options, prefill, settings, timezone }: Props) {
  const t = useWorkspaceTranslation();
  const id = useId();
  const initialDate = ownerAppointmentInitialDate(prefill, calendarDate);
  const [date, setDate] = useState(initialDate.date);
  const [time, setTime] = useState(initialDate.time);
  const [lines, setLines] = useState<OwnerAppointmentDraftLine[]>(() => ownerAppointmentLinesForDate(options,
    prefill?.lines ?? (prefill?.serviceId ? [{ serviceId: prefill.serviceId, staffId: prefill.staffId ?? "" }] : []), initialDate.date));
  const [customerId, setCustomerId] = useState(prefill?.customerId ?? "");
  const [query, setQuery] = useState("");
  const [showCustomers, setShowCustomers] = useState(false);
  const [activeCustomer, setActiveCustomer] = useState(0);
  const [newCustomer, setNewCustomer] = useState(false);
  const [customerName, setCustomerName] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [customerEmail, setCustomerEmail] = useState("");
  const [serviceQuery, setServiceQuery] = useState("");
  const [addingService, setAddingService] = useState(!prefill?.serviceId);
  const [publicNotes, setPublicNotes] = useState("");
  const [internalNotes, setInternalNotes] = useState(prefill?.internalNotes ?? "");
  const [confirmationMode, setConfirmationMode] = useState<BookingConfirmationMode>(settings.confirmation_mode);
  const [source, setSource] = useState<BookingSource>(prefill?.source ?? "owner_manual");
  const [result, setResult] = useState<BookingActionResult | null>(null);
  const [errorField, setErrorField] = useState("");
  const [availability, setAvailability] = useState<{key:string;slots:BookingAvailabilitySlot[];loading:boolean;error:string}>({key:"",slots:[],loading:false,error:""});
  const [availabilityRevision, setAvailabilityRevision] = useState(0);
  const [staleQuoteAt, setStaleQuoteAt] = useState<number | null>(null);
  const [selectedStartAt, setSelectedStartAt] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [isPending, startTransition] = useTransition();
  const [key] = useState(createKey);
  const submitting = useRef(false);
  const formRef = useRef<HTMLFormElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const serviceRef = useRef<HTMLInputElement>(null);
  const timeRef = useRef<HTMLInputElement>(null);

  const customers = prefill?.customer && !options.customers.some(customer=>customer.id===prefill.customer!.id)
    ? [prefill.customer,...options.customers] : options.customers;
  const selectedCustomer = customers.find(customer => customer.id === customerId);
  const allowAny = settings.any_professional_enabled && settings.auto_assign_enabled !== false;
  const hasCustomer = Boolean(selectedCustomer || (newCustomer && customerName.trim()));
  const matches = customers.filter(customer => searchTextMatches([customer.name, customer.phone, customer.email], query)).slice(0, 6);
  const services = options.services.filter(service => service.is_active && !ownerAppointmentIsAddOn(service)
    && !lines.some(line => !line.parentServiceId && line.serviceId === service.id)
    && searchTextMatches([service.name, service.category], serviceQuery)).slice(0, 8);
  const estimate = ownerAppointmentEstimate(options, lines, date, settings.default_cleanup_buffer_minutes);
  const startLocal = date && time ? `${date}T${time}` : "";
  const startAt = selectedStartAt ?? (startLocal ? portableBookingTime(startLocal, timezone) : null);
  const timeFormat = new Intl.DateTimeFormat("en-US", { timeZone: timezone, hour: "numeric", minute: "2-digit" });
  const endLabel = startAt && lines.length ? timeFormat.format(new Date(Date.parse(startAt) + estimate.durationMinutes * 60_000)) : "";
  const availabilityKey = JSON.stringify({date,lines,revision:availabilityRevision});
  const slots = availability.key === availabilityKey ? availability.slots : [];
  const availabilityLoading = Boolean(date) && lines.length > 0 && (availability.key !== availabilityKey || availability.loading);
  useEffect(() => {
    let cancelled = false;
    const request = JSON.parse(availabilityKey) as {date:string;lines:OwnerAppointmentDraftLine[]};
    if (!request.date || !request.lines.length) return;
    readOwnerAppointmentAvailabilityAction(request).then(response => {
      if (cancelled) return;
      setAvailability({key:availabilityKey,slots:response.ok ? response.data.slots : [],loading:false,error:response.ok ? "" : response.message});
    }).catch(() => { if (!cancelled) setAvailability({key:availabilityKey,slots:[],loading:false,error:"Could not load available times. Try again."}); });
    return () => { cancelled = true; };
  }, [availabilityKey]);
  const duplicate = newCustomer && options.customers.find(customer => {
    const digits = customerPhone.replace(/\D/g, "");
    return (digits.length >= 7 && customer.phone?.replace(/\D/g, "") === digits)
      || (customerEmail.trim() && customer.email?.toLowerCase() === customerEmail.trim().toLowerCase());
  });

  function clearResult() { setResult(null); setErrorField(""); }
  function chooseCustomer(value: string) {
    setCustomerId(value); setShowCustomers(false); setQuery(""); setNewCustomer(false);
    setCustomerName(""); setCustomerPhone(""); setCustomerEmail(""); clearResult();
  }
  function beginNewCustomer() {
    setCustomerId(""); setNewCustomer(true); setShowCustomers(false);
    if (/^[+()\d\s.-]+$/.test(query) && query.replace(/\D/g, "").length > 2) {
      setCustomerPhone(query); setCustomerName("");
    } else { setCustomerName(query); setCustomerPhone(""); }
    setCustomerEmail(""); clearResult();
    requestAnimationFrame(() => nameRef.current?.focus());
  }
  function customerKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Escape" && showCustomers) { event.preventDefault(); event.stopPropagation(); setShowCustomers(false); }
    else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault(); setShowCustomers(true);
      setActiveCustomer(current => Math.max(0, Math.min(matches.length - 1, current + (event.key === "ArrowDown" ? 1 : -1))));
    } else if (event.key === "Enter" && showCustomers && matches[activeCustomer]) {
      event.preventDefault(); chooseCustomer(matches[activeCustomer].id);
    }
  }
  function addService(serviceId: string) {
    const preferred = prefill?.staffId ?? lines[0]?.staffId ?? "";
    const staffId = bookingHintStaff(options, serviceId, date).some(staff => staff.id === preferred) ? preferred : "";
    setLines(current => [...current, { serviceId, staffId }]); setServiceQuery(""); setAddingService(false); clearResult();
  }
  function changeDate(value: string) {
    setDate(value); setTime(""); setSelectedStartAt(null); setLines(current => ownerAppointmentLinesForDate(options, current, value)); clearResult();
  }
  function toggleAddOn(parentServiceId:string, serviceId:string) {
    setLines(current => {
      const existing = current.find(line => line.parentServiceId === parentServiceId && line.serviceId === serviceId);
      if (existing) return current.filter(line => line !== existing);
      const child = options.services.find(service => service.id === serviceId);
      const parentIndex = current.findIndex(line => !line.parentServiceId && line.serviceId === parentServiceId);
      if (!child || parentIndex < 0 || current.length >= 20) return current;
      const next = current.filter(line => !(line.parentServiceId === parentServiceId && child.booking_add_on_group === "one"
        && options.services.find(service => service.id === line.serviceId)?.booking_add_on_group === "one"));
      const insert = next.findIndex(line => line.serviceId === parentServiceId && !line.parentServiceId) + 1;
      next.splice(insert,0,{serviceId,staffId:current[parentIndex].staffId,parentServiceId});
      return next;
    }); clearResult();
  }
  function fail(message: string, field: string) {
    setResult({ ok: false, message }); setErrorField(field);
    if (field === "customer") (newCustomer ? nameRef : searchRef).current?.focus();
    if (field === "services") { setAddingService(true); requestAnimationFrame(() => serviceRef.current?.focus()); }
    if (field === "startLocal") timeRef.current?.focus();
  }
  function submit(event: FormEvent) {
    event.preventDefault();
    if (submitting.current || result?.paymentRequired) return;
    if (!hasCustomer) return fail("Enter a customer name or select a customer.", "customer");
    if (!lines.length) return fail("Choose at least one service.", "services");
    if (!startAt) return fail("Choose a valid appointment date and time.", "startLocal");
    const reviewedLines = reviewedBookingLines(slots.find(slot => slot.startAt === selectedStartAt)?.lines);
    if (staleQuoteAt === Date.parse(startAt) && !reviewedLines) return fail(BOOKING_QUOTE_CHANGED, "startLocal");
    if (!allowAny && lines.some(line => !line.staffId)) return fail("Choose a professional for each service.", "staff");
    if (lines.some(line => line.staffId && !bookingHintStaff(options, line.serviceId, date).some(staff => staff.id === line.staffId))) return fail("Choose a qualified professional for each service.", "staff");
    if (newCustomer && customerEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customerEmail)) return fail("Enter a valid email address.", "customer");
    clearResult(); submitting.current = true; onPendingChange?.(true);
    startTransition(async () => {
      try {
        const response = await createOwnerAppointmentAction({
          reviewedLines,
          confirmationMode, customerId: selectedCustomer?.id ?? "",
          customerName: newCustomer ? customerName : "", customerPhone: newCustomer ? customerPhone : "", customerEmail: newCustomer ? customerEmail : "",
          customerUserId: prefill?.customerUserId, idempotencyKey: key, internalNotes, lines,
          publicNotes, source,
          sourceReferenceId: prefill?.sourceReferenceId, sourceReferenceType: prefill?.sourceReferenceType, startLocal, selectedStartAt,
        });
        setResult(response); setErrorField(response.field ?? "");
        if (response.ok) { onPendingChange?.(false); onCreated(); if (!response.paymentRequired) onClose(); }
        else if (response.field === "startLocal" || response.code === "availability_conflict") {
          if (response.message === BOOKING_QUOTE_CHANGED) setStaleQuoteAt(Date.parse(startAt));
          setAvailabilityRevision(value => value + 1);
        }
      } catch {
        setResult({ ok: false, message: "Could not save the appointment. Your details are kept. Try again." });
      } finally { submitting.current = false; onPendingChange?.(false); }
    });
  }

  return (
    <form className={styles.editor} onSubmit={submit} ref={formRef} noValidate data-testid="owner-appointment-editor" data-payment-pending={Boolean(result?.paymentRequired)}>
      <header className={styles.header}>
        <div><h2 className={styles.title}><WorkspaceText text="New appointment" /></h2><p className={styles.subtitle}><WorkspaceText text="Customer, services and time" /></p></div>
        <button className={styles.close} type="button" aria-label={t("Close appointment form")} onClick={onClose} disabled={isPending}>×</button>
      </header>
      <fieldset className={styles.content} disabled={Boolean(result?.paymentRequired)}>
        <div className={styles.column}>
          <section className={styles.section} aria-labelledby={`${id}-customer-heading`}>
            <div className={styles.sectionHeader}><h3 className={styles.sectionTitle} id={`${id}-customer-heading`}><WorkspaceText text="Customer" /></h3>
              {!newCustomer && !selectedCustomer ? <button className={styles.addService} type="button" onClick={beginNewCustomer} disabled={isPending}><WorkspaceText text="New customer" /></button> : null}</div>
            {selectedCustomer ? (
              <div className={styles.customerSelected}>
                <div className={styles.customerIdentity}><strong className={styles.customerName}>{selectedCustomer.name}</strong><span className={styles.customerMeta}>{[bookingPhoneDisplay(selectedCustomer.phone ?? ""), selectedCustomer.email].filter(Boolean).join(" · ")}</span></div>
                <button className={styles.clearCustomer} type="button" onClick={() => { chooseCustomer(""); requestAnimationFrame(() => searchRef.current?.focus()); }} disabled={isPending}><WorkspaceText text="Change" /></button>
              </div>
            ) : newCustomer ? (
              <div className={styles.contactFields}>
                <label className={styles.field}><span className={styles.fieldLabel}><WorkspaceText text="Name" /></span><input ref={nameRef} value={customerName} onChange={event => { setCustomerName(event.target.value); clearResult(); }} autoComplete="name" aria-invalid={errorField === "customer"} disabled={isPending} /></label>
                <label className={styles.field}><span className={styles.fieldLabel}><WorkspaceText text="Phone" /></span><input value={customerPhone} type="tel" autoComplete="tel" onChange={event => { setCustomerPhone(event.target.value); clearResult(); }} onBlur={() => setCustomerPhone(bookingPhoneDisplay(customerPhone))} disabled={isPending} /></label>
                <button className={styles.clearCustomer} type="button" onClick={() => { chooseCustomer(""); requestAnimationFrame(() => searchRef.current?.focus()); }} disabled={isPending}><WorkspaceText text="Find existing customer" /></button>
                {duplicate ? <div className={styles.warning}><WorkspaceText text="A customer already uses this contact." /> <button type="button" className={styles.clearCustomer} onClick={() => chooseCustomer(duplicate.id)} disabled={isPending}>{t("Use existing customer")}: {duplicate.name}</button></div> : null}
              </div>
            ) : (
              <div className={styles.customerSearch} onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setShowCustomers(false); }}>
                <label className={styles.field} htmlFor={`${id}-customer-search`}><span className={styles.fieldLabel}><WorkspaceText text="Search name or phone" /></span></label>
                <input id={`${id}-customer-search`} ref={searchRef} className={styles.searchInput} type="search" value={query} onFocus={() => { setShowCustomers(true); setActiveCustomer(0); }} onChange={event => { setQuery(event.target.value); setActiveCustomer(0); setShowCustomers(true); clearResult(); }} onKeyDown={customerKeyDown} role="combobox" aria-autocomplete="list" aria-expanded={showCustomers} aria-controls={`${id}-customers`} aria-activedescendant={showCustomers && matches[activeCustomer] ? `${id}-customer-${activeCustomer}` : undefined} aria-invalid={errorField === "customer"} disabled={isPending} autoComplete="off" />
                {showCustomers ? <div className={styles.customerResults} role="listbox" id={`${id}-customers`} aria-label={t("Customers")}>
                  {matches.map((customer, index) => <button className={styles.customerOption} type="button" role="option" aria-selected={activeCustomer === index} id={`${id}-customer-${index}`} key={customer.id} onMouseDown={event => event.preventDefault()} onClick={() => chooseCustomer(customer.id)}><strong>{customer.name}</strong><span>{bookingPhoneDisplay(customer.phone ?? "")}</span></button>)}
                  {!matches.length ? <p className={styles.emptyText}><WorkspaceText text="No matching customers" /></p> : null}
                </div> : null}
              </div>
            )}
            {prefill?.customerUserId ? <p className={styles.inlineNote}><WorkspaceText text="Linked customer account" /></p> : null}
          </section>
          <section className={styles.section} aria-labelledby={`${id}-services-heading`}>
            <div className={styles.sectionHeader}><h3 className={styles.sectionTitle} id={`${id}-services-heading`}><WorkspaceText text="Services" /></h3><span className={styles.sectionMeta}>{lines.length ? `${lines.length} ${t("selected")}` : t("Choose services")}</span></div>
            {lines.length ? <ol className={styles.lineList}>{lines.filter(line => !line.parentServiceId).map((line, index) => {
              const service = options.services.find(row => row.id === line.serviceId);
              const staff = bookingHintStaff(options, line.serviceId, date);
              const rowEstimate = ownerAppointmentEstimate(options, [line], date, 0);
              return <li className={styles.line} key={`${line.serviceId}-${index}`}><div className={styles.lineHeader}><div><strong className={styles.lineTitle}>{service?.name ?? t("Service")}</strong><p className={styles.serviceMeta}>{rowEstimate.serviceMinutes} {t("min")} · {money(rowEstimate.price)}</p></div><button className={styles.lineRemove} type="button" aria-label={`${t("Remove service")}: ${service?.name ?? index + 1}`} onClick={() => { setLines(current => current.filter(row => row !== line && row.parentServiceId !== line.serviceId)); clearResult(); }} disabled={isPending}>×</button></div>
                <label className={styles.field}><span className={styles.fieldLabel}><WorkspaceText text="Professional" /></span><select className={styles.select} value={line.staffId} onChange={event => { const staffId = event.target.value; setLines(current => current.map(row => row === line || row.parentServiceId === line.serviceId ? { ...row, staffId } : row)); clearResult(); }} disabled={isPending} aria-invalid={errorField === "staff" && !line.staffId} aria-label={`${t("Professional")}: ${service?.name ?? index + 1}`}><option value="">{t(allowAny ? "Any available professional" : "Choose professional")}</option>{staff.map(person => <option key={person.id} value={person.id}>{person.display_name}</option>)}</select></label>
                {ownerAppointmentAddOns(options,line.serviceId).length ? <fieldset className={styles.addOns}><legend><WorkspaceText text="Add-ons" /></legend><p className={styles.inlineNote}><WorkspaceText text="Uses the same professional as the main service." /></p>{ownerAppointmentAddOns(options,line.serviceId).map(extra => {
                  const selected = lines.some(row => row.parentServiceId === line.serviceId && row.serviceId === extra.id);
                  const qualified = !line.staffId || bookingHintStaff(options,extra.id,date).some(person => person.id === line.staffId);
                  return <label className={styles.addOnChoice} key={extra.id}><input type="checkbox" checked={selected} onChange={() => toggleAddOn(line.serviceId,extra.id)} disabled={isPending || (!selected && (!qualified || lines.length >= 20))} /><span><strong>{extra.name}</strong><span className={styles.serviceMeta}>{extra.duration_minutes} {t("min")} · {money(Number(extra.base_price))}{!qualified ? ` · ${t("Professional unavailable for this add-on")}` : ""}</span></span></label>;
                })}</fieldset> : null}
              </li>;
            })}</ol> : <p className={styles.emptyService}><WorkspaceText text="No services selected" /></p>}
            {addingService || !lines.length ? <div className={styles.serviceSearch}>
              <label className={styles.field}><span className={styles.fieldLabel}><WorkspaceText text="Find a service" /></span><input ref={serviceRef} type="search" className={styles.searchInput} value={serviceQuery} onChange={event => setServiceQuery(event.target.value)} autoComplete="off" disabled={isPending} aria-invalid={errorField === "services"} /></label>
              <div className={styles.serviceResults}>{services.map(service => <button type="button" className={styles.serviceOption} key={service.id} onClick={() => addService(service.id)} disabled={isPending || lines.length >= 20}><span className={styles.serviceOptionName}>{service.name}<span className={styles.serviceMeta}>{service.duration_minutes} {t("min")}{service.category ? ` · ${service.category}` : ""}</span></span><span>{money(Number(service.base_price))}</span><span aria-hidden="true">＋</span></button>)}{!services.length ? <p className={styles.emptyText}><WorkspaceText text="No matching services" /></p> : null}</div>
            </div> : <div className={styles.serviceFooter}><button className={styles.addService} type="button" onClick={() => { setAddingService(true); requestAnimationFrame(() => serviceRef.current?.focus()); }} disabled={isPending || lines.length >= 20}>＋ <WorkspaceText text="Add service" /></button></div>}
          </section>
        </div>
        <div className={styles.column}>
          <section className={styles.section} aria-labelledby={`${id}-time-heading`}>
            <div className={styles.sectionHeader}><h3 className={styles.sectionTitle} id={`${id}-time-heading`}><WorkspaceText text="Date & time" /></h3></div>
            <div className={styles.gridTwo}>
              <label className={styles.field}><span className={styles.fieldLabel}><WorkspaceText text="Date" /></span><input type="date" value={date} onChange={event => changeDate(event.target.value)} disabled={isPending} aria-invalid={errorField === "startLocal" && !date} /></label>
              <label className={styles.field}><span className={styles.fieldLabel}><WorkspaceText text="Time" /></span><input ref={timeRef} type="time" value={time} onChange={event => { setTime(event.target.value); setSelectedStartAt(null); clearResult(); }} step={Math.max(1, settings.slot_interval_minutes) * 60} disabled={isPending} aria-invalid={errorField === "startLocal"} /></label>
            </div>
            <p className={styles.inlineNote}><WorkspaceText text="Times are local to the salon." /> {timezone}</p>
            {availabilityLoading ? <p className={styles.inlineNote} role="status"><WorkspaceText text="Checking available times…" /></p> : availability.key === availabilityKey && availability.error ? <div role="alert"><p className={styles.formError}>{t(availability.error)}</p><button type="button" className={styles.clearCustomer} onClick={() => setAvailabilityRevision(value => value + 1)}><WorkspaceText text="Try again" /></button></div> : slots.length ? <div><p className={styles.fieldLabel}><WorkspaceText text="Available start times" /></p><div className={styles.timeGrid}>{slots.map(slot => <button className={`${styles.timeOption} ${startLocal === slot.startLocal && (!selectedStartAt || selectedStartAt === slot.startAt) ? styles.timeSelected : ""}`} type="button" key={slot.startAt} aria-pressed={startLocal === slot.startLocal && (!selectedStartAt || selectedStartAt === slot.startAt)} onClick={() => { setTime(slot.startLocal.slice(11, 16)); setSelectedStartAt(slot.startAt); clearResult(); }} disabled={isPending}>{timeFormat.format(new Date(slot.startAt))}</button>)}</div></div> : <p className={styles.inlineNote}><WorkspaceText text={!lines.length ? "Choose services to see available times." : "No available times for this selection. Try another date or professional."} /></p>}
            {lines.length ? <p className={styles.inlineNote}><WorkspaceText text="Availability is checked again when saving." /></p> : null}
          </section>
          <details className={styles.advanced}>
            <summary><WorkspaceText text="Notes & more options" /></summary>
            <div className={styles.advancedBody}>
              {newCustomer ? <label className={styles.field}><span className={styles.fieldLabel}><WorkspaceText text="Email (optional)" /></span><input type="email" value={customerEmail} onChange={event => { setCustomerEmail(event.target.value); clearResult(); }} disabled={isPending} /></label> : null}
              <label className={styles.field}><span className={styles.fieldLabel}><WorkspaceText text="Public notes" /></span><textarea rows={2} value={publicNotes} onChange={event => { setPublicNotes(event.target.value); clearResult(); }} disabled={isPending} /></label>
              <label className={styles.field}><span className={styles.fieldLabel}><WorkspaceText text="Internal notes" /></span><textarea rows={2} value={internalNotes} onChange={event => { setInternalNotes(event.target.value); clearResult(); }} disabled={isPending} /></label>
              <label className={styles.field}><span className={styles.fieldLabel}><WorkspaceText text="Confirmation" /></span><select className={styles.select} value={confirmationMode} onChange={event => { setConfirmationMode(event.target.value as BookingConfirmationMode); clearResult(); }} disabled={isPending}><option value="request_confirmation">{t("Request confirmation")}</option><option value="instant_booking">{t("Instant booking")}</option></select></label>
              <label className={styles.field}><span className={styles.fieldLabel}><WorkspaceText text="Source" /></span><select className={styles.select} value={source} onChange={event => { setSource(event.target.value as BookingSource); clearResult(); }} disabled={isPending}>{BOOKING_SOURCES.map(value => <option key={value} value={value}>{t(sourceLabels[value])}</option>)}</select></label>
            </div>
          </details>
        </div>
      </fieldset>
      <footer className={styles.footer}>
        {result?.paymentRequired && result.checkoutUrl ? <div className={styles.payment} role="status"><strong><WorkspaceText text="Awaiting deposit" /></strong><p>{t(result.message)}</p><a className={styles.clearCustomer} href={result.checkoutUrl} target="_blank" rel="noreferrer"><WorkspaceText text="Open payment link" /></a><button className={styles.clearCustomer} type="button" onClick={async () => { try { await navigator.clipboard.writeText(result.checkoutUrl!); setCopied(true); } catch { setCopied(false); } }}><WorkspaceText text={copied ? "Link copied" : "Copy payment link"} /></button><input aria-label={t("Payment link")} readOnly value={result.checkoutUrl} onFocus={event => event.currentTarget.select()} /></div> : null}
        {result && !result.ok ? <p role="alert" className={styles.formError}><WorkspaceText text={result.message} /></p> : null}
        <div className={styles.summary} aria-live="polite"><div className={styles.summaryDetails}><strong>{startAt ? `${timeFormat.format(new Date(startAt))}${endLabel ? ` – ${endLabel}` : ""}` : t("Choose a time")}</strong><span>{estimate.durationMinutes} {t("min")}{estimate.cleanupMinutes ? ` · ${t("includes cleanup")}` : ""}</span></div><div className={styles.summaryAmount}><strong>{money(estimate.price)}</strong><span><WorkspaceText text="Estimated total" /></span></div></div>
        <p className={styles.statusSummary}><WorkspaceText text={result?.paymentRequired ? "The appointment is held until the payment link expires." : confirmationMode === "instant_booking" ? "Creates a confirmed appointment when any required deposit is paid." : "Creates a request for confirmation when any required deposit is paid."} /></p>
        {result?.paymentRequired ? <button className={styles.submit} type="button" onClick={onClose}><WorkspaceText text="Done" /></button> : <button className={styles.submit} type="submit" disabled={isPending || !hasCustomer || !lines.length || !startLocal} aria-busy={isPending}><WorkspaceText text={isPending ? "Creating…" : "Create appointment"} /></button>}
      </footer>
    </form>
  );
}
