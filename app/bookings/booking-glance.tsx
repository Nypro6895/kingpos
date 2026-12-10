"use client";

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
  return <div role="status" aria-live="polite" data-booking-read-status className="flex min-h-10 items-center gap-2 px-4 py-2 text-sm text-zinc-600">
    <span><WorkspaceText text={text} />{!offline && !checking && !error && verifiedAt ? <> · {new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(verifiedAt)}</> : null}</span>
    {detailsError ? <span><WorkspaceText text="Appointment details could not load." /></span> : null}
    {(error || detailsError) && retry ? <button type="button" className="min-h-11 underline" onClick={() => void retry()}><WorkspaceText text="Try again" /></button> : null}
  </div>;
}

/** A schedule projection has no commands, editable DTOs or invented defaults. */
export function BookingGlance({ data, saved = false }: { data: BookingGlanceData; saved?: boolean }) {
  const time = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit", timeZone: data.timezone });
  const date = new Intl.DateTimeFormat(undefined, { weekday: "short", month: "short", day: "numeric", timeZone: data.timezone });
  return <section data-booking-glance className="bg-white px-4 py-3">
    <p className="mb-3 text-sm text-zinc-600"><WorkspaceText text={saved ? "Saved schedule · connect to check for changes." : "Schedule ready · appointment details are loading."} /></p>
    {data.rows.length ? <ul className="divide-y divide-zinc-100">{data.rows.map(row => <li key={row.id} className="grid grid-cols-[minmax(5rem,auto)_1fr] gap-3 py-3">
      <div><p className="text-xs text-zinc-500">{date.format(new Date(row.startAt))}</p><p className="font-semibold">{time.format(new Date(row.startAt))}</p></div>
      <div className="min-w-0"><p className="break-words font-semibold">{row.customerName}</p><p className="break-words text-sm">{row.serviceNames.join(", ")}</p><p className="break-words text-sm text-zinc-600">{row.staffNames.join(", ")}</p><span className="text-xs text-zinc-500"><WorkspaceText text={row.status.replaceAll("_", " ")} /></span></div>
    </li>)}</ul> : <p className="py-5 text-sm"><WorkspaceText text={saved ? "Saved schedule · connect to check for changes." : data.hasMore ? "More appointments are still being checked." : "No appointments match this selection."} /></p>}
    {data.hasMore && data.rows.length > 0 ? <p className="py-2 text-sm text-zinc-600"><WorkspaceText text="More appointments are still being checked." /></p> : null}
  </section>;
}
