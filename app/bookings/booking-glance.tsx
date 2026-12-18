"use client";

import type { ReactNode } from "react";
import { countBookedAppointments } from "@/lib/booking-count";
import { OwnerAgendaCells, OwnerAgendaColumns } from "./owner-agenda-layout";
import { dateParts, formatDateOnly } from "./owner-agenda-date";
import { OwnerScheduleHeader } from "./owner-schedule-header";
import { WorkspaceText } from "@/components/workspace-language";
import type { BookingGlanceData } from "@/lib/booking-glance";

export type BookingReadFeedback = {
  checking: boolean;
  offline?: boolean;
  error?: string;
  detailsError?: string;
  verifiedAt?: number;
  preview?: BookingGlanceData;
  retry?: () => Promise<void>;
};

export function BookingReadStatus({ checking, offline, error, detailsError, verifiedAt, retry }: BookingReadFeedback) {
  const text = offline ? "Saved schedule · connect to check for changes."
    : error ? "The latest schedule could not be checked."
    : checking ? "Checking the latest schedule…" : "Schedule checked";
  return <div role="status" aria-live="polite" data-booking-read-status className="flex min-h-10 flex-wrap items-center gap-2 px-4 py-2 text-sm text-zinc-600">
    <span><WorkspaceText text={text} />{!offline && !checking && !error && verifiedAt ? <> · {new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(verifiedAt)}</> : null}</span>
    {detailsError ? <span><WorkspaceText text="Appointment details could not load." /></span> : null}
    {(error || detailsError) && retry ? <button type="button" className="min-h-11 underline" onClick={() => void retry()}><WorkspaceText text="Try again" /></button> : null}
  </div>;
}

type GlanceRow = BookingGlanceData["rows"][number];

function visibleRows({ filters, rows, timezone }: BookingGlanceData) {
  // The server also returns overlapping appointments. The agenda groups by start day.
  return rows.map(row => ({ ...row, date: dateParts(row.startAt, timezone).date, normalizedStatus: row.status }))
    .filter(row => filters.view === "week" || filters.dateRange !== "day" || row.date === filters.date);
}

export function glanceCountLabel(data: BookingGlanceData) {
  return data.hasMore ? undefined : `${countBookedAppointments(visibleRows(data))} booked`;
}

function PreviewRow({ row, timezone }: { row: GlanceRow; timezone: string }) {
  const active = ["pending", "confirmed", "checked_in", "in_service"].includes(row.status);
  return <div className="owner-agenda-item">
    <div className="owner-agenda-row">
      <OwnerAgendaCells startAt={row.startAt} timezone={timezone} staffNames={row.staffNames} serviceNames={row.serviceNames}
        customerName={row.customerName} status={active ? null : <WorkspaceText text={row.status.replaceAll("_", " ")} />} />
      <span aria-hidden="true" />
    </div>
  </div>;
}

/** Same grid as the interactive agenda, with no commands or fabricated editor values. */
export function BookingGlance({ data, saved = false, viewControl }: { data: BookingGlanceData; saved?: boolean; viewControl?: ReactNode }) {
  const { filters, range, timezone } = data;
  const rows = visibleRows(data);
  const groups = filters.view === "week" ? range.days : filters.dateRange === "day" ? [{ date: filters.date, label: "" }]
    : [...new Set(rows.map(row => row.date))].map(date => ({ date, label: formatDateOnly(`${date}T12:00:00Z`, timezone) }));
  return <div data-booking-glance className="owner-agenda">
    {!groups.length ? <OwnerAgendaColumns viewControl={viewControl} /> : null}
    {groups.map((day, index) => {
      const items = rows.filter(row => row.date === day.date);
      return <section key={day.date} className="owner-agenda-day">
        {day.label ? <div className="owner-agenda-day-heading">
          <h2><WorkspaceText text={day.label} /></h2>
          {!data.hasMore && items.length ? <span>{countBookedAppointments(items)} <WorkspaceText text="booked" /></span> : null}
        </div> : null}
        {items.length || index === 0 ? <OwnerAgendaColumns viewControl={index === 0 ? viewControl : undefined} /> : null}
        {items.map(row => <PreviewRow key={row.id} row={row} timezone={timezone} />)}
      </section>;
    })}
    {data.hasMore ? <p className="owner-agenda-empty"><WorkspaceText text="More appointments are still being checked." /></p>
      : !saved && !rows.length && filters.view !== "week" ? <p className="owner-agenda-empty"><WorkspaceText text="No appointments for this selection. Choose another date or clear filters." /></p> : null}
  </div>;
}

export function BookingAgendaFallback({ feedback, query, hosted = false }: {
  feedback: BookingReadFeedback; query?: string; hosted?: boolean;
}) {
  const { preview, checking, error, offline, detailsError } = feedback;
  const params = new URLSearchParams(query);
  const filters = preview?.filters;
  const filtered = filters ? filters.query || filters.staffId || filters.status || filters.serviceId || filters.source
    : ["q", "staff", "status", "service", "source"].some(key => params.get(key));
  const calendar = filters ? filters.tab === "calendar" : !params.get("tab") || params.get("tab") === "calendar";
  return <main className="booking-surface booking-owner-root" data-booking-surface="owner" data-booking-pending="">
    <OwnerScheduleHeader filters={filters} timezone={preview?.timezone} count={preview && !offline ? glanceCountLabel(preview) : undefined}>
      {filtered ? <div className="owner-active-filter"><WorkspaceText text="Filtered appointments" /></div> : null}
    </OwnerScheduleHeader>
    <section className="booking-owner-content">
      {hosted ? <div role="status" className={error ? "flex items-center gap-2 px-4 py-2 text-sm text-zinc-600" : "sr-only"}>
        <WorkspaceText text={error ? "The latest schedule could not be checked. Appointment details are still loading." : preview ? "Appointment details are loading." : "Checking the latest schedule…"} />
        {error ? <a href="" className="inline-flex min-h-11 items-center underline"><WorkspaceText text="Try again" /></a> : null}
      </div> : <BookingReadStatus {...feedback} />}
      {calendar ? <section className="booking-workspace-card" data-testid="booking-owner-board" aria-busy={checking && !error && !offline && !detailsError}>
        {preview ? <BookingGlance data={preview} saved={offline} /> : <OwnerAgendaColumns />}
      </section> : null}
    </section>
  </main>;
}
