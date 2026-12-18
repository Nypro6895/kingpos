"use client";

import { WorkspaceText } from "@/components/workspace-language";
import type { BookingWorkspaceItem } from "@/lib/bookings";
import { AppointmentRelatedPanel } from "./appointment-related-panel";

export function OwnerAppointmentHistory({ booking, timezone }: { booking: BookingWorkspaceItem; timezone: string }) {
  if (!booking.events?.length) return null;
  return <AppointmentRelatedPanel key={booking.id} label="Appointment history">
    {booking.events.map(event => <p key={event.id}>
      <WorkspaceText text={event.event_type.replace(/_/g, " ")} /> · {new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "short", timeZone: timezone }).format(new Date(event.created_at))}
    </p>)}
  </AppointmentRelatedPanel>;
}
