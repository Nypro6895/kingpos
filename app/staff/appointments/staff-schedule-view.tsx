"use client";
import "./staff-booking-visit.css";
import { useMemo, useState } from "react";
import { useExperienceScope } from "@/components/experience-scope";
import { projectNotificationStaffSchedule, useNotificationBookingCommits } from "@/lib/notification-booking-commit-client";
import { useRouter } from "next/navigation";
import { StaffBookingVisit, StaffBookingChangedContext, type StaffBookingOutcome } from "./staff-booking-visit";
import { groupStaffAppointments } from "@/lib/staff-appointment-groups";
import { WorkspaceLink } from "@/components/workspace-link";
import { WorkspaceText, WorkspaceElement } from "@/components/workspace-language";
import { StaffScheduleInteractions } from "@/app/staff/appointments/staff-schedule-interactions";
import { StaffScheduleCalendar } from "@/app/staff/appointments/staff-schedule-calendar";
import { bookingStatusLabel } from "@/lib/booking-no-show";
import { StaffCreateAppointment } from "@/app/staff/appointments/staff-create-appointment";
import { StaffBookingLink } from "@/components/booking-ui/staff-booking-link";
import { staffBookingLinkStatus } from "@/lib/staff-booking-link";
import type { StaffAppointmentLine, StaffAppointmentsSearchParams } from "@/lib/staff-appointments";
import type { StaffScheduleReadData } from "@/lib/staff-read-view";
import Link from "next/link";
import { useEffect, useRef } from "react";
import { StaffCustomerContactPrivacy } from "@/components/staff-customer-contact-privacy";
const STATUS_LABELS: Record<string, string> = {
  cancelled: "Cancelled",
  checked_in: "Checked in",
  completed: "Completed",
  confirmed: "Confirmed",
  in_service: "In service",
  no_show: "No-show",
  pending: "Pending",
  scheduled: "Confirmed",
};

function classNames(...classes: Array<false | null | string | undefined>) {
  return classes.filter(Boolean).join(" ");
}

function firstParam(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value;
}

function addDays(date: string, days: number) {
  const [year, month, day] = date.split("-").map(Number);
  const next = new Date(Date.UTC(year, month - 1, day + days));
  const pad = (value: number) => value.toString().padStart(2, "0");

  return `${next.getUTCFullYear()}-${pad(next.getUTCMonth() + 1)}-${pad(
    next.getUTCDate(),
  )}`;
}

function dateParts(value: string, timeZone: string) {
  const parts = new Intl.DateTimeFormat("en-US", {
    day: "2-digit",
    hour: "2-digit",
    hourCycle: "h23",
    minute: "2-digit",
    month: "2-digit",
    timeZone,
    year: "numeric",
  }).formatToParts(new Date(value));
  const getPart = (type: string) =>
    parts.find((part) => part.type === type)?.value ?? "";

  return {
    date: `${getPart("year")}-${getPart("month")}-${getPart("day")}`,
    minutes: Number(getPart("hour")) * 60 + Number(getPart("minute")),
  };
}

function formatTime(value: string, timeZone: string) {
  return new Intl.DateTimeFormat("en-US", {
    hour: "numeric",
    minute: "2-digit",
    timeZone,
  }).format(new Date(value));
}

function todayInTimeZone(timeZone: string) {
  return dateParts(new Date().toISOString(), timeZone).date;
}

function CalendarIcon() {
  return (
    <svg aria-hidden="true" className="size-4" fill="none" viewBox="0 0 24 24">
      <path
        d="M7 3v3M17 3v3M4 9h16M6 5h12a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Z"
        stroke="currentColor"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth="2"
      />
    </svg>
  );
}

function ChevronIcon({ direction }: { direction: "left" | "right" }) {
  return (
    <svg aria-hidden="true" className="size-4" fill="none" viewBox="0 0 24 24">
      <path
        d={direction === "left" ? "M15 6l-6 6 6 6" : "M9 6l6 6-6 6"}
        stroke="currentColor"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth="2"
      />
    </svg>
  );
}

function appointmentRequiresConfirmation(appointment: StaffAppointmentLine) {
  return (
    ["pending", "confirmed"].includes(appointment.status) && (appointment.status === "pending" ||
    appointment.confirmationStatus === "requested")
  );
}

function appointmentDisplayStatus(appointment: StaffAppointmentLine) {
  return appointmentRequiresConfirmation(appointment)
    ? "pending"
    : appointment.status;
}

function buildHref(
  params: StaffAppointmentsSearchParams,
  next: Record<string, null | string | undefined>,
) {
  const query = new URLSearchParams();
  const date = firstParam(params.date);
  const view = firstParam(params.view);

  if (date) {
    query.set("date", date);
  }

  if (view) {
    query.set("view", view);
  }

  for (const key of ["range", "status"] as const) {
    const value = firstParam(params[key]);
    if (value) query.set(key, value);
  }

  for (const [key, value] of Object.entries(next)) {
    if (!value) {
      continue;
    }

    query.set(key, value);
  }

  const queryString = query.toString();

  return queryString ? `/staff/appointments?${queryString}` : "/staff/appointments";
}

function Header({
  data,
  params,
  salonId,
}: {
  data: StaffScheduleReadData;
  params: StaffAppointmentsSearchParams;
  salonId: string | null;
}) {
  const selectedDate =
    firstParam(params.date) ?? data.days[0]?.date ?? todayInTimeZone(data.timezone);
  const today = todayInTimeZone(data.timezone);
  const tomorrow = addDays(today, 1);
  const prefix = selectedDate === today ? "Today, " : selectedDate === tomorrow ? "Tomorrow, " : "";
  const label = new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" }).format(new Date(`${selectedDate}T12:00:00Z`));
  return <header className="staff-appointments-header"><div className="staff-appointments-frame staff-schedule-header">
    <WorkspaceElement as="nav" className="staff-schedule-tabs" aria-label="Schedule navigation">
      <Link className="staff-schedule-tab" aria-current={selectedDate === today && data.view === "day" ? "page" : undefined} href={buildHref(params, {date: today, view: "day"})}><CalendarIcon /><span><WorkspaceText text="Today" /></span></Link>
      <Link className="staff-schedule-tab" aria-current={selectedDate === tomorrow && data.view === "day" ? "page" : undefined} href={buildHref(params, {date: tomorrow, view: "day"})}><ChevronIcon direction="right" /><span><WorkspaceText text="Next day" /></span></Link>
      <StaffScheduleCalendar date={selectedDate} range={firstParam(params.range) === "all" ? "all" : firstParam(params.range) === "next7" || data.view === "week" ? "next7" : "day"} status={firstParam(params.status) ?? ""}><div className="staff-visit-calendar-tools">{data.staff && salonId ? <StaffCreateAppointment salonId={salonId} date={selectedDate} /> : null}{data.staff && salonId ? <WorkspaceLink className="staff-schedule-tab" href={`/settings?section=staff-${encodeURIComponent(salonId)}-schedule`}><WorkspaceText text="Working hours" /></WorkspaceLink> : null}</div></StaffScheduleCalendar>
    </WorkspaceElement>
    <div className="staff-schedule-date-line"><h1>{prefix}<WorkspaceText text={label} /></h1><div className="staff-schedule-heading-actions"><WorkspaceElement as="span" title="Your future bookings across all dates">{data.upcomingCount} <WorkspaceText text="upcoming" /></WorkspaceElement></div></div>
    {data.staff && salonId ? <WorkspaceLink className="inline-flex min-h-11 items-center text-sm text-brand-teal" href={`/settings?section=staff-${encodeURIComponent(salonId)}-profile#staff-booking-preferences`}><WorkspaceText text="Booking preferences" /></WorkspaceLink> : null}

  </div></header>;
}

function AppointmentSummary({ appointment, showDate = true, timezone }: { appointment: StaffAppointmentLine; compact?: boolean; params: StaffAppointmentsSearchParams; showDate?: boolean; timezone: string }) {
  return <StaffBookingVisit appointment={appointment} timezone={timezone} showDate={showDate} />;
}

function NextAppointmentDays({
  data,
  params,
}: {
  data: StaffScheduleReadData;
  params: StaffAppointmentsSearchParams;
}) {
  const appointments = groupStaffAppointments(data.nextAppointmentDays.appointments);
  const date = data.days[0]?.date;
  const weekHref = buildHref(params, {
    date,
    view: "week",
  });

  return (
    <aside className="staff-appointments-day-next-panel">
      {appointments.length > 0 ? (
        <div className="staff-appointments-day-next-list">
          {appointments.map((appointment) => (
            <AppointmentSummary
              appointment={appointment}
              compact
              key={appointment.id}
              params={params}
              timezone={data.timezone}
            />
          ))}
          {data.nextAppointmentDays.hasMore ? (
            <Link className="staff-appointments-day-next-more" href={weekHref}>
              <WorkspaceText text="View more" />
            </Link>
          ) : null}
        </div>
      ) : (
        <div className="staff-appointments-empty p-4 text-sm">
          <WorkspaceText text="No upcoming appointments later this week." />
        </div>
      )}
    </aside>
  );
}

function timeToMinutes(value: string) {
  const [hour = "0", minute = "0"] = value.slice(0, 5).split(":");
  const hourNumber = Number(hour);
  const minuteNumber = Number(minute);

  if (!Number.isFinite(hourNumber) || !Number.isFinite(minuteNumber)) {
    return 0;
  }

  return hourNumber * 60 + minuteNumber;
}

function endTimeToMinutes(value: string) {
  const minutes = timeToMinutes(value);

  return minutes === 0 ? 24 * 60 : minutes;
}

function minutesLabel(totalMinutes: number) {
  const hour = Math.floor(totalMinutes / 60);
  const minute = totalMinutes % 60;
  const date = new Date(Date.UTC(2026, 0, 1, hour, minute));

  return new Intl.DateTimeFormat("en-US", {
    hour: "numeric",
    minute: minute ? "2-digit" : undefined,
    timeZone: "UTC",
  }).format(date);
}

function dayOfWeek(date: string) {
  const [year, month, day] = date.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day)).getUTCDay();
}

function effectiveRulesForStaff(
  data: StaffScheduleReadData,
  ruleType: "break" | "working",
) {
  const staffId = data.staff?.id;
  const activeRules = data.availabilityRules.filter(
    (rule) => rule.is_active && rule.rule_type === ruleType,
  );

  if (!staffId) {
    return activeRules.filter((rule) => !rule.staff_id);
  }

  const staffRules = activeRules.filter((rule) => rule.staff_id === staffId);

  return staffRules.length > 0
    ? staffRules
    : activeRules.filter((rule) => !rule.staff_id);
}

function isRuleEffectiveOnDate(
  rule: StaffScheduleReadData["availabilityRules"][number],
  date: string,
) {
  return (
    rule.day_of_week === dayOfWeek(date) &&
    (!rule.effective_start_date || rule.effective_start_date <= date) &&
    (!rule.effective_end_date || rule.effective_end_date >= date)
  );
}

function appointmentsForDate(data: StaffScheduleReadData, date: string) {
  return data.appointments.filter(
    (appointment) => dateParts(appointment.startAt, data.timezone).date === date,
  );
}

function blocksForDate(data: StaffScheduleReadData, date: string) {
  return data.timeBlocks.filter((block) => {
    const startDate = dateParts(block.starts_at, data.timezone).date;
    const endMs = new Date(block.ends_at).getTime();
    const inclusiveEnd = Number.isFinite(endMs)
      ? new Date(Math.max(0, endMs - 1)).toISOString()
      : block.ends_at;
    const endDate = dateParts(inclusiveEnd, data.timezone).date;

    return startDate <= date && endDate >= date;
  });
}

function timelineBounds(data: StaffScheduleReadData) {
  const appointmentStarts: number[] = [];
  const appointmentEnds: number[] = [];
  const workingStarts: number[] = [];
  const workingEnds: number[] = [];
  const workingRules = effectiveRulesForStaff(data, "working");

  for (const day of data.days) {
    for (const rule of workingRules) {
      if (!isRuleEffectiveOnDate(rule, day.date)) {
        continue;
      }

      workingStarts.push(timeToMinutes(rule.starts_at_local));
      workingEnds.push(endTimeToMinutes(rule.ends_at_local));
    }

    for (const appointment of appointmentsForDate(data, day.date)) {
      appointmentStarts.push(dateParts(appointment.startAt, data.timezone).minutes);
      appointmentEnds.push(dateParts(appointment.endAt, data.timezone).minutes);
    }
  }

  const starts = workingStarts.length > 0 ? workingStarts : appointmentStarts;
  const ends = workingEnds.length > 0 ? workingEnds : appointmentEnds;
  const start = Math.max(0, Math.min(...starts, 9 * 60));
  const end = Math.min(24 * 60, Math.max(...ends, 17 * 60));

  return {
    end: Math.max(end, start + 60),
    start,
  };
}

function timelineMetrics(data: StaffScheduleReadData) {
  const bounds = timelineBounds(data);
  const total = Math.max(60, bounds.end - bounds.start);
  const height = Math.max(320, Math.ceil(total / 60) * 72);
  const ticks: number[] = [];

  for (let tick = bounds.start; tick <= bounds.end; tick += 60) {
    ticks.push(tick);
  }

  if (ticks[ticks.length - 1] !== bounds.end) {
    ticks.push(bounds.end);
  }

  const position = (startMinutes: number, endMinutes: number) => {
    const visibleStart = Math.max(bounds.start, Math.min(bounds.end, startMinutes));
    const visibleEnd = Math.max(visibleStart + 1, Math.min(bounds.end, endMinutes));
    const top = ((visibleStart - bounds.start) / total) * height;
    const blockHeight = ((visibleEnd - visibleStart) / total) * height;

    return {
      height: Math.max(46, blockHeight),
      top,
    };
  };

  return { ...bounds, height, position, ticks, total };
}

function appointmentPosition(
  appointment: StaffAppointmentLine,
  timezone: string,
  metrics: ReturnType<typeof timelineMetrics>,
) {
  return metrics.position(
    dateParts(appointment.startAt, timezone).minutes,
    dateParts(appointment.endAt, timezone).minutes,
  );
}

function appointmentTimeRange(appointment: StaffAppointmentLine, timezone: string) {
  return `${formatTime(appointment.startAt, timezone)}-${formatTime(
    appointment.endAt,
    timezone,
  )}`;
}

function TimelineAppointmentCard({
  appointment,
  compact = false,
  metrics,
  params,
  timezone,
}: {
  appointment: StaffAppointmentLine;
  compact?: boolean;
  metrics: ReturnType<typeof timelineMetrics>;
  params: StaffAppointmentsSearchParams;
  timezone: string;
}) {
  const itemPosition = appointmentPosition(appointment, timezone, metrics);
  const displayStatus = appointmentDisplayStatus(appointment);
  const statusLabel = displayStatus === "no_show" ? bookingStatusLabel(displayStatus,appointment.noShowKind) : STATUS_LABELS[displayStatus] ?? displayStatus;
  const timeRange = appointmentTimeRange(appointment, timezone);
  const isShortCard = itemPosition.height < 58;
  const cardLabel = `${appointment.customerName}, ${appointment.serviceName}, ${timeRange}, ${statusLabel}`;

  return (
    <>
      <WorkspaceLink
        aria-label={cardLabel}
        className={classNames(
          "staff-appointments-timeline-card",
          compact && "staff-appointments-timeline-card--compact",
          isShortCard && "staff-appointments-timeline-card--short",
        )}
        data-status={displayStatus}
        href={buildHref(params, { bookingId: appointment.bookingId })}
        style={{ height: itemPosition.height, top: itemPosition.top }}
        title={cardLabel}
      >
        <span className="staff-appointments-timeline-card-head">
          <span className="staff-appointments-timeline-card-time">
            {timeRange}
          </span>
          <span className="staff-appointments-timeline-card-status">
            <WorkspaceText text={statusLabel} />
          </span>
        </span>
        <span className="staff-appointments-timeline-card-title">
          {appointment.customerName}
        </span>
        <span className="staff-appointments-timeline-card-service">
          {appointment.serviceName}
        </span>
      </WorkspaceLink>

    </>
  );
}

function DayCanvas({
  data,
  params,
}: {
  data: StaffScheduleReadData;
  params: StaffAppointmentsSearchParams;
}) {
  const date = data.days[0]?.date;
  const dayAppointments = date ? appointmentsForDate(data, date) : [];

  return (
    <section className="staff-appointments-panel staff-appointments-day-board">
      <div className="staff-schedule-day-layout">
        <div className="staff-appointments-day-card-list staff-appointments-day-card-list--compact">
          {dayAppointments.length > 0 ? (
            groupStaffAppointments(dayAppointments).map((appointment) => (
              <AppointmentSummary
                appointment={appointment}
                compact
                key={appointment.id}
                params={params}
                showDate={false}
                timezone={data.timezone}
              />
            ))
          ) : (
            <div className="staff-appointments-empty p-4 text-sm">
              <span aria-hidden="true" className="block text-2xl">▦</span><WorkspaceText text="No assigned appointments for this day." /><p className="mt-2 text-text-secondary"><WorkspaceText text="Choose another date or ask your salon owner to assign an appointment." /></p>
            </div>
          )}
        </div>
        {dayAppointments.length === 0 ? <NextAppointmentDays data={data} params={params} /> : null}
      </div>
    </section>
  );
}

function WeekView({
  data,
  params,
}: {
  data: StaffScheduleReadData;
  params: StaffAppointmentsSearchParams;
}) {
  const metrics = timelineMetrics(data);

  return (
    <section className="staff-appointments-panel staff-appointments-week-panel">
      <div className="staff-appointments-section-head staff-appointments-week-head">
        <div className="staff-appointments-week-head-gutter" />
        {data.days.map((day) => {
          return (
            <div className="staff-appointments-week-day-head" key={day.date}>
              <h2><WorkspaceText text={day.label} /></h2>
              <p>{groupStaffAppointments(appointmentsForDate(data, day.date)).length} <WorkspaceText text="assigned" /></p>
            </div>
          );
        })}
      </div>
      <div
        className="staff-appointments-week-timeline"
        style={{
          gridTemplateColumns: `72px repeat(${data.days.length}, minmax(0, 1fr))`,
        }}
      >
        <div className="staff-appointments-time-gutter" style={{ height: metrics.height }}>
          {metrics.ticks.map((hour) => (
            <div
              className="staff-appointments-time-label"
              key={hour}
              style={{ top: ((hour - metrics.start) / metrics.total) * metrics.height }}
            >
              <WorkspaceText text={minutesLabel(hour)} />
            </div>
          ))}
        </div>
        {data.days.map((day) => {
          const dayAppointments = appointmentsForDate(data, day.date);
          const dayBlocks = blocksForDate(data, day.date);

          return (
            <div
              className="staff-appointments-day-column"
              key={day.date}
              style={{ height: metrics.height }}
            >
              {metrics.ticks.map((hour) => (
                <div
                  className="staff-appointments-time-line"
                  key={hour}
                  style={{
                    top: ((hour - metrics.start) / metrics.total) * metrics.height,
                  }}
                />
              ))}
              {dayBlocks.map((block) => {
                const blockStart = dateParts(block.starts_at, data.timezone);
                const blockEnd = dateParts(block.ends_at, data.timezone);
                const blockPosition = metrics.position(
                  blockStart.date < day.date ? metrics.start : blockStart.minutes,
                  blockEnd.date > day.date || blockEnd.minutes === 0
                    ? metrics.end
                    : blockEnd.minutes,
                );

                return (
                  <div
                    className="staff-appointments-time-block"
                    key={block.id}
                    style={{ height: blockPosition.height, top: blockPosition.top }}
                  >
                    {block.reason || block.block_type.replace(/_/g, " ")}
                  </div>
                );
              })}
              {dayAppointments.map((appointment) => (
                <TimelineAppointmentCard
                  appointment={appointment}
                  compact
                  key={appointment.id}
                  metrics={metrics}
                  params={params}
                  timezone={data.timezone}
                />
              ))}
              {dayAppointments.length === 0 && dayBlocks.length === 0 ? (
                <div className="staff-appointments-day-empty"><WorkspaceText text="No appointments" /></div>
              ) : null}
            </div>
          );
        })}
      </div>
      <div className="staff-appointments-week-mobile">
        {data.days.map((day) => {
          const dayAppointments = appointmentsForDate(data, day.date);

          return (
            <section className="staff-appointments-week-mobile-day" key={day.date}>
              <div className="staff-appointments-week-mobile-heading">
                <h2><WorkspaceText text={day.label} /></h2>
                <p>{dayAppointments.length ? `${groupStaffAppointments(dayAppointments).length} assigned` : <WorkspaceText text="No appointments" />}</p>
              </div>
              {groupStaffAppointments(dayAppointments).map((appointment) => (
                  <AppointmentSummary
                    appointment={appointment}
                    key={appointment.id}
                    params={params}
                    timezone={data.timezone}
                  />
                ))}
            </section>
          );
        })}
      </div>
    </section>
  );
}

function ListView({
  data,
  params,
}: {
  data: StaffScheduleReadData;
  params: StaffAppointmentsSearchParams;
}) {
  if (data.appointments.length === 0) {
    return (
      <div className="staff-appointments-empty p-6 text-sm">
        <span aria-hidden="true" className="block text-2xl">▦</span><WorkspaceText text="No assigned appointments in this range." /><p className="mt-2 text-text-secondary"><WorkspaceText text="Try another date range or check your schedule with the salon owner." /></p>
      </div>
    );
  }

  return (
    <div className="staff-appointments-list">
      {groupStaffAppointments(data.appointments).map((appointment) => (
        <AppointmentSummary
          appointment={appointment}
          key={appointment.id}
          params={params}
          timezone={data.timezone}
        />
      ))}
    </div>
  );
}

function DetailPanel({ appointment, params, timezone }: { appointment: StaffAppointmentLine | null; canViewTickets: boolean; params: StaffAppointmentsSearchParams; timezone: string }) {
  const router = useRouter();
  if (!appointment) return null;
  return <StaffBookingVisit key={appointment.bookingId} appointment={appointment} timezone={timezone} detailsOnly onClose={() => router.replace(buildHref(params, { bookingId: null }), { scroll: false })} />;
}

type StaffScheduleViewProps = { data: StaffScheduleReadData; params: StaffAppointmentsSearchParams; salonId: string | null; onRefresh?: () => Promise<unknown>; scope?: string };
export function StaffScheduleView(props: StaffScheduleViewProps) {
  return <StaffCustomerContactPrivacy salonId={props.salonId ?? ""} scope={props.scope ?? ""}><StaffScheduleContent {...props} /></StaffCustomerContactPrivacy>;
}
function StaffScheduleContent({ data: incomingSource, params, salonId, onRefresh, scope }: StaffScheduleViewProps) {
  const [viewTime] = useState(() => Date.now());
  const experience = useExperienceScope();
  const notificationCommits = useNotificationBookingCommits(scope, experience?.context.viewerId, salonId);
  const notificationProjection = useMemo(() => projectNotificationStaffSchedule(incomingSource, notificationCommits, salonId, viewTime), [incomingSource, notificationCommits, salonId, viewTime]);
  const source = notificationProjection.data;
  const [feedback, setFeedback] = useState<{ text: string; range: string } | null>(null);
  const [outcomes, setOutcomes] = useState<Record<string, { status: "confirmed" | "cancelled"; signature: string; sourceStatus: string; sourceConfirmation: string }>>({});
  const signature = (bookingId: string) => [...source.appointments, ...source.nextAppointmentDays.appointments].filter(item => item.bookingId === bookingId).map(item => `${item.id}:${item.startAt}:${item.endAt}:${item.bookingUpdatedAt ?? ""}`).sort().join("|");
  const apply = (line: StaffAppointmentLine): StaffAppointmentLine => {
    const outcome = outcomes[line.bookingId];
    if (!outcome || outcome.signature !== signature(line.bookingId) || line.status !== outcome.sourceStatus || line.confirmationStatus !== outcome.sourceConfirmation) return line;
    return { ...line, status: outcome.status, confirmationStatus: outcome.status === "confirmed" ? "confirmed" : "declined", lineStatus: outcome.status === "cancelled" ? "cancelled" : line.lineStatus };
  };
  const changed = (outcome: StaffBookingOutcome) => {
    setFeedback({ text: outcome.message ?? (outcome.status === "confirmed" ? "Appointment confirmed." : "Appointment cancelled."), range: source.rangeStart });
    const line = [...source.appointments, ...source.nextAppointmentDays.appointments, ...(source.selectedAppointment ? [source.selectedAppointment] : [])].find(item => item.bookingId === outcome.bookingId);
    if (line) setOutcomes(previous => ({ ...previous, [outcome.bookingId]: { status: outcome.status, signature: signature(line.bookingId), sourceStatus: line.status, sourceConfirmation: line.confirmationStatus } }));
    void onRefresh?.().catch(() => {});
    window.dispatchEvent(new Event("kingpos:notifications-refresh"));
  };
  const cancelledUpcoming = new Set([...source.appointments, ...source.nextAppointmentDays.appointments].filter(line => line.status !== "cancelled" && apply(line).status === "cancelled" && Date.parse(line.startAt) > viewTime).map(line => line.bookingId)).size;
  const original = { ...source, upcomingCount: Math.max(0, source.upcomingCount - cancelledUpcoming), appointments: source.appointments.map(apply), nextAppointmentDays: { ...source.nextAppointmentDays, appointments: source.nextAppointmentDays.appointments.map(apply) }, selectedAppointment: source.selectedAppointment ? apply(source.selectedAppointment) : null };
  const root = useRef<HTMLElement>(null);
  const focused = useRef("");
  const requestedFocus = useRef("");
  const focusBooking = firstParam(params.focusBookingId)?.toLowerCase();
  const focusLine = firstParam(params.focusLineId)?.toLowerCase();
  const day = firstParam(params.date) ?? original.rangeStart;
  const validId = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  useEffect(() => {
    const key = `${scope ?? ""}:${salonId}:${day}:${focusBooking ?? ""}:${focusLine ?? ""}`;
    if (requestedFocus.current !== key) {
      root.current?.querySelectorAll('[data-notification-focus="true"]').forEach(item => item.removeAttribute("data-notification-focus"));
      focused.current = "";
      requestedFocus.current = key;
    }
    if (!scope || !focusBooking || !validId.test(focusBooking) || focusLine && !validId.test(focusLine)) return;
    const frame = requestAnimationFrame(() => {
      const rows = root.current?.querySelectorAll<HTMLElement>(`[data-booking-id="${focusBooking}"]`);
      const row = rows && Array.from(rows).find(candidate => !focusLine || candidate.dataset.bookingLineId === focusLine || candidate.dataset.bookingLineIds?.split(" ").includes(focusLine));
      if (!row || row.closest('[inert],[aria-hidden="true"]') || !row.getClientRects().length) return;
      // Selection from the calendar is explicit. A notice only points at its
      // authorized rendered row; it never opens a detail/editor automatically.
      root.current?.querySelectorAll('[data-notification-focus="true"]').forEach(item => item.removeAttribute("data-notification-focus"));
      row.dataset.notificationFocus = "true";
      if (focused.current !== key) row.scrollIntoView({ block: "center", behavior: "auto" });
      focused.current = key;
    });
    return () => cancelAnimationFrame(frame);
    // Rows can arrive late or remount after a status update. Keep the marker on
    // the rendered target, but scroll only once for this scope/day/line.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scope, salonId, day, focusBooking, focusLine, original.appointments]);
  const statusFilter = firstParam(params.status);
  const data = ["confirmed", "pending", "no_show"].includes(statusFilter ?? "") ? {
    ...original,
    appointments: original.appointments.filter(item => appointmentDisplayStatus(item) === statusFilter),
    nextAppointmentDays: { ...original.nextAppointmentDays, appointments: original.nextAppointmentDays.appointments.filter(item => appointmentDisplayStatus(item) === statusFilter) },
  } : original;
  return (
    <StaffBookingChangedContext.Provider value={changed}><StaffScheduleInteractions key={`${incomingSource.rangeStart}:${incomingSource.rangeEnd}:${incomingSource.appointments.map(item => `${item.id}:${item.status}:${item.confirmationStatus}:${item.startAt}`).join(",")}`}><main
      ref={root}
      className="staff-appointments-root"
      data-staff-appointments-surface="staff"
    >
      <Header data={data} params={params} salonId={salonId} />
      <section className="staff-appointments-frame staff-appointments-body py-4">
        {notificationProjection.dirtyBookingIds.length > 0 ? <p role="status" className="staff-visit-feedback"><WorkspaceText text="An appointment changed. Check its latest details before making further changes." /></p> : null}
        {feedback?.range === source.rangeStart ? <p className="staff-visit-feedback" role="status"><WorkspaceText text={feedback.text} /></p> : null}
        {!data.staff ? (
          <div className="staff-appointments-empty p-6 text-sm">
            <WorkspaceText text="No active staff profile is linked to this account for the selected staff workspace." />
          </div>
        ) : data.view === "week" ? (
          <WeekView data={data} params={params} />
        ) : data.view === "list" ? (
          <ListView data={data} params={params} />
        ) : (
          <DayCanvas data={data} params={params} />
        )}
        <div className="staff-visit-booking-link">
    {data.staff && salonId ? <StaffBookingLink compact key={`${salonId}:${data.staff.id}`} salonId={salonId} staffId={data.staff.id} staffName={data.staff.displayName} personal status={staffBookingLinkStatus({ enabled: data.staff.onlineBookingEnabled, readiness: data.bookingReadiness, salonOpen: data.salonBookingStatus.onlineBookingOpen })} /> : null}
        </div>
        <DetailPanel
          appointment={data.selectedAppointment}
          canViewTickets={data.canViewTickets}
          params={params}
          timezone={data.timezone}
        />
      </section>
    </main></StaffScheduleInteractions></StaffBookingChangedContext.Provider>
  );
}
