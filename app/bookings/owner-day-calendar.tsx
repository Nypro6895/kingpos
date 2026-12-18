"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { WorkspaceText } from "@/components/workspace-language";
import { useBookingClock } from "@/components/booking-ui/use-booking-clock";
import { portableBookingTime } from "@/lib/portable-booking-time";
import { ownerCalendarProfessionalIntervals, ownerCalendarStaffPage, type OwnerCalendarStart } from "@/lib/owner-booking-shortcuts";
import type { BookingWorkspaceItem, BookingWorkspaceOptions } from "@/lib/bookings";
import { useExperienceScope } from "@/components/experience-scope";
import { AppointmentRowMenu, AppointmentRowQuickEditor } from "./appointment-row-menu";
import { OwnerAppointmentInlineDetails } from "./owner-agenda-row";
import type { AppointmentServicesEditorHandle } from "./appointment-services-editor";
import styles from "./owner-day-calendar.module.css";

type Props = {
  bookings: BookingWorkspaceItem[];
  options: BookingWorkspaceOptions;
  date: string;
  timezone: string;
  staffId?: string | null;
  intervalMinutes: number;
  canCreate: boolean;
  filtered?: boolean;
  onCreate: (prefill: OwnerCalendarStart) => void;
  onSaved?: (booking: BookingWorkspaceItem) => void;
  onEditingChange?: (editing: boolean) => void;
  viewControl?: ReactNode;
  relatedActions?: (booking: BookingWorkspaceItem) => ReactNode;
  relatedMenuActions?: (booking: BookingWorkspaceItem) => ReactNode;
};
const subscribeWidth = (listener: () => void) => { window.addEventListener("resize", listener); return () => window.removeEventListener("resize", listener); };
const columnCount = () => window.innerWidth < 640 ? 1 : window.innerWidth < 980 ? 2 : window.innerWidth < 1280 ? 4 : 6;
const timeLabel = (minutes: number) => new Intl.DateTimeFormat("en-US", { timeZone: "UTC", hour: "numeric", minute: "2-digit" }).format(new Date(Date.UTC(2026, 0, 1, Math.floor(minutes / 60), minutes % 60)));
const timeKey = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
function salonDate(instant: string, timezone: string) {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date(instant));
  const part = (type: string) => parts.find(row => row.type === type)?.value ?? "";
  return { date: `${part("year")}-${part("month")}-${part("day")}`, minutes: Number(part("hour")) * 60 + Number(part("minute")) };
}

export function OwnerDayCalendar({ bookings, options, date, timezone, staffId, intervalMinutes, canCreate, filtered, onCreate, onSaved, onEditingChange, viewControl, relatedActions, relatedMenuActions }: Props) {
  const count = useSyncExternalStore(subscribeWidth, columnCount, () => 1);
  const [selected, setSelected] = useState("all");
  const [page, setPage] = useState(0);
  const scroll = useRef<HTMLDivElement>(null);
  const experienceScope = useExperienceScope()?.context.scope;
  const panelScope = `${experienceScope ?? ""}:${options.staff[0]?.salon_id ?? options.services[0]?.salon_id ?? ""}`;
  const [inlinePanel, setInlinePanel] = useState<{ scope: string; bookingId: string; booking: BookingWorkspaceItem; kind: "details" | "edit" } | null>(null);
  const authority = `${panelScope}:${canCreate}`;
  const [panelAuthority, setPanelAuthority] = useState(authority);
  if (panelAuthority !== authority) { setPanelAuthority(authority); setInlinePanel(null); }
  const selectedBooking = inlinePanel?.scope === panelScope && (inlinePanel.kind !== "edit" || canCreate) ? bookings.find(booking => booking.id === inlinePanel.bookingId) ?? (inlinePanel.kind === "edit" ? inlinePanel.booking : undefined) : undefined;
  const editing = Boolean(selectedBooking && inlinePanel?.kind === "edit");
  const editor = useRef<AppointmentServicesEditorHandle>(null);
  const inlineHost = useRef<HTMLDivElement>(null);
  const callbacks = useRef({ onEditingChange, onSaved });
  useLayoutEffect(() => { callbacks.current = { onEditingChange, onSaved }; });
  useEffect(() => {
    callbacks.current.onEditingChange?.(editing);
    return () => callbacks.current.onEditingChange?.(false);
  }, [editing]);
  useEffect(() => {
    const reset = () => setInlinePanel(null);
    const events = ["reylumi:experience-reset", "reylumi:app-local-reset", "reylumi:experience-scope-changed", "reylumi:experience-access-changed", "reylumi:app-local-access-changed"];
    events.forEach(event => window.addEventListener(event, reset));
    return () => events.forEach(event => window.removeEventListener(event, reset));
  }, []);
  function openInline(booking: BookingWorkspaceItem, kind: "details" | "edit") {
    if (editing) return;
    setInlinePanel({ scope: panelScope, bookingId: booking.id, booking, kind });
    requestAnimationFrame(() => inlineHost.current?.scrollIntoView({ block: "nearest" }));
  }
  const now = useBookingClock();
  const clockReady = now > 0;
  const today = salonDate(new Date(now).toISOString(), timezone);
  const salonId = options.services[0]?.salon_id ?? options.staff[0]?.salon_id;
  const activeStaff = options.staff.filter(member => member.is_active && (!salonId || member.salon_id === salonId));
  const scope = staffId || selected;
  const staffPage = ownerCalendarStaffPage(activeStaff, scope, page, count);
  const columns = staffPage.members.length ? staffPage.members.map(member => ({ id: member.id, name: member.display_name })) : [{ id: "", name: "Any professional" }];
  const step = Number.isInteger(intervalMinutes) && intervalMinutes >= 5 && intervalMinutes <= 60 ? intervalMinutes : 15;
  const appointments = useMemo(() => bookings.filter(booking => !["cancelled", "no_show"].includes(booking.normalizedStatus))
    .map(booking => ({ booking, start: salonDate(booking.start_at, timezone), end: salonDate(booking.end_at, timezone) }))
    .filter(item => item.start.date <= date && item.end.date >= date)
    .map(item => ({ ...item, from: item.start.date < date ? 0 : item.start.minutes, to: item.end.date > date ? 1440 : item.end.minutes }))
    .filter(item => item.to > item.from), [bookings, date, timezone]);
  const hasActiveAssignment = (booking: BookingWorkspaceItem) => activeStaff.some(member => booking.staff_id === member.id
    || booking.lines.some(line => line.assigned_staff_id === member.id && line.line_status !== "cancelled"));
  if (scope === "all" && staffPage.members.length && appointments.some(item => !hasActiveAssignment(item.booking))) columns.push({ id: "__other", name: "Other assignments" });
  const day = new Date(`${date}T12:00:00Z`).getUTCDay();
  const hours = options.availabilityRules.filter(rule => rule.is_active && rule.rule_type === "working" && rule.day_of_week === day
    && (!rule.effective_start_date || rule.effective_start_date <= date) && (!rule.effective_end_date || rule.effective_end_date >= date));
  const minute = (value: string) => { const [hour, minutes] = value.split(":").map(Number); return hour * 60 + minutes; };
  const start = Math.max(0, Math.floor((Math.min(9 * 60, ...hours.map(rule => minute(rule.starts_at_local)), ...appointments.map(item => item.from)) - 60) / step) * step);
  const end = Math.min(1440, Math.ceil((Math.max(18 * 60, ...hours.map(rule => minute(rule.ends_at_local)), ...appointments.map(item => item.to)) + 60) / step) * step);
  const times = Array.from({ length: Math.ceil((end - start) / step) }, (_, index) => start + index * step);
  const template = `54px repeat(${columns.length}, minmax(0, 1fr))`;
  const assigned = (booking: BookingWorkspaceItem, memberId: string) => memberId === "__other" ? !hasActiveAssignment(booking) : memberId
    ? booking.staff_id === memberId || booking.lines.some(line => line.assigned_staff_id === memberId && line.line_status !== "cancelled")
    : !booking.staff_id && !booking.lines.some(line => line.assigned_staff_id);
  const columnAppointments = columns.map(column => ({ id: column.id, appointments: appointments.filter(item => assigned(item.booking, column.id))
    .flatMap(item => ownerCalendarProfessionalIntervals(item.booking, column.id).map(interval => {
      const from = salonDate(interval.startAt, timezone), to = salonDate(interval.endAt, timezone);
      return { ...item, from: from.date < date ? 0 : from.minutes, to: to.date > date ? 1440 : to.minutes, startsOn: from.date, endsOn: to.date };
    })).filter(item => item.startsOn <= date && item.endsOn >= date && item.to > item.from) }));
  useEffect(() => {
    const target = today.date === date ? today.minutes : 9 * 60;
    const frame = requestAnimationFrame(() => { if (scroll.current) scroll.current.scrollTop = Math.max(0, Math.floor((target - start) / step) * 44 - 88); });
    return () => cancelAnimationFrame(frame);
    // Clock ticks update the marker without moving the user's scroll position.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [date, start, step, clockReady]);

  return <section className={styles.calendar} aria-label="Day calendar by professional">
    <div className={styles.toolbar}>
      <label><span><WorkspaceText text="Professional" /></span><select aria-label="Calendar professional" value={scope} disabled={Boolean(staffId) || editing} onChange={event => { setSelected(event.target.value); setPage(0); }}>
        <option value="all"><WorkspaceText text="All professionals" /></option>{activeStaff.map(member => <option key={member.id} value={member.id}>{member.display_name}</option>)}
      </select></label>
      {scope === "all" && staffPage.pages > 1 ? <div className={styles.pages}><button type="button" aria-label="Previous professionals" disabled={staffPage.page === 0 || editing} onClick={() => setPage(staffPage.page - 1)}>‹</button>
        <span>{staffPage.page * count + 1}–{Math.min((staffPage.page + 1) * count, staffPage.total)} / {staffPage.total}</span>
        <button type="button" aria-label="Next professionals" disabled={staffPage.page + 1 >= staffPage.pages || editing} onClick={() => setPage(staffPage.page + 1)}>›</button></div> : null}
    </div>
    <p className={styles.hint}><WorkspaceText text={filtered ? "Filters hide some appointments. Availability will be checked before saving." : canCreate ? "Choose an empty time to create an appointment." : "You have read-only booking access."} /></p>
    {selectedBooking ? <div className={styles.inlinePanel} ref={inlineHost} data-calendar-inline-booking={selectedBooking.id}>
      {!editing ? <header><h2><WorkspaceText text="Appointment details" /> · {selectedBooking.customer?.name ?? <WorkspaceText text="Unknown customer" />}</h2><button type="button" aria-label="Close appointment details" onClick={() => setInlinePanel(null)}>×</button></header> : null}
      {editing ? <AppointmentRowQuickEditor key={selectedBooking.id} ref={editor} booking={selectedBooking} timezone={timezone} onBack={() => setInlinePanel(null)} onSaved={booking => { callbacks.current.onSaved?.(booking); setInlinePanel({ scope: panelScope, bookingId: booking.id, booking, kind: "details" }); }} />
        : <div className="owner-agenda-expanded"><OwnerAppointmentInlineDetails booking={selectedBooking} timezone={timezone} canManage={canCreate} relatedActions={relatedActions?.(selectedBooking)} /></div>}
    </div> : null}
    <div className={styles.scroll} ref={scroll} inert={editing ? true : undefined}>
      <div className={styles.heading} style={{ gridTemplateColumns: template }}><span><WorkspaceText text="Time" /></span>{columns.map((column, index) => <strong key={column.id}><span>{column.name}</span>{index === columns.length - 1 ? <span className={styles.viewControl}>{viewControl}</span> : null}</strong>)}</div>
      {times.map(time => <div className={styles.row} key={time} style={{ gridTemplateColumns: template }} data-current={today.date === date && today.minutes >= time && today.minutes < time + step}>
        <time className={styles.time}>{timeLabel(time)}</time>
        {columns.map(column => {
          const occupying = columnAppointments.find(item => item.id === column.id)!.appointments.filter(item => item.from < time + step && item.to > time);
          const beginning = occupying.filter(item => item.from >= time && item.from < time + step || time === start && item.from < start);
          const blocked = options.timeBlocks.some(block => block.is_active !== false && !block.cancelled_at && (!block.staff_id || block.staff_id === column.id)
            && (() => { const from = salonDate(block.starts_at, timezone), to = salonDate(block.ends_at, timezone); return from.date <= date && to.date >= date && (from.date < date ? 0 : from.minutes) < time + step && (to.date > date ? 1440 : to.minutes) > time; })());
          const startLocal = `${date}T${timeKey(time)}`;
          const instant = portableBookingTime(startLocal, timezone);
          const past = !clockReady || !instant || Date.parse(instant) <= now;
          return <div className={styles.cell} key={column.id} data-occupied={occupying.length > 0}>
            {beginning.map(item => <div key={`${item.booking.id}:${item.from}`} className={styles.appointmentGroup} data-booking-id={item.booking.id}>
              <button type="button" className={styles.appointment} onClick={() => openInline(item.booking, "details")}>
              <strong>{item.booking.customer?.name ?? "Unknown customer"}</strong><span>{timeLabel(item.from)}–{timeLabel(item.to)}</span><small>{item.booking.serviceNames.join(" · ")}</small>
              </button>
              <AppointmentRowMenu booking={item.booking} canManage={canCreate} timezone={timezone} relatedActions={relatedMenuActions?.(item.booking)} onDetails={() => openInline(item.booking, "details")} onQuickEdit={() => openInline(item.booking, "edit")} />
            </div>)}
            {!beginning.length && occupying.length ? <span className={styles.busy}><WorkspaceText text="Booked" /></span> : !occupying.length && blocked ? <span className={styles.busy}><WorkspaceText text="Unavailable" /></span> : !occupying.length ? <button type="button" className={styles.slot} disabled={!canCreate || past}
              aria-label={`New appointment ${date} ${timeLabel(time)}, ${column.name}`} onClick={() => onCreate({ startLocal, staffId: column.id === "__other" ? null : column.id || null })}>
                <span aria-hidden="true">＋</span><span className={styles.slotCopy}><WorkspaceText text="New" /></span>
              </button> : null}
          </div>;
        })}
      </div>)}
    </div>
  </section>;
}
