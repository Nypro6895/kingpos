"use client";

import { useState, type ReactNode } from "react";
import { useAppLocalResource, type AppLocalResourceState } from "@/lib/app-local-resource";
import type { OwnerLocalPanelData } from "@/lib/owner-local-workspace";
import { WorkspaceText } from "@/components/workspace-language";
import { BookingAgendaFallback, type BookingReadFeedback } from "./booking-glance";

type Resource = AppLocalResourceState<OwnerLocalPanelData> & { available: boolean; refresh: () => Promise<void> };
export function OwnerBookingRead({ scope, salonId, query, active, resource, children }: {
  scope: string; salonId: string; query: string; active: boolean; resource: Resource;
  children: (feedback: BookingReadFeedback) => ReactNode;
}) {
  const params = new URLSearchParams(query);
  const requestedDate = params.get("date");
  const calendar = !params.has("tab") || params.get("tab") === "calendar";
  params.set("resource", "glance"); params.sort();
  const [openedAt] = useState(() => Date.now());
  const stale = resource.offline || openedAt - (resource.verifiedAt ?? resource.updatedAt) >= 5_000;
  const allowed = resource.available && !resource.accessDenied && resource.data?.view !== "denied";
  const glance = useAppLocalResource<OwnerLocalPanelData>(scope, "owner.bookings", { query: params.toString() }, {
    enabled: active && calendar && allowed && (!resource.data || stale || resource.refreshing), refreshAfterMs: 5_000, priority: 0,
  });
  const full = resource.data?.view === "bookings" ? resource.data.props : undefined;
  const summary = glance.data?.view === "booking-glance" ? glance.data.props : undefined;
  // verifiedAt records arrival, not which read is authoritative. A late glance
  // must never replace a successful full response, even a verified empty day.
  // Keep populated rows and their editors mounted during same-day revalidation.
  const awaitingFull = !full || resource.loading || resource.refreshing || resource.offline || resource.error;
  const fillsGap = !full || summary && full.timezone === summary.timezone && (
    full.filters.date === summary.filters.date ? !full.bookings.length : !requestedDate && summary.filters.date > full.filters.date
  );
  const newer = glance.offline ? !full : (glance.verifiedAt ?? 0) > (resource.verifiedAt ?? 0);
  const preview = calendar && awaitingFull && fillsGap && newer && glance.available && !glance.accessDenied && !glance.error
    && summary?.salonId === salonId && (!requestedDate || requestedDate === summary.filters.date) ? summary : undefined;
  const checking = resource.loading || resource.refreshing || Boolean((!resource.data || stale) && !resource.error);
  const feedback: BookingReadFeedback = { checking: preview ? glance.refreshing : checking, offline: preview ? glance.offline : resource.offline,
    error: preview ? undefined : resource.error ?? (!resource.data ? glance.error : undefined),
    detailsError: preview ? resource.error : undefined, verifiedAt: preview ? glance.verifiedAt : resource.verifiedAt, preview,
    retry: async () => {
      if (!resource.error && glance.error) return glance.refresh();
      await Promise.all([resource.refresh(), calendar && glance.error ? glance.refresh() : undefined]);
    },
  };
  if (!allowed || glance.accessDenied || glance.data?.view === "denied") return <p role="status" className="p-6"><WorkspaceText text="Your workspace access must be checked again." /></p>;
  if (resource.data) return children(feedback);
  return <BookingAgendaFallback feedback={feedback} query={query} />;
}
