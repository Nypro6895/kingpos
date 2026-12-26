"use client";
import { useTransientOverlay } from "@/components/overlay-dismissal";
import { WorkspaceText, useWorkspaceTranslation } from "@/components/workspace-language";
import { ActionFeedback } from "@/components/action-feedback";
import { useBookingClock } from "@/components/booking-ui/use-booking-clock";
import { confirmNoShowHistory } from "@/components/booking-ui/no-show-confirmation";
import { bookingStatusLabel } from "@/lib/booking-no-show";
import { BOOKING_QUOTE_CHANGED, reviewedBookingLines } from "@/lib/booking-reviewed-lines";
import { subscribePosChanges } from "@/lib/pos-workspace-sync";
import { posUserMessage } from "@/lib/pos-user-messages";
import { portableSessionIdentity } from "@/lib/portable-session-lifecycle";
import { mergeBookingSnapshots, reconcileBookingOperations } from "@/lib/portable-booking-state";
import { openBookingInPortablePos } from "@/lib/portable-booking-ticket";

import { bookingDate as dateKey, bookingDayInterval } from "@/lib/portable-booking-layout";
import { BookingEditor, type BookingEditField, type StaffOptionsAction } from "./booking-editor";
import type { BookingOpeningHours } from "@/lib/booking-calendar-window";
import { dismissPortableKeyboard } from "@/lib/portable-touch-input";
import { BookingViews } from "./booking-views";
import styles from "./booking.module.css";
import { CustomerLookup, type BookingCustomerSearch } from "./customer-lookup";
import type { PosDeskCustomer } from "@/types/pos-desk";

import { portableBookingTime } from "@/lib/portable-booking-time";
import { bookingInputBounds, defaultBookingStart, DEFAULT_BOOKING_TIME_POLICY, validateBookingStart } from "@/lib/booking-time-policy";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import type {
  PortableBookAppointment,
  PortableBookingSlot,
  PortableBookData,
  PortableCreateAppointmentInput,
  PortableBookingPaymentRequired,
} from "@/app/pos/portable/actions";

import { usePortableWorkspaceState } from "@/app/pos/portable/portable-workspace-state";
import { listPortableOperations, savePortableOperation, PORTABLE_OPERATIONS_CHANGED } from "@/lib/portable-operations";

type Result =
  | { data: PortableBookAppointment; error?: never; ok: true }
  | { data?: never; error: string; ok: false };
type CreateResult = {data: PortableBookAppointment | PortableBookingPaymentRequired; ok: true} | {error: string; ok: false};

type Props = {
  focusBookingId?: string;
  focusCounterEventId?: string;
  refreshAction?: (date: string) => Promise<PortableBookAppointment[]>;
  hoursAction?: (date: string) => Promise<BookingOpeningHours>;
  staffOptionsAction?: StaffOptionsAction;
  action: (input: PortableCreateAppointmentInput) => Promise<CreateResult>;
  paymentLinkAction?: (bookingId: string) => Promise<{ok: true; data: PortableBookingPaymentRequired | null} | {ok: false; error: string}>;
  data: PortableBookData;
  searchCustomersAction?: BookingCustomerSearch;
  slotsAction?: (input: { serviceId: string; serviceIds?: string[]; staffIds?: (string | null)[]; staffId: string; date: string; bookingId?: string }) => Promise<PortableBookingSlot[]>;
  manageAction?: (input: { bookingId: string; action: "read" | "edit" | "confirm" | "cancel" | "ticket" | "mark_no_show" | "mark_no_show_excused"; payload?: Record<string, unknown> }) => Promise<Result>;
};

type Range = "all" | "day" | "next7";
type View = "list" | "calendar";

function addDays(value: string, days: number) {
  const date = new Date(`${value}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export function PortableBookWorkspace({ action, data, searchCustomersAction, slotsAction, manageAction, hoursAction, staffOptionsAction, refreshAction, paymentLinkAction, focusBookingId, focusCounterEventId }: Props) {
  const __vt = useWorkspaceTranslation();

  const rootRef = useRef<HTMLElement>(null);
  const noShowClock = useBookingClock();
  const workspace = usePortableWorkspaceState();
  const workspaceScope = workspace?.scope;
  const counterIdentity = workspace ? portableSessionIdentity(workspace.scope, workspace.enrollmentGeneration, workspace.deviceId) : undefined;
  const [appointments, setAppointments] = useState(data.appointments);
  const [serverSnapshot, setServerSnapshot] = useState(data.appointments);
  if (serverSnapshot !== data.appointments) {
    setServerSnapshot(data.appointments);
    setAppointments(current => mergeBookingSnapshots(current, data.appointments));
  }
  const [range, setRange] = useState<Range>("day");
  const [selectedDate, setSelectedDate] = useState(data.date);
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("all");
  const [view, setView] = useState<View>("list");
  const [calendarFocusRequest, setCalendarFocusRequest] = useState(0);
  useEffect(() => {
    if (!refreshAction) return;
    let active = true;
    let loading = false;
    const refresh = async () => {
      if (loading || !navigator.onLine || document.visibilityState !== "visible" || !rootRef.current?.getClientRects().length) return;
      loading = true;
      try {
        const rows = await refreshAction(selectedDate);
        if (active) setAppointments(current => mergeBookingSnapshots(current, rows));
      } catch { /* Keep the last known bookings available while offline. */ }
      finally { loading = false; }
    };
    const unsubscribe=workspaceScope?subscribePosChanges(workspaceScope.split(":")[0],change=>{if(change.resource==="booking")void refresh();}):()=>{};
    const frame = requestAnimationFrame(() => void refresh());
    const timer = setInterval(() => void refresh(), 30000);
    window.addEventListener("focus", refresh);
    window.addEventListener("online", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => { active = false; unsubscribe(); cancelAnimationFrame(frame); clearInterval(timer); window.removeEventListener("focus", refresh); window.removeEventListener("online", refresh); document.removeEventListener("visibilitychange", refresh); };
  }, [refreshAction, selectedDate, calendarFocusRequest, workspaceScope]);
  useEffect(() => {
    // Panels stay mounted, so a repeated click on Book must also recenter the calendar.
    function activateBook(event: MouseEvent) {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const anchor = (event.target as Element).closest<HTMLAnchorElement>('nav[aria-label="POS workspace"] a[href]');
      if (!anchor || anchor.target || anchor.hasAttribute("download")) return;
      const url = new URL(anchor.href, window.location.href);
      if (url.origin !== location.origin || url.pathname !== "/pos/portable/book" || url.search || url.hash) return;
      setSelectedDate(dateKey(new Date().toISOString(), data.timezone));
      setRange("day");
      setCalendarFocusRequest(value => value + 1);
    }
    document.addEventListener("click", activateBook);
    return () => document.removeEventListener("click", activateBook);
  }, [data.timezone]);
  const filterRef = useRef<HTMLDetailsElement>(null);
  const [notes, setNotes] = useState("");
  const [editorField, setEditorField] = useState<BookingEditField>();
  const [openingHours, setOpeningHours] = useState<BookingOpeningHours | undefined>(data.openingHours);
  const [showCreate, setShowCreate] = useState(false);
  const [payment, setPayment] = useState<PortableBookingPaymentRequired | null>(null);
  useEffect(() => {
    if (!hoursAction) return;
    let active = true;
    hoursAction(selectedDate).then(hours => {if(active) setOpeningHours(hours);}).catch(() => {if(active) setOpeningHours({date:selectedDate,source:"unavailable",intervals:[]});});
    return () => {active=false;};
  },[hoursAction,selectedDate]);
  const requestRef = useRef<{ requestId: string; requestedAt: string } | null>(null);
  const [isPending, startTransition] = useTransition();
  const [pendingStatus, setPendingStatus] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [customerId, setCustomerId] = useState<string | undefined>();
  const [customerName, setCustomerName] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [customerEmail, setCustomerEmail] = useState("");
  const [serviceIds, setServiceIds] = useState<string[]>(data.services[0] ? [data.services[0].id] : []);
  const serviceId = serviceIds[0] ?? "";
  const [editing, setEditing] = useState<PortableBookAppointment | null>(null);
  useTransientOverlay(() => setEditing(null), Boolean(editing));
  const [statusTarget, setStatusTarget] = useState<PortableBookAppointment | null>(null);
  useTransientOverlay(() => setStatusTarget(null), Boolean(statusTarget));
  const latestEditing = appointments.find(item => item.id === editing?.id) ?? editing;
  const editingChanged = !!editing && !!latestEditing && (editing.updatedAt !== latestEditing.updatedAt || editing.status !== latestEditing.status || editing.ticketId !== latestEditing.ticketId);
  const latestStatusTarget = appointments.find(item => item.id === statusTarget?.id) ?? statusTarget;
  const [cancelReason, setCancelReason] = useState("");
  const [staffId, setStaffId] = useState("");
  const [assignmentMode, setAssignmentMode] = useState<"auto" | "shared" | "individual">(data.bookingPolicy?.autoAssignEnabled === false ? "shared" : "auto");
  const [serviceStaff, setServiceStaff] = useState<Record<string, string>>({});
  const staffIds = useMemo(() => serviceIds.map(id => assignmentMode === "shared" ? staffId || null : assignmentMode === "individual" ? serviceStaff[id] || null : null), [serviceIds, assignmentMode, staffId, serviceStaff]);
  const [startAt, setStartAt] = useState("");
  const [clock, setClock] = useState(0);
  const [slotResponse, setSlotResponse] = useState<{key: string; rows: PortableBookingSlot[]}>({key:"",rows:[]});
  const [slotMessage, setSlotMessage] = useState("");
  const [quoteRefresh, setQuoteRefresh] = useState({revision:0, at:""});
  const selectedBookingDay = startAt.slice(0,10);
  const slotRequestKey = JSON.stringify([selectedBookingDay, serviceIds, staffIds, staffId, editing?.id, showCreate, quoteRefresh.revision]);
  const slots = slotResponse.key === slotRequestKey ? slotResponse.rows : [];
  useEffect(() => {
    if (!showCreate || !slotsAction || !selectedBookingDay || !serviceId) return;
    let active = true;
    const timer = setTimeout(() => {
      setSlotMessage("Loading available times…");
      setSlotResponse({key:slotRequestKey,rows:[]});
      slotsAction({serviceId, serviceIds, staffIds, staffId, date: selectedBookingDay, bookingId: editing?.id}).then(rows => {
        if (active) { setSlotResponse({key:slotRequestKey,rows}); setSlotMessage(rows.length ? "Available times" : "No available times. Choose another day or check service assignments and working hours in Booking Settings."); }
      }).catch(() => { if (active) { setSlotResponse({key:slotRequestKey,rows:[]}); setSlotMessage("Available times could not be checked. The salon will validate this appointment when connected."); } });
    }, 250);
    return () => { active = false; clearTimeout(timer); };
  }, [showCreate, slotsAction, selectedBookingDay, serviceId, serviceIds, staffIds, staffId, editing?.id, slotRequestKey]);
  const policy = data.bookingPolicy ?? DEFAULT_BOOKING_TIME_POLICY;
  const inputBounds = clock ? bookingInputBounds(policy, data.timezone, clock) : undefined;

  const selectedSlot = slots.find(slot => `${selectedBookingDay}T${slot.label}` === startAt);

  function openCreate(customer?: PosDeskCustomer) {
    if(showCreate) return;
    setCustomerId(customer?.id);setCustomerName(customer?.name??"");setCustomerPhone(customer?.phone??"");setCustomerEmail(customer?.email??"");
    dismissPortableKeyboard(); setNotes(""); setEditorField(undefined); setServiceIds([]);
    setQuoteRefresh({ revision: 0, at: "" });
    setEditing(null);setPayment(null);
    setAssignmentMode(policy.autoAssignEnabled === false ? "shared" : "auto"); setStaffId(""); setServiceStaff({});
    const now = Date.now();
    requestRef.current = { requestId: crypto.randomUUID(), requestedAt: new Date(now).toISOString() };
    setClock(now);
    setStartAt(defaultBookingStart(selectedDate, policy, data.timezone, now));
    setError("");
    setShowCreate(true);
  }

  function replaceAppointment(item: PortableBookAppointment) {
    setAppointments(current => mergeBookingSnapshots(current, [item]));
  }

  function loadAppointment(item: PortableBookAppointment, mode: "edit" | "status" | "ticket", field?: BookingEditField) {
    if (!manageAction || isPending) return;
    if(showCreate) {setError("Save or close the current appointment before opening another.");return;}
    dismissPortableKeyboard();
    setError("");
    startTransition(async () => {
      try {
        if (workspace?.offlineEnabled) {
          const operations = await listPortableOperations(workspace.scope);
          if (operations.some(operation => operation.kind === "receipt" && operation.payload.sourceBookingId === item.id && ["pending", "attention"].includes(operation.state))) {
            setError("This appointment already has a ticket waiting to sync. Resolve it in Ticket before making further changes."); return;
          }
        }
        if (item.status === "pending" && data.canCreate && paymentLinkAction) {
          const link = await paymentLinkAction(item.id);
          if (!link.ok) {setError(link.error);return;}
          if (link.data) {setEditing(item);setPayment(link.data);setShowCreate(true);return;}
        }
        const result = await manageAction({ bookingId: item.id, action: mode === "ticket" ? "ticket" : "read" });
        if (!result.ok) { setError(result.error); return; }
        const next = result.data;
        replaceAppointment(next);
        if (next.status === "pending" && data.canCreate && paymentLinkAction) {
          const link = await paymentLinkAction(next.id);
          if (!link.ok) {setError(link.error);return;}
          if (link.data) {setEditing(next);setPayment(link.data);setShowCreate(true);return;}
        }
        if (mode === "ticket") { await openBookingInPortablePos(next); return; }
        if (mode === "status") { setStatusTarget(next); setCancelReason(next.noShowNote ?? ""); return; }
        if (next.ticketId || !["pending", "scheduled", "confirmed"].includes(next.status)) {
          setError("This appointment has changed and can no longer be edited here. Its latest status is now shown."); return;
        }
        setPayment(null);setEditorField(field);setNotes(next.notes ?? "");
        setEditing(next); setCustomerName(next.customerName ?? "");
        setCustomerId(next.customerId); setCustomerPhone(next.customerPhone ?? ""); setCustomerEmail(next.customerEmail ?? "");
        setServiceIds(next.serviceIds ?? []); setStaffId(next.staffId ?? "");
        setAssignmentMode(next.staffId ? "shared" : "individual");
        setServiceStaff(Object.fromEntries((next.lines ?? []).map(line => [line.serviceId, line.staffId])));
        setStartAt(new Intl.DateTimeFormat("sv-SE", { timeZone: data.timezone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(next.startAt)).replace(" ", "T"));
        setClock(Date.now()); setShowCreate(true);
      } catch (cause) { setError(cause instanceof Error ? cause.message : "Unable to open appointment."); }
    });
  }

  useEffect(() => {
    if (!focusBookingId || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(focusBookingId) || !manageAction) return;
    let active = true;
    void manageAction({ bookingId: focusBookingId, action: "read" }).then(result => {
      if (!active) return;
      if (!result.ok) { setError(result.error); return; }
      setAppointments(current => mergeBookingSnapshots(current, [result.data]));
      setSelectedDate(dateKey(result.data.startAt, data.timezone)); setRange("day");
      setStatusTarget(result.data); setCancelReason(result.data.noShowNote ?? "");
      if (focusCounterEventId && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(focusCounterEventId)) {
        // A failed/denied destination read never acknowledges its notification.
        void fetch("/api/pos/portable/attention", { method: "POST", headers: { "Content-Type": "application/json", ...(counterIdentity ? { "X-Reylumi-Portable-Identity": counterIdentity } : {}) }, body: JSON.stringify({ ids: [focusCounterEventId] }), signal: AbortSignal.timeout(8000) }).then(response => {
          if (!active) return;
          if (!response.ok) { setError("Appointment opened, but its viewed status could not be saved. Reopen notifications to retry."); return; }
          if (typeof BroadcastChannel === "undefined" || !workspaceScope) return;
          const channel = new BroadcastChannel("kingpos:workspace:" + workspaceScope.split(":")[0]);
          channel.postMessage({ salonId: workspaceScope.split(":")[0], resource: "booking" }); channel.close();
        }).catch(() => { if (active) setError("Appointment opened, but its viewed status could not be saved. Reopen notifications to retry."); });
      }
    }).catch(() => { if (active) setError("This appointment could not be opened. Reconnect and try again."); });
    return () => { active = false; };
  }, [focusBookingId, focusCounterEventId, manageAction, data.timezone, workspaceScope, counterIdentity]);

  function changeStatus(next: "confirm" | "cancel" | "mark_no_show" | "mark_no_show_excused") {
    if (!manageAction || !latestStatusTarget || isPending) return;
    setPendingStatus(next);
    setError("");
    startTransition(async () => {
      try {
        const input = {bookingId: latestStatusTarget.id, action: next, payload: { updatedAt: latestStatusTarget.updatedAt, reason: cancelReason }};
        let result = await manageAction(input);
        if(result.ok && result.data.requiresNoShowReview){
          if(!await confirmNoShowHistory(result.data.noShowHistory ?? [])) return;
          result = await manageAction({...input,payload:{...input.payload,acknowledgeNoShow:true}});
        }
        if (!result.ok) { setError(result.error); return; }
        replaceAppointment(result.data); setStatusTarget(null);
        if(editing?.id===result.data.id) {setEditing(result.data);if(next==="cancel") setShowCreate(false);}
      } catch { setError("Unable to update status. Reopen the appointment to check its latest status."); }
    });
  }

  useEffect(() => {
    if (!showCreate) return;
    const timer = window.setInterval(() => setClock(Date.now()), 30000);
    return () => window.clearInterval(timer);
  }, [showCreate]);

  function selectCustomer(customer: PosDeskCustomer) {
    setCustomerId(customer.id);
    setCustomerName(customer.name ?? "");
    setCustomerPhone(customer.phone ?? "");
    setCustomerEmail(customer.email ?? "");
  }

  useEffect(() => {
    if (!workspace?.scope) return;
    let active = true;
    const refresh = () => { void listPortableOperations(workspace.scope).then(rows => {
      if (!active) return;
      setAppointments(current => reconcileBookingOperations(current, rows));
    }).catch(() => {}); };
    refresh(); window.addEventListener(PORTABLE_OPERATIONS_CHANGED, refresh);
    return () => { active = false; window.removeEventListener(PORTABLE_OPERATIONS_CHANGED, refresh); };
  }, [workspace?.scope]);

  useEffect(() => {
    const outside = (event: PointerEvent) => {
      if (filterRef.current && !filterRef.current.contains(event.target as Node)) filterRef.current.open = false;
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape" && filterRef.current?.open) {
        filterRef.current.open = false;
        filterRef.current.querySelector("summary")?.focus();
      }
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    return () => { document.removeEventListener("pointerdown", outside); document.removeEventListener("keydown", escape); };
  }, []);

  const visible = useMemo(() => {
    const endDate = addDays(selectedDate, 7);
    const normalizedQuery = query.trim().toLowerCase();

    return appointments.filter((appointment) => {
      const appointmentDate = dateKey(appointment.startAt, data.timezone);
      const dateMatches =
        view === "calendar" ? !!bookingDayInterval(appointment, selectedDate, data.timezone) : range === "all" ||
        (range === "day" && appointmentDate === selectedDate) ||
        (range === "next7" &&
          appointmentDate >= selectedDate &&
          appointmentDate < endDate);
      const statusMatches =
        status === "all" ||
        (status === "confirmed" &&
          ["confirmed", "scheduled"].includes(appointment.status)) ||
        (status === "no_show_unexcused" && appointment.status === "no_show" && appointment.noShowKind === "unexcused") ||
        (status === "no_show_excused" && appointment.status === "no_show" && appointment.noShowKind === "excused") ||
        appointment.status === status;
      const searchMatches =
        !normalizedQuery ||
        [
          appointment.customerName,
          appointment.customerPhone,
          appointment.staffName,
          ...appointment.serviceNames,
        ].some((value) => value?.toLowerCase().includes(normalizedQuery));

      return dateMatches && statusMatches && searchMatches;
    }).sort((a, b) => a.startAt.localeCompare(b.startAt));
  }, [appointments, data.timezone, query, range, selectedDate, status, view]);

  function submitAppointment() {
    if (editingChanged || isPending || payment) return;
    const reviewedLines = reviewedBookingLines(selectedSlot?.lines);
    // A stale quote must not silently become an unquoted retry while the
    // replacement slots are loading. Keep the operator's date and draft.
    if (!editing && startAt && quoteRefresh.at === startAt && !reviewedLines) {
      if (slotResponse.key === slotRequestKey) setQuoteRefresh(previous => ({revision: previous.revision + 1, at: startAt}));
      setError(BOOKING_QUOTE_CHANGED);
      return;
    }
    setError("");
    startTransition(async () => {
      try {
      const salonStart = portableBookingTime(startAt, data.timezone);
      if (!salonStart) { setError("Choose a valid time for this salon."); return; }
      const timeError = editing && Date.parse(salonStart) === Date.parse(editing.startAt) ? null : validateBookingStart(salonStart, policy, data.timezone);
      if (timeError) { setError(timeError); return; }
      const input = {
        ...requestRef.current,
        reviewedLines,
        idempotencyKey: requestRef.current?.requestId,
        notes,
        customerId,
        customerEmail,
        customerName,
        customerPhone,
        serviceId,
        serviceIds,
        staffId,
        staffIds,
        startAt: salonStart,
      };
      const selectedServices = serviceIds.map(id => data.services.find(row => row.id === id));
      const localAppointment: PortableBookAppointment = { id: crypto.randomUUID(), customerName, customerPhone, customerId, customerEmail, notes,
        lines: selectedSlot?.lines?.map((line,index)=>({...line,id:`pending-${index}`,price:line.price??data.services.find(service=>service.id===line.serviceId)?.base_price??0})),
        startAt: input.startAt, endAt: selectedSlot?.endAt ?? new Date(Date.parse(input.startAt) + selectedServices.reduce((sum, service) => sum + (service?.duration_minutes ?? 30), 0) * 60000).toISOString(),
        serviceIds, staffId: assignmentMode === "shared" ? staffId || null : null, serviceNames: selectedServices.map(service => service?.name ?? "Service"), staffName: selectedSlot?.staffName ?? ([...new Set(staffIds.map(id => data.staff.find(row => row.id === id)?.display_name).filter(Boolean))].join(", ") || null), status: "pending" };
      if (!editing && data.bookingPolicy?.manualDepositRequired && !navigator.onLine) {setError("Connect to the internet to prepare the customer's payment link. This appointment has not been created.");return;}
      const result: CreateResult = editing && manageAction ? await manageAction({bookingId: editing.id, action: "edit", payload: {notes,customerId,serviceIds,staffId,staffIds,startAt:salonStart,updatedAt:editing.updatedAt}}) : workspace?.offlineEnabled && data.bookingPolicy?.manualDepositRequired !== true ? (await savePortableOperation(workspace.scope, "booking", { ...input, localAppointment }), { ok: true, data: localAppointment }) : await action(input);

      if (!result.ok) {
        if (result.error === BOOKING_QUOTE_CHANGED) {
          setQuoteRefresh(previous => ({revision: previous.revision + 1, at: startAt}));
        }
        setError(posUserMessage(result.error));
        return;
      }

      if ("paymentRequired" in result.data) {
        setPayment(result.data);
        if (refreshAction) void refreshAction(selectedDate).then(rows=>setAppointments(current=>mergeBookingSnapshots(current,rows))).catch(()=>{});
        return;
      }

      replaceAppointment(result.data);
      setSelectedDate(dateKey(result.data.startAt, data.timezone));
      setRange("day");
      setShowCreate(false);
      setCustomerId(undefined);
      setCustomerName("");
      setCustomerPhone("");
      setCustomerEmail("");
      } catch { setError("Unable to save appointment on this device. Please try again."); }
    });
  }

  return (
    <section ref={rootRef} className={styles.workspace} aria-label={__vt("Booking")}>
      <section className={styles.panel}>
        <div className={styles.toolbar} aria-label={__vt("Booking toolbar")} inert={showCreate}>
          <div className={styles.dateControls}>
            <button type="button" onClick={() => { setSelectedDate(dateKey(new Date().toISOString(), data.timezone)); setRange("day"); setCalendarFocusRequest(value => value + 1); }}><WorkspaceText text="Today" /></button>
            <button type="button" aria-label={__vt("Previous day")} onClick={() => setSelectedDate(current => addDays(current, -1))}>‹</button>
            <input aria-label={__vt("Selected date")} type="date" value={selectedDate} onChange={event => { if (event.target.value) setSelectedDate(event.target.value); }} />
            <button type="button" aria-label={__vt("Next day")} onClick={() => setSelectedDate(current => addDays(current, 1))}>›</button>
          </div>
          {searchCustomersAction && data.canCreate ? <CustomerLookup className={styles.search}
            label={__vt("Search appointments")} placeholder={__vt("Search customer name or phone")} value={query} onChange={setQuery}
            search={searchCustomersAction} onSelect={customer => {
              setQuery(""); openCreate(customer);
            }} /> : <input className={styles.search} type="search" aria-label={__vt("Search appointments")} placeholder={__vt("Search customer, service or staff")} value={query} onChange={event => setQuery(event.target.value)} />}
          <details data-dismissible-popover className={styles.filter} ref={filterRef}>
            <summary data-active={status !== "all" || (view === "list" && range !== "day")}>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="M4 6h16M7 12h10M10 18h4" /></svg>
              <WorkspaceText text="Filter" /><WorkspaceText text={status !== "all" || (view === "list" && range !== "day") ? " •" : ""} />
            </summary>
            <div className={styles.filterPanel}>
              <label><WorkspaceText text="Status" /><select aria-label={__vt("Status")} value={status} onChange={event => setStatus(event.target.value)}>
                <option value="all"><WorkspaceText text="All statuses" /></option><option value="confirmed"><WorkspaceText text="Confirmed" /></option><option value="pending"><WorkspaceText text="Pending" /></option><option value="checked_in"><WorkspaceText text="Arrived" /></option><option value="in_service"><WorkspaceText text="In service" /></option><option value="no_show_unexcused"><WorkspaceText text="No-show" /></option><option value="no_show_excused"><WorkspaceText text="No-show with reason" /></option><option value="no_show"><WorkspaceText text="All no-shows" /></option>
              </select></label>
              {view === "list" && <label><WorkspaceText text="Date range" /><select aria-label={__vt("Date range")} value={range} onChange={event => setRange(event.target.value as Range)}>
                <option value="day"><WorkspaceText text="Selected day" /></option><option value="next7"><WorkspaceText text="Next 7 days" /></option><option value="all"><WorkspaceText text="All loaded appointments" /></option>
              </select></label>}
              <button type="button" onClick={() => { setStatus("all"); setRange("day"); setQuery(""); }}><WorkspaceText text="Clear filters" /></button>
            </div>
          </details>
          <div className={styles.views} role="group" aria-label={__vt("Booking view")}>
            <button type="button" aria-pressed={view === "list"} onClick={() => setView("list")}><WorkspaceText text="List" /></button>
            <button type="button" aria-pressed={view === "calendar"} onClick={() => { setView("calendar"); setCalendarFocusRequest(value => value + 1); }}><WorkspaceText text="Calendar" /></button>
          </div>
          {data.canCreate && <button className={styles.create} type="button" onClick={()=>openCreate()}><WorkspaceText text="+ New appointment" /></button>}
        </div>
        {isPending && !showCreate && !latestStatusTarget ? <p role="status" className="px-3 py-2 text-sm text-zinc-600"><ActionFeedback pending pendingLabel="Opening appointment…">{null}</ActionFeedback></p> : null}
        {data.setupMessage ? <p className="px-3 py-2 text-sm text-amber-800" role="status"><WorkspaceText text={data.setupMessage} /></p> : null}
        {error && !showCreate && !statusTarget && <p role="alert" className="px-3 py-2 text-sm text-red-700"><WorkspaceText text={error} /></p>}
        <div className={styles.bookingBody} data-editing={showCreate}><div className={styles.bookingContent}><BookingViews focusRequest={calendarFocusRequest} openingHours={openingHours} actions={manageAction ? { edit: data.canCreate ? (item, field) => loadAppointment(item, "edit", field) : undefined, status: data.canCreate || data.canCancel ? item => loadAppointment(item, "status") : undefined, ticket: data.canCreateTicket ? item => loadAppointment(item, "ticket") : undefined } : undefined} appointments={visible} data={data} date={selectedDate} view={view} showDates={range !== "day"} /></div>
        {showCreate && payment ? <PortableBookingPaymentPanel payment={payment} onClose={()=>{setShowCreate(false);setPayment(null);setError("");}}/> : showCreate && <BookingEditor key={editing?.id ?? "new"} data={data} editing={latestEditing} stale={editingChanged} initialField={editorField}
          customerId={customerId} customerName={customerName} customerPhone={customerPhone} customerEmail={customerEmail}
          onContact={(field,value)=>{if(field==="name") {setCustomerName(value);setCustomerId(undefined);}else if(field==="phone") {setCustomerPhone(value);setCustomerId(undefined);}else setCustomerEmail(value);}}
          onCustomer={selectCustomer} searchCustomersAction={searchCustomersAction} serviceIds={serviceIds} staffIds={staffIds}
          onServices={ids=>{setServiceStaff(Object.fromEntries(serviceIds.map((id,index)=>[id,staffIds[index]??""])));setAssignmentMode("individual");setServiceIds(ids);}}
          onStaff={(index,id)=>{setServiceStaff(Object.fromEntries(serviceIds.map((service,i)=>[service,index===-1||index===i ? id??"" : staffIds[i]??""])));setAssignmentMode("individual");setStaffId("");}}
          startAt={startAt} onTime={setStartAt} bounds={inputBounds} slots={slots} selectedSlot={selectedSlot} slotMessage={slotResponse.key===slotRequestKey ? slotMessage : "Checking available times…"}
          notes={notes} onNotes={setNotes} staffOptionsAction={staffOptionsAction} busy={isPending} error={error}
          onClose={()=>{dismissPortableKeyboard();setShowCreate(false);setError("");}} onSave={submitAppointment}
          onStatus={editing && (data.canCreate || data.canCancel) ? ()=>{dismissPortableKeyboard();setStatusTarget(editing);setCancelReason("");setError("");} : undefined} />}
        </div>
      </section>

      {latestStatusTarget && <div className="fixed inset-0 z-50 grid place-items-center bg-black/30 p-4" style={{bottom:"var(--portable-keyboard-height, 0px)"}} role="dialog" aria-modal="true" aria-label={__vt("Appointment status")}><div className="w-full max-w-md rounded-lg bg-white p-5 shadow-xl"><h2 className="text-lg font-semibold">{latestStatusTarget.customerName} · <WorkspaceText text={bookingStatusLabel(latestStatusTarget.status, latestStatusTarget.noShowKind)} /></h2><label className="mt-3 grid gap-1 text-sm"><WorkspaceText text="Note (optional)" /><input className="h-11 rounded border px-3" value={cancelReason} onChange={e => setCancelReason(e.target.value)} /></label>{error && <p role="alert" className="mt-3 text-red-700"><WorkspaceText text={error} /></p>}<div className="mt-4 flex flex-wrap gap-2">{data.canCreate && !latestStatusTarget.ticketId && latestStatusTarget.status === "pending" && <button type="button" className="rounded bg-teal-700 px-4 py-3 text-white" disabled={isPending} aria-busy={isPending && pendingStatus === "confirm"} onClick={() => changeStatus("confirm")}><ActionFeedback pending={isPending && pendingStatus === "confirm"} pendingLabel="Confirming…"><WorkspaceText text="Confirm appointment" /></ActionFeedback></button>}{data.canCancel && !latestStatusTarget.ticketId && ["pending","scheduled","confirmed","checked_in"].includes(latestStatusTarget.status) && <button type="button" className="rounded border border-red-300 px-4 py-3 text-red-700" disabled={isPending} aria-busy={isPending && pendingStatus === "cancel"} onClick={() => changeStatus("cancel")}><ActionFeedback pending={isPending && pendingStatus === "cancel"} pendingLabel="Cancelling…"><WorkspaceText text="Cancel appointment" /></ActionFeedback></button>}{data.canCancel && !latestStatusTarget.ticketId && ["scheduled","confirmed","no_show"].includes(latestStatusTarget.status) && (latestStatusTarget.status === "no_show" || Date.parse(latestStatusTarget.startAt) <= noShowClock) && <><button type="button" className="min-h-11 rounded border border-orange-300 px-4 py-3 text-orange-800" disabled={isPending} aria-busy={isPending && pendingStatus === "mark_no_show"} onClick={() => changeStatus("mark_no_show")}><ActionFeedback pending={isPending && pendingStatus === "mark_no_show"} pendingLabel="Saving…"><WorkspaceText text="No-show" /></ActionFeedback></button><button type="button" className="min-h-11 rounded border px-4 py-3" disabled={isPending} aria-busy={isPending && pendingStatus === "mark_no_show_excused"} onClick={() => changeStatus("mark_no_show_excused")}><ActionFeedback pending={isPending && pendingStatus === "mark_no_show_excused"} pendingLabel="Saving…"><WorkspaceText text="No-show with reason" /></ActionFeedback></button></>}<button type="button" className="rounded border px-4 py-3" disabled={isPending} onClick={() => {setStatusTarget(null);setError("");}}><WorkspaceText text="Close" /></button></div></div></div>}

    </section>
  );
}

function PortableBookingPaymentPanel({payment,onClose}:{payment:PortableBookingPaymentRequired;onClose:()=>void}) {
  const t=useWorkspaceTranslation();
  const [copied,setCopied]=useState(false),[copyError,setCopyError]=useState("");
  useEffect(()=>{const close=(event:KeyboardEvent)=>{if(event.key==="Escape"){event.preventDefault();onClose();}};document.addEventListener("keydown",close);return()=>document.removeEventListener("keydown",close);},[onClose]);
  return <aside className={styles.editor} role="region" aria-label={t("Customer payment")}>
    <header className={styles.editorHeading}><h2><WorkspaceText text="Awaiting customer payment"/></h2><button type="button" aria-label={t("Close customer payment")} onClick={onClose}>×</button></header>
    <div className={`${styles.editorBody} ${styles.paymentBody}`}><p role="status"><WorkspaceText text={payment.message}/></p><p><WorkspaceText text="This appointment is not confirmed until the customer completes payment and the salon's confirmation rules are met."/></p>
      <a className={styles.paymentLink} href={payment.checkoutUrl} target="_blank" rel="noopener noreferrer"><WorkspaceText text="Open customer payment link"/></a>
      <button type="button" className={styles.paymentCopy} onClick={async()=>{try{await navigator.clipboard.writeText(payment.checkoutUrl);setCopied(true);setCopyError("");}catch{setCopyError("Select and copy the payment link below.");}}}><WorkspaceText text={copied?"Payment link copied":"Copy payment link"}/></button>
      <label className={styles.editorContact}><WorkspaceText text="Payment link"/><input readOnly value={payment.checkoutUrl} onFocus={event=>event.currentTarget.select()}/></label>
      {copyError?<p role="alert" className={styles.editorError}><WorkspaceText text={copyError}/></p>:null}
    </div><footer className={styles.editorFooter}><button type="button" className={styles.paymentCopy} onClick={onClose}><WorkspaceText text="Done"/></button></footer>
  </aside>;
}
